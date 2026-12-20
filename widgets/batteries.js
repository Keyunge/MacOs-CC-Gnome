// Batteries: four rings, one per device: the laptop first, then Bluetooth
// devices that report their battery (phone, watch, headphones, ...). A slot
// without a device draws an empty ring, so the card keeps the same shape.
//
// Two layouts, picked in the settings:
//   0 Small  square card, rings in a 2 x 2 grid; with one device only, a
//            single ring and a big percentage
//   1 Wide   rings in one row, with the charge in percent below each ring
//
// The whole card is one St.DrawingArea; lib/batteryRings.js does the drawing.

import GObject from 'gi://GObject';
import St from 'gi://St';

import {gettext as _} from 'resource:///org/gnome/shell/extensions/extension.js';

import {BatteryWatcher} from '../lib/batterySources.js';
import {paintBatteryRings, paintBatterySingle, paintBatteryWide} from '../lib/batteryRings.js';
import {rgba, withAlpha} from '../lib/colors.js';
import {DesktopWidget} from '../lib/desktopWidget.js';

const PREFIX = 'batteries';

const LAYOUT_WIDE = 1;
const WIDE_FACTOR = 2.2;

const FONT_FAMILY = 'SF Pro Display';

const ACCENT = rgba('#34C759');
const LOW = rgba('#FF453A');

export const BatteriesWidget = GObject.registerClass(
class BatteriesWidget extends DesktopWidget {
    _init(extension, settings) {
        super._init(extension, settings, PREFIX);

        this._devices = [];

        this._canvas = new St.DrawingArea();
        this._canvas.connect('repaint', () => {
            const cr = this._canvas.get_context();
            this._paint(cr);
            cr.$dispose();
        });
        this.body.add_child(this._canvas);

        this._watcher = new BatteryWatcher(() => this._update());

        this.start();
        this._update();
    }

    _update() {
        // The watcher reports once while it is being constructed, before
        // `this._watcher` exists.
        this._devices = this._watcher?.devices ?? [];
        this._canvas?.queue_repaint();
    }

    // --- DesktopWidget hooks ---

    sizeKeys() {
        return ['size', 'layout'];
    }

    readSize() {
        const size = this._settings.get_int(`${PREFIX}-size`);
        if (this._settings.get_int(`${PREFIX}-layout`) === LAYOUT_WIDE)
            return [Math.round(size * WIDE_FACTOR), size];
        return [size, size];
    }

    defaultPosition(area, width, height, margin) {
        // Right edge, halfway down: clear of the clock in the top-right and
        // the timer in the bottom-right.
        return [
            area.x + area.width - width - margin,
            Math.round(area.y + (area.height - height) / 2),
        ];
    }

    styleChanged(_colors) {
        this._canvas?.queue_repaint();
    }

    layoutContent(width, height) {
        this._canvas.set_size(width, height);
        this._canvas.queue_repaint();
    }

    // Layouts offered in the right-click Layout submenu.
    layoutOptions() {
        return [
            [0, _('Small, 2 x 2 rings')],
            [1, _('Wide, one row with percentages')],
        ];
    }

    addMenuItems(menu) {
        menu.addAction(_('Refresh'), () => this._watcher.refresh());
    }

    _onDestroy() {
        this._watcher.destroy();
        super._onDestroy();
    }

    // --- Painting ---

    _paint(cr) {
        const colors = this.colors;
        if (!colors)
            return;

        const [w, h] = this._canvas.get_surface_size();
        if (w < 1 || h < 1)
            return;

        const palette = {
            track: withAlpha(colors.foreground, 0.18),
            accent: ACCENT,
            low: LOW,
            savingColor: rgba('#FF9500'),
            saving: false,
            icon: colors.foreground,
        };

        if (this._settings.get_int(`${PREFIX}-layout`) === LAYOUT_WIDE) {
            paintBatteryWide(cr, w, h, this._devices, palette,
                {fontFamily: FONT_FAMILY, charging: !!this._devices[0]?.charging,
                    timeRemaining: this._devices[0]?.timeRemaining ?? 0});
        } else if (this._devices.length === 1) {
            paintBatterySingle(cr, w, h, this._devices[0], palette,
                {fontFamily: FONT_FAMILY, charging: !!this._devices[0].charging,
                    timeRemaining: this._devices[0].timeRemaining ?? 0});
        } else {
            paintBatteryRings(cr, w, h, this._devices, palette);
        }
    }
});
