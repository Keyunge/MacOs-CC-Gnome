// SPDX-License-Identifier: GPL-3.0-or-later
//
// Desktop widgets merged from Niwmua/liquidglass-gnome-widgets (GPL-3.0).
// They use ONLY their own LiquidGlass backdrop (lib/glass.js, lib/textGlass.js).
// They are never offered to macOS CC glassSurface.js nor to Blur My Shell:
// no bms-popup-blur-target, no MenuGlass collect for these actors.
//
// Master switch: 'desktop-widgets-enabled' must be on AND the per-widget
// key on. All defaults off, so merging changes nothing until the user
// turns widgets on in Settings.

import * as Main from 'resource:///org/gnome/shell/ui/main.js';

import {clearImageCache} from './lib/draw.js';
import {clearWidgetAreas} from './lib/desktopIcons.js';
import {TimerModel} from './lib/timerModel.js';
import {BatteriesWidget} from './widgets/batteries.js';
import {MemoriesWidget} from './widgets/memories.js';
import {NewsWidget} from './widgets/news.js';
import {NotesWidget} from './widgets/notes.js';
import {RemindersWidget} from './widgets/reminders.js';
import {StocksWidget} from './widgets/stocks.js';
import {TipsWidget} from './widgets/tips.js';
import {ScreenTimeWidget} from './widgets/screenTime.js';
import {AnalogClock} from './widgets/clockAnalog.js';
import {DigitalClock} from './widgets/clockDigital.js';
import {GlassTextClock} from './widgets/clockGlassText.js';
import {CalendarWidget} from './widgets/calendar.js';
import {MusicWidget} from './widgets/music.js';
import {PhotosWidget} from './widgets/photos.js';
import {TimerWidget} from './widgets/timer.js';
import {WeatherWidget} from './widgets/weather.js';
import {CityAnalogClock, CityDigitalClock, CityMultiClock} from './widgets/worldClock.js';

export const WIDGETS_SCHEMA_ID = 'org.gnome.shell.extensions.macos-control-center.widgets';

// Each entry: settings key that toggles the widget, and its class.
const WIDGETS = [
    {key: 'clock-analog-enabled', create: (ext, settings) => new AnalogClock(ext, settings, 'clock-analog')},
    {key: 'clock-analog-2-enabled', create: (ext, settings) => new AnalogClock(ext, settings, 'clock-analog-2')},
    {key: 'clock-analog-3-enabled', create: (ext, settings) => new AnalogClock(ext, settings, 'clock-analog-3')},
    {key: 'clock-digital-enabled', create: (ext, settings) => new DigitalClock(ext, settings)},
    {key: 'clock-glass-text-enabled', create: (ext, settings) => new GlassTextClock(ext, settings)},
    {key: 'city-1-enabled', create: (ext, settings) => new CityMultiClock(ext, settings, 'city-1')},
    {key: 'city-2-enabled', create: (ext, settings) => new CityMultiClock(ext, settings, 'city-2')},
    {key: 'city-3-enabled', create: (ext, settings) => new CityAnalogClock(ext, settings)},
    {key: 'city-digital-enabled', create: (ext, settings) => new CityDigitalClock(ext, settings)},
    {key: 'calendar-enabled', create: (ext, settings) => new CalendarWidget(ext, settings)},
    {key: 'weather-enabled', create: (ext, settings) => new WeatherWidget(ext, settings)},
    {key: 'timer-enabled', create: (ext, settings) => new TimerWidget(ext, settings)},
    {key: 'music-enabled', create: (ext, settings) => new MusicWidget(ext, settings)},
    {key: 'photos-enabled', create: (ext, settings) => new PhotosWidget(ext, settings)},
    {key: 'batteries-enabled', create: (ext, settings) => new BatteriesWidget(ext, settings)},
    {key: 'stocks-enabled', create: (ext, settings) => new StocksWidget(ext, settings)},
    {key: 'memories-enabled', create: (ext, settings) => new MemoriesWidget(ext, settings)},
    {key: 'reminders-enabled', create: (ext, settings) => new RemindersWidget(ext, settings)},
    {key: 'notes-enabled', create: (ext, settings) => new NotesWidget(ext, settings)},
    {key: 'news-enabled', create: (ext, settings) => new NewsWidget(ext, settings)},
    {key: 'tips-enabled', create: (ext, settings) => new TipsWidget(ext, settings)},
    {key: 'screen-time-enabled', create: (ext, settings) => new ScreenTimeWidget(ext, settings)},
];

// Minimal Extension-like surface the widgets expect:
//   extension.dir, extension.timerModel, extension.openPreferences().
class WidgetsHost {
    constructor(extension) {
        this._extension = extension;
        this.timerModel = null;
    }
    get dir() { return this._extension.dir; }
    openPreferences() { return this._extension.openPreferences?.(); }
}

export class DesktopWidgets {
    constructor(extension) {
        this._extension = extension;
        this._host = new WidgetsHost(extension);
        this._settings = null;
        this._widgets = new Map();
        this._connected = false;
    }

    enable() {
        if (this._settings)
            return;
        try {
            this._settings = this._extension.getSettings(WIDGETS_SCHEMA_ID);
        } catch (e) {
            console.warn(`macos-control-center: desktop widgets settings unavailable: ${e.message}`);
            return;
        }
        this._widgets = new Map();
        try {
            this._host.timerModel = new TimerModel(this._settings);
        } catch (e) {
            console.warn(`macos-control-center: widget TimerModel failed: ${e.message}`);
            this._host.timerModel = null;
        }
        for (const {key} of WIDGETS)
            this._settings.connectObject(`changed::${key}`, () => this._sync(), this);
        this._settings.connectObject('changed::desktop-widgets-enabled', () => this._sync(), this);
        Main.sessionMode.connectObject('updated', () => this._sync(), this);
        this._connected = true;
        this._sync();
    }

    disable() {
        if (!this._settings)
            return;
        // disconnectObject throws when a tracked signal was already removed
        // (e.g. Main.sessionMode destroy-id). Swallow per-object so the rest
        // of extension disable() still runs, window buttons included.
        try { this._settings.disconnectObject(this); } catch (e) {}
        try { Main.sessionMode.disconnectObject(this); } catch (e) {}
        this._connected = false;
        clearWidgetAreas();
        for (const widget of this._widgets.values()) {
            try { widget.destroy(); } catch (e) {}
        }
        this._widgets = null;
        try { this._host.timerModel?.destroy?.(); } catch (e) {}
        this._host.timerModel = null;
        this._settings = null;
        try { clearImageCache(); } catch (e) {}
    }

    _sync() {
        if (!this._settings)
            return;
        const locked = Main.sessionMode.isLocked;
        let master = false;
        try { master = this._settings.get_boolean('desktop-widgets-enabled'); } catch (e) {}
        for (const {key, create} of WIDGETS) {
            const wanted = !locked && master && this._settings.get_boolean(key);
            const widget = this._widgets.get(key);
            if (wanted && !widget) {
                try {
                    this._widgets.set(key, create(this._host, this._settings));
                } catch (e) {
                    console.error(`macos-control-center: desktop widget ${key} failed: ${e.message}`);
                    console.error(e?.stack ?? e);
                }
            } else if (!wanted && widget) {
                try { widget.destroy(); } catch (e) {}
                this._widgets.delete(key);
            }
        }
    }
}
