// SPDX-License-Identifier: MIT
//
// Glass traffic-light buttons drawn by the Shell over apps that have no
// GTK title bar to restyle (Electron apps such as UpNote). A Shell
// extension cannot change those apps' own bars, so this draws the three
// glass buttons (the same Kiwi PNG set used by windowButtons.js) as a
// small overlay actor at the top-left of the matching window and wires
// them to the real window actions: close, minimize, maximize/restore.
//
// Only windows whose class or title matches TARGETS get the overlay, the
// overlay follows the window and hides with it, and everything is torn
// down in disable().

import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Meta from 'gi://Meta';
import Shell from 'gi://Shell';
import St from 'gi://St';
import {sampleAreaColor, sampleAreaLuminance, screenRect} from './glassSurface.js';

const BUTTONS = ['close', 'minimize', 'maximize'];
const SIZE = 16;
const SPACING = 8; // gap between discs, as in macOS 27
const PAD_X = 10;
const PAD_Y = 8;

// Apps that draw their own bar (or none) on Linux: Electron apps and
// custom-drawn apps (Zapfast). GTK apps are NOT here on purpose: they
// already get the same glass buttons inside their own title bar from
// windowButtons.js (the user gtk.css), and this overlay would paint a
// second set on top of them. A window also qualifies when its main
// process looks like Electron/Chromium (see _processLooksCustom), so
// Electron apps not listed above are covered too.
const TARGETS = [
    'upnote', 'zapfast', 'zapfast plus',
    'code', 'visual studio code', 'cursor',
    'discord', 'slack', 'spotify', 'obsidian',
    'claude', 'chatgpt', 'freebuff', 'notion',
    'typora', 'webstorm', 'zed', 'figma', 'linear',
    'signal', 'whatsapp', 'messenger', 'ferdium', 'franz',
    'caprine', 'beeper', 'logseq', 'anytype', 'mailspring',
];

// Web browsers are Chromium-family too, but they are not Electron apps:
// they keep their own frame, so the overlay stays off them (unless a
// name above matches, which it never does for a browser class).
const BROWSERS = new Set([
    'googlechrome', 'chromium', 'chromiumbrowser',
    'bravebrowser', 'microsoftedge', 'opera', 'vivaldi', 'arc',
]);

function iconDirPath() {
    try {
        // URL is not available in the Shell GJS context; parse file:// by hand.
        let u = String(import.meta.url ?? '');
        if (u.startsWith('file://'))
            u = u.slice('file://'.length);
        if (!u.startsWith('/'))
            u = '/' + u.replace(/^[^/]+\//, '');
        const base = GLib.path_get_dirname(decodeURIComponent(u));
        return GLib.build_filenamev([base, 'icons', 'titlebuttons-glass']);
    } catch {
        return GLib.build_filenamev([GLib.get_home_dir(), '.local', 'share',
            'gnome-shell', 'extensions',
            'macos-control-center@keyunge.dev', 'icons', 'titlebuttons-glass']);
    }
}

export class TrafficLightOverlay {
    /**
     * @param {Gio.Settings} settings the extension settings
     */
    constructor(settings) {
        this._settings = settings;
        this._enabled = false;
        this._entries = new Map(); // Meta.Window -> entry
        this._iconBase = Gio.File.new_for_path(iconDirPath()).get_uri() + '/';
    }

    enable() {
        this._settings.connectObject('changed::window-buttons-enabled',
            () => this._setEnabled(Boolean(this._settings.get_boolean('window-buttons-enabled'))), this);
        global.display.connectObject('window-created',
            (_display, win) => this._track(win), this);
        global.display.connectObject('notify::focus-window',
            () => { for (const entry of this._entries.values()) this._refresh(entry); }, this);
        global.workspace_manager.connectObject('active-workspace-changed',
            () => { for (const entry of this._entries.values()) this._sync(entry); }, this);

        for (const actor of global.get_window_actors())
            this._track(actor.meta_window);

        this._setEnabled(Boolean(this._settings.get_boolean('window-buttons-enabled')));
    }

    disable() {
        try { this._settings.disconnectObject(this); } catch {}
        try { global.display.disconnectObject(this); } catch {}
        try { global.workspace_manager.disconnectObject(this); } catch {}
        for (const entry of [...this._entries.values()])
            this._destroyEntry(entry);
        this._entries.clear();
        this._enabled = false;
        this._settings = null;
    }

    _setEnabled(enabled) {
        this._enabled = enabled;
        for (const entry of this._entries.values())
            this._sync(entry);
    }

    _norm(text) {
        return (text ?? '').toLowerCase().replace(/[\s_-]+/g, '');
    }

    // A window qualifies when its name is on the list above OR when
    // the app's own window decorations are unusable, i.e. Electron-like
    // apps detected in _processLooksCustom. GTK apps are NOT here: they
    // already get the same glass buttons inside their title bar from
    // windowButtons.js, and this overlay would paint a second set on
    // top of them. The name check is tolerant so minor variants like
    // 'UpNote' or 'Slack' still match.
    _isTarget(win) {
        if (win.window_type !== Meta.WindowType.NORMAL)
            return false;
        const wmClass = this._norm(win.get_wm_class());
        const title = this._norm(win.get_title());
        // GTK apps already show the glass buttons in their own title
        // bar (windowButtons.js). If we also draw here, the user sees
        // two sets stacked. A GTK process is therefore never a target,
        // even when its class matches a named target by accident.
        if (this._processIsGtk(win))
            return false;
        const byName = TARGETS.some((t) => {
            const token = this._norm(t);
            if (wmClass.includes(token))
                return true;
            // Short tokens ('code') match the class only: as a title prefix
            // they would catch unrelated windows ("Codeforces - ...").
            return token.length > 4 && title.startsWith(token);
        });
        if (!byName && BROWSERS.has(wmClass))
            return false;
        return byName || this._processLooksCustom(win);
    }

    _pidOf(win) {
        return win.get_pid?.() ?? win.get_process_id?.() ?? 0;
    }

    // GTK windows already get glass buttons in their title bar.
    // Drawing an overlay on them adds a second set. Blick (GTK 4) was
    // the proof: it received both sets. We detect GTK by the loaded
    // libraries in /proc/<pid>/maps, so native and AppImage GTK apps
    // are all excluded, including those whose class matches a target.
    _processIsGtk(win) {
        const pid = this._pidOf(win);
        if (!pid)
            return false;
        this._gtkCache ??= new Map();
        if (this._gtkCache.has(pid))
            return this._gtkCache.get(pid);
        let isGtk = false;
        try {
            const data = GLib.file_get_contents(`/proc/${pid}/maps`)[1];
            const text = new TextDecoder().decode(data);
            isGtk = /libgtk-3\.so|libgtk-4\.so|libadwaita/.test(text);
        } catch {}
        if (this._gtkCache.size > 128)
            this._gtkCache.clear();
        this._gtkCache.set(pid, isGtk);
        return isGtk;
    }

    // Electron main processes (and Zapfast's custom binary) have no GTK
    // title bar for windowButtons.js to restyle. When Mutter reports the
    // window's pid, /proc/<pid>/exe + cmdline tell those apps apart from
    // GTK apps, which keeps this overlay off windows that already show
    // the glass buttons. Renderer children (--type=...) are not window
    // owners, so a main-process cmdline is what we inspect.
    _readProc(pid, name) {
        try {
            const [ok, bytes] = GLib.file_get_contents(`/proc/${pid}/${name}`);
            return ok ? new TextDecoder().decode(bytes) : '';
        } catch {
            return '';
        }
    }

    _processLooksCustom(win) {
        try {
            const pid = win.get_pid?.() ?? win.get_process_id?.() ?? 0;
            if (!pid)
                return false;
            if (this._pidCache?.has(pid))
                return this._pidCache.get(pid);

            let hay = '';
            try {
                hay += GLib.file_read_link(`/proc/${pid}/exe`) + ' ';
            } catch { /* hidepid or gone */ }
            hay += this._readProc(pid, 'cmdline').replace(/\0/g, ' ') + ' ';
            hay += this._readProc(pid, 'environ').replace(/\0/g, ' ');
            hay = hay.toLowerCase();

            let custom = !hay.includes('--type=') && (TARGETS.some((t) => {
                const token = this._norm(t);
                return token.length > 3 && hay.includes(token);
            }) || hay.includes('electron') || hay.includes('chromium'));

            if (!custom) {
                // Every packaged Electron/Chromium app spawns children
                // (zygote, then renderer/gpu processes) whose cmdline
                // carries --type=. That is true whatever the main binary
                // is called, so it identifies Electron apps the name
                // list has never seen. GTK apps do not do this.
                const ppidOf = new Map();
                try {
                    for (const name of GLib.file_read_link('/proc') ? [] : []) {}
                } catch {}
                let names = [];
                try {
                    const dir = Gio.File.new_for_path('/proc');
                    const en = dir.enumerate_children('standard::name', Gio.FileQueryInfoFlags.NONE, null);
                    let info;
                    while ((info = en.next_file(null)))
                        names.push(info.get_name());
                } catch {}
                for (const name of names) {
                    if (!/^\d+$/.test(name))
                        continue;
                    const childPid = Number(name);
                    if (childPid === pid)
                        continue;
                    const stat = this._readProc(childPid, 'stat');
                    const closeParen = stat.lastIndexOf(')');
                    if (closeParen < 0)
                        continue;
                    const fields = stat.slice(closeParen + 1).trim().split(/\s+/);
                    const ppid = Number(fields[1]);
                    if (ppid === pid)
                        ppidOf.set(childPid, ppid);
                    else if (ppidOf.has(ppid))
                        ppidOf.set(childPid, ppid);
                }
                for (const childPid of ppidOf.keys()) {
                    if (this._readProc(childPid, 'cmdline').includes('--type=')) {
                        custom = true;
                        break;
                    }
                }
            }

            if (custom) {
                this._pidCache ??= new Map();
                if (this._pidCache.size > 64)
                    this._pidCache.clear();
                this._pidCache.set(pid, custom);
            }
            return custom;
        } catch {
            return false;
        }
    }

    _track(win, isRetry = false) {
        if (!win || this._entries.has(win))
            return;
        if (!this._isTarget(win)) {
            // The app may still be starting: its title, class or child
            // processes can change in the first seconds. Retry on a
            // few delays, and also whenever the title changes.
            if (!isRetry) {
                const token = {};
                win.connectObject('notify::title', () => this._track(win, true), token);
                for (const ms of [900, 3000, 8000]) {
                    GLib.timeout_add(GLib.PRIORITY_DEFAULT, ms, () => {
                        if (this._settings && !this._entries.has(win) && this._isTarget(win)) {
                            try { win.disconnectObject(token); } catch {}
                            this._track(win, true);
                        }
                        return GLib.SOURCE_REMOVE;
                    });
                }
            }
            return;
        }

        const token = {};
        // St.BoxLayout has no `spacing` property in GNOME 50: the gap
        // comes from CSS (`spacing` in the theme node, set below).
        // Liquid-glass pill behind the buttons, macOS 27 style.
        const container = new St.BoxLayout({
            reactive: false, can_focus: false,
            style: `spacing: ${SPACING}px; padding: 4px 8px;`,
        });
        Main.layoutManager.uiGroup.add_child(container);

        const cover = new St.Widget({
            style: 'background-color: rgba(0,0,0,0); border: none;',
        });
        cover.set_size(176, 30);
        Main.layoutManager.uiGroup.add_child(cover);

        const entry = {
            win, token, container, cover, buttons: new Map(),
            hovered: null, pressed: null,
        };

        for (const kind of BUTTONS) {
            const button = new St.Button({reactive: true, can_focus: false});
            button.connect('clicked', () => this._activate(entry, kind));
            button.connect('enter-event', () => {
                entry.hovered = kind;
                this._refresh(entry);
                return Clutter.EVENT_PROPAGATE;
            });
            button.connect('leave-event', () => {
                if (entry.hovered === kind)
                    entry.hovered = null;
                this._refresh(entry);
                return Clutter.EVENT_PROPAGATE;
            });
            button.connect('button-press-event', () => {
                entry.pressed = kind;
                this._refresh(entry);
                return Clutter.EVENT_PROPAGATE;
            });
            button.connect('button-release-event', () => {
                if (entry.pressed === kind)
                    entry.pressed = null;
                this._refresh(entry);
                return Clutter.EVENT_PROPAGATE;
            });
            entry.buttons.set(kind, button);
            container.add_child(button);
        }

        win.connectObject('position-changed', () => this._sync(entry), token);
        win.connectObject('size-changed', () => this._sync(entry), token);
        win.connectObject('notify::minimized', () => this._sync(entry), token);
        win.connectObject('workspace-changed', () => this._sync(entry), token);
        win.connectObject('unmanaging', () => this._destroyEntry(entry), token);
        this._entries.set(win, entry);
        this._sync(entry);
    }

    _activate(entry, kind) {
        const win = entry.win;
        if (kind === 'close')
            win.delete(global.get_current_time());
        else if (kind === 'minimize')
            win.minimize();
        else if (kind === 'maximize') {
            if (win.maximized_horizontally || win.maximized_vertically)
                win.unmaximize(Meta.MaximizeFlags.BOTH);
            else
                win.maximize(Meta.MaximizeFlags.BOTH);
        }
    }

    // The covered box holds the app's own top-right window buttons:
    // 4 cells of 44 px, the usual GNOME/Electron size. It must read as
    // part of the title bar, never as a black or white patch. The old
    // code painted pure #111111/#ffffff, which mismatched gradients,
    // blur and effects and showed up as a dark rectangle (the "black
    // things" the user reported).
    //
    // Fix: sample the *exact* average colour of the strip the cover
    // will occupy BEFORE covering it, use that colour as the fill, and
    // round only the inner corner so the seam disappears. When the
    // sample is unavailable we stay transparent, so no patch shows.
    async _makeCover(entry) {
        const win = entry.win;
        const CL = 'rgba(0,0,0,0)';
        const cover = entry.cover;
        if (!cover)
            return;
        const seq = (entry._coverSeq = (entry._coverSeq ?? 0) + 1);
        let avg = null;
        try {
            const actor = global.get_window_actors().find((a) => a.meta_window === win);
            const rect = actor ? screenRect(actor) : null;
            if (rect && rect[2] > 200) {
                const strip = [rect[0] + rect[2] - 176, rect[1], 176, 32];
                avg = await sampleAreaColor(strip);
            }
        } catch {}
        if (seq !== entry._coverSeq || cover !== entry.cover)
            return;
        const color = (avg && avg.r !== undefined)
            ? `rgb(${Math.round(avg.r)},${Math.round(avg.g)},${Math.round(avg.b)})`
            : null;
        if (color === null) {
            // No sample: keep the cover hidden so no patch shows.
            entry._coverReady = false;
            cover.visible = false;
            cover.set_style(`background-color: ${CL}; border: none; border-radius: 0;`);
            return;
        }
        entry._coverColor = color;
        entry._coverReady = true;
        cover.set_style(`background-color: ${color}; border: none; border-radius: 0 0 0 8px;`);
        cover.visible = true;
    }

    _sync(entry) {
        const win = entry.win;
        const activeWs = global.workspace_manager.get_active_workspace();
        const onWorkspace = !win.get_workspace() || win.get_workspace() === activeWs;
        const actor = global.get_window_actors().find((a) => a.meta_window === win);
        entry.actor = actor ?? null;
        const show = this._enabled && onWorkspace && !win.minimized &&
            !win.fullscreen && (!actor || actor.is_visible());
        entry.container.visible = show;
        if (show) {
            const rect = win.get_frame_rect();
            entry.container.set_position(rect.x + PAD_X, rect.y + PAD_Y);
            entry.container.get_parent()?.set_child_above_sibling(entry.container, null);
            if (entry.cover) {
                entry.cover.visible = false;
            }
        } else if (entry.cover) {
            entry.cover.visible = false;
            entry._coverReady = false;
        }
        this._refresh(entry);
    }

    _refresh(entry) {
        const win = entry.win;
        const focused = global.display.focus_window === win;
        const maximized = win.maximized_horizontally || win.maximized_vertically;
        for (const [kind, button] of entry.buttons) {
            const name = kind === 'maximize' && maximized ? 'restore' : kind;
            let state = '';
            if (entry.pressed === kind)
                state = '-active';
            else if (entry.hovered === kind)
                state = '-hover';
            else if (!focused)
                state = '-backdrop';
            button.set_style(
                `background-image: url("${this._iconBase}button-${name}${state}.png"); ` +
                `background-size: ${SIZE}px ${SIZE}px; ` +
                `width: ${SIZE}px; height: ${SIZE}px; ` +
                'border: none; box-shadow: none; padding: 0; margin: 0;');
        }
    }

    _destroyEntry(entry) {
        if (!this._entries.delete(entry.win))
            return;
        try { entry.win.disconnectObject(entry.token); } catch {}
        try { entry.container.destroy(); } catch {}
        try { entry.cover?.destroy(); } catch {}
    }
}
