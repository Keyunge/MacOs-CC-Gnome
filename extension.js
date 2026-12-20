// SPDX-License-Identifier: MIT
//
// ESM entry point. Everything is injected in enable() and torn down in
// disable(); the panel and the three top-bar glyphs own their own resources
// (proxies, GSettings, Gvc mixer, MPRIS subscription) so that no object
// outlives the extension.
//
// Besides the control centre button this file places the Wi-Fi, Bluetooth and
// battery glyphs, active Quick Settings indicators, a direct Spotlight
// launcher. Dropdown glyphs and state indicators are ordered here rather than
// inside the control centre.

import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import * as PanelMenu from 'resource:///org/gnome/shell/ui/panelMenu.js';
import {QuickMenuToggle, QuickToggle} from 'resource:///org/gnome/shell/ui/quickSettings.js';
import {Extension} from 'resource:///org/gnome/shell/extensions/extension.js';
import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import GObject from 'gi://GObject';
import St from 'gi://St';

import {
    BatteryStatusIndicator,
    BluetoothStatusIndicator,
    ControlCenterPanel,
    PANEL_GLYPH_INK,
    isAirplaneModeToggle,
    isCaffeineToggle,
    WifiStatusIndicator,
} from './controlCenterPanel.js';
import {DockWatcher} from './dockGlass.js';
import {setGlassSettings, offerToBlurMyShell, followBlurMyShell} from './glassSurface.js';
import {setIconsPath, setPanelIcon} from './icons.js';
import {isActorValid} from './lg/actors/lifecycle.js';
import {GlobalShortcut} from './shortcuts.js';
import {Spotlight} from './spotlight.js';
import {attachBlur, detachBlur} from './blur.js';
import {DesktopWidgets} from './desktopWidgets.js';
import {WindowButtons} from './windowButtons.js';
import {TrafficLightOverlay} from './trafficOverlay.js';

const LIQUID_GLASS_UUID = 'liquid-glass@thinkingcoding1231.gmail.com';
const LIQUID_GLASS_SCHEMA = `org.gnome.shell.extensions.${LIQUID_GLASS_UUID}`;

const SpotlightPanelButton = GObject.registerClass(
class SpotlightPanelButton extends PanelMenu.Button {
    _init({gettext, onActivate}) {
        super._init(0.0, gettext('Spotlight Search'));

        this._onActivate = onActivate;
        this._panelEnabled = true;
        // This is a direct action rather than a popup. Keep the input gesture
        // on the PanelMenu.Button itself; the panel's St.Bin wrapper is only
        // layout and does not participate in the native click path.
        this._clickGesture?.set_enabled(false);
        this._activationGesture = new Clutter.ClickGesture();
        this._activationGesture.set_recognize_on_press(true);
        this._activationGesture.connectObject('recognize',
            () => this._onActivate?.(), this);
        this.add_action(this._activationGesture);

        this.add_style_class_name('cc-panel-button');
        this.add_style_class_name('cc-spotlight-panel-button');
        this._panelIcon = new St.Icon({
            icon_name: 'system-search-symbolic',
            style_class: 'system-status-icon cc-panel-icon cc-spotlight-panel-icon',
            x_align: Clutter.ActorAlign.CENTER,
            y_align: Clutter.ActorAlign.CENTER,
        });
        this.add_child(this._panelIcon);
        this._syncPanelIconTone();
        this._panelStyleSignal = Main.panel.connect('style-changed',
            () => this._syncPanelIconTone());
    }

    setPanelEnabled(enabled) {
        this._panelEnabled = Boolean(enabled);
        if (this.container)
            this.container.visible = this._panelEnabled;
        else
            this.visible = this._panelEnabled;
    }

    _syncPanelIconTone() {
        if (!this._panelIcon)
            return;

        const darkText = Main.panel.has_style_class_name('kiwi-panel-dark-text');
        setPanelIcon(this._panelIcon, 'ext:spotlight-panel', darkText);
    }

    destroy() {
        if (this._panelStyleSignal) {
            Main.panel.disconnect(this._panelStyleSignal);
            this._panelStyleSignal = 0;
        }
        this._panelIcon = null;
        super.destroy();
    }

    vfunc_key_press_event(event) {
        const key = event.get_key_symbol();
        if (key === Clutter.KEY_Return || key === Clutter.KEY_KP_Enter ||
            key === Clutter.KEY_space) {
            this._onActivate?.();
            return Clutter.EVENT_STOP;
        }

        return Clutter.EVENT_PROPAGATE;
    }
});

const SiriPanelButton = GObject.registerClass(
class SiriPanelButton extends PanelMenu.Button {
    _init({gettext, onActivate}) {
        super._init(0.0, gettext('Siri'));

        this._onActivate = onActivate;
        this._panelEnabled = true;

        this.add_style_class_name('cc-panel-button');
        this.add_style_class_name('cc-siri-panel-button');

        // Siri is a placeholder for now: the button opens a menu that explains
        // the feature is still in development.
        this.menu.box.add_style_class_name('cc-siri-menu-box');
        // Tag it like the other panel menus so Liquid Glass / BMS treat it as
        // a menu surface even when BMS does not follow it.
        this.menu.box.add_style_class_name('cc-menu');
        if (!this.menu.box.has_style_class_name('popup-menu-content'))
            this.menu.box.add_style_class_name('popup-menu-content');
        if (!this.menu.box.has_style_class_name('quick-settings'))
            this.menu.box.add_style_class_name('quick-settings');
        // Conventional blur fallback so the popup keeps a glassy sheet even
        // when BMS does not follow it and Liquid Glass is unavailable.
        try { attachBlur(this.menu.box, {sigma: 18, radius: 24, force: true}); } catch (e) {}
        this.menu.box.add_child(new St.Label({
            text: 'Siri',
            style_class: 'cc-siri-menu-title',
        }));
        this.menu.box.add_child(new St.Label({
            text: 'This option is in development. Please bear with us.',
            style_class: 'cc-siri-menu-message',
        }));
        this._panelIcon = new St.Icon({
            icon_name: 'system-search-symbolic',
            style_class: 'system-status-icon cc-panel-icon cc-siri-panel-icon',
            x_align: Clutter.ActorAlign.CENTER,
            y_align: Clutter.ActorAlign.CENTER,
        });
        this.add_child(this._panelIcon);
        this._syncPanelIconTone();
        this._panelStyleSignal = Main.panel.connect('style-changed',
            () => this._syncPanelIconTone());
    }

    setPanelEnabled(enabled) {
        this._panelEnabled = Boolean(enabled);
        if (this.container)
            this.container.visible = this._panelEnabled;
        else
            this.visible = this._panelEnabled;
    }

    _syncPanelIconTone() {
        if (!this._panelIcon)
            return;

        const darkText = Main.panel.has_style_class_name('kiwi-panel-dark-text');
        setPanelIcon(this._panelIcon, 'ext:siri-panel', darkText);
    }

    destroy() {
        if (this._panelStyleSignal) {
            Main.panel.disconnect(this._panelStyleSignal);
            this._panelStyleSignal = 0;
        }
        this._panelIcon = null;
        super.destroy();
    }

});

const QuickTogglePanelIndicator = GObject.registerClass(
class QuickTogglePanelIndicator extends PanelMenu.Button {
    _init({gettext, item, onDestroyed}) {
        super._init(0.0, item.title ?? gettext('Quick Setting'));
        this._item = item;
        this._onDestroyed = onDestroyed;
        this._active = false;
        this._panelEnabled = true;
        this._clickGesture?.set_enabled(false);
        // This button performs a direct action instead of opening its unused
        // PanelMenu popup. Use a Clutter action for GNOME 50, where the native
        // PanelMenu ClickGesture runs before widget vfunc_event handlers.
        this._activationGesture = new Clutter.ClickGesture();
        this._activationGesture.set_recognize_on_press(true);
        this._activationGesture.connectObject('recognize',
            () => this._toggleSource(), this);
        this.add_action(this._activationGesture);
        this.add_style_class_name('cc-panel-button');
        this.add_style_class_name('cc-quick-toggle-panel-button');
        this._panelIcon = new St.Icon({
            style_class: 'system-status-icon cc-panel-icon',
            x_align: Clutter.ActorAlign.CENTER,
            y_align: Clutter.ActorAlign.CENTER,
        });
        this.add_child(this._panelIcon);
        this.setPanelActive(Boolean(item.checked && item.visible));
        this._syncPanelIcon();
        item.connectObject(
            'notify::checked', () => this.setPanelActive(Boolean(item.checked && item.visible)),
            'notify::visible', () => this.setPanelActive(Boolean(item.checked && item.visible)),
            'destroy', () => this._onDestroyed?.(),
            this);
        this._panelStyleSignal = Main.panel.connect('style-changed',
            () => this._syncPanelIcon());
    }

    _syncPanelIcon() {
        if (!this._panelIcon || !this._item)
            return;

        const darkText = Main.panel.has_style_class_name('kiwi-panel-dark-text');
        const nextTone = darkText ? 'cc-panel-icon-on-light' : 'cc-panel-icon-on-dark';
        const oldTone = darkText ? 'cc-panel-icon-on-dark' : 'cc-panel-icon-on-light';
        this._panelIcon.remove_style_class_name(oldTone);
        this._panelIcon.add_style_class_name(nextTone);

        // Siri is the only Quick Toggle mirrored into the panel. Its
        // bundled glyph has a matching dark variant for bright panel themes.
        setPanelIcon(this._panelIcon, 'ext:siri-panel', darkText);
        this._panelIcon.opacity = 255;
    }

    setPanelActive(active) {
        this._active = active;
        this._syncVisibility();
    }

    setPanelEnabled(enabled) {
        this._panelEnabled = enabled;
        this._syncVisibility();
    }

    _syncVisibility() {
        const visible = this._panelEnabled && this._active &&
            Boolean(this._item?.visible);
        if (this.container)
            this.container.visible = visible;
        else
            this.visible = visible;
    }

    _toggleSource() {
        if (this._item)
            this._item.emit('clicked', Clutter.BUTTON_PRIMARY);
    }

    destroy() {
        if (this._panelStyleSignal) {
            Main.panel.disconnect(this._panelStyleSignal);
            this._panelStyleSignal = 0;
        }
        this._item?.disconnectObject(this);
        this._item = null;
        this._panelIcon = null;
        super.destroy();
    }

    vfunc_key_press_event(event) {
        const key = event.get_key_symbol();
        if (key === Clutter.KEY_Return || key === Clutter.KEY_KP_Enter ||
            key === Clutter.KEY_space) {
            this._toggleSource();
            return Clutter.EVENT_STOP;
        }
        return Clutter.EVENT_PROPAGATE;
    }
});


export default class ControlCenterExtension extends Extension {
    #panel = null;
    #indicators = [];
    #clockHome = null;
    #clockVisibleInNormalSession = null;
    #clockVisibleBeforeLockHide = null;
    #clockHiddenForLockScreen = false;
    #clockDisplay = null;
    #clockObject = null;
    #clockSignalId = 0;
    #clockObjectDestroyId = 0;
    #clockDisplayDestroyId = 0;
    #clockTimer = 0;
    #clockOriginalText = null;
    #clockSettings = null;
    #clockSettingsSignalIds = [];
    #spotlight = null;
    #deferredStartupId = 0;
    #pendingSpotlightToggle = false;
    #pendingControlCenterToggle = false;
    #shortcutSettings = null;
    #shortcutSettingsSignalIds = [];
    #spotlightShortcut = null;
    #controlCenterShortcut = null;
    #panelItems = new Map();
    #quickSettingsGrid = null;
    #quickToggleGridSignalIds = [];
    #quickToggleIndicators = new Map();
    #quickToggleSequence = 0;
    #airplaneModeToggle = null;
    #panelSizingIdle = 0;
    #panelSettings = null;
    #compactPanel = false;
    #statusAreaBox = null;
    #statusAreaArrangeIdle = 0;
    #docks = null;
    #sessionModeConnected = false;
    #notificationCenter = null;
    #notificationSettingId = 0;
    #desktopWidgets = null;
    #windowButtons = null;
    #trafficOverlay = null;
    #globalMenuWatchIds = [];

    enable() {
        // GDM (login screen) is a separate session mode and is never touched.
        // On GNOME's native lock screen do not show the extension at all.
        // On Wack Sonoma lock screen (unlock-dialog) show it.
        if (Main.sessionMode?.isPrimary) {
            if (this.#isLockScreen()) {
                this.#connectSessionMode();
                this.#restoreNativeQuickSettings();
                return;
            }
            this.#enablePrimary();
            return;
        }
        if (this.#isLockScreen()) {
            this.#connectSessionMode();
            this.#restoreNativeQuickSettings();
            return;
        }
    }

    /** Builds the panel, glyphs, Spotlight and Quick Settings of the normal session. */
    #enablePrimary() {
        if (this.#panel)
            return;

        const gettext = this.gettext.bind(this);

        // Where the extension's own icons are, before anything asks for one.
        setIconsPath(this.path);

        // The look of the glass, set in the preferences. Read before any surface is
        // made; a missing schema (not compiled yet) just leaves the defaults.
        try {
            setGlassSettings(this.getSettings('org.gnome.shell.extensions.macos-control-center.glass'));
        } catch (e) {
            console.warn(`macos-control-center: the glass settings are not available: ${e.message}`);
        }

        // Traffic-light window buttons for other apps. This is independent of
        // the panel, so it runs before anything can fail below.
        try {
            this.#windowButtons = new WindowButtons(this.getSettings());
            this.#windowButtons.enable();
        } catch (e) {
            console.error(`macos-control-center: window buttons setup failed: ${e.message}`);
            this.#windowButtons = null;
        }

        this.#trafficOverlay = null;
        try {
            this.#trafficOverlay = new TrafficLightOverlay(this.getSettings());
            this.#trafficOverlay.enable();
        } catch (e) {
            console.warn(`macos-control-center: traffic overlay setup failed: ${e.message}`);
            this.#trafficOverlay = null;
        }

        try {
            this.#setupShortcuts();
        } catch (e) {
            console.warn(`macos-control-center: shortcuts setup failed: ${e.message}`);
        }

        try {
            this.#panel = new ControlCenterPanel(this);
        } catch (e) {
            console.error(`macos-control-center: panel setup failed: ${e.message}`);
            return;
        }
        this.#forgetOnDestroy(this.#panel, () => {
            this.#panel = null;
            this.#panelItems.delete('control-center');
        });


        // Match the reference order while keeping Bluetooth available:
        // battery, Bluetooth, Wi-Fi, Spotlight, Control Center.
        const params = {gettext, path: this.path, settings: this.getSettings()};
        const glyphs = [];

        let battery = null;
        try {
            battery = new BatteryStatusIndicator(params);
        } catch (e) {
            console.error(`macos-control-center: battery indicator setup failed: ${e.message}`);
        }
        if (battery)
            glyphs.push(['battery', battery]);

        let bluetooth = null;
        try {
            bluetooth = new BluetoothStatusIndicator(params);
        } catch (e) {
            console.error(`macos-control-center: bluetooth indicator setup failed: ${e.message}`);
        }
        if (bluetooth)
            glyphs.push(['bluetooth', bluetooth]);

        let wifi = null;
        try {
            wifi = new WifiStatusIndicator(params);
        } catch (e) {
            console.error(`macos-control-center: wifi indicator setup failed: ${e.message}`);
        }
        if (wifi)
            glyphs.push(['wifi', wifi]);

        let spotlightButton = null;
        try {
            spotlightButton = new SpotlightPanelButton({
                gettext,
                onActivate: () => this.#toggleSpotlight(),
            });
        } catch (e) {
            console.error(`macos-control-center: spotlight button setup failed: ${e.message}`);
        }
        if (spotlightButton)
            glyphs.push(['spotlight', spotlightButton]);

        let siriButton = null;
        try {
            siriButton = new SiriPanelButton({gettext});
        } catch (e) {
            console.error(`macos-control-center: siri button setup failed: ${e.message}`);
        }
        if (siriButton)
            glyphs.push(['siri', siriButton]);

        try {
            Main.panel.statusArea[this.uuid]?.destroy();
            Main.panel.addToStatusArea(this.uuid, this.#panel, 0, 'right');
        } catch (e) {
            console.error(`macos-control-center: panel addToStatusArea failed: ${e.message}`);
            this.#panel.destroy();
            this.#panel = null;
            return;
        }

        for (const [name, indicator] of glyphs) {
            // Roles are namespaced by the UUID, so the only realistic holder of
            // one of these names is a stale indicator of an earlier enable that
            // never got its disable().
            const role = `${this.uuid}-${name}`;
            try {
                Main.panel.statusArea[role]?.destroy();
                Main.panel.addToStatusArea(role, indicator, 0, 'right');
                this.#indicators.push(indicator);
                this.#forgetOnDestroy(indicator, () => {
                    const index = this.#indicators.indexOf(indicator);
                    if (index !== -1)
                        this.#indicators.splice(index, 1);
                    for (const [id, item] of this.#panelItems) {
                        if (item.button === indicator)
                            this.#panelItems.delete(id);
                    }
                });
            } catch (e) {
                console.error(`macos-control-center: indicator ${name} addToStatusArea failed: ${e.message}`);
                try { indicator.destroy(); } catch {}
            }
        }


        this.#panelItems = new Map([
            ['control-center', {button: this.#panel, icon: this.#panel._panelIcon,
                settingKey: 'show-panel-control-center'}],
            ['spotlight', {button: spotlightButton, icon: spotlightButton?._panelIcon,
                settingKey: 'show-panel-spotlight'}],
            ['siri', {button: siriButton, icon: siriButton?._panelIcon,
                settingKey: 'show-panel-siri'}],
            ['wifi', {button: glyphs.find(([name]) => name === 'wifi')?.[1],
                icon: glyphs.find(([name]) => name === 'wifi')?.[1]?._icon,
                settingKey: 'show-panel-wifi'}],
            ['bluetooth', {button: glyphs.find(([name]) => name === 'bluetooth')?.[1],
                icon: glyphs.find(([name]) => name === 'bluetooth')?.[1]?._icon,
                settingKey: 'show-panel-bluetooth'}],
            ['battery', {button: glyphs.find(([name]) => name === 'battery')?.[1],
                icon: glyphs.find(([name]) => name === 'battery')?.[1]?._icon,
                settingKey: 'show-panel-battery'}],
        ]);

        try {
            this.#setupQuickToggleIndicators(gettext);
        } catch (e) {
            console.error(`macos-control-center: quick toggle indicators setup failed: ${e.message}`);
        }

        // The Notification Center is optional: another extension may already
        // show the notifications, so the switch can turn the whole drawer off.
        try {
            this.#notificationSettingId = this.getSettings().connect(
                'changed::notifications-enabled', () => this.#syncNotificationCenter());
        } catch (e) {
            console.warn(`macos-control-center: notification setting unavailable: ${e.message}`);
        }

        try {
            this.#excludeBlurOnlyMenusFromLiquidGlass();
        } catch (e) {
            console.error(`macos-control-center: blur-only menus setup failed: ${e.message}`);
        }

        try {
            this.#integrateGlobalMenuPopups();
        } catch (e) {
            console.error(`macos-control-center: global menu integration failed: ${e.message}`);
        }

        try {
            this.#arrangeStatusArea();
        } catch (e) {
            console.error(`macos-control-center: status area arrangement failed: ${e.message}`);
        }

        try {
            this.#hideNativeQuickSettings();
        } catch (e) {
            console.error(`macos-control-center: hide native quick settings failed: ${e.message}`);
        }

        // The clock keeps GNOME's own actor, so its language and format come
        // from the shell's settings and stay correct without a reload.
        try {
            this.#setupClockFormat();
        } catch (e) {
            console.error(`macos-control-center: clock format setup failed: ${e.message}`);
        }

        try {
            this.#setupAdaptivePanelSizing();
        } catch (e) {
            console.error(`macos-control-center: adaptive panel sizing setup failed: ${e.message}`);
        }

        if (this.#pendingControlCenterToggle) {
            this.#pendingControlCenterToggle = false;
            try {
                if (this.#panel?.menu)
                    this.#panel.menu.toggle();
            } catch (e) {
                console.error(`macos-control-center: panel toggle failed: ${e.message}`);
            }
        }

        // Spotlight builds its search UI and starts provider discovery; dock
        // discovery also scans other extensions. Let the panel paint first.
        try {
            this.#scheduleDeferredStartup();
        } catch (e) {
            console.error(`macos-control-center: deferred startup setup failed: ${e.message}`);
        }

        // The Shell moves the clock back to the centre box on every session
        // mode change (lock, unlock, login screen), so the arrangement has to
        // be re-applied. #arrangeStatusArea() handles both the normal session
        // and the lock screen (without moving the lock clock).
        try {
            this.#connectSessionMode();
        } catch (e) {
            console.error(`macos-control-center: session mode connect failed: ${e.message}`);
        }
    }

    /**
     * One listener for the session mode. The Shell keeps an extension enabled
     * across modes it allows, so this restores the panel after unlock.
     */
    #connectSessionMode() {
        if (this.#sessionModeConnected)
            return;
        this.#sessionModeConnected = true;
        Main.sessionMode.connectObject('updated',
            () => {
                if (this.#isLockScreen()) {
                    this.#syncLockMode();
                    return;
                }
                this.#arrangeStatusArea();
                this.#hideNativeQuickSettings();
                this.#syncLockMode();
            },
            this);
    }

    /** @returns {boolean} whether the Shell is on the lock screen */
    #isLockScreen() {
        const mode = Main.sessionMode;
        if (!mode)
            return false;
        return mode.currentMode === 'unlock-dialog' || mode.isLocked === true;
    }

    /**
     * Wack Sonoma replaces the GNOME lock screen. The extension may show on
     * Wack, but not on GNOME's native lock screen.
     * @returns {boolean}
     */
    #isWackLockScreen() {
        if (!this.#isLockScreen())
            return false;
        try {
            const ext = Main.extensionManager?.lookup?.('wack-lockscreen-clock@rinzler69-wastaken.github.com');
            return ext?.state === 1 || ext?.state === 2;
        } catch {
            return false;
        }
    }

    /** Show or hide every own panel item, plus our panel and clock. */
    #setPanelVisible(visible) {
        const show = !!visible;
        for (const indicator of this.#indicators ?? []) {
            const a = indicator?.container;
            if (isActorValid(a))
                a.visible = show;
        }
        for (const {button} of this.#panelItems?.values?.() ?? []) {
            const a = button?.container;
            if (isActorValid(a))
                a.visible = show;
        }
        for (const {indicator} of this.#quickToggleIndicators?.values?.() ?? []) {
            const a = indicator?.container;
            if (isActorValid(a))
                a.visible = show;
        }
        if (isActorValid(this.#panel))
            this.#panel.visible = show;
        if (isActorValid(this.#panel?.container))
            this.#panel.container.visible = show;
        const clock = Main.panel?.statusArea?.dateMenu?.container;
        if (isActorValid(clock)) {
            if (show)
                clock.visible = true;
            else if (this.#clockVisibleInNormalSession !== null)
                clock.visible = false;
        }
    }

    /**
     * Entering and leaving the lock screen while the extension stays enabled.
     * The native Quick Settings button remains hidden on the lock screen; Wack
     * owns its clock visuals and receives no Liquid Glass layer from this add-on.
     */
    #syncLockMode() {
        if (this.#isLockScreen()) {
            // Do not show the extension on the lock screen (native or Wack).
            this.#restoreNativeQuickSettings();
            this.#setPanelVisible(false);
            return;
        }

        // Back in the normal session (or on Wack): show extension, hide native.
        this.#hideNativeQuickSettings();
        this.#setPanelVisible(true);

        // The Shell can start in unlock-dialog; the normal session then has no
        // panel yet, so build it now that the mode allows it.
        if (!this.#panel)
            this.#enablePrimary();
        else {
            // The Shell rebuilds parts of the panel during the lock transition.
            // Reparent the indicators after unlock instead of retaining stale
            // children from the lock-screen status area.
            this.#arrangeStatusArea();
            this.#scheduleAdaptivePanelSizing();
        }
    }

    disable() {
        Main.sessionMode.disconnectObject(this);
        this.#sessionModeConnected = false;

        if (this.#deferredStartupId) {
            GLib.source_remove(this.#deferredStartupId);
            this.#deferredStartupId = 0;
        }

        this.#docks?.stop();
        this.#docks = null;

        this.#windowButtons?.disable();
        this.#windowButtons = null;
        this.#trafficOverlay?.disable();
        this.#trafficOverlay = null;

        this.#spotlight?.destroy();
        this.#spotlight = null;

        this.#clearShortcuts();
        this.#clearQuickToggleIndicators();
        this.#clearAdaptivePanelSizing();
        // The compact class belongs to the Shell's own panel, so it must go
        // even when the settings object above is already gone.
        try { Main.panel.remove_style_class_name('macos-cc-panel'); } catch (e) {}
        this.#compactPanel = false;
        if (this.#notificationSettingId) {
            try { this.getSettings().disconnect(this.#notificationSettingId); } catch (e) {}
            this.#notificationSettingId = 0;
        }
        this.#disableNotificationCenter();
        try { this.#desktopWidgets?.disable(); } catch (e) { console.error(`macos-control-center: desktop widgets disable failed: ${e.message}`); }
        this.#desktopWidgets = null;

        this.#removeClockFormat();
        if (this.#isLockScreen())
            this.#restoreClockAfterDisable();
        else
            this.#restoreClock();
        this.#restoreNativeQuickSettings();

        // A copy: each indicator's destroy signal removes it from the list.
        for (const indicator of [...this.#indicators])
            indicator.destroy();
        this.#indicators = [];
        // PanelMenu.Button.destroy() destroys the button and its container,
        // which is what removes it from the status area.
        for (const [box, id] of this.#globalMenuWatchIds) {
            try { box.disconnect(id); } catch (e) {}
        }
        this.#globalMenuWatchIds = [];

        this.#panel?.destroy();
        this.#panel = null;


        // Last: every surface above has let go of the settings by now.
        setGlassSettings(null);
        setIconsPath(null);
    }

    #setupShortcuts() {
        try {
            this.#shortcutSettings = this.getSettings();
            this.#spotlightShortcut = new GlobalShortcut(
                this.#shortcutSettings.get_string('spotlight-shortcut'),
                () => this.#toggleSpotlight());
            this.#controlCenterShortcut = new GlobalShortcut(
                this.#shortcutSettings.get_string('control-center-shortcut'),
                () => this.#toggleControlCenter());

            this.#shortcutSettingsSignalIds = [
                this.#shortcutSettings.connect('changed::spotlight-shortcut', () =>
                    this.#spotlightShortcut?.setAccelerator(
                        this.#shortcutSettings.get_string('spotlight-shortcut'))),
                this.#shortcutSettings.connect('changed::control-center-shortcut', () =>
                    this.#controlCenterShortcut?.setAccelerator(
                        this.#shortcutSettings.get_string('control-center-shortcut'))),
            ];
        } catch (e) {
            console.warn(`macos-control-center: configurable shortcuts are unavailable: ${e.message}`);
            this.#clearShortcuts();
        }
    }

    #toggleSpotlight() {
        if (this.#spotlight) {
            this.#spotlight.toggle();
            return;
        }

        // A key press can race the deferred first-frame setup. Preserve it and
        // open Spotlight as soon as its lightweight idle initialization ends.
        this.#pendingSpotlightToggle = !this.#pendingSpotlightToggle;
    }

    #toggleControlCenter() {
        if (this.#panel?.menu) {
            if (this.#panel.menu.isOpen && this.#panel._activeSubpage) {
                this.#panel._closeSubpage(false);
                return;
            }
            this.#panel.menu.toggle();
            return;
        }
        this.#pendingControlCenterToggle = !this.#pendingControlCenterToggle;
    }

    /** Starts or stops the Notification Center, as the switch says. */
    #syncNotificationCenter() {
        let enabled = true;
        try {
            enabled = this.getSettings().get_boolean('notifications-enabled');
        } catch (e) {
            enabled = true;
        }

        if (enabled)
            this.#enableNotificationCenter();
        else
            this.#disableNotificationCenter();
    }

    async #enableNotificationCenter() {
        if (this.#notificationCenter)
            return;
        try {
            console.log('macos-control-center: enabling merged notification center');
            // Cache-busting import: a plain disable/enable must load the
            // file on disk, not the module GNOME cached at shell start.
            // Without this, fixes to notificationCenter.js never take
            // effect until logout, and the drawer stays broken.
            const uri = Gio.File.new_for_path(
                GLib.build_filenamev([this.path, 'notificationCenter.js'])).get_uri();
            const mod = await import(`${uri}?v=${Date.now()}`);
            this.#notificationCenter = mod.crea({path: this.path, settings: this.getSettings()});
            this.#notificationCenter.enable();
            console.log('macos-control-center: merged notification center enabled');
        } catch (e) {
            console.error(`macos-control-center: notification center setup failed: ${e.message}`);
            console.error(e?.stack ?? e);
            try { this.#notificationCenter?.disable(); } catch (_e) {}
            this.#notificationCenter = null;
        }
    }

    #disableNotificationCenter() {
        try {
            this.#notificationCenter?.disable();
        } catch (e) {
            console.error(`macos-control-center: notification center disable failed: ${e.message}`);
        }
        this.#notificationCenter = null;
    }

    #scheduleDeferredStartup() {
        if (this.#deferredStartupId)
            return;

        this.#deferredStartupId = GLib.idle_add(GLib.PRIORITY_LOW, () => {
            this.#deferredStartupId = 0;
            if (!this.#panel)
                return GLib.SOURCE_REMOVE;

            try {
                this.#spotlight = new Spotlight(this);
                if (this.#pendingSpotlightToggle) {
                    this.#pendingSpotlightToggle = false;
                    this.#spotlight.toggle();
                }
            } catch (e) {
                console.error(`macos-control-center: Spotlight failed to start: ${e.message}`);
                this.#spotlight = null;
                this.#pendingSpotlightToggle = false;
            }

            // Dock discovery is independent of the panel and can happen after
            // the first interaction without delaying menu or shortcut setup.
            try {
                this.#docks = new DockWatcher(this.path);
                this.#docks.start();
            } catch (e) {
                console.error(`macos-control-center: dock glass failed to start: ${e.message}`);
                this.#docks = null;
            }

            // Notification Center is part of this extension (single toggle).
            // It starts after the first frame so it never blocks panel paint,
            // and only when its switch is on.
            this.#syncNotificationCenter();

            // Desktop widgets (merged Liquid Glass Widgets). Own glass only:
            // never offered to macOS CC glass nor BMS. All off by default.
            try {
                if (!this.#desktopWidgets)
                    this.#desktopWidgets = new DesktopWidgets(this);
                this.#desktopWidgets.enable();
            } catch (e) {
                console.error(`macos-control-center: desktop widgets failed: ${e.message}`);
                this.#desktopWidgets = null;
            }

            return GLib.SOURCE_REMOVE;
        });
    }

    #clearShortcuts() {
        if (this.#shortcutSettings) {
            for (const id of this.#shortcutSettingsSignalIds)
                this.#shortcutSettings.disconnect(id);
        }
        this.#shortcutSettingsSignalIds = [];
        this.#spotlightShortcut?.destroy();
        this.#spotlightShortcut = null;
        this.#controlCenterShortcut?.destroy();
        this.#controlCenterShortcut = null;
        this.#shortcutSettings = null;
    }

    #setupAdaptivePanelSizing() {
        this.#panelSettings = this.getSettings();
        this.#panelSettings.connectObject('changed::panel-icon-spacing',
            () => this.#scheduleAdaptivePanelSizing(), this);
        this.#panelSettings.connectObject('changed::compact-macos-panel', () => {
            this.#syncCompactPanel();
            this.#scheduleAdaptivePanelSizing();
        }, this);
        for (const key of [
            'show-panel-control-center', 'show-panel-spotlight', 'show-panel-wifi',
            'show-panel-bluetooth', 'show-panel-battery', 'show-panel-battery-percentage',
            'show-panel-siri',
        ]) {
            this.#panelSettings.connectObject(`changed::${key}`,
                () => this.#scheduleAdaptivePanelSizing(), this);
        }
        Main.panel.connectObject('notify::height',
            () => this.#scheduleAdaptivePanelSizing(), this);
        Main.panel.connectObject('style-changed',
            () => this.#scheduleAdaptivePanelSizing(), this);
        Main.layoutManager.connectObject('monitors-changed',
            () => this.#scheduleAdaptivePanelSizing(), this);
        this.#watchStatusAreaBox();
        this.#syncCompactPanel();
        this.#scheduleAdaptivePanelSizing();
    }

    /** Adds or removes the 24px macOS panel class on the Shell's top bar. */
    #syncCompactPanel() {
        const compact = Boolean(this.#panelSettings?.get_boolean('compact-macos-panel'));
        this.#compactPanel = compact;
        if (!isActorValid(Main.panel))
            return;
        if (compact)
            Main.panel.add_style_class_name('macos-cc-panel');
        else
            Main.panel.remove_style_class_name('macos-cc-panel');
    }

    #watchStatusAreaBox(rightBox = Main.panel._rightBox ?? null) {
        if (!isActorValid(rightBox))
            rightBox = null;
        if (rightBox === this.#statusAreaBox)
            return;

        if (isActorValid(this.#statusAreaBox))
            this.#statusAreaBox.disconnectObject(this);
        this.#statusAreaBox = rightBox;
        this.#statusAreaBox?.connectObject('child-added',
            () => this.#scheduleStatusAreaArrangement(), this);
    }

    #scheduleStatusAreaArrangement() {
        if (this.#statusAreaArrangeIdle)
            return;

        this.#statusAreaArrangeIdle = GLib.idle_add(GLib.PRIORITY_DEFAULT_IDLE, () => {
            this.#statusAreaArrangeIdle = 0;
            if (this.#panel && isActorValid(Main.panel))
                this.#arrangeStatusArea();
            return GLib.SOURCE_REMOVE;
        });
    }

    #scheduleAdaptivePanelSizing() {
        if (this.#panelSizingIdle)
            return;

        this.#panelSizingIdle = GLib.idle_add(GLib.PRIORITY_DEFAULT_IDLE, () => {
            this.#panelSizingIdle = 0;
            if (this.#panel && isActorValid(Main.panel))
                this.#applyAdaptivePanelSizing();
            return GLib.SOURCE_REMOVE;
        });
    }

    #applyAdaptivePanelSizing() {
        // Compact mode uses fixed macOS proportions: a 24px bar, 14px marks and
        // 4px side padding. The normal mode keeps following the panel height and
        // the user's icon-size preference.
        const compact = this.#compactPanel;
        // Use GNOME's logical panel height, so the icons follow panel themes,
        // monitor scale factors and screen-size changes without per-device values.
        const panelHeight = compact ? 24 :
            (Main.panel.height || Main.panel.get_height() || 40);
        const scale = compact ? 1 : Math.max(0.75, Math.min(1.4, panelHeight / 32));
        const prefSpacing = this.#panelSettings.get_int('panel-icon-spacing');

        // Fixed mark height for the whole set: 14px in the compact bar, and
        // 19px * scale * 0.82 (~16px at scale 1) in the normal bar. The
        // per-glyph ink fraction below keeps different artworks (ring vs.
        // glyph) visually consistent with each other.
        const markHeight = compact ? 14 :
            Math.max(10, Math.round(19 * scale * 0.82));
        // Battery: the macOS 27 reference capsule, in its natural shape.
        // The bundled artwork (160x88 canvas, ink 138.5x64) has a visible
        // ratio of 2.16:1 including the terminal, so the box keeps that
        // ratio and the artwork is not stretched. The visible battery is a
        // little shorter than the common mark height (like the Wi-Fi glyph's
        // ink). When the percentage is shown, the label sits to the left of
        // the capsule (see BatteryStatusIndicator's row) and the button
        // gets extra width below.
        const batteryHeight = compact ?
            Math.max(8, Math.round(markHeight * 0.84)) :
            Math.max(8, Math.round(markHeight * 0.94));
        // A bit wider than the artwork ratio (2.16): easier to read in
        // the bar. The glyph is stretched to fill this box.
        const batteryWidth = Math.max(24,
            Math.round(batteryHeight * (compact ? 2.55 : 2.42)));
        // Drawn mark height as a fraction of the artwork canvas (measured from
        // the bundled SVGs). St.Icon fits the whole canvas into a square box,
        // so the box is sized to make the visible mark `markHeight` tall.
        const MARK_INK_HEIGHT = {
            'wifi': 0.77 * 61 / 74,
            'bluetooth': 0.7917,
            'control-center': 0.73,
            'spotlight': 0.792,
            'siri': 1.0,
        };
        // Extra size factor per mark. The control center glyph reads larger
        // than the rest at the same ink height, so it is drawn a little
        // smaller on purpose.
        const MARK_SIZE_ADJUST = {
            'control-center': 0.9,
        };
        // The preference is the gap between icons; PanelMenu.Button applies
        // padding on both sides, so divide it across the two adjacent buttons.
        const horizontalPadding = Math.max(1,
            Math.round(prefSpacing * scale / 2));
        const showBatteryPercent = this.#panelSettings.get_boolean('show-panel-battery-percentage');
        // Give extra horizontal room when the percentage label is shown next to the icon.
        const batteryPadding = compact ? horizontalPadding : Math.max(horizontalPadding,
            Math.min(showBatteryPercent ? 18 : 12,
                Math.round((showBatteryPercent ? 14 : 10) * scale)));
        for (const [id, {button, icon, settingKey}] of this.#panelItems) {
            if (!isActorValid(button) || !isActorValid(icon)) {
                this.#panelItems.delete(id);
                continue;
            }

            const enabled = settingKey
                ? this.#panelSettings.get_boolean(settingKey) : true;
            if (typeof button.setPanelEnabled === 'function')
                button.setPanelEnabled(enabled);
            else if (isActorValid(button.container))
                button.container.visible = enabled;
            else
                button.visible = enabled;

            const isPanelGlyph = id === 'battery' || id === 'wifi' || id === 'bluetooth';
            if (id === 'battery') {
                // The box is the ink's exact natural size (ratio 2.16:1), so
                // there is no stretch. The icon size rasterises the whole
                // canvas big enough that the ink stays sharp: the ink is
                // 138.5/160 of the canvas width and 64/88 of its height.
                const batteryIconSize = Math.max(20, Math.round(
                    Math.max(batteryWidth / 0.8656, batteryHeight / 0.7273)));
                button.setGlyphSize?.(batteryWidth, batteryHeight, batteryIconSize);
                // Extra room when the percentage label is shown next to the icon.
                const bMinWidth = showBatteryPercent
                    ? Math.round(batteryWidth + (compact ? 34 : 48 * scale))
                    : 0;
                const bStyle = compact
                    ? `-natural-hpadding: ${batteryPadding}px; -minimum-hpadding: ${batteryPadding}px; padding: 0; margin: 0;${bMinWidth ? ` min-width: ${bMinWidth}px;` : ''}`
                    : `-natural-hpadding: ${batteryPadding}px; -minimum-hpadding: ${batteryPadding}px; padding: 0; margin-left: 0px;${bMinWidth ? ` min-width: ${bMinWidth}px;` : ''}`;
                if (button.style !== bStyle)
                    button.set_style(bStyle);
                if (isActorValid(button.container) && button.container.style !== bStyle)
                    button.container.set_style(bStyle);
                continue;
            } else if (isPanelGlyph) {
                // Wi-Fi / Bluetooth: the mark is as tall as every other glyph
                // in the bar. Both artworks are wider or narrower than they are
                // tall, so the icon is rasterised at the size that makes the
                // drawn height match (see PANEL_GLYPH_INK).
                if (id === 'wifi') {
                    // The Wi-Fi mark is drawn a little bigger than the rest and
                    // a little wider than its own artwork. The glyph fills its
                    // box on both axes (stretch), so the box is the exact ink
                    // size: height from the preference, width from a wider
                    // ratio than the artwork's own (about 1.37).
                    const boxH = Math.max(8, Math.round(markHeight * 1.05));
                    const boxW = Math.max(8, Math.round(boxH * 1.45));
                    // The texture is a square holding the whole canvas; it must
                    // be big enough that the stretched mark stays sharp.
                    const inkW = 0.873;
                    const inkH = 0.77 * 61 / 74;
                    const iconSize = Math.max(10, Math.round(
                        Math.max(boxW / inkW, boxH / inkH)));
                    button.setGlyphSize?.(boxW, boxH, iconSize);
                } else {
                    // Bluetooth: same size as Wi-Fi. Its artwork is a thin
                    // rune (22x38 of a 48px canvas), so at the Wi-Fi height it
                    // reads much smaller. Like Wi-Fi it fills its box on both
                    // axes (stretch), and the box is a little wider and taller
                    // than the mark's own height so the glyph reads at the
                    // Wi-Fi size. The canvas needs a bigger icon box so the
                    // stretched mark stays big and sharp.
                    const base = Math.max(8, Math.round(markHeight * 1.10));
                    const boxH = Math.max(8,
                        Math.round(base * (compact ? 1.22 : 1.14)));
                    const boxW = Math.max(8, Math.round(boxH * 0.68));
                    const inkW = 0.4583;
                    const inkH = 0.7917;
                    const iconSize = Math.max(10, Math.round(
                        Math.max(boxW / inkW, boxH / inkH)));
                    button.setGlyphSize?.(boxW, boxH, iconSize);
                }
            } else {
                // St.Icon icons (control-center, spotlight, siri): set the
                // icon_size property directly so the artwork follows the
                // preference. In compact mode the bar is 24px tall, so the
                // mark is 14px and the icon box is scaled by the same ink
                // ratio used in normal mode.
                const inkHeight = MARK_INK_HEIGHT[id] ?? 0.6923;
                const adjust = MARK_SIZE_ADJUST[id] ?? 1;
                const glyphSize = Math.max(10, Math.round(markHeight / inkHeight * adjust));
                if (isActorValid(icon))
                    icon.icon_size = glyphSize;
            }
            // No extra leading margin: items are spaced like every other
            // item in the bar. Apply to the button AND its container, since
            // PanelMenu.Button wraps the button in a St.Bin whose padding is
            // what the panel actually measures.
            const style = compact
                ? `-natural-hpadding: ${horizontalPadding}px; -minimum-hpadding: ${horizontalPadding}px; padding-left: ${horizontalPadding}px; padding-right: ${horizontalPadding}px; padding-top: 0; padding-bottom: 0; margin: 0;`
                : `-natural-hpadding: ${horizontalPadding}px; -minimum-hpadding: ${horizontalPadding}px; padding-left: ${horizontalPadding}px; padding-right: ${horizontalPadding}px; margin-left: 0px;`;
            // Guard: set_style() re-parses CSS and relayouts every call. This
            // pass runs on many signals, so skip when nothing changed.
            if (button.style !== style)
                button.set_style(style);
            if (isActorValid(button.container) && button.container.style !== style)
                button.container.set_style(style);
        }
    }

    #clearAdaptivePanelSizing() {
        Main.panel.disconnectObject(this);
        Main.layoutManager.disconnectObject(this);
        this.#statusAreaBox?.disconnectObject(this);
        this.#statusAreaBox = null;
        this.#panelSettings?.disconnectObject(this);
        this.#panelSettings = null;
        if (this.#statusAreaArrangeIdle) {
            GLib.source_remove(this.#statusAreaArrangeIdle);
            this.#statusAreaArrangeIdle = 0;
        }
        if (this.#panelSizingIdle) {
            GLib.source_remove(this.#panelSizingIdle);
            this.#panelSizingIdle = 0;
        }
        this.#panelItems.clear();
    }

    #setupQuickToggleIndicators(gettext) {
        const grid = Main.panel.statusArea?.quickSettings?.menu?._grid ?? null;
        if (!grid)
            return;

        this.#quickSettingsGrid = grid;
        for (const item of grid.get_children())
            this.#addQuickToggleIndicator(item, gettext);

        // Pairs, as #clearQuickToggleIndicators() disconnects them on disable.
        this.#quickToggleGridSignalIds = [
            [grid, grid.connect('child-added', (_grid, item) =>
                this.#addQuickToggleIndicator(item, gettext))],
            [grid, grid.connect('child-removed', (_grid, item) => {
                this.#untrackAirplaneModeToggle(item);
                this.#removeQuickToggleIndicator(item);
                this.#scheduleStatusAreaArrangement();
                this.#scheduleAdaptivePanelSizing();
            })],
        ];
    }

    #addQuickToggleIndicator(item, gettext) {
        if (!(item instanceof QuickToggle) && !(item instanceof QuickMenuToggle))
            return;

        if (isAirplaneModeToggle(item)) {
            this.#trackAirplaneModeToggle(item);
            return;
        }

        // Caffeine panel icon is hidden by request.
        return;
    }

    #trackAirplaneModeToggle(item) {
        if (this.#airplaneModeToggle === item)
            return;

        this.#untrackAirplaneModeToggle();
        this.#airplaneModeToggle = item;
        item.connectObject(
            'notify::checked', () => this.#syncAirplaneModeIndicator(),
            'destroy', () => this.#untrackAirplaneModeToggle(item),
            this);
        this.#syncAirplaneModeIndicator();
    }

    #untrackAirplaneModeToggle(item = this.#airplaneModeToggle) {
        if (!item || item !== this.#airplaneModeToggle)
            return;

        item.disconnectObject(this);
        this.#airplaneModeToggle = null;
        this.#syncAirplaneModeIndicator();
    }

    #syncAirplaneModeIndicator() {
        // Without a tracked toggle the Wi-Fi indicator follows the Rfkill
        // service directly; do not reset the icon to the non-airplane state.
        if (!this.#airplaneModeToggle)
            return;
        const wifi = this.#panelItems.get('wifi')?.button;
        if (isActorValid(wifi))
            wifi.setAirplaneModeActive(Boolean(this.#airplaneModeToggle.checked));
    }

    #removeQuickToggleIndicator(item) {
        const record = this.#quickToggleIndicators.get(item);
        if (!record)
            return;

        this.#quickToggleIndicators.delete(item);
        this.#panelItems.delete(record.id);
        record.indicator.destroy();
        this.#arrangeStatusArea();
        this.#scheduleAdaptivePanelSizing();
    }

    #clearQuickToggleIndicators() {
        this.#untrackAirplaneModeToggle();
        for (const [grid, id] of this.#quickToggleGridSignalIds) {
            if (isActorValid(grid))
                grid.disconnect(id);
        }
        this.#quickToggleGridSignalIds = [];
        this.#quickSettingsGrid = null;

        // A copy: onDestroyed() deletes the entry from the map.
        for (const {indicator} of [...this.#quickToggleIndicators.values()])
            indicator.destroy();
        this.#quickToggleIndicators.clear();
        this.#quickToggleSequence = 0;
    }

    /**
     * Liquid Glass also discovers every panel dropdown. Keep our conventional
     * blurred status menus out of its list so those three popovers retain one
     * lightweight blur sheet instead of being layered with the glass renderer.
     */
    #excludeBlurOnlyMenusFromLiquidGlass() {
        try {
            const extensionPaths = [GLib.get_user_data_dir(), ...GLib.get_system_data_dirs()]
                .map(dataDir => GLib.build_filenamev([
                    dataDir, 'gnome-shell', 'extensions', LIQUID_GLASS_UUID,
                ]));
            let schema = null;

            for (const extensionPath of extensionPaths) {
                const schemaDir = GLib.build_filenamev([extensionPath, 'schemas']);
                if (!Gio.File.new_for_path(schemaDir).query_exists(null))
                    continue;

                const schemaSource = Gio.SettingsSchemaSource.new_from_directory(
                    schemaDir, Gio.SettingsSchemaSource.get_default(), false);
                schema = schemaSource.lookup(LIQUID_GLASS_SCHEMA, false);
                if (schema)
                    break;
            }

            if (!schema?.has_key('disabled-extra-menus'))
                return;

            const settings = new Gio.Settings({settings_schema: schema});
            const disabled = new Set(settings.get_strv('disabled-extra-menus'));
            // The main Control Center menu, its three glyph menus and its
            // direct Spotlight button are drawn by this extension's own
            // Liquid Glass renderer. Keep the external Liquid Glass extension
            // from layering a second sheet over them.
            const names = [
                this.uuid,
                `${this.uuid}-wifi`,
                `${this.uuid}-battery`,
                `${this.uuid}-bluetooth`,
                `${this.uuid}-spotlight`,
                `${this.uuid}-siri`,
            ];
            for (const name of names)
                disabled.add(name);

            settings.set_strv('disabled-extra-menus', [...disabled].sort());
        } catch (e) {
            console.warn(`macos-control-center: could not opt Wi-Fi and battery menus out of Liquid Glass: ${e.message}`);
        }
    }

    /** Keeps the Global Menu (Orbit) popups from getting a second Liquid Glass
     *  sheet and lets Blur my Shell blur them instead, so they are not black. */
    #integrateGlobalMenuPopups() {
        const scan = () => {
            try {
                const extensionPaths = [GLib.get_user_data_dir(), ...GLib.get_system_data_dirs()]
                    .map(dataDir => GLib.build_filenamev([
                        dataDir, 'gnome-shell', 'extensions', LIQUID_GLASS_UUID,
                    ]));
                let schema = null;
                for (const extensionPath of extensionPaths) {
                    const schemaDir = GLib.build_filenamev([extensionPath, 'schemas']);
                    if (!Gio.File.new_for_path(schemaDir).query_exists(null))
                        continue;
                    const schemaSource = Gio.SettingsSchemaSource.new_from_directory(
                        schemaDir, Gio.SettingsSchemaSource.get_default(), false);
                    schema = schemaSource.lookup(LIQUID_GLASS_SCHEMA, false);
                    if (schema)
                        break;
                }
                if (schema?.has_key('disabled-extra-menus')) {
                    const settings = new Gio.Settings({settings_schema: schema});
                    const disabled = new Set(settings.get_strv('disabled-extra-menus'));
                    let changed = false;
                    for (const [name, button] of Object.entries(Main.panel?.statusArea ?? {})) {
                        if (!name.startsWith('global-menu'))
                            continue;
                        if (!disabled.has(name)) {
                            disabled.add(name);
                            changed = true;
                        }
                        try {
                            const menu = button?.menu;
                            if (menu?.box && followBlurMyShell())
                                offerToBlurMyShell([menu.box]);
                        } catch (e) {}
                    }
                    if (changed)
                        settings.set_strv('disabled-extra-menus', [...disabled].sort());
                }
            } catch (e) {
                console.warn(`macos-control-center: could not integrate Global Menu popups: ${e.message}`);
            }
        };

        // Global Menu owns its own blur toggle; turn it on when this extension
        // follows Blur my Shell so its popups stop being opaque/black.
        try {
            if (followBlurMyShell()) {
                const gmSettings = new Gio.Settings({schema_id: 'org.gnome.shell.extensions.global-menu'});
                if (!gmSettings.get_boolean('blur-popups'))
                    gmSettings.set_boolean('blur-popups', true);
            }
        } catch (e) {}

        scan();
        GLib.idle_add(GLib.PRIORITY_DEFAULT_IDLE, () => { scan(); return GLib.SOURCE_REMOVE; });

        for (const box of [Main.panel?._leftBox, Main.panel?._centerBox, Main.panel?._rightBox]) {
            if (!isActorValid(box))
                continue;
            const id = box.connect('child-added', () =>
                GLib.idle_add(GLib.PRIORITY_DEFAULT_IDLE, () => { scan(); return GLib.SOURCE_REMOVE; }));
            this.#globalMenuWatchIds.push([box, id]);
        }
    }

    /**
     * Hide GNOME's native Quick Settings button while this extension owns the
     * panel. Also on the lock screen, where the extension's own bar and Control
     * Center take its place.
     */
    #hideNativeQuickSettings() {
        const quickSettings = Main.panel?.statusArea?.quickSettings;
        if (isActorValid(quickSettings?.container))
            quickSettings.container.hide();
        else if (isActorValid(quickSettings))
            quickSettings.visible = false;
    }

    /** Restore GNOME's native Quick Settings button on disable. */
    #restoreNativeQuickSettings() {
        const quickSettings = Main.panel?.statusArea?.quickSettings;
        if (isActorValid(quickSettings?.container))
            quickSettings.container.show();
        else if (isActorValid(quickSettings))
            quickSettings.visible = true;
    }

    /**
     * The status area lays its items out in insertion order, so the clock is
     * placed first and stays at the left of the bar, with the extension's own
     * indicators behind it and the system ones on the right.
     *
     * On the lock screen the clock is hidden with the rest of the session's
     * controls and the Shell's lock-screen layout is left alone; only the
     * extension's bar is laid out there.
     */
    #arrangeStatusArea() {
        const rightBox = Main.panel._rightBox;
        this.#watchStatusAreaBox(rightBox);
        if (!rightBox)
            return;

        const clock = isActorValid(Main.panel.statusArea.dateMenu?.container)
            ? Main.panel.statusArea.dateMenu.container : null;
        const [battery, bluetooth, wifi, spotlight, siri] = this.#indicators;
        // Clock at the far right of the bar: Control Center, then Siri, then
        // the clock.
        const group = [
            ...[battery, bluetooth, wifi, spotlight]
                .map((indicator) => indicator?.container),
            ...[...this.#quickToggleIndicators.values()]
                .map(({indicator}) => indicator.container),
            this.#panel?.container,
            siri?.container,
            clock,
        ].filter(actor => isActorValid(actor));

        if (this.#isLockScreen()) {
            this.#setPanelVisible(false);
            return;
        }

        if (!Main.sessionMode?.isPrimary)
            return;

        this.#restoreClockAfterLockScreen();

        if (this.#clockHome === null && isActorValid(clock) && isActorValid(clock.get_parent())) {
            // Where the clock came from, so disable() can hand it back.
            const home = clock.get_parent();
            this.#clockHome = [home, home.get_children().indexOf(clock)];
        }

        for (const actor of group) {
            if (!actor)
                continue;
            this.#placeStatusActor(rightBox, actor);
        }

    }

    #hideClockOnLockScreen() {
        const dateMenu = Main.panel.statusArea.dateMenu;
        const clock = dateMenu?.container;
        if (!isActorValid(clock))
            return;

        if (!this.#clockHiddenForLockScreen) {
            this.#clockVisibleBeforeLockHide = clock.visible;
            this.#clockVisibleInNormalSession = clock.visible;
        }
        dateMenu.menu?.close();
        clock.hide();
        this.#clockHiddenForLockScreen = true;
    }

    #restoreClockAfterLockScreen() {
        if (!this.#clockHiddenForLockScreen)
            return;

        const clock = Main.panel.statusArea.dateMenu?.container;
        if (isActorValid(clock) && this.#clockVisibleInNormalSession !== null)
            clock.visible = this.#clockVisibleInNormalSession;

        this.#clockVisibleBeforeLockHide = null;
        this.#clockHiddenForLockScreen = false;
    }

    #restoreClockAfterDisable() {
        if (!this.#clockHiddenForLockScreen)
            return;

        const clock = Main.panel.statusArea.dateMenu?.container;
        if (isActorValid(clock) && this.#clockVisibleBeforeLockHide !== null)
            clock.visible = this.#clockVisibleBeforeLockHide;

        this.#clockVisibleBeforeLockHide = null;
        this.#clockHiddenForLockScreen = false;
    }

    /**
     * The Shell destroys the status area from C on lock or session teardown
     * without calling disable(), so a stale button would still be referenced
     * here afterwards. Dropping it on its own destroy signal keeps disable()
     * and the layout pass away from already freed actors.
     *
     * @param {Clutter.Actor} actor
     * @param {() => void} forget
     */
    #forgetOnDestroy(actor, forget) {
        if (!actor?.connect)
            return;
        actor.connect('destroy', forget);
    }

    /** Reorder a panel item without detaching its menu or gesture actions. */
    #placeStatusActor(rightBox, actor) {
        if (!isActorValid(rightBox) || !isActorValid(actor))
            return;

        if (actor.get_parent() !== rightBox) {
            actor.get_parent()?.remove_child(actor);
            rightBox.add_child(actor);
            return;
        }

        const children = rightBox.get_children();
        const lastChild = children[children.length - 1];
        if (lastChild && lastChild !== actor)
            rightBox.set_child_above_sibling(actor, lastChild);
    }

    /**
     * Gives the clock back to the box it was in before the first arrange, so
     * switching the extension off leaves the bar exactly as GNOME built it.
     */
    #restoreClock() {
        const clock = Main.panel.statusArea.dateMenu?.container;
        const home = this.#clockHome;
        this.#clockHome = null;

        if (!clock || !home)
            return;

        if (!isActorValid(clock) || !isActorValid(home[0]))
            return;

        const [box, index] = home;
        if (clock.get_parent() === box)
            return;

        clock.get_parent()?.remove_child(clock);
        box.insert_child_at_index(clock, index);
    }

    /** Apply the selected language and time format to GNOME's existing panel clock. */
    #updateClockFormat() {
        if (!isActorValid(this.#clockDisplay))
            return;

        const now = new Date();
        const configuredLanguage = this.#clockSettings?.get_string('clock-language') ?? 'en';
        const supportedLanguages = ['en', 'es', 'zh-CN', 'ja', 'ko', 'hi', 'ru', 'pt'];
        const language = supportedLanguages.includes(configuredLanguage)
            ? configuredLanguage
            : 'en';
        const timeFormat = this.#clockSettings?.get_string('clock-time-format') ?? '12h';
        const formatPart = options => {
            const value = new Intl.DateTimeFormat(language, options).format(now);
            return value ? value[0].toLocaleUpperCase(language) + value.slice(1) : value;
        };
        const weekday = formatPart({weekday: 'short'});
        const month = formatPart({month: 'short'});
        const day = String(now.getDate());
        const minutes = String(now.getMinutes()).padStart(2, '0');
        const hours = timeFormat === '24h'
            ? String(now.getHours()).padStart(2, '0')
            : String(now.getHours() % 12 || 12);
        const period = timeFormat === '24h' ? '' : ` ${now.getHours() < 12 ? 'AM' : 'PM'}`;

        this.#clockDisplay.text = `${weekday} ${month} ${day} ${hours}:${minutes}${period}`;
    }

    /** Keep GNOME's native date menu and clock actor, changing only its label. */
    #setupClockFormat() {
        const dateMenu = Main.panel.statusArea.dateMenu;
        this.#clockDisplay = dateMenu?._clockDisplay ?? null;

        if (!isActorValid(this.#clockDisplay)) {
            console.warn('macos-control-center: could not find GNOME panel clock label');
            return;
        }

        this.#clockOriginalText = this.#clockDisplay.text;
        this.#clockSettings = this.getSettings();
        for (const key of ['clock-language', 'clock-time-format']) {
            const id = this.#clockSettings.connect(`changed::${key}`,
                () => this.#updateClockFormat());
            this.#clockSettingsSignalIds.push(id);
        }

        this.#clockObject = dateMenu?._clock ?? null;
        if (this.#clockObject?.connect) {
            this.#clockSignalId = this.#clockObject.connect('notify::clock',
                () => this.#updateClockFormat());
            // The Shell rebuilds the date menu across lock/unlock: drop the
            // references while the objects are still readable so later
            // teardown and the timer never touch a freed clock.
            try {
                if (GObject.signal_lookup('destroy', this.#clockObject.constructor.$gtype) !== 0) {
                    this.#clockObjectDestroyId = this.#clockObject.connect('destroy', () => {
                        this.#clockObject = null;
                        this.#clockDisplay = null;
                    });
                }
            } catch {
                // GnomeWallClock may not expose a 'destroy' GObject signal.
            }
            try {
                if (this.#clockDisplay?.connect &&
                    GObject.signal_lookup('destroy', this.#clockDisplay.constructor.$gtype) !== 0) {
                    this.#clockDisplayDestroyId = this.#clockDisplay.connect('destroy', () => {
                        this.#clockDisplay = null;
                    });
                }
            } catch {
                // Label may not expose a 'destroy' GObject signal.
            }
        }

        this.#updateClockFormat();
        this.#clockTimer = GLib.timeout_add_seconds(GLib.PRIORITY_DEFAULT, 30, () => {
            this.#updateClockFormat();
            return GLib.SOURCE_CONTINUE;
        });
    }

    /** Disconnect and let GNOME redraw its normal locale-based clock on disable. */
    #removeClockFormat() {
        if (this.#clockTimer) {
            GLib.Source.remove(this.#clockTimer);
            this.#clockTimer = 0;
        }

        if (this.#clockObject && this.#clockSignalId) {
            if (isActorValid(this.#clockObject))
                try { this.#clockObject.disconnect(this.#clockSignalId); } catch {}
            this.#clockSignalId = 0;
        }
        if (this.#clockObject && this.#clockObjectDestroyId) {
            if (isActorValid(this.#clockObject))
                try { this.#clockObject.disconnect(this.#clockObjectDestroyId); } catch {}
            this.#clockObjectDestroyId = 0;
        }
        if (this.#clockDisplay && this.#clockDisplayDestroyId) {
            if (isActorValid(this.#clockDisplay))
                try { this.#clockDisplay.disconnect(this.#clockDisplayDestroyId); } catch {}
            this.#clockDisplayDestroyId = 0;
        }

        if (this.#clockSettings) {
            for (const id of this.#clockSettingsSignalIds)
                this.#clockSettings.disconnect(id);
            this.#clockSettingsSignalIds = [];
        }

        if (isActorValid(this.#clockObject) && this.#clockObject.notify)
            this.#clockObject.notify('clock');
        else if (isActorValid(this.#clockDisplay) && this.#clockOriginalText !== null)
            this.#clockDisplay.text = this.#clockOriginalText;

        this.#clockDisplay = null;
        this.#clockObject = null;
        this.#clockOriginalText = null;
        this.#clockSettings = null;
    }

}
