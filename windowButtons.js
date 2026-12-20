// SPDX-License-Identifier: MIT
//
// macOS-style traffic-light window buttons for other applications.
//
// A GNOME Shell extension cannot paint the title bar of a GTK application, but
// GTK reads a user stylesheet from $XDG_CONFIG_HOME/gtk-3.0/gtk.css and
// $XDG_CONFIG_HOME/gtk-4.0/gtk.css. Writing a managed block there restyles the
// window controls of ANY GTK app (deb, AppImage, and Flatpak apps, whose
// sandboxed home is ~/.var/app/<id>, so the same files are written inside each
// app's own config folder).
//
// The buttons are the glass PNG set from Kiwi (is not Apple)
// icons/titlebuttons-glass-*, copied into this extension under
// icons/titlebuttons-glass/ and referenced by absolute file:// URL, so the
// images load the same way from the host config, a Flatpak sandbox home
// (same host filesystem) and an isolated AppImage config home. Kiwi paints
// the disc as a centred background image instead of a filled box, so the
// buttons stay round on the tall Adwaita button widget (no stretched height,
// no square corners).
//
// The window buttons are moved to the left with GTK's decoration layout, which
// comes from org.gnome.desktop.wm.preferences button-layout. The previous value
// is restored when the switch goes off. Apps with their own title bar
// (Chromium/Electron/VS Code) keep their own buttons; only GTK apps change.

import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

const INTERFACE_SCHEMA = 'org.gnome.desktop.interface';
const WM_SCHEMA = 'org.gnome.desktop.wm.preferences';
const WINDOW_BUTTONS_LAYOUT = 'close,minimize,maximize:';
const CSS_START = '/* macOS Control Center: window buttons: start */';
const CSS_END = '/* macOS Control Center: window buttons: end */';

function optionalSettings(schemaId) {
    const source = Gio.SettingsSchemaSource.get_default();
    const schema = source?.lookup(schemaId, true);
    return schema ? new Gio.Settings({settings_schema: schema}) : null;
}

function readText(path) {
    try {
        const [ok, bytes] = GLib.file_get_contents(path);
        return ok ? new TextDecoder().decode(bytes) : null;
    } catch {
        return null;
    }
}

function stripManagedBlock(text) {
    const start = text.indexOf(CSS_START);
    if (start === -1)
        return text;
    const end = text.indexOf(CSS_END, start);
    if (end === -1)
        return text.slice(0, start);
    return text.slice(0, start) + text.slice(end + CSS_END.length);
}

function writeManagedBlock(path, block) {
    const existing = readText(path) ?? '';
    const base = stripManagedBlock(existing);
    const kept = base.trimEnd();
    const content = kept ? `${kept}\n\n${block}\n` : `${block}\n`;
    if (existing === content)
        return;
    GLib.mkdir_with_parents(GLib.path_get_dirname(path), 0o755);
    GLib.file_set_contents(path, content);
}

function removeManagedBlock(path) {
    const existing = readText(path);
    if (existing === null)
        return;
    const next = stripManagedBlock(existing);
    if (next === existing)
        return;
    GLib.file_set_contents(path, next.trim() === '' ? '' : next);
}


// import.meta.url is a file:// URL. The URL constructor is not available
// in the Shell GJS context, so parse the prefix by hand.
function moduleDirPath() {
    try {
        let u = String(import.meta.url ?? '');
        if (u.startsWith('file://'))
            u = u.slice('file://'.length);
        if (!u.startsWith('/'))
            u = '/' + u.replace(/^[^/]+\//, '');
        return GLib.path_get_dirname(decodeURIComponent(u));
    } catch {
        return GLib.build_filenamev([GLib.get_home_dir(), '.local', 'share',
            'gnome-shell', 'extensions', 'macos-control-center@keyunge.dev']);
    }
}

/**
 * The managed stylesheet: the Kiwi glass button set, applied to every GTK
 * app. GTK3 uses headerbar button.titlebutton; GTK4 and libadwaita use
 * windowcontrols button. Icons are the PNG files in
 * icons/titlebuttons-glass/, referenced by absolute file:// URL.
 *
 * @param {string} iconBase base file:// URL of icons/titlebuttons-glass/
 * @param {boolean} gtk4 write the GTK 4 rules instead of the GTK 3 rules
 * @returns {string}
 */
export function buildCss(iconBase, gtk4 = true) {
    const buttons = ['close', 'minimize', 'maximize'];
    const img = (name) =>
        `-gtk-scaled(url("${iconBase}button-${name}.png"), url("${iconBase}button-${name}@2.png"))`;
    const sizeRule = gtk4
        ? 'windowcontrols button {\n    min-width: 16px;\n    min-height: 16px;\n    background-size: 16px 16px;\n    background-repeat: no-repeat;\n    background-position: center;\n    padding: 1px;\n    margin: 0 3px;\n    border: none;\n    background-color: transparent;\n    box-shadow: inset 0 1px 0 rgba(255,255,255,0.40), 0 1px 2px rgba(0,0,0,0.18);\n    color: transparent;\n    transition: box-shadow 120ms ease;\n}'
        : 'window headerbar button.titlebutton,\nwindow .titlebar button.titlebutton {\n    min-width: 16px;\n    min-height: 16px;\n    background-size: 16px 16px;\n    background-repeat: no-repeat;\n    background-position: center;\n    padding: 1px;\n    margin: 0 3px;\n    border: none;\n    border-radius: 8px;\n    background-color: transparent;\n    box-shadow: inset 0 1px 0 rgba(255,255,255,0.40), 0 1px 2px rgba(0,0,0,0.18);\n    color: transparent;\n    transition: box-shadow 120ms ease;\n}';
    const clearImageRule = gtk4
        ? 'windowcontrols button > image {\n    opacity: 0;\n    padding: 0;\n    margin: 0;\n}'
        : 'window headerbar button.titlebutton > image,\nwindow .titlebar button.titlebutton > image {\n    opacity: 0;\n    padding: 0;\n    margin: 0;\n}';
    const activeRule = gtk4
        ? 'windowcontrols button:active {\n    background-size: 16px 16px;\n}'
        : 'window headerbar button.titlebutton:active,\nwindow .titlebar button.titlebutton:active {\n    background-size: 16px 16px;\n}';
    const rule = (selectors, name) =>
        `${selectors.join(',\n')} {\n    background-image: ${img(name)};\n}`;
    const baseRules = buttons.map((name) => {
        if (gtk4) {
            return [
                rule(['windowcontrols button.' + name], name),
                rule(['windowcontrols button.' + name + ':backdrop'], name + '-backdrop'),
                rule(['windowcontrols button.' + name + ':hover',
                      'windowcontrols:hover button.' + name,
                      'windowcontrols:hover button.' + name + ':backdrop'], name + '-hover'),
                rule(['windowcontrols button.' + name + ':backdrop:hover'], name + '-hover'),
                rule(['windowcontrols button.' + name + ':active',
                      'windowcontrols:hover button.' + name + ':active'], name + '-active'),
            ].join('\n\n');
        }
        const p = ['window headerbar button.titlebutton', 'window .titlebar button.titlebutton'];
        const sel = (suffix) => p.map((x) => x + '.' + suffix);
        return [
            rule(sel(name), name),
            rule(sel(name + ':backdrop'), name + '-backdrop'),
            rule([...sel(name + ':hover'), ...sel(name + ':backdrop:hover')], name + '-hover'),
            rule(sel(name + ':active'), name + '-active'),
        ].join('\n\n');
    }).join('\n\n');
    const restoreRules = gtk4
        ? [
            rule(['.fullscreen windowcontrols button.maximize',
                  '.maximized windowcontrols button.maximize'], 'restore'),
            rule(['.fullscreen windowcontrols button.maximize:backdrop',
                  '.maximized windowcontrols button.maximize:backdrop'], 'restore-backdrop'),
            rule(['.fullscreen windowcontrols button.maximize:hover',
                  '.maximized windowcontrols button.maximize:hover',
                  '.fullscreen windowcontrols:hover button.maximize',
                  '.maximized windowcontrols:hover button.maximize'], 'restore-hover'),
            rule(['.fullscreen windowcontrols button.maximize:active',
                  '.maximized windowcontrols button.maximize:active'], 'restore-active'),
          ].join('\n\n')
        : [
            rule(['.fullscreen window headerbar button.titlebutton.maximize',
                  '.fullscreen window .titlebar button.titlebutton.maximize',
                  '.maximized window headerbar button.titlebutton.maximize',
                  '.maximized window .titlebar button.titlebutton.maximize'], 'restore'),
            rule(['.fullscreen window headerbar button.titlebutton.maximize:hover',
                  '.maximized window headerbar button.titlebutton.maximize:hover',
                  '.fullscreen window .titlebar button.titlebutton.maximize:hover',
                  '.maximized window .titlebar button.titlebutton.maximize:hover'], 'restore-hover'),
            rule(['.fullscreen window headerbar button.titlebutton.maximize:backdrop',
                  '.fullscreen window .titlebar button.titlebutton.maximize:backdrop',
                  '.maximized window headerbar button.titlebutton.maximize:backdrop',
                  '.maximized window .titlebar button.titlebutton.maximize:backdrop'], 'restore-backdrop'),
            rule(['.fullscreen window headerbar button.titlebutton.maximize:active',
                  '.fullscreen window .titlebar button.titlebutton.maximize:active',
                  '.maximized window headerbar button.titlebutton.maximize:active',
                  '.maximized window .titlebar button.titlebutton.maximize:active'], 'restore-active'),
          ].join('\n\n');
    return CSS_START + '\n/* Written by the macOS Control Center extension. Turn it off with the\n * "Window buttons" switch in the extension preferences. */\n\n' +
        sizeRule + '\n\n' + clearImageRule + '\n\n' + activeRule + '\n\n' + baseRules + '\n\n' + restoreRules + '\n' + CSS_END;
}

export class WindowButtons {
    /**
     * @param {Gio.Settings} settings the extension settings
     */
    constructor(settings) {
        this._settings = settings;
        this._interface = optionalSettings(INTERFACE_SCHEMA);
        this._wm = optionalSettings(WM_SCHEMA);
        this._signalIds = [];
        this._savedLayout = null;
        this._active = false;
    }

    enable() {
        if (!this._settings)
            return;

        this._signalIds.push(this._settings.connect(
            'changed::window-buttons-enabled', () => this._sync()));
        this._signalIds.push(this._settings.connect(
            'changed::window-buttons-style', () => this._sync()));
        if (this._interface?.settings_schema.has_key('color-scheme')) {
            this._signalIds.push(this._interface.connect(
                'changed::color-scheme', () => this._sync()));
        }

        this._sync();
    }

    disable() {
        for (const id of this._signalIds)
            this._settings?.disconnect(id);
        this._signalIds = [];

        this._removeCss();
        this._restoreLayout();
        this._active = false;
        this._settings = null;
        this._interface = null;
        this._wm = null;
    }

    _sync() {
        const enabled = Boolean(this._settings?.get_boolean('window-buttons-enabled'));
        this._active = enabled;
        if (!enabled) {
            this._removeCss();
            this._restoreLayout();
            return;
        }

        this._applyLayout();
        this._writeCss();
    }

    _isDark() {
        const scheme = this._interface?.get_string('color-scheme');
        if (scheme === 'prefer-dark')
            return true;
        if (scheme === 'prefer-light')
            return false;
        const gtkTheme = this._interface?.get_string('gtk-theme') ?? '';
        return /dark/i.test(gtkTheme);
    }

    _writeCss() {
        const iconBase = this._iconBase();
        for (const path of this._cssPaths()) {
            try {
                writeManagedBlock(path, buildCss(iconBase, path.includes('/gtk-4.0/')));
            } catch (e) {
                console.warn(`macos-control-center: could not write ${path}: ${e.message}`);
            }
        }
        try {
            this._writeLocalCss();
        } catch (e) {
            console.warn(`macos-control-center: local window buttons failed: ${e.message}`);
        }
    }

    // Flatpak and Snap sandboxes cannot read the extension folder, so an
    // absolute file:// URL to icons/titlebuttons-glass/ fails inside them
    // (Planify was the proof: Gtk-CRITICAL on every button). For those
    // configs the PNG set is copied next to gtk.css into
    // macos-titlebuttons/ and the block points at that folder with an
    // absolute file:// URL inside the sandbox. A relative ./ URL does
    // not resolve: GTK can load the user sheet without a base.
    _writeLocalCss() {
        const srcDir = GLib.build_filenamev([
            moduleDirPath(),
            'icons', 'titlebuttons-glass']);
        let names = [];
        try {
            const enumerator = Gio.File.new_for_path(srcDir).enumerate_children(
                'standard::name', Gio.FileQueryInfoFlags.NONE, null);
            let info;
            while ((info = enumerator.next_file(null)))
                names.push(info.get_name());
            enumerator.close(null);
        } catch (e) {
            console.warn(`macos-control-center: could not list titlebuttons at ${srcDir}: ${e.message} stack=${e.stack}`);
            return;
        }
        const home = GLib.get_home_dir();
        const configBases = new Set();
        const addBase = (appRoot) => {
            let enumerator;
            try {
                enumerator = Gio.File.new_for_path(appRoot).enumerate_children(
                    'standard::name,standard::type', Gio.FileQueryInfoFlags.NONE, null);
            } catch { return; }
            try {
                let info;
                while ((info = enumerator.next_file(null))) {
                    if (info.get_file_type() !== Gio.FileType.DIRECTORY)
                        continue;
                    configBases.add(GLib.build_filenamev([appRoot, info.get_name(), 'config']));
                }
            } catch { /* scan is best effort */ } finally { enumerator.close(null); }
        };
        addBase(GLib.build_filenamev([home, '.var', 'app']));
        addBase(GLib.build_filenamev([home, '.local', 'share', 'flatpak', 'app']));
        addBase('/var/lib/flatpak/app');
        let snapEnum;
        try {
            snapEnum = Gio.File.new_for_path(GLib.build_filenamev([home, 'snap'])).enumerate_children(
                'standard::name,standard::type', Gio.FileQueryInfoFlags.NONE, null);
            let info;
            while ((info = snapEnum.next_file(null))) {
                if (info.get_file_type() !== Gio.FileType.DIRECTORY)
                    continue;
                configBases.add(GLib.build_filenamev([home, 'snap', info.get_name(), 'common', '.config']));
            }
            snapEnum.close(null);
        } catch { /* scan is best effort */ }

        for (const base of configBases) {
            const dstDir = GLib.build_filenamev([base, 'macos-titlebuttons']);
            try {
                GLib.mkdir_with_parents(dstDir, 0o755);
                for (const name of names) {
                    const srcPath = GLib.build_filenamev([srcDir, name]);
                    const dstPath = GLib.build_filenamev([dstDir, name]);
                    try {
                        // gio copy needs a cancellable arg; read/write is
                        // reliable in every context.
                        const [ok, bytes] = GLib.file_get_contents(srcPath);
                        if (ok && bytes) {
                            GLib.mkdir_with_parents(GLib.path_get_dirname(dstPath), 0o755);
                            GLib.file_set_contents(dstPath, bytes);
                        }
                    } catch { /* copy is best effort; css still written */ }
                }
                GLib.mkdir_with_parents(GLib.build_filenamev([base, 'gtk-3.0']), 0o755);
                GLib.mkdir_with_parents(GLib.build_filenamev([base, 'gtk-4.0']), 0o755);
                for (const ver of ['gtk-3.0', 'gtk-4.0'])
                    writeManagedBlock(GLib.build_filenamev([base, ver, 'gtk.css']),
                        buildCss(`file://${base}/macos-titlebuttons/`, ver === 'gtk-4.0'));
            } catch (e) {
                console.warn(`macos-control-center: could not write local buttons in ${base}: ${e.message}`);
            }
        }
    }

    _iconBase() {
        const file = Gio.File.new_for_path(
            GLib.build_filenamev([GLib.get_home_dir(), '.local', 'share',
                'gnome-shell', 'extensions']));
        // Resolve this extension's own folder from the module location so
        // the absolute file:// URLs hit icons/titlebuttons-glass/ no matter
        // where the extension is installed.
        try {
            const base = moduleDirPath();
            const uri = Gio.File.new_for_path(base)
                .get_child('icons')
                .get_child('titlebuttons-glass')
                .get_uri();
            return uri.endsWith('/') ? uri : `${uri}/`;
        } catch {
            void file;
            return 'file:///home/jero/.local/share/gnome-shell/extensions/macos-control-center@keyunge.dev/icons/titlebuttons-glass/';
        }
    }

    _removeCss() {
        const paths = new Set([...this._cssPaths(), ...this._localCssPaths()]);
        for (const path of paths) {
            try {
                removeManagedBlock(path);
            } catch (e) {
                console.warn(`macos-control-center: could not clean ${path}: ${e.message}`);
            }
        }
    }

    // gtk.css paths inside Flatpak/Snap sandbox homes. These are written by
    // _writeLocalCss() with sandbox-local URLs and cleaned here on disable.
    _localCssPaths() {
        const home = GLib.get_home_dir();
        const bases = new Set();
        const addRoot = (root, suffix = 'config') => {
            let enumerator;
            try {
                enumerator = Gio.File.new_for_path(root).enumerate_children(
                    'standard::name,standard::type', Gio.FileQueryInfoFlags.NONE, null);
            } catch { return; }
            try {
                let info;
                while ((info = enumerator.next_file(null))) {
                    if (info.get_file_type() !== Gio.FileType.DIRECTORY)
                        continue;
                    bases.add(GLib.build_filenamev([root, info.get_name(), ...suffix.split('/')]));
                }
            } catch { /* scan is best effort */ } finally { enumerator.close(null); }
        };
        addRoot(GLib.build_filenamev([home, '.var', 'app']));
        addRoot(GLib.build_filenamev([home, '.local', 'share', 'flatpak', 'app']));
        addRoot('/var/lib/flatpak/app');
        addRoot(GLib.build_filenamev([home, 'snap']), 'common/.config');
        const paths = [];
        for (const base of bases) {
            for (const ver of ['gtk-3.0', 'gtk-4.0'])
                paths.push(GLib.build_filenamev([base, ver, 'gtk.css']));
        }
        return paths;
    }

    /**
     * Every place a GTK app reads its user stylesheet:
     *
     *  - deb / native: $XDG_CONFIG_HOME/gtk-3.0 and gtk-4.0 (host).
     *  - Flatpak: ~/.var/app/<id>/config/... — the sandbox home. User
     *    installs also keep a per-app dir under
     *    ~/.local/share/flatpak/app/<id>/, and system installs under
     *    /var/lib/flatpak/app/<id>/. Every app found in any of those
     *    roots gets its block: the sandbox home always, the store dir
     *    when it already has a config folder. A Flatpak installed
     *    later gets its files on the next sync (toggle the switch).
     *  - Snap: ~/snap/<name>/common/.config/... — the sandbox home.
     *    The same block goes there when the snap has run once.
     *  - AppImage: most AppImages run on the host and read the host config
     *    directly, so deb-covered. The exceptions are AppImages that set
     *    their own HOME/XDG_CONFIG_HOME (trapped portals, app-specific
     *    launchers) — those keep their config under ~/.config/<app> mirrors
     *    and ~/Applications/.installed records. We scan a fixed set of
     *    known roots for gtk-3.0/gtk.css homes and write the same block.
     *
     * @returns {string[]}
     */
    _cssPaths() {
        const config = GLib.get_user_config_dir();
        const paths = [
            GLib.build_filenamev([config, 'gtk-3.0', 'gtk.css']),
            GLib.build_filenamev([config, 'gtk-4.0', 'gtk.css']),
        ];
        const seen = new Set(paths);
        // Sandbox configs (Flatpak/Snap) are owned by _writeLocalCss(): they
        // must point at the copied PNG set inside the sandbox, never at this
        // extension folder on the host. Writing the host block there is what
        // hid the buttons in Postcard. _removeCss() still cleans them.
        const add = (base) => {
            const isSandbox = base.includes('/.var/app/') ||
                (base.includes('/snap/') && base.includes('/common/.config'));
            if (isSandbox)
                return;
            for (const ver of ['gtk-3.0', 'gtk-4.0']) {
                const p = GLib.build_filenamev([base, ver, 'gtk.css']);
                if (!seen.has(p)) { seen.add(p); paths.push(p); }
            }
        };
        const addFlatpakRoot = (appsRoot) => {
            let enumerator;
            try {
                enumerator = Gio.File.new_for_path(appsRoot).enumerate_children(
                    'standard::name,standard::type', Gio.FileQueryInfoFlags.NONE, null);
            } catch { return; }
            try {
                let info;
                while ((info = enumerator.next_file(null))) {
                    if (info.get_file_type() !== Gio.FileType.DIRECTORY)
                        continue;
                    // data dir (sandbox home) first, app-store dir second.
                    // The sandbox home is always added (even before the
                    // app's first run); store dirs only when they already
                    // carry a config folder.
                    const isVarRoot = appsRoot === GLib.build_filenamev([GLib.get_home_dir(), '.var', 'app']);
                    for (const base of [
                        GLib.build_filenamev([appsRoot, info.get_name(), 'config']),
                        GLib.build_filenamev([GLib.get_home_dir(), '.var', 'app', info.get_name(), 'config']),
                    ]) {
                        if (isVarRoot || Gio.File.new_for_path(base).query_exists(null))
                            add(base);
                    }
                }
            } catch (e) {
                console.warn(`macos-control-center: could not list Flatpak apps: ${e.message}`);
            } finally { enumerator.close(null); }
        };
        addFlatpakRoot(GLib.build_filenamev([GLib.get_home_dir(), '.var', 'app']));
        addFlatpakRoot(GLib.build_filenamev([GLib.get_home_dir(), '.local', 'share', 'flatpak', 'app']));
        addFlatpakRoot('/var/lib/flatpak/app');

        // Snap: the sandbox home is ~/snap/<name>/common/.config.
        const snapRoot = GLib.build_filenamev([GLib.get_home_dir(), 'snap']);
        let snapEnum;
        try {
            snapEnum = Gio.File.new_for_path(snapRoot).enumerate_children(
                'standard::name,standard::type', Gio.FileQueryInfoFlags.NONE, null);
        } catch { snapEnum = null; }
        if (snapEnum) {
            try {
                let info;
                while ((info = snapEnum.next_file(null))) {
                    if (info.get_file_type() !== Gio.FileType.DIRECTORY)
                        continue;
                    const base = GLib.build_filenamev([snapRoot, info.get_name(), 'common', '.config']);
                    if (Gio.File.new_for_path(GLib.build_filenamev([snapRoot, info.get_name(), 'common'])).query_exists(null))
                        add(base);
                }
            } catch { /* scan is best effort */ } finally { snapEnum.close(null); }
        }

        // AppImage: homes that already carry a GTK stylesheet. The real file
        // in ~/Applications is usually a host AppImage (covered above); the
        // per-app dirs below cover trapped/isolated launches.
        const home = GLib.get_home_dir();
        const appRoots = [
            GLib.build_filenamev([config]),
            GLib.build_filenamev([home, 'Applications']),
            GLib.build_filenamev([home, '.config']),
        ];
        for (const root of appRoots) {
            let enumerator;
            try {
                enumerator = Gio.File.new_for_path(root).enumerate_children(
                    'standard::name,standard::type', Gio.FileQueryInfoFlags.NONE, null);
            } catch { continue; }
            try {
                let info;
                while ((info = enumerator.next_file(null))) {
                    if (info.get_file_type() !== Gio.FileType.DIRECTORY)
                        continue;
                    const base = GLib.build_filenamev([root, info.get_name()]);
                    if (info.get_name().startsWith('gtk-'))
                        continue;
                    if (Gio.File.new_for_path(GLib.build_filenamev([base, 'gtk-3.0', 'gtk.css'])).query_exists(null) ||
                        Gio.File.new_for_path(GLib.build_filenamev([base, 'gtk-4.0', 'gtk.css'])).query_exists(null))
                        add(base);
                }
            } catch { /* scan is best effort */ } finally { enumerator.close(null); }
        }
        return paths;
    }

    _applyLayout() {
        if (!this._wm?.settings_schema.has_key('button-layout'))
            return;

        const current = this._wm.get_string('button-layout');
        if (this._savedLayout === null)
            this._savedLayout = current;
        if (current !== WINDOW_BUTTONS_LAYOUT)
            this._wm.set_string('button-layout', WINDOW_BUTTONS_LAYOUT);
    }

    _restoreLayout() {
        if (this._savedLayout === null || !this._wm)
            return;

        if (this._wm.get_string('button-layout') === WINDOW_BUTTONS_LAYOUT &&
            this._savedLayout !== WINDOW_BUTTONS_LAYOUT)
            this._wm.set_string('button-layout', this._savedLayout);
        this._savedLayout = null;
    }
}
