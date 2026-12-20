// Base class for a widget that lives on the desktop: it sits in the shell's
// background group (above the wallpaper, below every window), draws a
// LiquidGlass backdrop, can be dragged with the left button and has a
// right-click menu. Subclasses add their content to `this.body` and
// override the hooks at the bottom.
//
// Settings: shared style keys (style-mode, appearance, glass sliders) plus
// `<prefix>-x`, `<prefix>-y` and the widget's size keys (`<prefix>-size` by
// default; see sizeKeys() and readSize()).

import Cairo from 'gi://cairo';
import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import GObject from 'gi://GObject';
import St from 'gi://St';

import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import * as PopupMenu from 'resource:///org/gnome/shell/ui/popupMenu.js';
import {gettext as _} from 'resource:///org/gnome/shell/extensions/extension.js';

import {LiquidGlass} from './glass.js';
import {reserveWidgetArea, releaseWidgetArea, findFreeWidgetSpot, dingIsPresent, snapWidgetToGrid} from './desktopIcons.js';
import {macColors} from './colors.js';

const STYLE_KEYS = [
    'style-mode', 'appearance', 'corner-radius', 'roundness-x10',
    'refract-thickness', 'refract-ior-x100', 'refract-scale', 'tint-alpha-pct',
    'chroma-strength-pct', 'spec-strength-pct', 'blur-radius-px',
];

const EDGE_MARGIN = 48;
const HOVER_FADE_MS = 180;

// Desktop Icons NG (DING) keeps its icons in its own process and grid.
// The Shell only sees the files' own positions (GLib metadata, read by
// DING when it starts). This extension cannot move a DING icon from
// inside the Shell, and DING has no API to reserve cells for widgets.
// What can be done from here, like macOS 27's "widgets share the desktop
// with icons": reserve the pushed-out boxes in the Desktop Icons NG
// integration area (ding@rastersoft.com), so DING's grid skips them
// instead of filling them. Icons already placed inside a widget box
// stay put until DING re-arranges; when DING re-arranges, the reserved
// cells stay free and the widget keeps its spot.
const DING_UUID = '130cbc66-235c-4bd6-8571-98d2d8bba5e2'; // kept for docs; see desktopIcons.js

// One-click size choices for the right-click "Layout" submenu.
const SIZE_CHOICES = [140, 170, 200, 220, 260, 320, 400];

export const DesktopWidget = GObject.registerClass(
class DesktopWidget extends St.Widget {
    _init(extension, settings, prefix) {
        super._init({reactive: true, track_hover: true});

        this._extension = extension;
        this._settings = settings;
        this._prefix = prefix;
        this._grab = null;
        this._dragOffset = [0, 0];
        this._hoverFade = 0;
        this._pointer = [-1, -1];

        this._interfaceSettings = new Gio.Settings({schema_id: 'org.gnome.desktop.interface'});

        this.glass = this.createGlass();
        this.add_child(this.glass);

        this.body = new St.Widget();
        this.body.add_style_class_name('lgw-card-body');
        this.add_child(this.body);

        this._fadeTimeline = new Clutter.Timeline({actor: this, duration: HOVER_FADE_MS});
        this._fadeTimeline.connect('new-frame', () => {
            const t = this._fadeTimeline.get_progress();
            this._hoverFade = this._fadeFrom + (this._fadeTo - this._fadeFrom) * t;
            this._syncPointer();
        });
        this.connect('notify::hover', () => this._animateHover(this.hover ? 1 : 0));

        this._buildMenu();
        this._buildLayoutMenu();

        Main.layoutManager._backgroundGroup.add_child(this);

        const geometryKeys = ['x', 'y', ...this.sizeKeys()].map(k => `changed::${prefix}-${k}`);
        for (const signal of geometryKeys)
            this._settings.connectObject(signal, () => this._loadGeometry(), this);
        for (const key of STYLE_KEYS)
            this._settings.connectObject(`changed::${key}`, () => this._loadStyle(), this);
        this._interfaceSettings.connectObject('changed::color-scheme',
            () => this._loadStyle(), this);
        Main.layoutManager.connectObject('monitors-changed', () => this._loadGeometry(), this);

        this.connect('destroy', () => this._onDestroy());
    }

    // Subclasses call this once their content exists.
    start() {
        this._loadStyle();
        this._loadGeometry();
    }

    get colors() {
        return this._colors;
    }

    _loadStyle() {
        const s = this._settings;
        const systemIsDark = this._interfaceSettings.get_string('color-scheme') === 'prefer-dark';
        this._colors = macColors(s.get_int('style-mode'), s.get_int('appearance'), systemIsDark);

        const solid = this._colors.isSolid;
        this.glass.setParams({
            // Same corner rounding as glass style.
            radius: s.get_int('corner-radius'),
            roundness: s.get_int('roundness-x10') / 10,
            refractThickness: s.get_int('refract-thickness'),
            refractIOR: s.get_int('refract-ior-x100') / 100,
            refractScale: s.get_int('refract-scale'),
            chromaStrength: s.get_int('chroma-strength-pct') / 100,
            ...this.glassTint(this._colors, s.get_int('tint-alpha-pct') / 100),
            specStrength: s.get_int('spec-strength-pct') / 100,
            blurRadius: s.get_int('blur-radius-px'),
            ...this.solidBackground(this._colors),
        });

        // Toggle solid surface classes so CSS applies the macOS 27
        // card shadow/border without touching glass mode.
        try {
            if (this._colors.isSolid) this.add_style_class_name('lgw-solid'); else this.remove_style_class_name('lgw-solid');
            if (this._colors.isSolid && this._colors.isLight) this.add_style_class_name('lgw-solid-light'); else this.remove_style_class_name('lgw-solid-light');
            if (this._colors.isSolid && !this._colors.isLight) this.add_style_class_name('lgw-solid-dark'); else this.remove_style_class_name('lgw-solid-dark');
        } catch (_e) {}
        this.styleChanged(this._colors);
    }

    _loadGeometry() {
        if (this._grab || this._savingPosition)
            return;

        const [width, height] = this.readSize().map(v => Math.max(80, Math.round(v)));
        let x = this._settings.get_int(`${this._prefix}-x`);
        let y = this._settings.get_int(`${this._prefix}-y`);
        const hasSavedPosition = x >= 0 && y >= 0;

        if (!hasSavedPosition) {
            const area = Main.layoutManager.getWorkAreaForMonitor(Main.layoutManager.primaryIndex);
            [x, y] = this.defaultPosition(area, width, height, EDGE_MARGIN);
        }

        // Keep widgets from piling on top of each other (or an old
        // overlapping saved position). The "make room" rule: the moved
        // widget gives its place to the one already there.
        const spot = findFreeWidgetSpot(this, x, y, width, height);
        x = spot.x;
        y = spot.y;
        if (!hasSavedPosition) {
            // Persist the first automatic placement so the widget keeps
            // the free spot it was given.
            this._savingPosition = true;
            this._settings.set_int(`${this._prefix}-x`, x);
            this._settings.set_int(`${this._prefix}-y`, y);
            this._savingPosition = false;
        }

        this._width = width;
        this._height = height;
        this.set_size(width, height);
        this.body.set_size(width, height);
        this._moveTo(x, y);
        this.layoutContent(width, height);
    }

    _moveTo(x, y, {reserve = true, snap = true} = {}) {
        // Free placement: the widget keeps the exact drop point at its
        // own size; only the monitor edges clamp it. Drag motion passes
        // snap:false so the widget follows the pointer 1:1.
        if (snap && this._width && this._height) {
            const monitors = Main.layoutManager.monitors ?? [];
            const cx = x + this._width / 2;
            const cy = y + this._height / 2;
            const monitor = monitors.find(m => cx >= m.x && cx < m.x + m.width && cy >= m.y && cy < m.y + m.height) ??
                monitors[Main.layoutManager.primaryIndex] ?? null;
            const pos = snapWidgetToGrid(x, y, this._width, this._height, monitor);
            x = pos.x; y = pos.y;
        }
        this._x = Math.round(Math.min(Math.max(x, 0), global.stage.width - this._width));
        this._y = Math.round(Math.min(Math.max(y, 0), global.stage.height - this._height));
        this.set_position(this._x, this._y);
        this.glass.setGeometry(this._x, this._y, this._width, this._height);
        if (reserve)
            reserveWidgetArea(this);
    }

    // --- Pointer: drag, menu, specular hover ---

    vfunc_button_press_event(event) {
        const button = event.get_button();

        if (button === Clutter.BUTTON_SECONDARY) {
            this._openMenu();
            return Clutter.EVENT_STOP;
        }

        if (button !== Clutter.BUTTON_PRIMARY || this._settings.get_boolean('lock-position'))
            return Clutter.EVENT_PROPAGATE;

        const [sx, sy] = event.get_coords();
        this._dragOffset = [sx - this.x, sy - this.y];
        this._grab = global.stage.grab(this);
        return Clutter.EVENT_STOP;
    }

    vfunc_motion_event(event) {
        const [sx, sy] = event.get_coords();

        if (this._grab) {
            this._moveTo(sx - this._dragOffset[0], sy - this._dragOffset[1], {snap: false, reserve: false});
            return Clutter.EVENT_STOP;
        }

        const [ok, lx, ly] = this.transform_stage_point(sx, sy);
        this._pointer = ok ? [lx / this._width, ly / this._height] : [-1, -1];
        this._syncPointer();
        return Clutter.EVENT_PROPAGATE;
    }

    vfunc_button_release_event(event) {
        if (!this._grab || event.get_button() !== Clutter.BUTTON_PRIMARY)
            return Clutter.EVENT_PROPAGATE;

        this._endDrag();

        // If the widget was dropped on top of another widget, move it to
        // the nearest free spot (macOS 27 "make room" behavior).
        const spot = findFreeWidgetSpot(this, this.x, this.y, this._width, this._height);
        if (spot.x !== this._x || spot.y !== this._y)
            this._moveTo(spot.x, spot.y, {reserve: false});

        // Each set_int() fires a change that reloads the geometry; reloading
        // between the two would see a stale (or unset, -1) y and jump.
        const {x, y} = this;
        this._savingPosition = true;
        this._settings.set_int(`${this._prefix}-x`, x);
        this._settings.set_int(`${this._prefix}-y`, y);
        this._savingPosition = false;
        reserveWidgetArea(this);
        return Clutter.EVENT_STOP;
    }

    _endDrag() {
        this._grab?.dismiss();
        this._grab = null;
    }

    _animateHover(target) {
        this._fadeTimeline.stop();
        this._fadeFrom = this._hoverFade;
        this._fadeTo = target;
        this._fadeTimeline.rewind();
        this._fadeTimeline.start();
    }

    _syncPointer() {
        const [u, v] = this._hoverFade > 0 ? this._pointer : [-1, -1];
        this.glass.setPointer(u, v, this._hoverFade);
    }

    // --- Context menu (port of WidgetActions.qml + per-widget actions) ---

    _buildMenu() {
        this._menu = new PopupMenu.PopupMenu(this, 0.5, St.Side.TOP);
        this._menuManager = new PopupMenu.PopupMenuManager(this);
        this._menuManager.addMenu(this._menu);
        Main.uiGroup.add_child(this._menu.actor);
        this._menu.actor.hide();

        this.addMenuItems(this._menu);
        if (!this._menu.isEmpty())
            this._menu.addMenuItem(new PopupMenu.PopupSeparatorMenuItem());

        this._glassItem = new PopupMenu.PopupSwitchMenuItem(_('Glass Style'), true);
        this._glassItem.connect('toggled', (_item, on) =>
            this._settings.set_int('style-mode', on ? 0 : 1));
        this._menu.addMenuItem(this._glassItem);

        this._lockItem = new PopupMenu.PopupSwitchMenuItem(_('Lock Position'), false);
        this._lockItem.connect('toggled', (_item, on) =>
            this._settings.set_boolean('lock-position', on));
        this._menu.addMenuItem(this._lockItem);

        this._menu.addMenuItem(new PopupMenu.PopupSeparatorMenuItem());
        this._buildDesktopMenu();
        this._menu.addAction(_('Widget Settings…'), () => this._extension.openPreferences());
    }

    // Desktop submenu: unifies widget desktop actions with the same
    // desktop actions DING exposes (Files/background/display), so the
    // widget menu and the desktop icon menu feel like one macOS 27 menu.
    _buildDesktopMenu() {
        this._desktopSubmenu = new PopupMenu.PopupSubMenuMenuItem(_('Desktop'), true);

        this._desktopSubmenu.menu.addAction(_('Show Desktop in Files'), () => {
            try {
                Gio.AppInfo.launch_default_for_uri('file://' + GLib.get_user_special_dir(GLib.UserDirectory.DIRECTORY_DESKTOP), null);
            } catch (e) {
                console.warn(`macos-control-center: open desktop folder failed: ${e.message}`);
            }
        });

        this._desktopIconsSettingsItem = this._desktopSubmenu.menu.addAction(_('Desktop Icons Settings…'), () => {
            this._openDesktopApp('org.gnome.shell.Extensions.desktop', 'ding@rastersoft.com');
        });

        this._desktopSubmenu.menu.addAction(_('Change Background…'), () => {
            this._openDesktopApp('gnome-background-panel.desktop', 'org.gnome.Settings.desktop');
        });

        this._desktopSubmenu.menu.addAction(_('Display Settings…'), () => {
            this._openDesktopApp('gnome-display-panel.desktop', 'org.gnome.Settings.desktop');
        });

        this._menu.addMenuItem(this._desktopSubmenu);
    }

    _openDesktopApp(desktopId, fallbackId = null) {
        const launch = (id) => {
            if (!id)
                return false;
            try {
                const app = Gio.DesktopAppInfo.new(id) ??
                    (Gio.DesktopAppInfo.new_desktop_app_info ? Gio.DesktopAppInfo.new_desktop_app_info(id) : null);
                if (app) {
                    app.launch([], global.create_app_launch_context(0, -1));
                    return true;
                }
            } catch (_e) {}
            try {
                const info = Gio.AppInfo.create_from_commandline(`gtk-launch ${GLib.shell_quote(id.replace(/\.desktop$/, ''))}`, null, Gio.AppInfoCreateFlags.NONE);
                info?.launch([], global.create_app_launch_context(0, -1));
                return true;
            } catch (_e) {}
            return false;
        };
        if (!launch(desktopId))
            launch(fallbackId);
    }

    _openMenu() {
        this._glassItem.setToggleState(this._settings.get_int('style-mode') === 0);
        this._lockItem.setToggleState(this._settings.get_boolean('lock-position'));
        if (this._desktopIconsSettingsItem)
            this._desktopIconsSettingsItem.label.text = dingIsPresent() ? _('Desktop Icons Settings…') : _('Desktop Icons Settings… (DING off)');
        this._refreshLayoutMenu();
        this._menu.toggle();
    }

    // "Layout" submenu: this widget's layouts (mark = current) and its
    // sizes (mark = current). Only the clicked widget changes: the
    // <prefix>-layout / <prefix>-size keys are its own.
    _buildLayoutMenu() {
        this._layoutSubmenu = new PopupMenu.PopupSubMenuMenuItem(_('Layout'), true);
        this._layoutItems = [];

        for (const [value, label] of this.layoutOptions()) {
            const item = new PopupMenu.PopupMenuItem(label);
            item.connect('activate', () =>
                this._settings.set_int(`${this._prefix}-layout`, value));
            item._layoutValue = value;
            this._layoutSubmenu.menu.addMenuItem(item);
            this._layoutItems.push(item);
        }

        if (this.layoutOptions().length > 1)
            this._layoutSubmenu.menu.addMenuItem(new PopupMenu.PopupSeparatorMenuItem());

        this._sizeItems = [];
        for (const size of SIZE_CHOICES) {
            const item = new PopupMenu.PopupMenuItem(_('%d px').format(size));
            item.connect('activate', () =>
                this._settings.set_int(`${this._prefix}-size`, size));
            item._sizeValue = size;
            this._layoutSubmenu.menu.addMenuItem(item);
            this._sizeItems.push(item);
        }

        this._menu.addMenuItem(this._layoutSubmenu);
    }

    _refreshLayoutMenu() {
        const hasLayout = this._settings.settings_schema.has_key(`${this._prefix}-layout`);
        const currentLayout = hasLayout ? this._settings.get_int(`${this._prefix}-layout`) : -1;
        for (const item of this._layoutItems)
            item.setOrnament(currentLayout === item._layoutValue ? 1 : 0);

        const currentSize = this._settings.settings_schema.has_key(`${this._prefix}-size`)
            ? this._settings.get_int(`${this._prefix}-size`) : -1;
        for (const item of this._sizeItems)
            item.setOrnament(currentSize === item._sizeValue ? 1 : 0);
    }


    _onDestroy() {
        this._endDrag();
        this._fadeTimeline.stop();
        this._settings.disconnectObject(this);
        this._interfaceSettings.disconnectObject(this);
        Main.layoutManager.disconnectObject(this);
        this._menu.destroy();
        releaseWidgetArea(this);
    }

    // --- Desktop Icons NG (DING) shared area ---

    // The widget's stage box (x, y are stage pixels).
    getStageBox() {
        return {x: this._x ?? this.x, y: this._y ?? this.y,
            width: this._width, height: this._height};
    }

    // A small breath around the widget, so an icon cell does not touch it.
    getReservedBox() {
        const box = this.getStageBox();
        if (!box.width || !box.height)
            return null;
        const pad = 6;
        return {
            x: Math.max(0, box.x - pad), y: Math.max(0, box.y - pad),
            width: box.width + pad * 2, height: box.height + pad * 2,
        };
    }

    // --- Hooks for subclasses ---

    // The backdrop actor: LiquidGlass, or anything with its setGeometry(),
    // setParams() and setPointer().
    createGlass() {
        return new LiquidGlass();
    }

    // Size settings, as suffixes after `<prefix>-`; a change re-runs readSize().
    sizeKeys() {
        return ['size'];
    }

    // [width, height] in stage pixels.
    readSize() {
        const size = this._settings.get_int(`${this._prefix}-size`);
        return [size, size];
    }

    // [x, y] when the widget has no saved position: top-right corner of the
    // primary monitor's work area.
    defaultPosition(area, width, _height, margin) {
        return [area.x + area.width - width - margin, area.y + margin];
    }

    // [value, label] pairs for the <prefix>-layout key, for the right-click
    // Layout submenu. Subclasses with layouts override this.
    layoutOptions() {
        return [];
    }

    // {tint, tintAlpha} for the glass in Glass style.
    glassTint(colors, tintAlpha) {
        return {tint: colors.glassTint, tintAlpha};
    }

    // {solid, solidColor, solidColorBottom?} for the glass backdrop.
    solidBackground(colors) {
        return {solid: colors.isSolid, solidColor: colors.solidBackground};
    }

    styleChanged(_colors) {}

    layoutContent(_width, _height) {}

    addMenuItems(_menu) {}
});
