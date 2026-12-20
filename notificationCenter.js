/* macOS Notification Center - implementation for macos-nc-gnome.
 *
 * This file is imported by extension.js with a cache-busting query, so a plain
 * `gnome-extensions disable/enable` reloads it: no logout needed while working
 * on the drawer. Everything that can change lives here; extension.js is only
 * the thin shell the shell caches.
 *
 * Only notifications are shown here. Desktop widgets belong to the
 * separate macos-W-gnome extension. Glass is provided by macOS CC
 * (MenuGlass) or BMS when present, unless the "Liquid Glass for
 * notifications" switch is off: then cards stay solid and follow the
 * system light/dark appearance (`mac-nc-solid-light` / `-dark`).
 */
import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Meta from 'gi://Meta';
import Pango from 'gi://Pango';
import St from 'gi://St';

import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import * as LocalGlass from './glassSurface.js';

function toggleStyleClass(actor, name, on) {
    if (!actor) return;
    try {
        if (on) actor.add_style_class_name(name);
        else actor.remove_style_class_name(name);
    } catch (e) {}
}

const NONE = Gio.DBusCallFlags.NONE;
const CC_UUID = 'macos-control-center@keyunge.dev';
const BMS_UUID = 'blur-my-shell@aunetx';
const BMS_BLUR_TARGET = 'bms-popup-blur-target';
const BMS_BLURRED = 'bms-popup-blurred';

/* Slide of the drawer content, right to left on open, left to right on close.
 * Kept short: the drawer must feel immediate. */
const SLIDE_IN_MS = 140;
const SLIDE_OUT_MS = 110;
const BANNER_HOLD_MS = 15000;

/* i18n strings dictionary */
const STRINGS = {
    es: {
        NOTIFICATIONS: 'NOTIFICACIONES',
        CLEAR_ALL: 'Borrar todo',
        NO_NOTIFICATIONS: 'Sin notificaciones pendientes',
        TODAY: 'HOY',
        NO_EVENTS: 'Sin eventos hoy',
        SCHEDULED: 'Evento programado',
        TASKS: 'Tareas',
        ALL_DONE: 'Todo al día hoy',
        NO_TASKS: 'Sin tareas pendientes',
        PERFORMANCE: 'Rendimiento',
        OPTIMAL: 'SISTEMA ÓPTIMO',
        CPU: 'CPU',
        MEMORY: 'MEMORIA',
        UPTIME: 'TIEMPO ACTIVO',
        FREE: 'Libre',
        NOW: 'Ahora',
        UPDATED: 'Actualizado',
        MUSIC: 'Música',
        NO_MEDIA: 'Sin reproducción',
        BATTERY: 'Batería',
        CHARGING: 'Cargando',
        WORLD_CLOCK: 'Reloj mundial',
        SAME_TIME: 'Misma hora',
        AHEAD: '+%dh',
        BEHIND: '-%dh',
        CLEAR_SKY: 'Despejado',
        FEW_CLOUDS: 'Poco nuboso',
        CLOUDY: 'Nublado',
        RAIN: 'Lluvia',
        SNOW: 'Nieve',
        THUNDERSTORM: 'Tormenta',
        FOG: 'Niebla',
        WEATHER: 'Clima',
        PANEL_10DAY: 'Previsión de 10 días',
        PANEL_NO_DATA: 'Sin datos de previsión',
        PANEL_SOON: 'Panel en camino',
        PANEL_OPEN_CALENDAR: 'Abrir Calendario',
        PANEL_CALENDAR: 'Calendario',
        PANEL_ALLDAY: 'Todo el día',
        PANEL_OPEN_TASKS: 'Abrir Recordatorios',
        PANEL_POWER_SETTINGS: 'Ajustes de energía',
        PANEL_LOAD: 'Carga media',
        PANEL_DISCHARGING: 'Descargando',
        PANEL_ON_POWER: 'Conectado a la red',
        PANEL_OPEN_CLOCKS: 'Abrir Relojes',
        PANEL_OPEN_MONITOR: 'Abrir Monitor',
        PANEL_PREVIOUS: 'Anterior',
        PANEL_NEXT: 'Siguiente',
        PANEL_PLAY: 'Reproducir',
        PANEL_PAUSE: 'Pausa',
        PANEL_SHUFFLE: 'Aleatorio',
        PANEL_REPEAT: 'Repetir',
        CAL_DAYS: ['L', 'M', 'X', 'J', 'V', 'S', 'D'],
    },
    en: {
        NOTIFICATIONS: 'NOTIFICATIONS',
        CLEAR_ALL: 'Clear All',
        NO_NOTIFICATIONS: 'No notifications',
        TODAY: 'TODAY',
        NO_EVENTS: 'No events today',
        SCHEDULED: 'Scheduled event',
        TASKS: 'Reminders',
        ALL_DONE: 'All clear today',
        NO_TASKS: 'No tasks scheduled',
        PERFORMANCE: 'Performance',
        OPTIMAL: 'SYSTEM OPTIMAL',
        CPU: 'CPU',
        MEMORY: 'MEMORY',
        UPTIME: 'UPTIME',
        FREE: 'Free',
        NOW: 'Now',
        UPDATED: 'Updated',
        MUSIC: 'Music',
        NO_MEDIA: 'Not playing',
        BATTERY: 'Battery',
        CHARGING: 'Charging',
        WORLD_CLOCK: 'World Clock',
        SAME_TIME: 'Same time',
        AHEAD: '+%dh',
        BEHIND: '-%dh',
        CLEAR_SKY: 'Clear Sky',
        FEW_CLOUDS: 'Partly Cloudy',
        CLOUDY: 'Cloudy',
        RAIN: 'Rain',
        SNOW: 'Snow',
        THUNDERSTORM: 'Thunderstorm',
        FOG: 'Fog',
        WEATHER: 'Weather',
        PANEL_10DAY: '10-Day Forecast',
        PANEL_NO_DATA: 'No forecast data',
        PANEL_SOON: 'Panel coming soon',
        PANEL_OPEN_CALENDAR: 'Open Calendar',
        PANEL_CALENDAR: 'Calendar',
        PANEL_ALLDAY: 'All day',
        PANEL_OPEN_TASKS: 'Open Reminders',
        PANEL_POWER_SETTINGS: 'Energy Settings',
        PANEL_LOAD: 'Load average',
        PANEL_DISCHARGING: 'On battery',
        PANEL_ON_POWER: 'On power',
        PANEL_OPEN_CLOCKS: 'Open Clocks',
        PANEL_OPEN_MONITOR: 'Open Monitor',
        PANEL_PREVIOUS: 'Previous',
        PANEL_NEXT: 'Next',
        PANEL_PLAY: 'Play',
        PANEL_PAUSE: 'Pause',
        PANEL_SHUFFLE: 'Shuffle',
        PANEL_REPEAT: 'Repeat',
        CAL_DAYS: ['M', 'T', 'W', 'T', 'F', 'S', 'S'],
    }
};

function getLocale() {
    // The Notification Center labels are always in English. The notification
    // cards and the banner show the system notifications as they arrive.
    return 'en';
}

function t(key, ...args) {
    const loc = getLocale();
    const dict = STRINGS[loc] || STRINGS.en;
    let str = dict[key] || STRINGS.en[key] || key;
    if (args.length > 0 && typeof str === 'string') {
        for (const arg of args) {
            str = str.replace(/%[ds]/, String(arg));
        }
    }
    return str;
}


let ICON_DIR = '';

/* External glass/blur providers (macOS CC glass, BMS) can clear backgrounds
 * of actors they manage. This exact string marks the background as
 * intentionally controlled. */
const GLASS_STYLE_GUARD = 'background-color: transparent !important;';

function symbol(name) {
    try {
        return Gio.icon_new_for_string(`${ICON_DIR}/${name}-symbolic.svg`);
    } catch (e) {
        return Gio.ThemedIcon.new_with_default_fallbacks('image-missing');
    }
}

function icon(name, cls = '', size = 16) {
    const props = {
        style_class: `mac-nc-icon ${cls}`,
        x_align: Clutter.ActorAlign.CENTER,
        y_align: Clutter.ActorAlign.CENTER,
        icon_size: size,
    };
    if (name.startsWith('nc:'))
        props.gicon = symbol(name.slice(3));
    else
        props.icon_name = name;
    return new St.Icon(props);
}

/* Geometry probe.
 *
 * When /tmp/macos-nc-debug exists the drawer dumps its real geometry to the
 * journal every time it opens: the size of every pod, the corner radius its CSS
 * actually resolves to, and whether a glass/blur provider will paint it (the
 * `mac-nc-glass-pod` class, plus the provider). That is the only honest way to check the corners
 * without a working screenshot of an open popup — the screenshot portal closes
 * the menu before capturing it.
 *
 *     touch /tmp/macos-nc-debug      # on
 *     rm /tmp/macos-nc-debug         # off
 */
const DEBUG_FLAG = '/tmp/macos-nc-debug';

function debugOn() {
    try {
        return GLib.file_test(DEBUG_FLAG, GLib.FileTest.EXISTS);
    } catch (e) {
        return false;
    }
}

function debug(msg) {
    if (debugOn())
        console.log(`macos-nc-dbg: ${msg}`);
}

function later(ms, fn) {
    return GLib.timeout_add(GLib.PRIORITY_DEFAULT, ms, () => {
        try {
            fn();
        } catch (e) {}
        return GLib.SOURCE_REMOVE;
    });
}

/* Public API used by extension.js: one instance, created on enable.
 * `h.path` is the folder the extension is loaded from (used to find icons/). */
export function crea(h) {
    return new MacOSNotificationCenter(h);
}

class MacOSNotificationCenter {
    constructor(h) {
        this._h = h;
        this._path = h.path;
        // Extension settings (passed from extension.js): the
        // `notifications-glass` switch lives there, next to the other
        // Notification Center switches in Preferences.
        this._settings = h?.settings ?? null;
        this._solidMode = false;
    }

    /* True when the user turned Liquid Glass off for notifications:
     * no MenuGlass, no BMS offer, cards keep a solid fill. */
    _useGlass() {
        try {
            if (this._settings?.settings_schema?.has_key?.('notifications-glass'))
                return this._settings.get_boolean('notifications-glass');
        } catch (e) {}
        return false;
    }

    /* Light or dark for the solid cards, from the system appearance. */
    _systemIsDark() {
        try {
            const v = this._ifaceSettings?.get_string?.('color-scheme');
            if (v === 'prefer-dark') return true;
            if (v === 'prefer-light') return false;
        } catch (e) {}
        try {
            return global.get_settings?.('org.gnome.desktop.interface')?.get_string?.('color-scheme') === 'prefer-dark';
        } catch (e) {}
        return false;
    }

    /* Put the given class set's solid/light-or-dark classes on `actor` and
     * the root, so CSS paints the cards solid. In glass mode both go away. */
    _applySolidClasses() {
        const solid = !this._useGlass();
        const dark = this._systemIsDark();
        this._solidMode = solid;
        const set = (actor) => {
            try {
                toggleStyleClass(actor, 'mac-nc-solid', solid);
                toggleStyleClass(actor, 'mac-nc-solid-light', solid && !dark);
                toggleStyleClass(actor, 'mac-nc-solid-dark', solid && dark);
            } catch (e) {}
        };
        set(this._root);
        set(this._banner?.card);
        // In solid mode the backdrop sample must not fight the system
        // colour: dark text goes with the light fill, light text with dark.
        if (solid) {
            try { toggleStyleClass(this._banner?.card, 'mac-nc-dark-text', !dark); } catch (e) {}
            // Cards already built keep the glass pass's inline transparent
            // guard and glass classes; both beat the stylesheet fill, so
            // strip them on every card now (and in _syncGlassPodStyles).
            for (const card of this._collectGlassPods?.() ?? []) {
                try {
                    toggleStyleClass(card, 'mac-nc-solid', true);
                    toggleStyleClass(card, 'mac-nc-solid-dark', dark);
                    toggleStyleClass(card, 'mac-nc-solid-light', !dark);
                    card.remove_style_class_name('mac-nc-glass-on');
                    card.remove_style_class_name('mac-nc-glass-pod');
                    card.remove_style_class_name(BMS_BLURRED);
                    card.remove_style_class_name(BMS_BLUR_TARGET);
                    const st = card.get_style?.();
                    if (st && st.includes(GLASS_STYLE_GUARD))
                        card.set_style(null);
                } catch (e) {}
            }
            try {
                this._root?.remove_style_class_name('mac-nc-glass-active');
                this._root?.remove_style_class_name('mac-nc-blurred-elsewhere');
            } catch (e) {}
        }
    }

    /* Re-apply glass on/off for everything already built. Called when the
     * switch changes, or when the system appearance changes while solid. */
    _refreshGlassMode() {
        try {
            this._applySolidClasses();
            if (this._useGlass()) {
                this._mountCcGlass();
            } else {
                this._unmountCcGlass();
            }
            this._updateLiquidGlass();
            // A live banner: rebuild its glass state now, not next time.
            try { this._setupBannerGlass?.(this._banner); } catch (e) {}
            try { this._setBannerGlassOn?.(this._banner, this._useGlass() && this._isGlassProviderActive()); } catch (e) {}
        } catch (e) {}
    }

    enable() {
        const mergedIcons = `${this._path}/nc-icons`;
        ICON_DIR = GLib.file_test(mergedIcons, GLib.FileTest.IS_DIR) ? mergedIcons : `${this._path}/icons`;
        this._dateMenu = Main.panel.statusArea.dateMenu;
        this._ids = [];
        this._subs = [];
        this._removed = [];
        this._notifTrayConns = [];
        this._notifSrcConns = [];
        this._pollId = 0;
        this._toneTimerId = 0;
        this._toneSeq = 0;
        this._toneTries = 0;
        this._darkText = false;
        // Brightness of the backdrop behind the drawer, read once the drawer
        // is out of the way (after a close). The next open uses it at once, so
        // the text is never recoloured while the user is reading it.
        this._toneCache = null;
        this._toneSeen = false;
        this._bannerDarkText = false;
        this._bannerToneSeq = 0;
        this._dead = false;
        this._drawerW = 380;
        this._startupRefreshPending = true;
        this._banner = null;             // active macOS-style banner entry
        this._bannerSeen = new Set();    // notifications already bannered

        try {
            this._ifaceSettings = new Gio.Settings({schema_id: 'org.gnome.desktop.interface'});
        } catch (e) {
            this._ifaceSettings = null;
        }

        // Solid-or-glass for notifications. Both settings are watched for
        // the life of the drawer; disconnectObject drops them in disable().
        // _applySolidClasses() runs again once _root exists (after _buildUI).
        this._applySolidClasses();
        try {
            this._settings?.connectObject?.('changed::notifications-glass',
                () => this._refreshGlassMode(), this);
        } catch (e) {}
        try {
            this._ifaceSettings?.connectObject?.('changed::color-scheme',
                () => { if (this._solidMode) this._refreshGlassMode(); }, this);
        } catch (e) {}

        this._applyTransparentContainer(true);
        const uiStartedAt = debugOn() ? GLib.get_monotonic_time() : 0;
        this._buildUI();
        this._applySolidClasses();
        if (uiStartedAt)
            debug(`startup build UI: ${((GLib.get_monotonic_time() - uiStartedAt) / 1000).toFixed(2)}ms`);

        this._removed = [];
        if (this._dateMenu?.menu?.box) {
            const box = this._dateMenu.menu.box;
            const kids = box.get_children();
            kids.forEach((child, i) => {
                if (child === this._root)
                    return;
                let cname = '';
                try { cname = (child.get_name && child.get_name()) || child.name || ''; } catch (e) {}
                let cctor = '';
                try { cctor = (child.constructor && child.constructor.name) || ''; } catch (e) {}
                if (cname === 'liquid-glass-toggle-host' || cctor === 'LayoutOpaqueActor')
                    return;
                this._removed.push([child, i]);
                try { box.remove_child(child); } catch (e) {}
            });
            if (this._root.get_parent() !== box)
                box.add_child(this._root);
        }

        try {
            if (this._dateMenu?.menu?._boxPointer) {
                this._dateMenu.menu._boxPointer.setSourceAlignment(0.92);
            }
        } catch (e) {}

        if (this._dateMenu?.menu) {
            this._ids.push([this._dateMenu.menu, this._dateMenu.menu.connect('open-state-changed', (_m, open) => {
                if (open) {
                    this._applyTransparentContainer(true);
                    this._applyResponsiveScale();
                    if (this._dateMenu?.menu?._boxPointer?._border) {
                        this._dateMenu.menu._boxPointer._border.visible = false;
                    }
                    // Show the drawer at once. The PopupMenu/BoxPointer does
                    // its own opening animation. Do not ease _root opacity:
                    // on the first open the ease could stay at 0 and the
                    // whole drawer stayed hidden.
                    try {
                        if (this._root) {
                            this._root.remove_all_transitions();
                            this._root.set_translation(0, 0, 0);
                            this._root.set_scale(1, 1);
                            this._root.opacity = 255;
                            this._root.show();
                            this._root.reactive = true;
                        }
                    } catch (e) {}
                    // Build the cards first: the rebuild is synchronous work
                    // and would stall the first frames of the slide. A card
                    // error must never stop the drawer from opening.
                    try {
                        this._refreshNotifications(true);
                        this._resetScrollTop();
                    } catch (e) {}
                    this._slideIn();
                    // Pick the text colour from what is behind the drawer.
                    this._startTextTone();
                    later(SLIDE_IN_MS + 120, () => {
                        try {
                            if (this._dateMenu?.menu?.isOpen)
                                this._checkTextTone();
                        } catch (e) {}
                    });
                    // Safety net: the drawer is always left in place, even if
                    // the animation was interrupted.
                    later(SLIDE_IN_MS + 120, () => {
                        try {
                            if (!this._dateMenu?.menu?.isOpen)
                                return;
                            this._stopSlide();
                            this._root?.set_translation(0, 0, 0);
                            this._root?.set_scale(1, 1);
                            if (this._root)
                                this._root.opacity = 255;
                        } catch (e) {}
                    });
                    this._diag('open-now');
                    // The glass is already updated by _refreshNotifications and
                    // again when the slide ends: no extra passes here.
                    later(350, () => {
                        try {
                            if (this._dateMenu?.menu?.isOpen) {
                                this._resetScrollTop();
                                this._diag('open+350ms');
                            }
                        } catch (e) {}
                    });
                } else {
                    try {
                        if (this._root) {
                            this._root.reactive = false;
                            this._root.remove_all_transitions();
                            this._root.set_translation(0, 0, 0);
                            this._root.set_scale(1, 1);
                            this._root.opacity = 255; // never leave it at 0
                        }
                    } catch (e) {}
                    this._slideOut();
                    this._stopTextTone();
                    // The drawer is about to be gone: its area then shows the
                    // real backdrop, which is what the next open needs.
                    this._sampleBehindDrawer();
                }
            })]);
        }

        if (Main.layoutManager) {
            this._ids.push([Main.layoutManager, Main.layoutManager.connect('monitors-changed', () => {
                this._applyResponsiveScale();
                try { this._endBanner(this._banner); } catch (e) {}
            })]);
        }

        this._subs = [];

        this._refresh();
        this._updateLiquidGlass();

        GLib.timeout_add(GLib.PRIORITY_DEFAULT, 1500, () => {
            try { this._sampleBehindDrawer(); } catch (e) {}
            return GLib.SOURCE_REMOVE;
        });
    }

    disable() {
        try { this._endBanner(this._banner, true); } catch (e) {}
        try { this._slideReset(); } catch (e) {}
        try { this._unmountCcGlass(); } catch (e) {}
        try { this._settings?.disconnectObject?.(this); } catch (e) {}
        // Anything already in flight must not touch a destroyed actor
        // after this point.
        this._dead = true;
        this._stopPolling();
        this._stopTextTone();


        for (const id of this._subs ?? []) {
            try {
                Gio.DBus.session.signal_unsubscribe(id);
            } catch (e) {}
        }
        this._subs = [];

        for (const [obj, id] of this._ids ?? []) {
            try {
                obj.disconnect(id);
            } catch (e) {}
        }
        this._ids = [];

        if (this._notifTrayConns) {
            const mt = Main.messageTray;
            for (const id of this._notifTrayConns) {
                try {
                    if (mt) mt.disconnect(id);
                } catch (e) {}
            }
            this._notifTrayConns = [];
        }
        this._notifTrayBound = false;

        for (const [src, ...conns] of this._notifSrcConns ?? []) {
            for (const cid of conns) {
                try {
                    if (src && cid) src.disconnect(cid);
                } catch (e) {}
            }
        }
        this._notifSrcConns = [];
        if (this._watchedSources) this._watchedSources.clear();

        this._applyTransparentContainer(false);

        if (this._root) {
            try {
                const parent = this._root.get_parent();
                if (parent) parent.remove_child(this._root);
                this._root.destroy();
            } catch (e) {}
            this._root = null;
        }

        for (const [child, i] of this._removed ?? []) {
            try {
                this._dateMenu?.menu?.box?.insert_child_at_index(child, i);
            } catch (e) {}
        }
        this._removed = [];

        this._dateMenu = null;
    }

    /* Automatic readable text for the drawer: light text over a dark backdrop,
     * dark text over a light one. The colour is read from the screen beside the
     * drawer, so no theme setting has to be changed by hand. */
    _startTextTone() {
        this._stopTextTone();

        // Known backdrop: set the text colour now, while the drawer is still
        // sliding in. The user never sees the colour change.
        if (this._toneCache !== null) {
            this._applyTextTone(this._toneCache, 'cached');
            return;
        }

        // First open of the session: read the screen beside the drawer, with a
        // few quick tries. This runs during the opening slide too.
        this._toneTries = 0;
        this._toneTimerId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 80, () => {
            if (this._dead || !this._dateMenu?.menu?.isOpen) {
                this._toneTimerId = 0;
                return GLib.SOURCE_REMOVE;
            }
            this._checkTextTone();
            if (++this._toneTries >= 12) {
                this._toneTimerId = 0;
                return GLib.SOURCE_REMOVE;
            }
            return GLib.SOURCE_CONTINUE;
        });
    }

    /* Reads the backdrop where the drawer sits, once the drawer is gone. A
     * screen read of that area then shows the window behind it, not our own
     * panel, which is what the ring beside the drawer can never tell. */
    _sampleBehindDrawer() {
        later(SLIDE_OUT_MS + 240, async () => {
            if (this._dead || !this._root || this._dateMenu?.menu?.isOpen)
                return;

            const seq = ++this._toneSeq;
            let rect = null;
            try {
                rect = LocalGlass.screenRect(this._root);
            } catch (e) {}
            if (!rect || !rect.every(Number.isFinite) || rect[2] < 1 || rect[3] < 1) {
                // The drawer is gone, so its actor no longer has a screen
                // rect. Fall back to the last known rect, or to the area the
                // drawer occupied on the primary monitor.
                if (this._toneCacheRect && this._toneCacheRect.every(Number.isFinite))
                    rect = this._toneCacheRect;
                else {
                    try {
                        const mon = Main.layoutManager?.primaryMonitor;
                        const w = this._drawerW || 380;
                        if (mon)
                            rect = [mon.x + mon.width - w - 16, mon.y + 90, w, Math.max(200, mon.height - 180)];
                    } catch (e) {}
                }
            }
            if (!rect || !rect.every(Number.isFinite) || rect[2] < 1 || rect[3] < 1)
                return;

            this._toneCacheRect = rect;
            let sample = null;
            try {
                sample = await LocalGlass.sampleAreaLuminance(rect);
            } catch (e) {}
            if (seq !== this._toneSeq || this._dead)
                return;
            if (sample !== null && sample !== undefined) {
                this._toneCache = Math.max(0, Math.min(1, sample));
                this._toneSeen = true;
                // The cached tone only sets the class on the next open;
                // the banner under this backdrop must follow it now.
                this._bannerDarkText = this._toneCache > 0.18;
                try { toggleStyleClass(this._banner?.card, 'mac-nc-dark-text', this._bannerDarkText); } catch (e) {}
            }
            debug(`tone: backdrop behind drawer = ${this._toneCache}`);
        });
    }

    _stopTextTone() {
        if (this._toneTimerId) {
            try { GLib.source_remove(this._toneTimerId); } catch (e) {}
            this._toneTimerId = 0;
        }
        // A sample still in flight must not paint a later state.
        this._toneSeq++;
        this._toneTries = 0;
    }

    async _checkTextTone() {
        const root = this._root;
        if (!root || this._dead)
            return;

        const seq = ++this._toneSeq;
        // Wait for the drawer to have a real on-screen rect before sampling;
        // during the slide-in it can report null coordinates.
        let rect = null;
        for (let i = 0; i < 12; i++) {
            if (seq !== this._toneSeq || this._dead || !this._root)
                return;
            try { rect = LocalGlass.screenRect(root); } catch (e) { rect = null; }
            if (rect && rect.every(Number.isFinite) && rect[2] >= 1 && rect[3] >= 1)
                break;
            await new Promise(res => {
                const id = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 50, () => { res(); return GLib.SOURCE_REMOVE; });
                void id;
            });
        }
        if (seq !== this._toneSeq || this._dead || !this._root || !rect ||
            !rect.every(Number.isFinite) || rect[2] < 1 || rect[3] < 1)
            return;

        let luminance = null;
        try {
            const sample = await LocalGlass.sampleScreenLuminance(rect);
            if (sample !== null && sample !== undefined)
                luminance = sample;
        } catch (e) {}

        if (luminance === null || luminance === undefined ||
            seq !== this._toneSeq || this._dead || !this._root)
            return;

        // Ring reading worked: keep it for the rest of the session.
        this._toneCache = Math.max(0, Math.min(1, luminance));
        this._toneSeen = true;
        this._applyTextTone(this._toneCache, 'ring');
    }

    /* Sets the text colour from a backdrop brightness in 0..1. The class sits
     * on the sidebar, so cards built later follow it with no other pass. */
    _applyTextTone(brightness, source = '') {
        if (!this._root)
            return;
        // Solid cards follow the system appearance, not the backdrop.
        if (this._solidMode || !this._useGlass()) {
            this._applySolidClasses();
            return;
        }

        // Hysteresis: the variant in use must lose by a margin before the
        // colour flips, so a backdrop near the threshold cannot strobe.
        const darkText = this._darkText ? brightness > 0.16 : brightness > 0.28;
        console.log(`macos-nc-tone: brightness=${brightness.toFixed(3)} source=${source} darkText=${darkText}`);
        debug(`tone: brightness=${brightness.toFixed(3)} source=${source} darkText=${darkText}`);
        if (darkText === this._darkText)
            return;

        this._darkText = darkText;
        this._bannerDarkText = darkText;
        try {
            toggleStyleClass(this._root, 'mac-nc-dark-text', darkText);
        } catch (e) {}
        try {
            toggleStyleClass(this._banner?.card, 'mac-nc-dark-text', darkText);
        } catch (e) {}
    }

    /* Banner cards sit outside the drawer, under the top panel. Their
     * backdrop reads from the last drawer tone, and from a ring sample of
     * the banner's own rect when no drawer tone is known yet. */
    async _applyBannerTextTone(card) {
        try {
            if (!card)
                return;
            if (!this._useGlass() || this._solidMode) {
                const dark = this._systemIsDark();
                try {
                    toggleStyleClass(card, 'mac-nc-solid', true);
                    toggleStyleClass(card, 'mac-nc-solid-dark', dark);
                    toggleStyleClass(card, 'mac-nc-solid-light', !dark);
                    toggleStyleClass(card, 'mac-nc-dark-text', !dark);
                } catch (e) {}
                return;
            }
            // A known drawer tone wins at once for the first card.
            if (this._toneSeen && this._toneCache !== null) {
                toggleStyleClass(card, 'mac-nc-dark-text', this._bannerDarkText);
                return;
            }
            // No known backdrop yet: read the ring beside the banner.
            // This must run even when the card has no dark-text class and
            // _bannerDarkText is false (its first state): the old early
            // return on that match skipped the measurement forever. A
            // separate sequence: banner and drawer samples must not
            // cancel each other.
            const seq = ++this._bannerToneSeq;
            // The card needs a frame to get its real screen rect; calling
            // before it is allocated can sample at the wrong place.
            await new Promise(res => {
                let done = false;
                const finish = () => { if (!done) { done = true; res(); } };
                const id = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 60, () => { finish(); return GLib.SOURCE_REMOVE; });
                void id;
                try {
                    global.stage?.connectObject?.('after-redraw', () => {
                        try { GLib.source_remove(id); } catch (e) {}
                        finish();
                    });
                } catch (e) { finish(); }
            });
            if (this._dead || seq !== this._bannerToneSeq)
                return;
            const sample = await LocalGlass.sampleScreenLuminance(LocalGlass.screenRect(card));
            if (seq !== this._bannerToneSeq ||
                this._dead || sample === null || sample === undefined)
                return;
            this._bannerDarkText = sample > 0.18;
            this._toneCache = Math.max(0, Math.min(1, sample));
            this._toneSeen = true;
            if (card.has_style_class_name?.('mac-nc-dark-text') !== this._bannerDarkText)
                toggleStyleClass(card, 'mac-nc-dark-text', this._bannerDarkText);
        } catch (e) {}
    }

    /* False as soon as disable() runs (or before the drawer is built): every
     * asynchronous callback checks this before touching an actor. */
    _isAlive() {
        return !this._dead && !!this._root;
    }

    _applyTransparentContainer(enable) {
        const menu = this._dateMenu?.menu;
        if (!menu) return;
        const cls = 'mac-nc-datemenu';
        const transparentStyle = 'background: transparent !important; background-color: transparent !important; border: none !important; border-image: none !important; background-image: none !important; box-shadow: none !important; margin: 0 !important; padding: 0 !important;';

        for (const actor of [menu.actor, menu.box, menu._boxPointer, menu._boxPointer?.bin]) {
            if (!actor) continue;
            if (enable) {
                actor.add_style_class_name(cls);
                try { actor.set_style(transparentStyle); } catch (e) {}
            } else {
                actor.remove_style_class_name(cls);
                try { actor.set_style(null); } catch (e) {}
            }
        }

        if (menu.box) {
            if (enable) {
                menu.box.remove_style_class_name('popup-menu-content');
                menu.box.remove_style_class_name('datemenu-popover');
            } else {
                menu.box.add_style_class_name('popup-menu-content');
                menu.box.add_style_class_name('datemenu-popover');
            }
        }

        if (menu._boxPointer) {
            if (enable) {
                menu._boxPointer.remove_style_class_name('popup-menu-boxpointer');
                menu._boxPointer.remove_style_class_name('popup-menu');
                menu._boxPointer.remove_style_class_name('panel-menu');
                if (menu._boxPointer._border) {
                    menu._boxPointer._border.visible = false;
                }
            } else {
                menu._boxPointer.add_style_class_name('popup-menu-boxpointer');
                menu._boxPointer.add_style_class_name('popup-menu');
                menu._boxPointer.add_style_class_name('panel-menu');
                if (menu._boxPointer._border) {
                    menu._boxPointer._border.visible = true;
                    menu._boxPointer._border.opacity = 255;
                }
            }
        }

        try {
            if (global.blur_my_shell?._popup) {
                const pb = global.blur_my_shell._popup;
                for (const actor of [menu.actor, menu.box, menu._boxPointer, menu._boxPointer?.bin, this._root, this._scroll, this._content]) {
                    if (actor && pb.surfaces?.has(actor)) {
                        pb.destroy_blur(actor);
                    }
                }
            }
        } catch (e) {}
    }

    /* --- Page scroll for the whole drawer -------------------------------
     * The drawer is one long page (notifications). The wheel
     * and the trackpad must scroll it everywhere, not only when the pointer
     * is exactly over the scrollbar strip: cards eat the wheel
     * events first. So the drawer captures SCROLL events before they reach
     * any child and moves the vertical adjustment itself. As a safety net,
     * an event it cannot handle still propagates to the ScrollView.
     * The scrollbar handle can be dragged like on a web page: a press on
     * the bar jumps to that point, then the stage grab follows the pointer
     * until the button is released. */

    _scrollBar() {
        try {
            const bar = this._scroll?.vscrollbar ?? this._scroll?.get_vscrollbar?.()
                ?? this._scroll?.get_vscroll_bar?.();
            if (bar)
                return bar;
        } catch (e) {}
        try {
            for (const child of this._scroll?.get_children?.() ?? []) {
                if (child instanceof St.ScrollBar)
                    return child;
                for (const inner of child?.get_children?.() ?? []) {
                    if (inner instanceof St.ScrollBar)
                        return inner;
                }
            }
        } catch (e) {}
        return null;
    }

    _scrollAdjustment() {
        // St.ScrollView exposes the vertical adjustment directly:
        // scroll.vadjustment (a StAdjustment with value/upper/page_size).
        // This is the one reliable way; every other name was a guess.
        try {
            const adj = this._scroll?.vadjustment;
            if (adj)
                return adj;
        } catch (e) {}
        try {
            return this._scrollBar()?.adjustment ?? null;
        } catch (e) {}
        return null;
    }

    _adjRange(adj) {
        return {
            lower: adj.lower ?? 0,
            upper: adj.upper ?? 0,
            page: adj.page_size ?? adj.pageSize ?? 0,
        };
    }

    _resetScrollTop() {
        try {
            const adj = this._scrollAdjustment();
            if (adj)
                adj.value = adj.lower ?? 0;
        } catch (e) {}
    }

    // Diagnostic: only runs when /tmp/macos-nc-debug exists, so the normal
    // path pays nothing.
    _diag(label) {
        if (!debugOn())
            return;
        try {
            const r = this._root;
            const adj = this._scrollAdjustment();
            const kids = this._notifList ? this._notifList.get_children() : [];
            let cardRect = 'none';
            try {
                const c = kids.find(k => k?.mapped);
                if (c) {
                    const rect = c.get_transformed_rect();
                    cardRect = `${Math.round(rect.x)},${Math.round(rect.y)} ${Math.round(rect.width)}x${Math.round(rect.height)} op=${c.opacity}/${c.get_paint_opacity()}`;
                }
            } catch (e) {}
            console.log(`macos-nc-diag ${label}: menuOpen=${!!this._dateMenu?.menu?.isOpen}` +
                ` rootVis=${r?.visible} rootMap=${r?.mapped} rootOp=${r?.opacity}/${r?.get_paint_opacity()}` +
                ` rootSize=${r?.width}x${r?.height}` +
                ` scroll=${adj ? `${adj.value}/${adj.upper}/${adj.page_size}` : 'no-adj'}` +
                ` cards=${kids.length} firstCard=${cardRect}` +
                ` glassActive=${this._ccGlassActive}` +
                ` rootGlassClass=${r?.has_style_class_name?.('mac-nc-glass-active')}`);
        } catch (e) {}
    }

    _scrollBy(delta) {
        // ONE method only: move the ScrollView vertical adjustment. The old
        // direct content-y move fought the layout (St repositions the child
        // on every allocation, snapping it back) and was removed.
        const adj = this._scrollAdjustment();
        if (!adj)
            return false;
        const {lower, upper, page} = this._adjRange(adj);
        const max = upper - page;
        if (!Number.isFinite(delta) || delta === 0)
            return false;
        if (max <= lower)
            return false; // no overflow: nothing to scroll (height bug)
        // A wheel notch arrives as +-1; a touchpad sends small fractions.
        const step = Math.abs(delta) >= 1 ? delta * 48 : delta * 160;
        const value = Math.max(lower, Math.min(max, adj.value + step));
        adj.value = value;
        return true;
    }
    _scrollBarDrag(bar, event) {
        const adj = this._scrollAdjustment();
        if (!adj)
            return;
        const jump = (ev) => {
            try {
                const [bx, by] = bar.get_transformed_position();
                const [, sy] = ev.get_coords();
                const bh = Math.max(1, bar.height || 1);
                const frac = Math.max(0, Math.min(1, (sy - by) / bh));
                const {lower, upper, page} = this._adjRange(adj);
                adj.value = lower + frac * Math.max(0, upper - page);
            } catch (e) {}
        };
        jump(event);
        let grab = null;
        try { grab = global.stage.grab(bar); } catch (e) {}
        let moveId = 0;
        let relId = 0;
        const end = () => {
            try { if (moveId) bar.disconnect(moveId); } catch (e) {}
            try { if (relId) bar.disconnect(relId); } catch (e) {}
            try { grab?.dismiss?.(); } catch (e) {}
        };
        try {
            moveId = bar.connect('motion-event', (a, ev) => {
                jump(ev);
                return Clutter.EVENT_STOP;
            });
            relId = bar.connect('button-release-event', () => {
                end();
                return Clutter.EVENT_STOP;
            });
        } catch (e) {
            end();
        }
    }

    _wireDrawerScroll(scroll) {
        // Direct scroll-event on the ScrollView itself (mouse wheel over it).
        try {
            scroll.connect('scroll-event', (_actor, event) => {
                try {
                    let dy = 0;
                    const d = event.get_scroll_delta?.();
                    if (d) dy = d[1] ?? 0;
                    if (!dy) {
                        try { dy = event.get_scroll_direction?.() === Clutter.ScrollDirection.DOWN ? 3 : -3; } catch (e) {}
                    }
                    if (dy && this._scrollBy(dy))
                        return Clutter.EVENT_STOP;
                } catch (e) {}
                return Clutter.EVENT_PROPAGATE;
            });
        } catch (e) {}
        const host = this._root ?? scroll;
        if (!host)
            return;
        try {
            host.connect('captured-event', (actor, event) => {
                try {
                    const type = event?.get_type?.();
                    if (type === Clutter.EventType.SCROLL) {
                        let dy = 0;
                        try {
                            const d = event.get_scroll_delta?.();
                            if (d)
                                dy = d[1] ?? 0;
                        } catch (e) {}
                        if (!dy) {
                            try {
                                dy = event.get_scroll_direction?.() === Clutter.ScrollDirection.DOWN ? 3 : -3;
                            } catch (e) {}
                        }
                        if (dy) {
                            const moved = this._scrollBy(dy);
                            // Temporary: one line per scroll, to check the drawer
                            // in the journal. Remove after the check.
                            try {
                                const adj = this._scrollAdjustment();
                                const {lower, upper, page} = this._adjRange(adj);
                                console.log(`macos-nc-scroll dy=${dy} moved=${moved} value=${adj?.value} lower=${lower} upper=${upper} page=${page}`);
                            } catch (e) {}
                            if (moved)
                                return Clutter.EVENT_STOP;
                        }
                    } else if (type === Clutter.EventType.BUTTON_PRESS
                        && event.get_button?.() === Clutter.BUTTON_PRIMARY) {
                        const bar = this._scrollBar();
                        if (bar) {
                            const [bx, by] = bar.get_transformed_position();
                            const [sx, sy] = event.get_coords();
                            if (sx >= bx && sx <= bx + (bar.width || 0)
                                && sy >= by && sy <= by + (bar.height || 0)) {
                                this._scrollBarDrag(bar, event);
                                return Clutter.EVENT_STOP;
                            }
                        }
                    }
                } catch (e) {}
                return Clutter.EVENT_PROPAGATE;
            });
        } catch (e) {}
    }

    _applyResponsiveScale() {
        if (!this._root) return;
        try {
            const monitor = Main.layoutManager.primaryMonitor;
            if (!monitor) return;
            const panelHeight = Main.panel?.height || 28;
            const scale = monitor.scale_factor || Main.layoutManager.ui_scale || 1;
            // Auto size on any screen: 28% of monitor width, capped. Keep a
            // minimum that stays usable on small screens.
            let drawerW = Math.round(monitor.width * 0.28);
            drawerW = Math.max(300, Math.min(430, drawerW));
            this._drawerW = drawerW;
            const contentW = drawerW - 24; // 12px padding each side
            // Height: never overlap the dock (90px) or go past a tall screen.
            const availableHeight = Math.max(320, Math.min(920, monitor.height - panelHeight - 90));
            this._root.set_scale(1.0, 1.0);
            // Apply width in JS so every screen gets the right size. CSS widths
            // stay as fallback for the first frame only.
            const setW = (actor, w) => { try { actor?.set_style(`width: ${w}px; min-width: ${w}px; max-width: ${w}px;`); } catch (e) {} };
            setW(this._root, drawerW);
            if (this._content) setW(this._content, contentW);
            if (this._notifSection) setW(this._notifSection, contentW);
            if (this._notifList) setW(this._notifList, contentW);
            if (this._scroll) {
                // Fixed height at the ROOT and at the ScrollView. Root has
                // 10px padding top/bottom (CSS .mac-nc-sidebar), so the view
                // is availableHeight - 20. Without a fixed root height the
                // BoxPointer gives the drawer the full content height and
                // vadjustment has upper == page_size (nothing to scroll).
                const h = Math.round(availableHeight);
                const viewH = Math.max(200, h - 20);
                try { this._root.set_size(drawerW, h); } catch (e) {}
                try { this._root.set_style(`width: ${drawerW}px; height: ${h}px; min-width: ${drawerW}px; max-width: ${drawerW}px; min-height: ${h}px; max-height: ${h}px;`); } catch (e) {}
                try { this._scroll.set_size(drawerW - 20, viewH); } catch (e) {}
                try { this._scroll.height = viewH; } catch (e) {}
                try { this._scroll.set_style(`width: ${drawerW - 20}px; min-width: ${drawerW - 20}px; max-width: ${drawerW - 20}px; height: ${viewH}px; min-height: ${viewH}px; max-height: ${viewH}px;`); } catch (e) {}
            }
            // Re-measure glass so it follows the new size.
            try { this._ccGlass?.refresh?.(); } catch (e) {}
        } catch (e) {
            console.warn(`macos-nc: responsive scale error: ${e}`);
        }
    }

    _extActive(uuid) {
        try {
            const ext = Main.extensionManager?.lookup?.(uuid);
            if (!ext) return false;
            return ext.state === 1 || !!ext.stateObj;
        } catch (e) { return false; }
    }
    _isMacCCActive() { return this._extActive(CC_UUID); }
    _isBMSActive() { return this._extActive(BMS_UUID); }
    _isGlassProviderActive() {
        // macOS CC glass is drawn by that extension itself; BMS is detected
        // by its own marker class on actors it blurs. There is no dependency
        // on any other Liquid Glass extension any more.
        try {
            if (this._ccGlassActive) return true;
            if (this._root && this._root.has_style_class_name(BMS_BLURRED)) return true;
            // walk cards: BMS adds bms-popup-blurred to actors it blurs
            if (this._notifList) for (const c of this._notifList.get_children()) if (c?.has_style_class_name?.(BMS_BLURRED)) return true;
            if (this._glassModule?.glassAvailable) return true;
            if (this._isMacCCActive()) return true;
            if (this._isBMSActive()) {
                // BMS present: treat opted-in surfaces as glass-backed once
                // BMS has scanned us or if the popup surface already carries it.
                if (global.blur_my_shell) return true;
                return false;
            }
        } catch (e) {}
        return false;
    }
    // Backwards-compatible name used internally.
    _isLiquidGlassActive() { return this._isGlassProviderActive(); }

    _watchNotifSource(source) {
        if (!source) return;
        try {
            if (!this._watchedSources) this._watchedSources = new Set();
            if (this._watchedSources.has(source)) return;
            this._watchedSources.add(source);

            const c1 = source.connect('notification-added', (src, notification) => {
                this._refreshNotifications();
                // Some builds pass only the notification.
                const notif = notification ??
                    (src && (src.title !== undefined || src.body !== undefined) ? src : null);
                try { this._showBannerFor(notif); } catch (e) {}
            });
            const c2 = source.connect('notification-removed', () => this._refreshNotifications());
            const c3 = source.connect('destroy', () => {
                if (this._watchedSources) this._watchedSources.delete(source);
                this._refreshNotifications();
            });
            if (!this._notifSrcConns) this._notifSrcConns = [];
            this._notifSrcConns.push([source, c1, c2, c3]);
        } catch (e) {}
    }

    _bindNotifTray() {
        if (this._notifTrayBound) return;
        try {
            const mt = Main.messageTray;
            if (!mt) return;
            this._notifTrayBound = true;
            if (!this._notifTrayConns) this._notifTrayConns = [];
            if (mt.connect) {
                this._notifTrayConns.push(mt.connect('source-added', (_m, src) => {
                    this._watchNotifSource(src);
                    this._refreshNotifications();
                }));
                this._notifTrayConns.push(mt.connect('source-removed', () => this._refreshNotifications()));
                this._notifTrayConns.push(mt.connect('queue-changed', () => this._refreshNotifications()));
            }
            const srcs = mt.getSources ? mt.getSources() : [];
            for (let i = 0; i < srcs.length; i++)
                this._watchNotifSource(srcs[i]);
        } catch (e) {}
    }

    _collectGlassPods() {
        const pods = [];
        if (this._notifList) for (const ch of this._notifList.get_children()) if (ch) pods.push(ch);
        return pods;
    }
    _mountCcGlass() {
        console.warn(`macos-nc-VER glass=${this._useGlass()} followBms=${LocalGlass.followBlurMyShell?.()}`);
        if (!this._useGlass()) return;
        if (this._ccGlass || this._ccGlassLoading) return;
        if (!this._dateMenu?.menu) return;
        // Prefer local glass module (merged mode), then runtime lookup (standalone).
        const localOk = LocalGlass?.MenuGlass && LocalGlass.glassAvailable === true;
        if (!localOk && !this._isMacCCActive()) return;
        this._ccGlassLoading = true;
        (async () => {
            try {
                let mod = localOk ? LocalGlass : null;
                let dir = this._path;
                if (!mod) {
                    const ext = Main.extensionManager?.lookup?.(CC_UUID);
                    dir = ext?.dir?.get_path?.() ?? ext?.path;
                    if (!dir) return;
                    const uri = Gio.File.new_for_path(GLib.build_filenamev([dir, 'glassSurface.js'])).get_uri();
                    mod = await import(uri);
                }
                if (this._dead || !mod?.MenuGlass || mod.glassAvailable !== true) return;
                if (!localOk) {
                    try {
                        mod.setGlassSettings?.(new Gio.Settings({schema_id: 'org.gnome.shell.extensions.macos-control-center.glass'}));
                    } catch (e) {}
                }
                this._glassModule = mod;
                this._ccGlassPath = dir;
                this._ccGlass = new mod.MenuGlass({
                    path: dir,
                    owner: 'notification-center',
                    menu: this._dateMenu.menu,
                    collect: () => this._collectGlassPods(),
                    onActive: active => {
                        this._ccGlassActive = !!active;
                        try {
                            if (this._root) {
                                if (active) this._root.add_style_class_name('mac-nc-glass-active');
                                else this._root.remove_style_class_name('mac-nc-glass-active');
                            }
                            this._syncGlassPodStyles();
                        } catch (e) {}
                    },
                    onBlurredElsewhere: blurred => {
                        try { if (this._root) toggleStyleClass(this._root, 'mac-nc-blurred-elsewhere', !!blurred); } catch (e) {}
                        try { this._syncGlassPodStyles(); } catch (e) {}
                    },
                    radiusOf: actor => {
                        try {
                            const cls = actor.get_style_class_name?.() ?? '';
                            if (cls.includes('mac-nc-notif-card')) return 20;
                            if (actor.has_style_class_name?.('mac-nc-empty-card')) return 24;
                            return 26;
                        } catch (e) { return 26; }
                    },
                    material: {tint: [0.5,0.5,0.5], tintStrength: 0, cornerRadius: 26, blurRadius: 10, brightness: 1.0, saturation: 1.0},
                });
            } catch (e) {
                if (debugOn()) console.log(`macos-nc-dbg: macos-cc glass not mounted: ${e}`);
            } finally { this._ccGlassLoading = false; }
        })();
    }
    _unmountCcGlass() {
        try { this._ccGlass?.destroy?.(); } catch (e) {}
        this._ccGlass = null; this._ccGlassActive = false;
        try { this._root?.remove_style_class_name('mac-nc-glass-active'); } catch (e) {}
        try { this._root?.remove_style_class_name('mac-nc-blurred-elsewhere'); } catch (e) {}
    }
    _glassActiveNow() {
        if (!this._useGlass()) return false;
        try {
            if (this._ccGlassActive) return true;
            if (this._ccGlass && this._ccGlass.active === true) return true;
            if (this._root?.has_style_class_name?.('mac-nc-glass-active')) return true;
            if (this._root?.has_style_class_name?.('mac-nc-blurred-elsewhere')) return true;
            if (this._notifList) for (const c of this._notifList.get_children()) if (c?.has_style_class_name?.(BMS_BLURRED)) return true;
        } catch (e) {}
        return false;
    }
    _syncGlassPodStyles() {
        // When macOS CC glass is active, pods must be transparent so the glass
        // shows through. The GLASS_STYLE_GUARD marker tells macOS CC to not
        // overwrite that style.
        const pods = this._collectGlassPods();
        let menuOpen = false;
        try { menuOpen = !!this._dateMenu?.menu?.isOpen; } catch (e) {}
        const active = this._useGlass() && menuOpen && this._glassActiveNow();
        if (!this._useGlass()) {
            // Solid mode: never leave the transparent guard on a card.
            this._applySolidClasses();
            return;
        }
        for (const card of pods) {
            try {
                if (active) {
                    card.add_style_class_name('mac-nc-glass-on');
                    // Keep a marker macos-cc recognizes, and force transparency.
                    card.set_style(GLASS_STYLE_GUARD);
                } else {
                    card.remove_style_class_name('mac-nc-glass-on');
                    // Only clear our own guard; do not erase other inline styles.
                    const s = card.get_style?.();
                    if (s && s.includes(GLASS_STYLE_GUARD))
                        card.set_style(null);
                }
            } catch (e) {}
        }
    }
    _updateLiquidGlass() {
        // Tag pods for our own stylesheet. No 'quick-toggle': that was the
        // old external Liquid Glass hook. macOS CC glass is collected by MenuGlass.
        // When the user chose BMS (Follow BMS in the settings), every card is
        // offered to it; MenuGlass then steps back for the ones BMS blurs.
        const pods = this._collectGlassPods();
        const solid = !this._useGlass();
        const useBms = this._useGlass() && (LocalGlass.followBlurMyShell?.() ?? false);
        for (const card of pods) {
            try {
                if (solid) {
                    // Solid mode: no glass marker, no blur target, no transparent guard.
                    card.remove_style_class_name('mac-nc-glass-pod');
                    card.remove_style_class_name('mac-nc-glass-on');
                    card.remove_style_class_name(BMS_BLURRED);
                    const s = card.get_style?.();
                    if (s && s.includes(GLASS_STYLE_GUARD)) card.set_style(null);
                } else {
                    card.add_style_class_name('mac-nc-glass-pod');
                }
                card.remove_style_class_name('quick-toggle');
                card.remove_style_class_name('cc-card');
                card.remove_style_class_name('cc-pill');
            } catch (e) {}
            try {
                // One card, one blur: BMS when it is the chosen provider.
                if (useBms) LocalGlass.offerToBlurMyShell?.([card]);
                else card.remove_style_class_name(BMS_BLUR_TARGET);
            } catch (e) {}
        }
        // The Clear All pill follows the same provider as the cards.
        try {
            if (this._clearBtn) {
                if (solid) this._clearBtn.remove_style_class_name('mac-nc-glass-pod');
                else this._clearBtn.add_style_class_name('mac-nc-glass-pod');
                if (useBms) LocalGlass.offerToBlurMyShell?.([this._clearBtn]);
                else this._clearBtn.remove_style_class_name(BMS_BLUR_TARGET);
            }
        } catch (e) {}
        // The drawer backdrop is never offered: BMS blurs the cards and the
        // banner only. The sheet keeps its own smoked fill (stylesheet).
        try {             this._root?.remove_style_class_name(BMS_BLUR_TARGET); } catch (e) {}
        // In solid mode the cards must keep the solid fill: _applySolidClasses runs last.
        if (solid) this._applySolidClasses();
        // Mount macOS CC MenuGlass when available, unless solid mode.
        if (this._useGlass())
            this._mountCcGlass();
        else
            this._unmountCcGlass();
        // Follow BMS off: refresh the mounted surface now so it draws on
        // the next open without waiting for movement. BMS markers are
        // already stripped above (useBms=false removes the opt-in class).
        try {
            if (this._useGlass() && !useBms) this._ccGlass?.refresh?.();
        } catch (e) {}
        this._syncGlassPodStyles();
    }

    /* macOS Golden Gate: the drawer content comes in from the right and leaves
     * to the right. Only our own actor is moved: the Shell has its own opening
     * animation on the popup container and would fight a translation there.
     * The glass reads the card rects every frame, so it slides with them. */
    _slideWidth() {
        return Math.max(1, Math.round(this._drawerW || 380));
    }

    /* Short travel on purpose. The menu sits at the right edge of the screen
     * and clips its children: a full-width start pushed the drawer off screen,
     * so it looked like the center did not open. A few pixels still read as a
     * right-to-left slide and never leave the screen. */
    _slideOffset() {
        return Math.max(16, Math.round(this._slideWidth() * 0.06));
    }

    /* The Shell names its own transitions, so remove_transition('translation-x')
     * never stopped our slide. A second slide could then run at the same time
     * and leave the drawer stuck half way. Keep the transition and stop it. */
    _stopSlide() {
        try {
            this._slideTransition?.stop();
        } catch (e) {}
        this._slideTransition = null;
    }

    _slideIn() {
        const actor = this._root;
        if (!actor) return;
        this._stopSlide();
        try {
            actor.set_translation(this._slideOffset(), 0, 0);
            this._slideTransition = actor.ease({
                translation_x: 0,
                duration: SLIDE_IN_MS,
                mode: Clutter.AnimationMode.EASE_OUT_QUAD,
                // The cards move while they slide. Blur my Shell places the
                // blur of a popup when it scans it, so ask for a new scan once
                // the drawer is in place; otherwise its blur stays offset.
                onComplete: () => {
                    this._slideTransition = null;
                    try {
                        actor.set_translation(0, 0, 0);
                        // Do not ask Blur my Shell for a new scan here: a scan
                        // reinserts the popup root while the menu is open and
                        // that made the center fail to open some times.
                        this._updateLiquidGlass();
                    } catch (e) {}
                },
            });
        } catch (e) {
            // Never leave the drawer off screen.
            try { actor.set_translation(0, 0, 0); } catch (e2) {}
        }
    }

    _slideOut() {
        const actor = this._root;
        if (!actor) return;
        this._stopSlide();
        try {
            this._slideTransition = actor.ease({
                translation_x: this._slideOffset(),
                duration: SLIDE_OUT_MS,
                mode: Clutter.AnimationMode.EASE_IN_QUAD,
                onComplete: () => {
                    this._slideTransition = null;
                },
            });
        } catch (e) {}
    }

    _slideReset() {
        this._stopSlide();
        const actor = this._root;
        if (!actor) return;
        try {
            actor.set_translation(0, 0, 0);
        } catch (e) {}
    }

    /* See DEBUG_FLAG at the top of the file. */
    _dumpGeometry() {
        if (!debugOn()) return;
        try {
            const [w, h] = this._root ? this._root.get_transformed_size() : [0, 0];
            debug(`sidebar ${Math.round(w)}x${Math.round(h)}`);
        } catch (e) {}
        try {
            const kids = this._notifList ? this._notifList.get_children() : [];
            debug(`notifications=${kids.length}`);
        } catch (e) {}
    }

    _refresh() {
        if (!this._isAlive()) return;
        const t0 = GLib.get_monotonic_time();
        const step = (name, fn) => {
            const s = GLib.get_monotonic_time();
            try {
                fn();
            } catch (e) {}
            debug(`refresh ${name}: ${((GLib.get_monotonic_time() - s) / 1000).toFixed(2)}ms`);
        };
        step('bind', () => this._bindNotifTray());
        step('notifications', () => this._refreshNotifications());
        debug(`refresh total: ${((GLib.get_monotonic_time() - t0) / 1000).toFixed(2)}ms`);
        if (this._startupRefreshPending) {
            this._startupRefreshPending = false;
            debug(`startup first refresh: ${((GLib.get_monotonic_time() - t0) / 1000).toFixed(2)}ms`);
        }
    }

    _startPolling() {
        // No periodic work in the notification center any more.
        // Notifications refresh on tray signals only.
    }

    _stopPolling() {
        if (this._pollId) {
            GLib.source_remove(this._pollId);
            this._pollId = 0;
        }
    }

    /* Build Entire UI Layout */
    _buildUI() {

        this._root = new St.BoxLayout({
            orientation: Clutter.Orientation.VERTICAL,
            style_class: 'mac-nc-sidebar',
            reactive: true,
            x_expand: true,
        });

        const scroll = new St.ScrollView({
            hscrollbar_policy: St.PolicyType.NEVER,
            // ALWAYS: the page-like scrollbar stays visible, as on a web page.
            // The drawer is one long page (notifications);
            // the mouse wheel and the trackpad scroll it. No "tap to expand".
            vscrollbar_policy: St.PolicyType.NEVER,
            /* The scrollbar must not take width from the content: when it
             * did, opening a panel made the whole grid narrower (the pods
             * were squeezed) and everything inside looked out of place. */
            overlay_scrollbars: true,
            // St.ScrollView scrolls with the wheel itself by default
            // (enable_mouse_scrolling defaults to true). Setting it false
            // would kill page scroll; never do that. Our root capture is
            // only a safety net for children that eat the wheel event.
            enable_mouse_scrolling: true,
            reactive: true,
            style_class: 'mac-nc-scroll',
            x_expand: true,
            y_expand: false,
        });
        this._scroll = scroll;

        const content = new St.BoxLayout({
            orientation: Clutter.Orientation.VERTICAL,
            style_class: 'mac-nc-content',
            x_expand: true,
        });
        this._content = content;

        // 1. Notifications Section
        this._notifSection = new St.BoxLayout({
            orientation: Clutter.Orientation.VERTICAL,
            style_class: 'mac-nc-section',
            x_expand: true,
        });

        const notifHeader = new St.BoxLayout({
            orientation: Clutter.Orientation.HORIZONTAL,
            style_class: 'mac-nc-notif-header',
            x_expand: true,
        });
        this._notifTitle = new St.Label({
            text: `${t('NOTIFICATIONS')} (0)`,
            style_class: 'mac-nc-section-title',
            x_expand: true,
        });
        notifHeader.add_child(this._notifTitle);

        this._clearBtn = new St.Button({
            label: t('CLEAR_ALL'),
            style_class: 'mac-nc-clear-btn',
            can_focus: true,
            visible: false,
        });
        this._clearBtn.connect('clicked', () => this._clearAllNotifications());
        notifHeader.add_child(this._clearBtn);
        // BMS scans a popup as its children arrive, so the Clear All pill is
        // offered here, like the notification cards. Never in solid mode.
        try {
            this._clearBtn.add_style_class_name('mac-nc-glass-pod');
            if (this._useGlass()) LocalGlass.offerToBlurMyShell?.([this._clearBtn]);
        } catch (e) {}

        this._notifSection.add_child(notifHeader);

        this._notifList = new St.BoxLayout({
            orientation: Clutter.Orientation.VERTICAL,
            style_class: 'mac-nc-section mac-nc-notif-list',
            x_expand: true,
        });
        this._notifSection.add_child(this._notifList);
        content.add_child(this._notifSection);

        scroll.set_child(content);
        this._root.add_child(scroll);
        this._wireDrawerScroll(scroll);
        this._applyResponsiveScale();
    }

    /* 1. Notifications UI */
    _refreshNotifications(force = false) {
        if (!this._isAlive()) return;
        if (this._suppressNotifRefresh) return;
        if (!this._notifList) return;
        // Performance: while the drawer is closed there is nothing to see,
        // so do not rebuild every card on each tray signal. Mark the list
        // dirty; the open handler refreshes it before showing the drawer.
        // `force` is used by the open handler: at that moment menu.isOpen
        // can still read false, and a dirty-only return left the drawer empty.
        try {
            if (!force && !this._dateMenu?.menu?.isOpen) {
                this._notifDirty = true;
                return;
            }
        } catch (e) { if (!force) return; }
        this._notifDirty = false;

        const notifs = [];
        const seen = new Set();

        const addNotif = (n) => {
            try {
                if (!n || n._destroyed || seen.has(n)) return;
            } catch (e) { return; } // disposed notification: skip it
            seen.add(n);
            notifs.push(n);
        };

        try {
            // GNOME Shell 51 / messageTray sources
            const sources = Main.messageTray?.getSources?.() || [];
            for (let s = 0; s < sources.length; s++) {
                const src = sources[s];
                const ns = src?.notifications || [];
                for (let n = 0; n < ns.length; n++) {
                    addNotif(ns[n]);
                }
            }
        } catch (e) {}

        try {
            // Active notifications in messageTray queue
            const queue = Main.messageTray?._notificationQueue || [];
            for (let q = 0; q < queue.length; q++) {
                addNotif(queue[q]);
            }
        } catch (e) {}

        try {
            // CalendarMessageList / MessageView messages
            const mv = Main.panel.statusArea.dateMenu?._messageList?._messageView;
            if (mv && mv.messages) {
                for (const msg of mv.messages) {
                    if (msg?.notifications) {
                        for (const n of msg.notifications) {
                            addNotif(n);
                        }
                    } else if (msg?.notification) {
                        addNotif(msg.notification);
                    }
                }
            }
        } catch (e) {}

        // Fallback for older messageList notificationSection
        try {
            if (notifs.length === 0) {
                const notifModel = Main.panel.statusArea.dateMenu?._messageList?._notificationSection?._model;
                if (notifModel?.get_n_items) {
                    const count = notifModel.get_n_items();
                    for (let i = 0; i < count; i++) {
                        addNotif(notifModel.get_item(i));
                    }
                } else if (Main.panel.statusArea.dateMenu?._messageList?._notificationSection?._messages) {
                    for (const m of Main.panel.statusArea.dateMenu._messageList._notificationSection._messages) {
                        addNotif(m);
                    }
                }
            }
        } catch (e) {}

        // Sort: newest first
        try {
            notifs.sort((a, b) => {
                const ta = a.datetime?.to_unix ? a.datetime.to_unix() : (a._time || 0);
                const tb = b.datetime?.to_unix ? b.datetime.to_unix() : (b._time || 0);
                return tb - ta;
            });
        } catch (e) {}

        const total = notifs.length;
        this._notifTitle.text = `${t('NOTIFICATIONS')} (${total})`;
        this._clearBtn.visible = (total > 0);

        // Rebuild only when the list really changed. Opening the drawer
        // several times with the same notifications is then free: no cards
        // are destroyed and created again, so there is nothing to lag.
        let signature = `${total};`;
        for (const n of notifs) {
            try {
                signature += `${n.id ?? ''}|${n.datetime?.format?.('%s') ?? n._time ?? ''}|${n.title ?? ''}|${n.body?.length ?? 0};`;
            } catch (e) {}
        }
        // A card can be dropped (bad notification) or removed after a click.
        // The cached list is reused only when it matches the real count too,
        // so the drawer can never show a stale or half-empty list.
        const expectedChildren = total === 0 ? 1 : total;
        const listFilled = this._notifList.get_n_children() === expectedChildren;
        if (listFilled && signature === this._notifSignature) {
            this._updateLiquidGlass();
            return;
        }
        this._notifSignature = signature;
        this._notifList.destroy_all_children();

        if (total === 0) {
            const emptyCard = new St.BoxLayout({
                orientation: Clutter.Orientation.HORIZONTAL,
                style_class: 'mac-nc-empty-card',
                x_expand: true,
                x_align: Clutter.ActorAlign.CENTER,
                y_align: Clutter.ActorAlign.CENTER,
            });
            const msgIcon = icon('nc:messages', 'mac-nc-empty-icon', 16);
            msgIcon.y_align = Clutter.ActorAlign.CENTER;
            emptyCard.add_child(msgIcon);
            const emptyLabel = new St.Label({
                text: t('NO_NOTIFICATIONS'),
                style_class: 'mac-nc-empty-notif',
                y_align: Clutter.ActorAlign.CENTER,
            });
            emptyCard.add_child(emptyLabel);
            this._notifList.add_child(emptyCard);
            this._updateLiquidGlass();
            return;
        }

        // macOS 27 style: every notification is on the page. There is no
        // "tap to expand" line and no button. The user scrolls the page
        // with the mouse wheel or the trackpad and sees all of them.
        for (const notif of notifs) {
            // One bad or already-closed notification must not stop the
            // whole list. Skip that card and keep the rest.
            try {
                const card = this._buildNotificationCard(notif);
                if (card)
                    this._notifList.add_child(card);
            } catch (e) { console.warn(`macos-nc: skip bad notification card: ${e}`); }
        }
        this._updateLiquidGlass();
    }

    /* Remove one notification for good: the X on its card, or after the
     * user opens it. The notification is destroyed through its source, and
     * the source is asked too, so the item leaves every list this drawer
     * reads (tray sources, queue and message view). */
    _dismissNotification(notification) {
        if (!notification)
            return;
        try {
            if (this._banner?.notification === notification)
                this._endBanner(this._banner);
        } catch (e) {}
        this._suppressNotifRefresh = true;
        try {
            if (typeof notification.destroy === 'function')
                notification.destroy(1);
            else if (typeof notification.close === 'function')
                notification.close();
        } catch (e) {}
        try {
            const src = notification.source;
            if (typeof src?.destroyNotification === 'function')
                src.destroyNotification(notification);
            else if (typeof src?.removeNotification === 'function')
                src.removeNotification(notification);
        } catch (e) {}
        this._suppressNotifRefresh = false;
        GLib.timeout_add(GLib.PRIORITY_DEFAULT, 60, () => {
            try { this._refreshNotifications(); } catch (e) {}
            return GLib.SOURCE_REMOVE;
        });
    }

    /* Open the app behind this notification, as a click in macOS: the app
     * comes to the front, the drawer closes and the handled card leaves
     * the center. */
    _openNotification(notification) {
        if (!notification)
            return;
        let opened = false;
        // Prefer the source's own app over notification.activate(): the latter
        // can route to an unrelated app (e.g. MultiDrop) on some systems.
        try {
            const app = notification.source?.app;
            if (typeof app?.activate === 'function') {
                app.activate();
                opened = true;
            } else if (typeof notification.source?.open === 'function') {
                notification.source.open();
                opened = true;
            }
        } catch (e) {}
        if (!opened) {
            try {
                if (typeof notification.activate === 'function') {
                    notification.activate();
                    opened = true;
                }
            } catch (e) {}
        }
        try { this._dateMenu?.menu?.close(); } catch (e) {}
        if (opened)
            this._dismissNotification(notification);
    }

    _buildNotificationCard(notification) {
        const card = new St.Button({
            style_class: 'mac-nc-notif-card',
            can_focus: true,
            reactive: true,
            x_expand: true,
        });

        const box = new St.BoxLayout({
            orientation: Clutter.Orientation.VERTICAL,
            style_class: 'mac-nc-notif-box',
            x_expand: true,
            y_expand: false,
        });

        const topRow = new St.BoxLayout({
            orientation: Clutter.Orientation.HORIZONTAL,
            style_class: 'mac-nc-notif-top',
            x_expand: true,
            y_align: Clutter.ActorAlign.CENTER,
        });

        let gicon = notification.gicon || notification.icon;
        if (!gicon && notification.source?.icon) gicon = notification.source.icon;
        if (!gicon && notification.source?.gicon) gicon = notification.source.gicon;
        if (!gicon && notification.source?.app?.get_icon?.()) gicon = notification.source.app.get_icon();

        const appIcon = new St.Icon({
            gicon: gicon || Gio.ThemedIcon.new_with_default_fallbacks('dialog-information-symbolic'),
            style_class: 'mac-nc-notif-icon',
            icon_size: 16,
        });
        topRow.add_child(appIcon);

        const appTitle = notification.source?.title || notification.source?.name || notification.source?.app?.get_name?.() || 'Sistema';
        const appLabel = new St.Label({
            text: appTitle,
            style_class: 'mac-nc-notif-app',
            x_expand: true,
            y_align: Clutter.ActorAlign.CENTER,
        });
        appLabel.clutter_text.ellipsize = Pango.EllipsizeMode.END;
        appLabel.clutter_text.line_wrap = false;
        topRow.add_child(appLabel);

        let timeStr = t('NOW');
        try {
            if (notification.datetime) {
                const now = GLib.DateTime.new_now_local();
                const diffSec = now.difference(notification.datetime) / 1000000;
                if (diffSec < 60) {
                    timeStr = t('NOW');
                } else if (diffSec < 3600) {
                    timeStr = `${Math.floor(diffSec / 60)}m`;
                } else if (diffSec < 86400) {
                    timeStr = notification.datetime.format('%H:%M');
                } else {
                    timeStr = notification.datetime.format('%d/%m');
                }
            }
        } catch (e) {}
        const timeLabel = new St.Label({
            text: timeStr,
            style_class: 'mac-nc-notif-time',
            y_align: Clutter.ActorAlign.CENTER,
        });
        topRow.add_child(timeLabel);

        const closeBtn = new St.Button({
            style_class: 'mac-nc-notif-close',
            can_focus: true,
            reactive: true,
            y_align: Clutter.ActorAlign.CENTER,
        });
        closeBtn.set_child(icon('window-close-symbolic', 'mac-nc-mini-icon', 10));
        closeBtn.connect('clicked', () => this._dismissNotification(notification));
        topRow.add_child(closeBtn);
        box.add_child(topRow);

        const titleText = (notification.title || notification.summary || '').trim();
        if (titleText) {
            const title = new St.Label({
                text: titleText,
                style_class: 'mac-nc-notif-title',
                x_expand: true,
            });
            title.clutter_text.ellipsize = Pango.EllipsizeMode.END;
            title.clutter_text.line_wrap = false;
            box.add_child(title);
        }

        let bodyText = (notification.bannerBodyText || notification.body || '').trim();
        if (bodyText) {
            bodyText = bodyText.replace(/\n+/g, ' ');
            const body = new St.Label({
                text: bodyText,
                style_class: 'mac-nc-notif-body',
                x_expand: true,
            });
            body.clutter_text.ellipsize = Pango.EllipsizeMode.END;
            body.clutter_text.line_wrap = false;
            box.add_child(body);
        }

        card.set_child(box);
        card.connect('clicked', () => this._openNotification(notification));
        // BMS scans a popup as its children arrive, so the offer is made here
        // and not only after the whole list is built. Never in solid mode.
        try { if (this._useGlass()) LocalGlass.offerToBlurMyShell?.([card]); } catch (e) {}
        return card;
    }

    /* macOS 27 style notification banner.
     *
     * Enters from the top of the screen with a bounce and rests below the
     * date-menu panel (under the clock menu of macOS CC). It stays for about
     * 30 seconds, then slides away to the right of the window while fading out.
     * The card is the same _buildNotificationCard() used in the drawer, and
     * its Liquid Glass comes from macOS CC's own GlassSurface (its own frame
     * loop, outside the date menu), with Blur My Shell as fallback. */
    _bannerMonitor(actor) {
        const mod = this._glassModule;
        try {
            if (mod?.monitorOf)
                return mod.monitorOf(actor) ?? Main.layoutManager.primaryMonitor;
        } catch (e) {}
        try {
            const idx = Main.layoutManager.findIndexForActor(actor);
            return Main.layoutManager.monitors[idx] ?? Main.layoutManager.primaryMonitor;
        } catch (e) {}
        return Main.layoutManager.primaryMonitor;
    }

    _showBannerFor(notification) {
        debug(`banner call: title=${notification?.title ?? ''} seen=${!!notification && this._bannerSeen?.has(notification)} open=${this._dateMenu?.menu?.isOpen}`);
        if (this._dead || !notification || notification._destroyed) return;
        if (!this._bannerSeen) this._bannerSeen = new Set();
        // One notification, one banner: a notification that already had one
        // never re-enters, even if the source re-emits it.
        if (this._bannerSeen.has(notification)) return;
        this._bannerSeen.add(notification);
        // Keep the set bounded; drop destroyed entries occasionally.
        if (this._bannerSeen.size > 200) {
            for (const n of this._bannerSeen)
                if (!n || n._destroyed) this._bannerSeen.delete(n);
            while (this._bannerSeen.size > 200)
                this._bannerSeen.delete(this._bannerSeen.values().next().value);
        }
        // Menu open or closed: the banner still shows (user request).
        // It is not cancelled by touches or by opening the center.
        // macOS shows one banner at a time: a new one replaces the old.
        try { this._endBanner(this._banner); } catch (e) {}
        this._startBanner(notification);
    }

    _startBanner(notification) {
        if (this._dead || !notification || notification._destroyed) return;
        // Need the macOS CC glass module for the real blur. If it is not
        // loaded yet (drawer never opened), load it once in background.
        // Skipped entirely in solid mode: the card paints its own fill.
        if (this._useGlass() && !this._glassModule && this._isMacCCActive() && !this._bannerGlassLoading) {
            this._bannerGlassLoading = true;
            this._mountCcGlass();
            // Retry once after the import resolves.
            GLib.timeout_add(GLib.PRIORITY_DEFAULT, 400, () => {
                this._bannerGlassLoading = false;
                if (!this._dead && this._banner === null && !notification?._destroyed)
                    try { this._startBanner(notification); } catch (e) {}
                return GLib.SOURCE_REMOVE;
            });
            // Continue without glass; the card still shows.
        }
        const anchor = this._dateMenu?.menu?.actor ?? this._dateMenu?.actor ?? null;
        let monitor;
        try { monitor = anchor ? this._bannerMonitor(anchor) : Main.layoutManager.primaryMonitor; } catch (e) {}
        if (!monitor) try { monitor = Main.layoutManager.primaryMonitor; } catch (e) {}
        if (!monitor) return;
        this._applyResponsiveScale();
        const drawerW = this._drawerW || 380;
        const panelH = Main.panel?.height || 28;
        const gap = 10;
        const restY = monitor.y + panelH + gap;
        const startY = monitor.y - 20; // above the panel, so it "falls" in

        // The card keeps the drawer width, so the banner does not jump when
        // it later lands in the list. The host is measured after allocation.
        const host = new St.Bin({style_class: 'mac-nc-banner-host', reactive: false});
        host.set_style(`width: ${drawerW}px; min-width: ${drawerW}px; max-width: ${drawerW}px;`);
        const card = this._buildNotificationCard(notification);
        card.add_style_class_name('mac-nc-banner-card');
        if (!this._useGlass()) {
            try {
                card.add_style_class_name('mac-nc-solid');
                const dark = this._systemIsDark();
                card.add_style_class_name(dark ? 'mac-nc-solid-dark' : 'mac-nc-solid-light');
                toggleStyleClass(card, 'mac-nc-dark-text', !dark);
            } catch (e) {}
        } else if (this._bannerDarkText)
            card.add_style_class_name('mac-nc-dark-text');
        this._applyBannerTextTone(card);
        card.add_style_class_name('mac-nc-glass-pod');
        card.remove_style_class_name('quick-toggle');
        card.remove_style_class_name('cc-card');
        card.remove_style_class_name('cc-pill');
        host.add_child(card);

        // Capture clicks on the card itself, before the card's own handler.
        const entry = {
            notification, host, card, monitor,
            restY, drawerW, phase: 'enter',
            timerId: 0, laterId: 0, surface: null, loop: null, dead: false,
            trayBannerWasVisible: false,
        };
        this._banner = entry;
        debug(`banner start: title=${notification?.title ?? ''}`);
        // Our banner replaces the GNOME banner. Hide the GNOME banner box
        // for the whole life of ours, so GNOME never shows its own popup
        // next to ours (it may not be visible yet at this first moment).
        this._suppressNativeBanner(entry);

        // A click opens the notification (card handler). The banner is
        // NOT dismissed by a plain touch/press alone: it stays 30s.
        try {
            notification.connectObject?.('destroy', () => this._endBanner(entry), entry);
        } catch (e) {}

        this._setupBannerGlass(entry);

        // Start above the panel and fall to restY with a bounce.
        const x = monitor.x + monitor.width - drawerW - 12;
        host.set_position(x, startY);
        host.opacity = 255;
        Main.uiGroup.add_child(host);
        try { Main.uiGroup.set_child_above_sibling(host, Main.layoutManager?.panelBox ?? Main.panel ?? null); } catch (e) {}
        entry.id = host.connect('notify::allocation', () => this._bannerFollow(entry));

        // Wait one frame so the card has its natural height, then animate.
        this._bannerLater(entry, () => {
            if (entry.dead) return;
            const h = host.height || 90;
            const fromY = monitor.y - h - 8;  // fully above the top edge
            const distance = restY - fromY;
            try {
                host.set_position(x, fromY);
                host.set_translation(0, 0, 0);
                host.remove_all_transitions();
                host.ease({
                    translation_y: distance,
                    duration: 700,
                    mode: Clutter.AnimationMode.EASE_OUT_BOUNCE,
                    onComplete: () => {
                        try { host.set_translation(0, 0, 0); host.set_position(x, restY); } catch (e) {}
                        if (entry.dead || this._banner !== entry) return;
                        entry.phase = 'hold';
                        entry.timerId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, BANNER_HOLD_MS, () => {
                            entry.timerId = 0;
                            this._slideBannerOut(entry);
                            return GLib.SOURCE_REMOVE;
                        });
                    },
                });
            } catch (e) {
                // Ease failed: still show the banner for the full 15 s.
                try { host.set_position(x, restY); } catch (e2) {}
                entry.phase = 'hold';
                entry.timerId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, BANNER_HOLD_MS, () => {
                    entry.timerId = 0;
                    this._slideBannerOut(entry);
                    return GLib.SOURCE_REMOVE;
                });
            }
        });
    }

    /* Hide the GNOME banner box while our banner is alive.
     * GNOME may turn its banner on a moment after ours starts, so a watcher
     * on the box keeps it hidden until our banner ends. */
    _suppressNativeBanner(entry) {
        try {
            const bin = Main.messageTray?._bannerBin;
            if (!bin) return;
            entry._nativeBannerBin = bin;
            entry.trayBannerWasVisible = true;
            bin.hide();
            try { bin.remove_all_transitions?.(); } catch (e) {}
            if (entry._nativeBannerConn) {
                try { bin.disconnect(entry._nativeBannerConn); } catch (e) {}
            }
            entry._nativeBannerConn = bin.connect('notify::visible', () => {
                if (!entry.dead && bin.visible) {
                    try { bin.hide(); } catch (e) {}
                }
            });
        } catch (e) {}
    }

    /* Stop hiding the GNOME banner box.
     * Normal exit: our banner already showed the notification, so the GNOME
     * box stays hidden. Extension off: show the GNOME box again, so GNOME
     * shows its own banner from now on. */
    _restoreNativeBanner(entry, showNative) {
        const bin = entry._nativeBannerBin ?? Main.messageTray?._bannerBin;
        if (entry._nativeBannerConn && bin) {
            try { bin.disconnect(entry._nativeBannerConn); } catch (e) {}
        }
        entry._nativeBannerConn = 0;
        entry._nativeBannerBin = null;
        entry.trayBannerWasVisible = false;
        if (showNative && bin) {
            try { bin.show(); } catch (e) {}
        }
    }

    _bannerLater(entry, callback) {
        const id = global.compositor.get_laters().add(Meta.LaterType.BEFORE_REDRAW, () => {
            entry.laterId = 0;
            if (!entry.dead) callback();
            return GLib.SOURCE_REMOVE;
        });
        entry.laterId = id;
    }

    _setupBannerGlass(entry) {
        if (!entry?.card) return;
        const {card} = entry;
        if (!this._useGlass()) {
            try { card.remove_style_class_name(BMS_BLUR_TARGET); } catch (e) {}
            this._setBannerGlassOn(entry, false);
            return;
        }
        const useBms = this._isBMSActive() && !this._isMacCCActive();
        if (useBms) {
            try { card.add_style_class_name(BMS_BLUR_TARGET); } catch (e) {}
        }
        // The banner has no date-menu ancestor, so the CSS guards chained to
        // the sidebar do not apply: clear its fill directly when a glass
        // provider is drawing (or once the surface reports ready).
        if (!this._glassModule && LocalGlass?.GlassSurface) {
            this._glassModule = LocalGlass;
            this._ccGlassPath = this._path;
        }
        if (this._glassModule?.GlassSurface && this._isGlassProviderActive())
            this._setBannerGlassOn(entry, true);
    }

    _setBannerGlassOn(entry, on) {
        const {card} = entry;
        try {
            if (on) {
                card.add_style_class_name('mac-nc-glass-on');
                card.set_style(GLASS_STYLE_GUARD);
            } else {
                card.remove_style_class_name('mac-nc-glass-on');
                const s = card.get_style?.();
                if (s && s.includes(GLASS_STYLE_GUARD))
                    card.set_style(null);
            }
        } catch (e) {}
    }

    _applyBannerGlassStyle(entry) {
        if (!this._useGlass()) { this._setBannerGlassOn(entry, false); return; }
        const mod = this._glassModule;
        const surface = entry.surface;
        const followingBms = (() => {
            try { return mod?.followBlurMyShell?.() === true; } catch (e) { return false; }
        })();
        const blurred = card => { try { return card.has_style_class_name?.(BMS_BLURRED); } catch (e) { return false; } };
        if (!mod?.GlassSurface || !surface) return;
        // BMS owns the blur: the card is transparent and no glass is drawn.
        if (followingBms && blurred(entry.card)) {
            this._setBannerGlassOn(entry, true);
            return;
        }
        if (surface.ready)
            this._setBannerGlassOn(entry, true);
        else if (!this._isGlassProviderActive())
            this._setBannerGlassOn(entry, false);
    }

    _bannerFollow(entry) {
        if (entry.dead) return;
        if (!this._useGlass()) return;
        const mod = this._glassModule;
        if (!mod?.GlassSurface) return;
        if (!entry.surface) {
            let surface;
            try {
                surface = new mod.GlassSurface({
                    path: this._ccGlassPath,
                    owner: 'notification-center-banner',
                    group: 'menu',
                    material: {tint: [0.5, 0.5, 0.5], tintStrength: 0, cornerRadius: 20, blurRadius: 10, brightness: 1.0, saturation: 1.0},
                });
            } catch (e) {
                return;
            }
            entry.surface = surface;
            const actor = surface.actor;
            actor.set_name('mac-nc-banner-glass');
            Main.uiGroup.add_child(actor);
            // Put glass BELOW the card host so the text stays sharp.
            Main.uiGroup.set_child_below_sibling(actor, entry.host);
            const loop = new mod.FrameLoop(() => {
                if (entry.dead) return;
                try {
                    const rect = mod.screenRect(entry.card);
                    const hostRect = mod.screenRect(entry.host);
                    const monitor = this._bannerMonitor(entry.card);
                    const w = entry.card.get_width();
                    const h = entry.card.get_height();
                    const x = hostRect[0] + (hostRect[2] - w) / 2;
                    const y = hostRect[1] + (hostRect[3] - h) / 2;
                    const origin = [monitor.x, monitor.y];
                    surface.setOpacity(entry.host.get_paint_opacity());
                    surface.sync([[x, y, w, h, 20]], monitor, origin);
                    // Ready (or BMS-blurred) once: drop the card's own fill.
                    this._applyBannerGlassStyle(entry);
                } catch (e) {}
            });
            entry.loop = loop;
            loop.start();
            return;
        }
        try { entry.loop?.runNow?.(); } catch (e) {}
    }

    _slideBannerOut(entry) {
        if (!entry || entry.dead || entry.phase === 'exit') return;
        entry.phase = 'exit';
        const {host, monitor} = entry;
        if (entry.timerId) {
            GLib.source_remove(entry.timerId);
            entry.timerId = 0;
        }
        // Wherever the banner rests, it leaves to the right edge of the
        // window and fades as it arrives there (macOS 27 style).
        const currentX = host.get_stage_x?.() ?? host.x;
        const targetX = monitor.x + monitor.width + 24;
        const distance = Math.max(0, targetX - currentX);
        try {
            host.remove_all_transitions();
            host.ease({
                translation_x: distance,
                opacity: 0,
                duration: 450,
                mode: Clutter.AnimationMode.EASE_IN_CUBIC,
                onComplete: () => this._endBanner(entry),
            });
        } catch (e) {
            this._endBanner(entry);
        }
    }

    _endBanner(entry, restoreNative = false) {
        debug(`banner end: restoreNative=${restoreNative}`);
        if (!entry || entry.dead) return;
        entry.dead = true;
        entry.phase = 'gone';
        if (entry.timerId) {
            GLib.source_remove(entry.timerId);
            entry.timerId = 0;
        }
        if (entry.laterId) {
            try { global.compositor.get_laters().remove(entry.laterId); } catch (e) {}
            entry.laterId = 0;
        }
        try { entry.host?.disconnect?.(entry.id); } catch (e) {}
        try { entry.loop?.stop?.(); } catch (e) {}
        try { entry.surface?.destroy?.(); } catch (e) {}
        entry.loop = null;
        entry.surface = null;
        if (this._banner === entry) this._banner = null;
        // Hand the GNOME banner box back. If this extension is off, GNOME
        // shows its own banner again from this moment on.
        try { this._restoreNativeBanner(entry, restoreNative); } catch (e) {}
        try { entry.host?.remove_all_transitions?.(); } catch (e) {}
        try { entry.host?.destroy?.(); } catch (e) {}
    }

    _clearAllNotifications() {
        /* The banner is showing one of these: end it with the sweep. */
        try { this._endBanner(this._banner); } catch (e) {}
        this._suppressNotifRefresh = true;
        try {
            const sources = Main.messageTray?.getSources?.() || [];
            for (const src of sources) {
                for (const n of [...(src.notifications || [])]) {
                    try {
                        n.destroy();
                    } catch (e) {}
                }
            }
        } catch (e) {}
        try {
            const notifSection = Main.panel.statusArea.dateMenu?._messageList?._notificationSection;
            if (notifSection?.clear) notifSection.clear();
            else if (notifSection?._model?.clear) notifSection._model.clear();
        } catch (e) {}
        this._suppressNotifRefresh = false;
        this._refreshNotifications();
    }

    /* 2. Calendar Widget (Real Interactive Month Grid) */

}
