// SPDX-License-Identifier: GPL-3.0-or-later
// Desktop widgets preferences (merged from liquidglass-gnome-widgets).
// Uses the widgets' own Liquid Glass settings only (no macOS CC glass, no BMS).

import Adw from 'gi://Adw';
import Gdk from 'gi://Gdk';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Gtk from 'gi://Gtk';
import Soup from 'gi://Soup?version=3.0';

import {gettext as _} from 'resource:///org/gnome/Shell/Extensions/js/extensions/prefs.js';

import {knownCities, lookupCity} from './lib/worldTime.js';

export const WIDGETS_SCHEMA_ID = 'org.gnome.shell.extensions.macos-control-center.widgets';

function getWidgetsSettings(extension) {
    // Try ExtensionPreferences.getSettings(schemaId) first.
    try {
        return extension.getSettings(WIDGETS_SCHEMA_ID);
    } catch (e) {
        // Fallback: load from local schemas dir.
        const dir = extension.dir ?? extension.path;
        const schemaDir = dir?.get_child?.('schemas') ?? (dir ? Gio.File.new_for_path(`${dir}/schemas`) : null);
        const path = schemaDir?.get_path?.();
        if (!path)
            throw e;
        const source = Gio.SettingsSchemaSource.new_from_directory(path, Gio.SettingsSchemaSource.get_default(), false);
        const schema = source.lookup(WIDGETS_SCHEMA_ID, true);
        if (!schema)
            throw e;
        return new Gio.Settings({settings_schema: schema});
    }
}
// Glass keys restored by "Reset" on the Appearance page.
const GLASS_KEYS = [
    'corner-radius', 'roundness-x10', 'refract-thickness', 'refract-ior-x100',
    'refract-scale', 'tint-alpha-pct', 'chroma-strength-pct', 'spec-strength-pct',
    'blur-radius-px',
];

// Slider + value label in a row; same ranges as the KDE Appearance page.
function sliderRow(settings, key, title, {lower, upper, step = 1, format}) {
    const adjustment = new Gtk.Adjustment({
        lower, upper, step_increment: step, page_increment: step * 5,
    });
    const scale = new Gtk.Scale({
        adjustment,
        draw_value: false,
        hexpand: true,
        valign: Gtk.Align.CENTER,
        width_request: 220,
    });
    const value = new Gtk.Label({width_chars: 7, xalign: 1, css_classes: ['dim-label', 'numeric']});

    const row = new Adw.ActionRow({title});
    row.add_suffix(scale);
    row.add_suffix(value);

    const load = () => {
        adjustment.value = settings.get_int(key);
        value.label = format(settings.get_int(key));
    };
    adjustment.connect('value-changed', () => {
        const v = Math.round(adjustment.value / step) * step;
        value.label = format(v);
        if (settings.get_int(key) !== v)
            settings.set_int(key, v);
    });
    settings.connect(`changed::${key}`, load);
    load();
    return row;
}

function comboRow(settings, key, title, choices) {
    const row = new Adw.ComboRow({title, model: Gtk.StringList.new(choices)});
    row.selected = settings.get_int(key);
    row.connect('notify::selected', () => settings.set_int(key, row.selected));
    settings.connect(`changed::${key}`, () => {
        row.selected = settings.get_int(key);
    });
    return row;
}

function switchRow(settings, key, title, subtitle = '') {
    const row = new Adw.SwitchRow({title, subtitle});
    settings.bind(key, row, 'active', 0);
    return row;
}

function spinRow(settings, key, title, {lower, upper, step}) {
    const row = new Adw.SpinRow({
        title,
        adjustment: new Gtk.Adjustment({lower, upper, step_increment: step, page_increment: step * 5}),
    });
    settings.bind(key, row, 'value', 0);
    return row;
}

function positionRow(settings, prefix) {
    const row = new Adw.ActionRow({title: _('Position')});
    const reset = new Gtk.Button({label: _('Reset'), valign: Gtk.Align.CENTER});
    reset.connect('clicked', () => {
        settings.set_int(`${prefix}-x`, -1);
        settings.set_int(`${prefix}-y`, -1);
    });
    row.add_suffix(reset);
    return row;
}

// Zones for the city search: the city table plus every zone in the
// system's zone1970.tab.
let zoneChoices = null;
function cityChoices() {
    if (zoneChoices)
        return zoneChoices;
    const byZone = new Map(knownCities().map(c => [c.zone, c]));
    try {
        const [, bytes] = GLib.file_get_contents('/usr/share/zoneinfo/zone1970.tab');
        for (const line of new TextDecoder().decode(bytes).split('\n')) {
            const zone = line.startsWith('#') ? null : line.split('\t')[2];
            if (zone && !byZone.has(zone))
                byZone.set(zone, {zone, ...lookupCity(zone)});
        }
    } catch (e) {
        console.warn(`liquidglass-widgets: zone list: ${e.message}`);
    }
    zoneChoices = [...byZone.values()];
    return zoneChoices;
}

// Rows editing a list of cities in `key` (strv of "Zone" or "Zone|Label"):
// one row per city with a remove button, and a search entry that adds
// (or, with max 1, replaces) a city.
function addCityRows(group, settings, key, max) {
    let rows = [];
    const search = new Adw.EntryRow({
        title: max === 1 ? _('Change city or time zone') : _('Add a city or time zone'),
        show_apply_button: true,
    });
    let resultRows = [];

    const cityRows = () => {
        rows.forEach(r => group.remove(r));
        const entries = settings.get_strv(key);
        rows = entries.map((entry, i) => {
            const [zone, label] = entry.split('|');
            const row = new Adw.ActionRow({title: label || lookupCity(zone).name, subtitle: zone});
            if (max > 1) {
                const remove = new Gtk.Button({
                    icon_name: 'user-trash-symbolic',
                    valign: Gtk.Align.CENTER,
                    css_classes: ['flat'],
                    tooltip_text: _('Remove'),
                });
                remove.connect('clicked', () => {
                    const list = settings.get_strv(key);
                    list.splice(i, 1);
                    settings.set_strv(key, list);
                });
                row.add_suffix(remove);
            }
            return row;
        });
        // Keep the list above the search entry.
        if (search.get_parent())
            group.remove(search);
        resultRows.forEach(r => group.remove(r));
        rows.forEach(r => group.add(r));
        const full = max > 1 && entries.length >= max;
        search.sensitive = !full;
        search.title = full ? _('Up to %d cities').replace('%d', max)
            : (max === 1 ? _('Change city or time zone') : _('Add a city or time zone'));
        group.add(search);
        resultRows.forEach(r => group.add(r));
    };

    const showResults = list => {
        resultRows.forEach(r => group.remove(r));
        resultRows = list;
        resultRows.forEach(r => group.add(r));
    };

    search.connect('apply', () => {
        const query = search.text.trim().toLowerCase();
        if (!query)
            return;
        const fold = s => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
        const q = fold(query);
        const matches = cityChoices()
            .filter(c => fold(c.name).includes(q) || c.code.toLowerCase() === q || fold(c.zone).includes(q))
            .slice(0, 8);
        if (matches.length === 0) {
            showResults([new Adw.ActionRow({title: _('No matching time zone'), css_classes: ['dim-label']})]);
            return;
        }
        showResults(matches.map(c => {
            const row = new Adw.ActionRow({title: c.name, subtitle: c.zone, activatable: true});
            row.add_suffix(new Gtk.Image({icon_name: 'list-add-symbolic'}));
            row.connect('activated', () => {
                const list = max === 1 ? [] : settings.get_strv(key);
                if (!list.some(e => e.split('|')[0] === c.zone))
                    list.push(c.zone);
                settings.set_strv(key, list.slice(0, max));
                search.text = '';
                showResults([]);
            });
            return row;
        }));
    });

    settings.connect(`changed::${key}`, cityRows);
    cityRows();
}

const GEOCODE_URL = 'https://geocoding-api.open-meteo.com/v1/search';

// Open-Meteo place search: resolves to [{name, latitude, longitude, region}].
function searchPlaces(session, query) {
    const url = `${GEOCODE_URL}?name=${GLib.Uri.escape_string(query, null, false)}&count=8&format=json`;
    const message = Soup.Message.new('GET', url);
    return new Promise((resolve, reject) => {
        session.send_and_read_async(message, GLib.PRIORITY_DEFAULT, null, (_s, result) => {
            try {
                const bytes = session.send_and_read_finish(result);
                if (message.get_status() !== Soup.Status.OK)
                    throw new Error(`HTTP ${message.get_status()}`);
                const json = JSON.parse(new TextDecoder().decode(bytes.get_data()));
                resolve((json.results ?? []).map(r => ({
                    name: r.name,
                    latitude: r.latitude,
                    longitude: r.longitude,
                    region: [r.admin1, r.country].filter(Boolean).join(', '),
                })));
            } catch (e) {
                reject(e);
            }
        });
    });
}

const percent = v => _('%s%').replace('%s', v);
const pixels = v => _('%s px').replace('%s', v);

export function addDesktopWidgetsPages(window, extension) {
    let settings;
    try {
        settings = getWidgetsSettings(extension);
    } catch (e) {
        const page = new Adw.PreferencesPage({
            title: _('Widgets'),
            icon_name: 'preferences-desktop-apps-symbolic',
        });
        const group = new Adw.PreferencesGroup({
            title: _('Widget settings unavailable'),
            description: _('The widgets schema was not found. Reinstall the extension and log out.'),
        });
        page.add(group);
        window.add(page);
        return;
    }

    const api = new _WidgetsPrefsApi(settings);
    window.add(api._widgetsPage(settings, window));
}

class _WidgetsPrefsApi {

    _widgetsPage(settings, window) {
        const page = new Adw.PreferencesPage({
            title: _('Widgets'),
            icon_name: 'preferences-desktop-apps-symbolic',
        });

        const master = new Adw.PreferencesGroup({
            title: _('Desktop Widgets'),
            description: _('Turn this on to show desktop widgets. Each widget also has its own switch. Widgets use their own Liquid Glass style. They do not use macOS Control Center glass and do not use Blur My Shell.'),
        });
        master.add(switchRow(settings, 'desktop-widgets-enabled', _('Enable desktop widgets'),
            _('When off, no widget is shown.')));
        master.add(switchRow(settings, 'lock-position', _('Lock position'),
            _('Stop widgets from moving when dragged.')));
        page.add(master);

        this._addAppearanceGroups(page, settings);

        this._addClockGroups(page, settings);
        this._addWidgetGroups(page, settings, window);
        return page;
    }

    _addAppearanceGroups(page, settings) {
        const style = new Adw.PreferencesGroup({title: _('Widget Glass')});
        style.add(comboRow(settings, 'style-mode', _('Style'), [_('Glass'), _('Solid')]));
        style.add(comboRow(settings, 'appearance', _('Appearance'),
            [_('Dark'), _('Light'), _('Follow system')]));
        style.add(sliderRow(settings, 'tint-alpha-pct', _('Glass tint'),
            {lower: 0, upper: 100, format: percent}));
        page.add(style);

        const shape = new Adw.PreferencesGroup({title: _('Widget Shape')});
        shape.add(sliderRow(settings, 'corner-radius', _('Corner radius'),
            {lower: 0, upper: 200, format: pixels}));
        shape.add(sliderRow(settings, 'roundness-x10', _('Corner smoothness'),
            {lower: 20, upper: 100, format: v => (v / 10).toFixed(1)}));
        page.add(shape);

        const glass = new Adw.PreferencesGroup({title: _('Widget Glass Details')});
        const resetGlass = new Gtk.Button({
            label: _('Reset'),
            valign: Gtk.Align.CENTER,
            css_classes: ['flat'],
        });
        resetGlass.connect('clicked', () => GLASS_KEYS.forEach(k => settings.reset(k)));
        glass.set_header_suffix(resetGlass);
        glass.add(sliderRow(settings, 'refract-thickness', _('Edge thickness'),
            {lower: 1, upper: 80, format: pixels}));
        glass.add(sliderRow(settings, 'refract-scale', _('Refraction strength'),
            {lower: 0, upper: 300, step: 5, format: percent}));
        glass.add(sliderRow(settings, 'refract-ior-x100', _('Refraction index'),
            {lower: 100, upper: 400, step: 5, format: v => (v / 100).toFixed(2)}));
        glass.add(sliderRow(settings, 'chroma-strength-pct', _('Color fringing'),
            {lower: 0, upper: 100, format: percent}));
        glass.add(sliderRow(settings, 'spec-strength-pct', _('Edge highlight'),
            {lower: 0, upper: 100, step: 5, format: percent}));
        glass.add(sliderRow(settings, 'blur-radius-px', _('Blur radius'),
            {lower: 0, upper: 100, format: v => (v === 0 ? _('Off') : pixels(v))}));
        page.add(glass);
    }

    _addClockGroups(page, settings) {
        page.add(this._clockGroup(settings, 'clock-analog', _('Clock I'), {
            description: _('Numbered dial. Drag a clock with the left mouse button; right-click it for options.'),
            opaque: true,
        }));
        page.add(this._clockGroup(settings, 'clock-analog-2', _('Clock II'), {
            description: _('Dial with hour marks and no numbers.'),
            opaque: true,
        }));
        page.add(this._clockGroup(settings, 'clock-analog-3', _('Clock III'), {
            description: _('Ticks around the edge, with 12, 3, 6 and 9.'),
        }));
        page.add(this._clockGroup(settings, 'clock-digital', _('Digital Clock'), {
            description: _('Hours and minutes inside a ring of ticks that counts the seconds. Uses the 12/24-hour format from GNOME Settings.'),
            secondsTitle: _('Smooth seconds ring'),
            secondsSubtitle: _('Off moves the ring once a second, which uses less power.'),
        }));
        page.add(this._glassTextGroup(settings));
        page.add(this._cityGroup(settings, 'city-1', _('World Clock I'), {
            description: _('Up to four cities on numbered dials. Each dial is light in its city’s daytime and dark at night.'),
            multi: true,
        }));
        page.add(this._cityGroup(settings, 'city-2', _('World Clock II'), {
            description: _('Up to four cities on dials with hour marks.'),
            multi: true,
        }));
        page.add(this._cityGroup(settings, 'city-3', _('World Clock III'), {
            description: _('One city on the edge-tick dial, with its hour difference.'),
        }));
        page.add(this._cityGroup(settings, 'city-digital', _('World Clock Digital'), {
            description: _('One city on the digital clock.'),
        }));
    }

    _addWidgetGroups(page, settings, window) {
        page.add(this._calendarGroup(settings));
        page.add(this._weatherGroup(settings));
        page.add(this._photosGroup(settings, window));
        page.add(this._batteriesGroup(settings));
        page.add(this._stocksGroup(settings));
        page.add(this._memoriesGroup(settings));
        page.add(this._remindersGroup(settings));
        page.add(this._notesGroup(settings));
        page.add(this._newsGroup(settings));
        page.add(this._tipsGroup(settings));
        page.add(this._screenTimeGroup(settings));
        page.add(this._timerGroup(settings));
        page.add(this._musicGroup(settings));
    }

    _glassTextGroup(settings) {
        const group = new Adw.PreferencesGroup({
            title: _('Glass Text Clock'),
            description: _('The digits are the glass: the wallpaper refracts through every stroke. The Widget Glass groups above shape it.'),
        });
        group.add(switchRow(settings, 'clock-glass-text-enabled', _('Show on desktop')));
        group.add(spinRow(settings, 'clock-glass-text-size', _('Size'), {lower: 100, upper: 500, step: 10}));
        group.add(comboRow(settings, 'clock-glass-text-glyph-font', _('Font'),
            [_('Soft'), _('Rounded'), _('Rails'), _('New York'), _('Stencil')]));
        group.add(sliderRow(settings, 'clock-glass-text-text-tint-pct', _('Text tint'),
            {lower: 0, upper: 100, format: v => (v === 0 ? _('Off') : percent(v))}));

        const colorRow = new Adw.ActionRow({
            title: _('Text color'),
            subtitle: _('Color of the tinted text over the glass digits.'),
        });
        const colorButton = new Gtk.ColorDialogButton({
            dialog: new Gtk.ColorDialog({with_alpha: false}),
            valign: Gtk.Align.CENTER,
        });
        const loadColor = () => {
            const rgba = new Gdk.RGBA();
            if (rgba.parse(settings.get_string('clock-glass-text-text-color')))
                colorButton.rgba = rgba;
        };
        colorButton.connect('notify::rgba', () => {
            const c = colorButton.rgba;
            const hex = '#' + [c.red, c.green, c.blue]
                .map(v => Math.round(v * 255).toString(16).padStart(2, '0')).join('');
            if (settings.get_string('clock-glass-text-text-color') !== hex)
                settings.set_string('clock-glass-text-text-color', hex);
        });
        settings.connect('changed::clock-glass-text-text-color', loadColor);
        loadColor();
        colorRow.add_suffix(colorButton);
        group.add(colorRow);

        group.add(positionRow(settings, 'clock-glass-text'));
        return group;
    }

    _cityGroup(settings, prefix, title, {description, multi}) {
        const group = this._clockGroup(settings, prefix, title, {
            description,
            opaque: multi,
            withPosition: false,
        });
        if (multi) {
            group.add(comboRow(settings, `${prefix}-layout`, _('Layout'),
                [_('Grid'), _('Row, with city names')]));
        }
        group.add(positionRow(settings, prefix));
        addCityRows(group, settings, `${prefix}-cities`, multi ? 4 : 1);
        return group;
    }

    _clockGroup(settings, prefix, title, {
        description = '',
        opaque = false,
        secondsTitle = _('Sweeping second hand'),
        secondsSubtitle = _('Off moves the second hand once a second, which uses less power.'),
        withPosition = true,
    } = {}) {
        const group = new Adw.PreferencesGroup({title, description});
        group.add(switchRow(settings, `${prefix}-enabled`, _('Show on desktop')));
        group.add(spinRow(settings, `${prefix}-size`, _('Size'), {lower: 120, upper: 600, step: 10}));
        group.add(switchRow(settings, `${prefix}-smooth-seconds`, secondsTitle, secondsSubtitle));
        if (opaque) {
            group.add(switchRow(settings, `${prefix}-opaque-background`, _('Fully opaque background'),
                _('In Solid style, use a flat dark card instead of the glass material.')));
        }
        if (withPosition)
            group.add(positionRow(settings, prefix));
        return group;
    }

    _calendarGroup(settings) {
        const group = new Adw.PreferencesGroup({
            title: _('Calendar'),
            description: _('The wide layout lists upcoming events from your calendars in GNOME Calendar (including online accounts). They are read on this computer only.'),
        });
        group.add(switchRow(settings, 'calendar-enabled', _('Show on desktop')));
        group.add(comboRow(settings, 'calendar-layout', _('Layout'),
            [_('Month'), _('Wide, with upcoming events')]));
        group.add(comboRow(settings, 'calendar-lookahead', _('Show events for the next'),
            [_('7 days'), _('14 days'), _('30 days'), _('60 days')]));
        group.add(spinRow(settings, 'calendar-size', _('Size'), {lower: 140, upper: 500, step: 10}));
        group.add(comboRow(settings, 'calendar-first-day', _('First day of the week'),
            [_('Automatic'), _('Sunday'), _('Monday')]));
        group.add(positionRow(settings, 'calendar'));
        return group;
    }

    _timerGroup(settings) {
        const group = new Adw.PreferencesGroup({
            title: _('Timer'),
            description: _('Scroll or drag the numbers to set the time. A running timer keeps going while the screen is locked.'),
        });
        group.add(switchRow(settings, 'timer-enabled', _('Show on desktop')));
        group.add(comboRow(settings, 'timer-layout', _('Layout'),
            [_('Small'), _('Wide, with presets')]));
        group.add(spinRow(settings, 'timer-size', _('Size'), {lower: 140, upper: 400, step: 10}));
        group.add(positionRow(settings, 'timer'));
        return group;
    }

    _batteriesGroup(settings) {
        const group = new Adw.PreferencesGroup({
            title: _('Batteries'),
            description: _('Four rings: the laptop battery and Bluetooth devices that report their charge. Empty rings mean no device for that slot.'),
        });
        group.add(switchRow(settings, 'batteries-enabled', _('Show on desktop')));
        group.add(comboRow(settings, 'batteries-layout', _('Layout'),
            [_('Small, 2 x 2 rings'), _('Wide, one row with percentages')]));
        group.add(spinRow(settings, 'batteries-size', _('Size'), {lower: 140, upper: 400, step: 10}));
        group.add(positionRow(settings, 'batteries'));
        return group;
    }

    _photosGroup(settings, window) {
        const group = new Adw.PreferencesGroup({
            title: _('Photos'),
            description: _('One photo on the desktop. Click the widget once to choose a photo.'),
        });
        group.add(switchRow(settings, 'photos-enabled', _('Show on desktop')));
        group.add(comboRow(settings, 'photos-layout', _('Layout'),
            [_('Small'), _('Wide'), _('Tall')]));
        group.add(spinRow(settings, 'photos-size', _('Size'), {lower: 140, upper: 500, step: 10}));

        const photo = new Adw.ActionRow({title: _('Photo')});
        const showPhoto = () => {
            const path = settings.get_string('photos-image');
            photo.subtitle = path ? GLib.path_get_basename(path) : _('No photo chosen');
        };
        settings.connect('changed::photos-image', showPhoto);
        showPhoto();

        const remove = new Gtk.Button({
            icon_name: 'user-trash-symbolic',
            valign: Gtk.Align.CENTER,
            css_classes: ['flat'],
            tooltip_text: _('Remove'),
        });
        remove.connect('clicked', () => settings.set_string('photos-image', ''));
        photo.add_suffix(remove);

        const choose = new Gtk.Button({label: _('Choose…'), valign: Gtk.Align.CENTER});
        choose.connect('clicked', () => {
            const dialog = new Gtk.FileDialog({title: _('Choose a Photo')});
            const filter = new Gtk.FileFilter({name: _('Images')});
            filter.add_mime_type('image/*');
            const filters = new Gio.ListStore({item_type: Gtk.FileFilter.$gtype});
            filters.append(filter);
            dialog.set_filters(filters);
            dialog.set_default_filter(filter);
            dialog.open(window, null, (d, result) => {
                try {
                    const file = d.open_finish(result);
                    settings.set_string('photos-image', file.get_path());
                } catch (e) {
                    // The dialog was cancelled.
                }
            });
        });
        photo.add_suffix(choose);
        group.add(photo);

        // Folder rotation: pick a folder and photos change every N seconds.
        const folderRow = new Adw.ActionRow({title: _('Rotation folder')});
        const showFolder = () => {
            const f = settings.get_string('photos-folder');
            folderRow.subtitle = f ? GLib.path_get_basename(f) : _('Not set (single photo)');
        };
        settings.connect('changed::photos-folder', showFolder);
        showFolder();
        const pickFolder = new Gtk.Button({label: _('Choose…'), valign: Gtk.Align.CENTER});
        pickFolder.connect('clicked', () => {
            const dialog = new Gtk.FileDialog({title: _('Choose a Folder')});
            dialog.select_folder(window, null, (d, result) => {
                try {
                    const file = d.select_folder_finish(result);
                    settings.set_string('photos-folder', file.get_path());
                } catch (e) {}
            });
        });
        folderRow.add_suffix(pickFolder);
        const clearFolder = new Gtk.Button({
            icon_name: 'user-trash-symbolic', valign: Gtk.Align.CENTER,
            css_classes: ['flat'], tooltip_text: _('Remove'),
        });
        clearFolder.connect('clicked', () => settings.set_string('photos-folder', ''));
        folderRow.add_suffix(clearFolder);
        group.add(folderRow);
        group.add(spinRow(settings, 'photos-rotate-seconds', _('Change photo every (seconds)'),
            {lower: 1, upper: 86400, step: 1}));

        group.add(positionRow(settings, 'photos'));
        return group;
    }

    _stocksGroup(settings) {
        const group = new Adw.PreferencesGroup({
            title: _('Stocks'),
            description: _('Quotes from Yahoo Finance. No account or key is needed. Symbols are comma-separated, for example AAPL,MSFT,GOOGL.'),
        });
        group.add(switchRow(settings, 'stocks-enabled', _('Show on desktop')));
        group.add(comboRow(settings, 'stocks-layout', _('Layout'), [_('Small'), _('Wide')]));
        group.add(spinRow(settings, 'stocks-size', _('Size'), {lower: 140, upper: 500, step: 10}));
        const sym = new Adw.EntryRow({title: _('Symbols')});
        sym.text = settings.get_string('stocks-symbols');
        sym.connect('apply', () => settings.set_string('stocks-symbols', sym.text));
        settings.connect('changed::stocks-symbols', () => { sym.text = settings.get_string('stocks-symbols'); });
        group.add(sym);
        group.add(positionRow(settings, 'stocks'));
        return group;
    }

    _memoriesGroup(settings) {
        const group = new Adw.PreferencesGroup({
            title: _('Memories'),
            description: _('A photo from your Pictures folder, like Apple\'s Memories. Empty folder uses Pictures.'),
        });
        group.add(switchRow(settings, 'memories-enabled', _('Show on desktop')));
        group.add(comboRow(settings, 'memories-layout', _('Layout'), [_('Small'), _('Wide'), _('Tall')]));
        group.add(spinRow(settings, 'memories-size', _('Size'), {lower: 140, upper: 500, step: 10}));
        group.add(spinRow(settings, 'memories-rotate-seconds', _('Change photo every (seconds)'), {lower: 5, upper: 86400, step: 5}));
        const folderRow = new Adw.ActionRow({title: _('Photos folder')});
        const showFolder = () => {
            const f = settings.get_string('memories-folder');
            folderRow.subtitle = f ? GLib.path_get_basename(f) : _('Pictures (default)');
        };
        settings.connect('changed::memories-folder', showFolder);
        showFolder();
        const pickFolder = new Gtk.Button({label: _('Choose…'), valign: Gtk.Align.CENTER});
        pickFolder.connect('clicked', () => {
            const dialog = new Gtk.FileDialog({title: _('Choose a Folder')});
            const win = pickFolder.get_root();
            dialog.select_folder(win, null, (d, result) => {
                try { settings.set_string('memories-folder', d.select_folder_finish(result).get_path()); } catch (e) {}
            });
        });
        folderRow.add_suffix(pickFolder);
        const clearFolder = new Gtk.Button({icon_name: 'user-trash-symbolic', valign: Gtk.Align.CENTER, css_classes: ['flat'], tooltip_text: _('Remove')});
        clearFolder.connect('clicked', () => settings.set_string('memories-folder', ''));
        folderRow.add_suffix(clearFolder);
        group.add(folderRow);
        group.add(positionRow(settings, 'memories'));
        return group;
    }

    _remindersGroup(settings) {
        const group = new Adw.PreferencesGroup({
            title: _('Reminders'),
            description: _('Tasks from GNOME Tasks / Evolution. Click a row to complete it.'),
        });
        group.add(switchRow(settings, 'reminders-enabled', _('Show on desktop')));
        group.add(comboRow(settings, 'reminders-layout', _('Layout'), [_('Small'), _('Wide')]));
        group.add(spinRow(settings, 'reminders-size', _('Size'), {lower: 140, upper: 500, step: 10}));
        group.add(positionRow(settings, 'reminders'));
        return group;
    }

    _notesGroup(settings) {
        const group = new Adw.PreferencesGroup({
            title: _('Notes'),
            description: _('A small notepad on the desktop. Click the widget to edit the note.'),
        });
        group.add(switchRow(settings, 'notes-enabled', _('Show on desktop')));
        group.add(comboRow(settings, 'notes-layout', _('Layout'), [_('Small'), _('Wide')]));
        group.add(spinRow(settings, 'notes-size', _('Size'), {lower: 140, upper: 500, step: 10}));
        group.add(positionRow(settings, 'notes'));
        return group;
    }

    _newsGroup(settings) {
        const group = new Adw.PreferencesGroup({
            title: _('News'),
            description: _('Headlines from an RSS feed. Click a headline to open the story.'),
        });
        group.add(switchRow(settings, 'news-enabled', _('Show on desktop')));
        group.add(comboRow(settings, 'news-layout', _('Layout'), [_('Small'), _('Wide')]));
        group.add(spinRow(settings, 'news-size', _('Size'), {lower: 140, upper: 500, step: 10}));
        const feed = new Adw.EntryRow({title: _('Feed URL')});
        feed.text = settings.get_string('news-feed');
        feed.connect('apply', () => settings.set_string('news-feed', feed.text.trim()));
        settings.connect('changed::news-feed', () => { feed.text = settings.get_string('news-feed'); });
        group.add(feed);
        group.add(positionRow(settings, 'news'));
        return group;
    }

    _tipsGroup(settings) {
        const group = new Adw.PreferencesGroup({
            title: _('Tips'),
            description: _('Tips for this extension and GNOME. One tip a day; click the widget for the next one.'),
        });
        group.add(switchRow(settings, 'tips-enabled', _('Show on desktop')));
        group.add(comboRow(settings, 'tips-layout', _('Layout'), [_('Small'), _('Wide')]));
        group.add(spinRow(settings, 'tips-size', _('Size'), {lower: 140, upper: 500, step: 10}));
        group.add(positionRow(settings, 'tips'));
        return group;
    }

    _screenTimeGroup(settings) {
        const group = new Adw.PreferencesGroup({
            title: _('Screen Time'),
            description: _('Your daily average and this week per app, counted on this computer only. No data leaves the computer.'),
        });
        group.add(switchRow(settings, 'screen-time-enabled', _('Show on desktop')));
        group.add(comboRow(settings, 'screen-time-layout', _('Layout'), [_('Small'), _('Wide')]));
        group.add(spinRow(settings, 'screen-time-size', _('Size'), {lower: 140, upper: 500, step: 10}));
        group.add(positionRow(settings, 'screen-time'));
        return group;
    }

    _musicGroup(settings) {
        const group = new Adw.PreferencesGroup({
            title: _('Music'),
            description: _('Shows what’s playing in any app that supports media controls (MPRIS). Lyrics come from LRCLIB.net and are only looked up while the lyrics view is open.'),
        });
        group.add(switchRow(settings, 'music-enabled', _('Show on desktop')));
        group.add(comboRow(settings, 'music-layout', _('Layout'),
            [_('Square'), _('Wide'), _('Bar'), _('Tall')]));
        group.add(spinRow(settings, 'music-size', _('Size'), {lower: 120, upper: 400, step: 10}));
        group.add(switchRow(settings, 'music-lyrics-blur', _('Blur upcoming lyrics')));
        group.add(switchRow(settings, 'music-lyrics-title', _('Track title above lyrics')));
        group.add(switchRow(settings, 'music-hide-when-idle', _('Hide when nothing is playing'),
            _('Fades the widget out 30 seconds after playback stops.')));
        group.add(positionRow(settings, 'music'));
        return group;
    }

    _weatherGroup(settings) {
        const group = new Adw.PreferencesGroup({
            title: _('Weather'),
            description: _('Forecasts from Open-Meteo.com (CC BY 4.0). No account or API key is needed.'),
        });
        group.add(switchRow(settings, 'weather-enabled', _('Show on desktop')));
        group.add(comboRow(settings, 'weather-layout', _('Layout'),
            [_('Small'), _('Medium'), _('Large')]));
        group.add(spinRow(settings, 'weather-size', _('Size'), {lower: 140, upper: 400, step: 10}));
        group.add(comboRow(settings, 'weather-temperature-unit', _('Temperature unit'),
            [_('Celsius'), _('Fahrenheit')]));
        group.add(positionRow(settings, 'weather'));

        const location = new Adw.ActionRow({title: _('Location')});
        const showLocation = () => {
            location.subtitle = settings.get_string('weather-location');
        };
        settings.connect('changed::weather-location', showLocation);
        showLocation();
        group.add(location);

        // Search results appear as rows under the entry; picking one stores
        // its coordinates, so the widget never has to guess.
        const search = new Adw.EntryRow({title: _('Search for a city'), show_apply_button: true});
        group.add(search);

        const session = new Soup.Session({timeout: 20});
        let resultRows = [];
        const showResults = rows => {
            resultRows.forEach(row => group.remove(row));
            resultRows = rows;
            resultRows.forEach(row => group.add(row));
        };
        const messageRow = text => new Adw.ActionRow({title: text, css_classes: ['dim-label']});

        search.connect('apply', async () => {
            const query = search.text.trim();
            if (!query)
                return;

            showResults([messageRow(_('Searching…'))]);
            let places;
            try {
                places = await searchPlaces(session, query);
            } catch (e) {
                showResults([messageRow(_('Search failed. Check your internet connection.'))]);
                return;
            }
            if (places.length === 0) {
                showResults([messageRow(_('No places found'))]);
                return;
            }

            showResults(places.map(place => {
                const row = new Adw.ActionRow({
                    title: place.name,
                    subtitle: place.region,
                    activatable: true,
                });
                row.add_suffix(new Gtk.Image({icon_name: 'go-next-symbolic'}));
                row.connect('activated', () => {
                    settings.set_double('weather-latitude', place.latitude);
                    settings.set_double('weather-longitude', place.longitude);
                    settings.set_string('weather-location', place.name);
                    search.text = '';
                    showResults([]);
                });
                return row;
            }));
        });

        return group;
    }
}
