// Tips (macOS Consejos): one short title + a distinct description per
// tip. Click the card to see the next tip. Layouts: 0 Small, 1 Wide.
// Titles are short (12px bold in paint); descriptions are plain 10.5px.

import Cairo from 'cairo';
import Clutter from 'gi://Clutter';
import GLib from 'gi://GLib';
import GObject from 'gi://GObject';
import Pango from 'gi://Pango';
import St from 'gi://St';

import {gettext as _} from 'resource:///org/gnome/shell/extensions/extension.js';

import {DesktopWidget} from '../lib/desktopWidget.js';
import {setSource, TextPainter} from '../lib/draw.js';

const PREFIX = 'tips';
const FONT_FAMILY = 'SF Pro Display';
const WIDE_FACTOR = 2.1;
function roundedRectPath(cr, x, y, w, h, r) {
    r = Math.max(0, Math.min(r, w / 2, h / 2));
    cr.newSubPath();
    cr.arc(x + w - r, y + r, r, -Math.PI / 2, 0);
    cr.arc(x + w - r, y + h - r, r, 0, Math.PI / 2);
    cr.arc(x + r, y + h - r, r, Math.PI / 2, Math.PI);
    cr.arc(x + r, y + r, r, Math.PI, 3 * Math.PI / 2);
    cr.closePath();
}

function categoryLabel(_category) { return _('TIPS'); }

const CLICK_SLOP = 6;

// [category, title, description] triples. Title and description must
// never repeat the same text. English source strings; translated at
// paint time with _() so the system locale is used.
const TIPS = [
    ['GNOME', 'Lock your screen fast', 'Press Super + L at any time to lock the screen.'],
    ['Widgets', 'Move widgets with the mouse', 'Drag any widget to place it. Right-click opens its menu.'],
    ['Control Center', 'Open Control Center', 'Press Super + C to open or close Control Center from anywhere.'],
    ['GNOME', 'Search with Activities', 'Press Super and type to search apps, files, and settings.'],
    ['Widgets', 'Music, always close', 'Click the album art or title on the Music card to open the full page.'],
    ['Widgets', 'Photos in rotation', 'Pick a folder in Settings and let photos rotate every few seconds.'],
];

function dayOfYear(date) {
    const start = new Date(date.getFullYear(), 0, 0);
    return Math.floor((date - start) / 86400000);
}

export const TipsWidget = GObject.registerClass(
class TipsWidget extends DesktopWidget {
    _init(extension, settings) {
        super._init(extension, settings, PREFIX);

        this._pressStart = null;
        this._offset = 0;
        this._day = dayOfYear(new Date());

        this._canvas = new St.DrawingArea();
        this._canvas.connect('repaint', () => {
            const cr = this._canvas.get_context();
            this._paint(cr);
            cr.$dispose();
        });
        this.body.add_child(this._canvas);

        settings.connectObject(`changed::${PREFIX}-layout`, () => this._loadGeometry(), this);

        this.start();
    }

    get expanded() {
        return this._settings.get_int(`${PREFIX}-layout`) === 1;
    }

    _currentTip() {
        const today = dayOfYear(new Date());
        if (today !== this._day) {
            this._day = today;
            this._offset = 0;
        }
        return TIPS[(today + this._offset) % TIPS.length];
    }

    _nextTip() {
        this._offset = (this._offset + 1) % TIPS.length;
        this._canvas.queue_repaint();
    }

    // --- DesktopWidget hooks ---

    sizeKeys() { return ['size', 'layout']; }

    readSize() {
        const size = this._settings.get_int(`${PREFIX}-size`);
        return this.expanded ? [Math.round(size * WIDE_FACTOR), size] : [size, size];
    }

    defaultPosition(area, _width, height, margin) {
        return [area.x + margin, area.y + area.height - height - margin];
    }

    styleChanged(_colors) {
        this._canvas?.queue_repaint();
    }

    layoutContent(width, height) {
        this._canvas.set_size(width, height);
        this._canvas.queue_repaint();
    }

    layoutOptions() {
        return [[0, _('Small')], [1, _('Wide')]];
    }

    addMenuItems(menu) {
        menu.addAction(_('Next Tip'), () => this._nextTip());
    }

    vfunc_button_press_event(event) {
        if (event.get_button() === Clutter.BUTTON_PRIMARY)
            this._pressStart = event.get_coords();
        return super.vfunc_button_press_event(event);
    }

    vfunc_button_release_event(event) {
        const click = event.get_button() === Clutter.BUTTON_PRIMARY && this._pressStart &&
            Math.hypot(...event.get_coords().map((v, i) => v - this._pressStart[i])) <= CLICK_SLOP;
        this._pressStart = null;
        super.vfunc_button_release_event(event);
        if (click)
            this._nextTip();
        return click ? Clutter.EVENT_STOP : Clutter.EVENT_PROPAGATE;
    }

    _paint(cr) {
        const colors = this.colors;
        if (!colors)
            return;
        const [w, h] = this._canvas.get_surface_size();
        if (w < 1 || h < 1)
            return;

        const fg = colors.foreground;
        const text = new TextPainter(cr);
        const [category, tipTitleText, tipDescText] = this._currentTip();
        const m = Math.max(12, Math.round(14 * Math.max(0.72, Math.min(h / 220, 1.6))));

        // Left: amber gradient tile 44x44 (concentric radius 12).
        const tile = 44;
        const tileX = m;
        const tileY = Math.max(m, (h - tile) / 2);
        cr.save();
        const grad = new Cairo.LinearGradient(0, tileY, 0, tileY + tile);
        grad.addColorStopRGBA(0, 1, 0.8, 0, 1);
        grad.addColorStopRGBA(1, 1, 0.584, 0, 1);
        cr.setSource(grad);
        roundedRectPath(cr, tileX, tileY, tile, tile, 12);
        cr.fill();
        // Bulb glyph: white circle + base.
        cr.setSourceRGBA(1, 1, 1, 1);
        const bcx = tileX + tile / 2;
        const bcy = tileY + tile * 0.42;
        cr.arc(bcx, bcy, tile * 0.17, 0, 2 * Math.PI);
        cr.fill();
        cr.setLineWidth(tile * 0.07);
        cr.setLineCap(Cairo.LineCap.ROUND);
        cr.moveTo(bcx - tile * 0.09, bcy + tile * 0.20);
        cr.lineTo(bcx + tile * 0.09, bcy + tile * 0.20);
        cr.stroke();
        cr.moveTo(bcx - tile * 0.07, bcy + tile * 0.28);
        cr.lineTo(bcx + tile * 0.07, bcy + tile * 0.28);
        cr.stroke();
        cr.restore();

        // Right column (expanded, vertically centered).
        const rx = tileX + tile + Math.round(12 * Math.max(0.72, Math.min(h / 220, 1.6)));
        const rw = Math.max(10, w - rx - m);
        const catSize = 10;
        const titleSize = 12;
        const descSize = 10.5;
        const tipTitle = _(tipTitleText);
        const fullTip = _(tipDescText);
        const catFont = {family: FONT_FAMILY, size: catSize, weight: Pango.Weight.BOLD};
        const titleFont = {family: FONT_FAMILY, size: titleSize, weight: Pango.Weight.BOLD};
        const descFont = {family: FONT_FAMILY, size: descSize, weight: Pango.Weight.NORMAL};
        const catH = text.measure('Ag', catFont).logical.height || catSize;
        const titleH = text.measure(tipTitle, titleFont, {maxWidth: rw}).logical.height || titleSize;
        const descH = text.measure(fullTip, descFont, {maxWidth: rw}).logical.height || descSize;
        const gap1 = 2;
        const gap2 = 3;
        // Short title line, then the distinct description below it.
        const total = catH + gap1 + titleH + gap2 + descH;
        let y = Math.max(m, (h - total) / 2);

        cr.save();
        cr.setSourceRGBA(1, 0.584, 0, 1);
        text.draw(categoryLabel(category), rx, y, catFont, {letterSpacing: 0.8, maxWidth: rw});
        cr.restore();
        y += catH + gap1;
        setSource(cr, fg);
        text.draw(tipTitle, rx, y, titleFont, {maxWidth: rw});
        y += titleH + gap2;
        const sec = colors.secondary ?? {r: fg.r, g: fg.g, b: fg.b, a: fg.a};
        setSource(cr, sec, colors.secondary ? 1 : 0.62);
        text.draw(fullTip, rx, y, descFont, {maxWidth: rw});
    }
});
