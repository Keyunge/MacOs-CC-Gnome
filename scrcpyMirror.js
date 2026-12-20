// SPDX-License-Identifier: MIT
//
// iPhone Mirroring style session for scrcpy (Android, USB or ADB over TCP)
// and UxPlay (iPhone, AirPlay over Wi-Fi).
//
// On Wayland a GTK window cannot be placed at an exact position over another
// client's window, and xdwl/xdg portals give no such placement either. The
// floating glass bar is therefore drawn by the Shell itself, anchored to the
// mirrored window: it follows move/resize exactly, stays above even an
// always-on-top window, and never intercepts clicks while hidden.

import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import GObject from 'gi://GObject';
import St from 'gi://St';

import * as Main from 'resource:///org/gnome/shell/ui/main.js';

const LOG_PREFIX = '[macos-control-center]';
const WINDOW_TITLE = 'macOS Mirroring';
const BAR_HEIGHT = 36;
const POLL_MS = 500;
const STATE_POLL_MS = 1500;

const MATCH_RE = /scrcpy|uxplay|macos mirroring/i;

function findProgram(name) {
    return GLib.find_program_in_path(name);
}

function isMirrorWindow(window) {
    if (!window)
        return false;
    try {
        const wmClass = window.get_wm_class?.() ?? '';
        const title = window.get_title?.() ?? '';
        return MATCH_RE.test(wmClass) || MATCH_RE.test(title);
    } catch {
        return false;
    }
}

/**
 * Owns one mirrored session: the scrcpy/UxPlay process, the window watcher
 * and the floating glass bar anchored to that window.
 */
export class ScrcpyMirror {
    /**
     * @param {object} extension the extension instance (for path/logging)
     * @param {object} [callbacks]
     * @param {(running: boolean, mode: string|null) => void} [callbacks.onStateChange]
     */
    constructor(extension, {onStateChange = null} = {}) {
        this._extension = extension;
        this._onStateChange = onStateChange;

        this._proc = null;
        this._mode = null; // 'android' | 'iphone'
        this._serial = null;
        this._window = null;
        this._windowSignals = [];
        this._displaySignal = 0;
        this._pollId = 0;
        this._statePollId = 0;
        this._bar = null;
        this._barVisible = false;
        this._barHovered = false;
        this._pinned = true; // always-on-top is the default, like iPhone Mirroring
        this._destroyed = false;
        this._running = false;
    }

    enable() {
        this._buildBar();

        const display = global.display;
        if (display) {
            this._displaySignal = display.connect('window-created',
                (_display, window) => this._maybeAttach(window));
        }

        this._scanWindows();
        this._pollId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, POLL_MS, () => {
            this._tick();
            return !this._destroyed;
        });
        this._statePollId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, STATE_POLL_MS, () => {
            this._syncState();
            return !this._destroyed;
        });
        this._syncState();
    }

    destroy() {
        this._destroyed = true;

        if (this._pollId) {
            GLib.source_remove(this._pollId);
            this._pollId = 0;
        }
        if (this._statePollId) {
            GLib.source_remove(this._statePollId);
            this._statePollId = 0;
        }
        if (this._displaySignal && global.display) {
            global.display.disconnect(this._displaySignal);
            this._displaySignal = 0;
        }

        this._detachWindow();
        this._bar?.destroy();
        this._bar = null;
        // The mirrored process is the user's session: it keeps running.
        this._proc = null;
        this._extension = null;
        this._onStateChange = null;
    }

    /** @returns {boolean} */
    isRunning() {
        return this._running || this._proc !== null || this._window !== null;
    }

    /** @returns {string|null} 'android' | 'iphone' | null */
    get mode() {
        return this._mode;
    }

    /* -------------------------------------------------------------- actions */

    /** Focus the session, or start one: Android if adb sees a device, else iPhone. */
    async startAuto() {
        if (this.isRunning()) {
            this.focus();
            return;
        }

        const serial = await this._firstAdbSerial();
        if (serial)
            this.startAndroid(serial);
        else
            this.startIphone();
    }

    /** @param {string|null} [serial] adb serial; null lets scrcpy pick */
    startAndroid(serial = null) {
        if (this.isRunning()) {
            this.focus();
            return;
        }

        const scrcpy = findProgram('scrcpy');
        if (!scrcpy) {
            Main.notify('iPhone Mirroring', 'scrcpy is not installed.');
            return;
        }

        const argv = [scrcpy, '--window-borderless', '--always-on-top',
            '--window-title=' + WINDOW_TITLE, '--stay-awake', '--turn-screen-off'];
        if (serial)
            argv.push('-s', serial);

        this._serial = serial;
        this._spawn(argv, 'android');
    }

    startIphone() {
        if (this.isRunning()) {
            this.focus();
            return;
        }

        const uxplay = findProgram('uxplay');
        if (!uxplay) {
            Main.notify('iPhone Mirroring',
                'UxPlay is not installed. Install it (package: uxplay) to mirror an iPhone over Wi-Fi.');
            return;
        }

        this._spawn([uxplay, '-n', WINDOW_TITLE], 'iphone');
    }

    /** Stop the process we started (window delete alone may not end UxPlay). */
    stop() {
        const proc = this._proc;
        this._proc = null;
        this._mode = null;
        this._syncState();

        if (!proc)
            return;
        try {
            proc.force_exit();
        } catch {
            try {
                proc.send_signal(GLib.SIGTERM);
            } catch (e) {
                console.debug(`${LOG_PREFIX} mirror stop: ${e.message}`);
            }
        }
    }

    /** Focus and raise the mirrored window. */
    focus() {
        const window = this._window;
        if (!window)
            return;
        try {
            if (window.minimized)
                window.unminimize();
            window.activate(global.get_current_time());
            window.raise();
        } catch (e) {
            console.debug(`${LOG_PREFIX} mirror focus: ${e.message}`);
        }
    }

    /**
     * Connect an Android device over TCP/IP, then mirror it.
     * @param {string} target host, optionally host:port
     */
    async adbConnect(target) {
        const address = target.trim();
        if (!address)
            return;

        const adb = findProgram('adb');
        if (!adb) {
            Main.notify('iPhone Mirroring', 'adb is not installed.');
            return;
        }

        const endpoint = address.includes(':') ? address : `${address}:5555`;
        const [ok, out] = await this._runCapture([adb, 'connect', endpoint]);
        if (!ok || !/connected/.test(out ?? '')) {
            Main.notify('iPhone Mirroring', `Could not connect to ${endpoint}.`);
            return;
        }

        this.startAndroid(endpoint);
    }

    /* ------------------------------------------------------- Android remote */

    async _sendKeyevent(keycode) {
        const serial = this._serial ?? await this._firstAdbSerial();
        if (!serial)
            return;
        const adb = findProgram('adb');
        if (!adb)
            return;
        try {
            const proc = Gio.Subprocess.new(
                [adb, '-s', serial, 'shell', 'input', 'keyevent', String(keycode)],
                Gio.SubprocessFlags.STDOUT_SILENCE | Gio.SubprocessFlags.STDERR_SILENCE);
            proc.wait_async(null, () => {});
        } catch (e) {
            console.debug(`${LOG_PREFIX} mirror keyevent: ${e.message}`);
        }
    }

    async _toggleRotate() {
        const serial = this._serial ?? await this._firstAdbSerial();
        const adb = findProgram('adb');
        if (!serial || !adb)
            return;

        const [ok, out] = await this._runCapture(
            [adb, '-s', serial, 'shell', 'settings', 'get', 'system', 'user_rotation']);
        const current = parseInt((out ?? '').trim(), 10);
        const next = current === 1 ? 0 : 1;
        try {
            Gio.Subprocess.new([adb, '-s', serial, 'shell', 'settings', 'put',
                'system', 'accelerometer_rotation', '0'], Gio.SubprocessFlags.NONE);
            Gio.Subprocess.new([adb, '-s', serial, 'shell', 'settings', 'put',
                'system', 'user_rotation', String(next)], Gio.SubprocessFlags.NONE);
        } catch (e) {
            console.debug(`${LOG_PREFIX} mirror rotate: ${e.message}`);
        }
    }

    /* ------------------------------------------------------------ processes */

    /**
     * @param {string[]} argv
     * @param {'android'|'iphone'} mode
     */
    _spawn(argv, mode) {
        try {
            const proc = Gio.Subprocess.new(argv,
                Gio.SubprocessFlags.STDOUT_SILENCE | Gio.SubprocessFlags.STDERR_PIPE);
            this._proc = proc;
            this._mode = mode;
            this._pinned = true;
            proc.wait_async(null, (process, result) => {
                try {
                    process.wait_finish(result);
                } catch {
                    // A failed start (no device, busy port) lands here too.
                }
                if (this._destroyed)
                    return;
                if (this._proc === process) {
                    this._proc = null;
                    this._mode = null;
                }
                this._syncState();
            });
            this._syncState();
        } catch (e) {
            console.warn(`${LOG_PREFIX} could not start ${argv[0]}: ${e.message}`);
            Main.notify('iPhone Mirroring', `Could not start ${argv[0]}: ${e.message}`);
        }
    }

    /** @returns {Promise<[boolean, string]>} */
    async _runCapture(argv) {
        return new Promise(resolve => {
            let proc;
            try {
                proc = Gio.Subprocess.new(argv, Gio.SubprocessFlags.STDOUT_PIPE |
                    Gio.SubprocessFlags.STDERR_PIPE);
            } catch {
                resolve([false, '']);
                return;
            }
            proc.communicate_utf8_async(null, null, (process, result) => {
                try {
                    const [success, out] = process.communicate_utf8_finish(result);
                    resolve([success, out ?? '']);
                } catch {
                    resolve([false, '']);
                }
            });
        });
    }

    /** @returns {Promise<string|null>} */
    async _firstAdbSerial() {
        const adb = findProgram('adb');
        if (!adb)
            return null;
        const [ok, out] = await this._runCapture([adb, 'devices']);
        if (!ok)
            return null;
        for (const line of (out ?? '').split('\n')) {
            const match = line.trim().match(/^(\S+)\s+device$/);
            if (match)
                return match[1];
        }
        return null;
    }

    _syncState() {
        if (this._destroyed)
            return;
        const running = this._proc !== null || this._window !== null;
        if (running === this._running && (running === false || this._mode === this._lastMode))
            return;
        this._running = running;
        this._lastMode = this._mode;
        try {
            this._onStateChange?.(running, this._mode);
        } catch (e) {
            console.debug(`${LOG_PREFIX} mirror state callback: ${e.message}`);
        }
    }

    /* -------------------------------------------------------------- windows */

    _scanWindows() {
        try {
            for (const actor of global.get_window_actors()) {
                const window = actor.get_meta_window?.();
                if (window && this._maybeAttach(window))
                    break;
            }
        } catch (e) {
            console.debug(`${LOG_PREFIX} mirror scan: ${e.message}`);
        }
    }

    /** @returns {boolean} true when this window was attached */
    _maybeAttach(window) {
        if (this._destroyed || this._window || !isMirrorWindow(window))
            return false;

        this._window = window;
        if (!this._mode)
            this._mode = /uxplay/i.test(window.get_wm_class?.() ?? '') ? 'iphone' : 'android';

        try {
            window.make_above();
        } catch {
            // The process already asked for always-on-top; this is best effort.
        }

        const moved = () => this._placeBar();
        this._windowSignals = [
            window.connect('position-changed', moved),
            window.connect('size-changed', moved),
            window.connect('unmanaged', () => this._detachWindow()),
        ];
        this._syncAndroidButtons();
        this._placeBar();
        this._syncState();
        return true;
    }

    _detachWindow() {
        for (const id of this._windowSignals) {
            try {
                this._window?.disconnect(id);
            } catch {
                // The window may already be gone.
            }
        }
        this._windowSignals = [];
        this._window = null;
        this._hideBar(true);
        this._syncState();
    }

    /* ------------------------------------------------------------------- bar */

    _buildBar() {
        if (this._bar)
            return;

        const bar = new St.Widget({
            style_class: 'macos-mirror-bar',
            layout_manager: new Clutter.BinLayout(),
            reactive: true,
            visible: false,
        });

        const row = new St.BoxLayout({
            style_class: 'macos-mirror-bar-row',
            orientation: Clutter.Orientation.HORIZONTAL,
            x_expand: true,
            y_expand: true,
        });
        bar.add_child(row);

        // Left: window lights — close, minimize, pin (always-on-top).
        const lights = new St.BoxLayout({
            style_class: 'macos-mirror-lights',
            orientation: Clutter.Orientation.HORIZONTAL,
            y_align: Clutter.ActorAlign.CENTER,
        });
        row.add_child(lights);

        const makeLight = (kind, label, accessibleName, onClick) => {
            const button = new St.Button({
                style_class: `macos-mirror-light macos-mirror-light-${kind}`,
                accessible_name: accessibleName,
                can_focus: false,
                reactive: true,
                track_hover: true,
                child: new St.Label({
                    text: label,
                    style_class: 'macos-mirror-light-glyph',
                    x_align: Clutter.ActorAlign.CENTER,
                    y_align: Clutter.ActorAlign.CENTER,
                }),
            });
            button.connect('clicked', onClick);
            lights.add_child(button);
            return button;
        };

        makeLight('close', '×', 'Close mirror', () => {
            const window = this._window;
            try {
                window?.delete(global.get_current_time());
            } catch {
                // Fall through to the process stop below.
            }
            GLib.timeout_add(GLib.PRIORITY_DEFAULT, 400, () => {
                if (!this._destroyed)
                    this.stop();
                return GLib.SOURCE_REMOVE;
            });
        });
        makeLight('minimize', '−', 'Minimize mirror', () => {
            try {
                this._window?.minimize();
            } catch (e) {
                console.debug(`${LOG_PREFIX} mirror minimize: ${e.message}`);
            }
        });
        this._pinButton = makeLight('pin', '+', 'Toggle always on top', () => this._togglePin());
        this._pinButton.add_style_class_name('macos-mirror-light-pinned');

        const spacer = new St.Widget({x_expand: true});
        row.add_child(spacer);

        // Right: Android quick controls (hidden for an iPhone session).
        const actions = new St.BoxLayout({
            style_class: 'macos-mirror-actions',
            orientation: Clutter.Orientation.HORIZONTAL,
            y_align: Clutter.ActorAlign.CENTER,
        });
        row.add_child(actions);
        this._actionsBox = actions;

        const makeAction = (iconName, accessibleName, onClick) => {
            const button = new St.Button({
                style_class: 'macos-mirror-action',
                accessible_name: accessibleName,
                can_focus: false,
                reactive: true,
                track_hover: true,
                child: new St.Icon({
                    icon_name: iconName,
                    icon_size: 16,
                    style_class: 'macos-mirror-action-icon',
                }),
            });
            button.connect('clicked', onClick);
            actions.add_child(button);
            return button;
        };

        makeAction('go-home-symbolic', 'Android Home', () => this._sendKeyevent(3));
        makeAction('view-app-grid-symbolic', 'Android app switcher', () => this._sendKeyevent(187));
        makeAction('object-rotate-right-symbolic', 'Rotate Android screen', () => this._toggleRotate());

        bar.connect('enter-event', () => {
            this._barHovered = true;
            return Clutter.EVENT_PROPAGATE;
        });
        bar.connect('leave-event', () => {
            this._barHovered = false;
            return Clutter.EVENT_PROPAGATE;
        });

        Main.uiGroup.add_child(bar);
        this._bar = bar;
    }

    /** Position the bar on the top edge of the mirrored window. */
    _placeBar() {
        if (!this._bar || !this._window)
            return;
        try {
            const rect = this._window.get_frame_rect();
            this._bar.set_position(rect.x, rect.y);
            this._bar.set_size(rect.width, BAR_HEIGHT);
        } catch {
            // Window is going away; unmanaged() will detach us.
        }
    }

    _syncAndroidButtons() {
        if (this._actionsBox)
            this._actionsBox.visible = this._mode !== 'iphone';
    }

    _togglePin() {
        const window = this._window;
        if (!window)
            return;
        this._pinned = !this._pinned;
        try {
            if (this._pinned)
                window.make_above();
            else
                window.unmake_above();
        } catch (e) {
            console.debug(`${LOG_PREFIX} mirror pin: ${e.message}`);
        }
        if (this._pinButton) { if (this._pinned) this._pinButton.add_style_class_name('macos-mirror-light-pinned'); else this._pinButton.remove_style_class_name('macos-mirror-light-pinned'); }
    }

    _showBar() {
        if (!this._bar || this._barVisible)
            return;
        this._barVisible = true;
        this._placeBar();
        this._bar.remove_all_transitions();
        this._bar.set({opacity: 0, translation_y: 0});
        this._bar.show();
        this._bar.ease({
            opacity: 255,
            duration: 180,
            mode: Clutter.AnimationMode.EASE_OUT_CUBIC,
        });
    }

    _hideBar(immediate = false) {
        if (!this._bar || !this._barVisible)
            return;
        this._barVisible = false;
        this._bar.remove_all_transitions();
        if (immediate) {
            this._bar.set({opacity: 0, translation_y: 0});
            this._bar.hide();
            return;
        }
        this._bar.ease({
            opacity: 0,
            duration: 120,
            mode: Clutter.AnimationMode.EASE_IN_CUBIC,
            onComplete: () => {
                if (!this._destroyed && !this._barVisible)
                    this._bar?.hide();
            },
        });
    }

    /* ----------------------------------------------------------------- hover */

    _pointerInside() {
        if (!this._window)
            return false;
        try {
            const [px, py] = global.get_pointer();
            const rect = this._window.get_frame_rect();
            const inBar = this._barVisible && this._barHovered;
            return (px >= rect.x && px <= rect.x + rect.width &&
                    py >= rect.y && py <= rect.y + rect.height) || inBar;
        } catch {
            return false;
        }
    }

    _tick() {
        if (!this._window) {
            this._scanWindows();
            return;
        }
        if (this._window.minimized) {
            this._hideBar();
            return;
        }
        if (this._pointerInside())
            this._showBar();
        else
            this._hideBar();
    }
}
