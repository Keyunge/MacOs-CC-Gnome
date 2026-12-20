// Shared base for list-style desktop widgets (Stocks, Reminders, News, Tips):
// a drawn title up top and rows below. Subclasses provide rows():
//   [{title, subtitle?, subtitleColor?, value?, valueSub?, valueColor?,
//     valueSubColor?, color?, leading?, strike?}]
// and paintRowExtra(cr, row, x, y, w, h) for custom marks (checkboxes,
// sparklines). Clicks on a row fire onRowClick(row, index).
//
// Style follows macOS (Tahoe / Golden Gate refining it): 16 pt margin,
// SF titles at the top left, plain rows on the glass surface separated by
// hairlines — no cards inside the card. Apple publishes no pt-exact widget
// specs, so sizes here scale from the SF type scale (Title 3 15, Headline
// 13, Subhead 11, Footnote 10) with the widget height.

import Cairo from 'cairo';
import Clutter from 'gi://Clutter';
import GLib from 'gi://GLib';
import GObject from 'gi://GObject';
import Pango from 'gi://Pango';
import St from 'gi://St';

import {gettext as _} from 'resource:///org/gnome/shell/extensions/extension.js';

import {rgba, withAlpha} from './colors.js';

function dividerColor(colors) {
    return colors?.divider ?? null;
}
import {DesktopWidget} from './desktopWidget.js';
import {setSource, TextPainter} from './draw.js';

export const FONT_FAMILY = 'SF Pro Display';
export const ACCENT_BLUE = rgba('#0A84FF');
export const GREEN = rgba('#30D158');
export const RED = rgba('#FF453A');
export const ORANGE = rgba('#FF9F0A');

export function roundedRect(cr, x, y, w, h, r) {
    r = Math.max(0, Math.min(r, w / 2, h / 2));
    cr.newSubPath();
    cr.arc(x + w - r, y + r, r, -Math.PI / 2, 0);
    cr.arc(x + w - r, y + h - r, r, 0, Math.PI / 2);
    cr.arc(x + r, y + r, r, Math.PI / 2, Math.PI);
    cr.arc(x + r, y + r, r, Math.PI, 3 * Math.PI / 2);
    cr.closePath();
}

export function font(size, weight = Pango.Weight.NORMAL) {
    return {family: FONT_FAMILY, size, weight};
}

// Widget metrics, scaled so the 220 px default matches the SF pt scale.
export function widgetMetrics(h) {
    const s = Math.max(0.72, Math.min(h / 220, 1.6));
    const px = v => Math.max(9, Math.round(v * s));
    return {
        s,
        margin: Math.round(16 * s),
        title: px(15),       // Title 3
        headline: px(13),    // Headline / Body
        subhead: px(11),     // Subheadline, secondary text
        footnote: px(10),    // Footnote
        leading: px(17),     // Title 2, for the one big item (News lead)
        bigValue: px(26),    // Large Title, for the one big Stocks price
        gapAfterTitle: Math.round(10 * s),
    };
}

export const ListWidgetBase = GObject.registerClass(
class ListWidgetBase extends DesktopWidget {
    // Subclasses: set this._titleText and call super._init(extension, settings, PREFIX)
    _init(extension, settings, prefix) {
        super._init(extension, settings, prefix);

        this._scroll = 0;
        this._rowBoxes = [];
        this._pressStart = null;
        this._iconDir = `${extension.dir.get_path()}/icons`;

        this._canvas = new St.DrawingArea({reactive: true});
        this._canvas.connect('repaint', () => {
            const cr = this._canvas.get_context();
            this._paint(cr);
            cr.$dispose();
        });
        this._canvas.connect('scroll-event', (_a, event) => this._onScroll(event));
        this.body.add_child(this._canvas);
    }

    get expanded() {
        return this._settings.get_int(`${this._prefix}-layout`) === 1;
    }

    rows() { return []; }
    titleText() { return ''; }
    titleCount() { return ''; }
    emptyText() { return _('Nothing here yet'); }
    onRowClick(_row, _index) {}
    paintRowExtra(_cr, _row, _x, _y, _w, _h) {}

    styleChanged(colors) {
        this._palette = colors;
        this._canvas?.queue_repaint();
    }

    layoutContent(width, height) {
        this._canvas.set_size(width, height);
        this._scroll = 0;
        this._canvas.queue_repaint();
    }

    _onScroll(event) {
        if (event.is_pointer_emulated())
            return Clutter.EVENT_PROPAGATE;
        let delta;
        switch (event.get_scroll_direction()) {
        case Clutter.ScrollDirection.UP: delta = -1; break;
        case Clutter.ScrollDirection.DOWN: delta = 1; break;
        case Clutter.ScrollDirection.SMOOTH: delta = event.get_scroll_delta()[1]; break;
        default: return Clutter.EVENT_PROPAGATE;
        }
        const [, h] = this._canvas.get_surface_size();
        const max = Math.max(0, (this._contentHeight ?? 0) - h);
        this._scroll = Math.max(0, Math.min(max, this._scroll + delta * 40));
        this._canvas.queue_repaint();
        return Clutter.EVENT_STOP;
    }

    vfunc_button_press_event(event) {
        if (event.get_button() === Clutter.BUTTON_PRIMARY)
            this._pressStart = event.get_coords();
        return super.vfunc_button_press_event(event);
    }

    vfunc_button_release_event(event) {
        const wasClick = event.get_button() === Clutter.BUTTON_PRIMARY && this._pressStart &&
            Math.hypot(...event.get_coords().map((v, i) => v - this._pressStart[i])) <= 6;
        this._pressStart = null;
        super.vfunc_button_release_event(event);
        if (!wasClick)
            return Clutter.EVENT_PROPAGATE;
        const [ok, lx, ly] = this.transform_stage_point(...event.get_coords());
        if (!ok)
            return Clutter.EVENT_PROPAGATE;
        const idx = this._rowBoxes.findIndex(b => ly >= b.y && ly < b.y + b.h && lx >= b.x && lx < b.x + b.w);
        if (idx >= 0)
            this.onRowClick(this.rows()[idx], idx);
        return idx >= 0 ? Clutter.EVENT_STOP : Clutter.EVENT_PROPAGATE;
    }

    titleFontFor(row, m) {
        return row.leading
            ? font(m.leading, Pango.Weight.BOLD)
            : font(m.headline, Pango.Weight.SEMIBOLD);
    }

    // Height a row needs: wrapped title lines plus the subtitle line.
    // Headlines wrap to at most 2 lines (max height ~30px at 1x), like
    // the macOS News/Reminders cards.
    _rowHeight(text, row, availW, m) {
        const padV = Math.round(7 * m.s);
        const wrapOpts = row.wrapTitle ? {maxWidth: availW, wrap: true, maxLines: 2} : {maxWidth: availW};
        const {logical} = text.measure(row.title, this.titleFontFor(row, m), wrapOpts);
        let h = (logical.height || m.headline) + padV * 2;
        if (row.subtitle)
            h += Math.round(m.subhead * 1.45) + Math.round(2 * m.s);
        if (row.bigValue)
            h = Math.max(h, (m.bigValue ?? m.leading) + Math.round(m.subhead * 1.45) + padV * 2 + Math.round(6 * m.s));
        // Right column with price + pill below (Stocks rows). Keep a
        // clear 3 px gap between the price line and the pill.
        if (row.value && row.valueSub && !row.bigValue) {
            const rightH = padV + Math.round(m.headline * 1.3) + Math.round(3 * m.s) + Math.max(18, Math.round(18 * m.s)) + padV;
            h = Math.max(h, rightH);
        }
        return Math.max(Math.round(34 * m.s), h);
    }

    _paint(cr) {
        const colors = this._palette;
        if (!colors)
            return;
        const [w, h] = this._canvas.get_surface_size();
        if (w < 1 || h < 1)
            return;

        const fg = colors.foreground;
        const m = widgetMetrics(h);
        const text = new TextPainter(cr);
        const margin = this._cardMargin ? this._cardMargin(m) : m.margin;

        // Title, top left, with an optional leading glyph and trailing count.
        let titleX = margin;
        if (this.headerGlyph) {
            const glyph = this.headerGlyph();
            if (glyph) {
                const d = Math.round((glyph.size ?? 20) * m.s);
                const gx = margin;
                const gy = margin + Math.round(m.title * 0.5) - d / 2;
                setSource(cr, glyph.color);
                if (glyph.square) {
                    const rr = Math.max(3, Math.round((glyph.radius ?? 5) * m.s));
                    roundedRect(cr, gx, gy, d, d, rr);
                    cr.fill();
                } else {
                    cr.arc(gx + d / 2, gy + d / 2, d / 2, 0, 2 * Math.PI);
                    cr.fill();
                }
                if (glyph.letter) {
                    setSource(cr, glyph.letterColor ?? {r: 1, g: 1, b: 1, a: 1});
                    text.draw(glyph.letter, gx + d / 2, gy + d / 2,
                        font(Math.round(d * (glyph.letterScale ?? 0.62)), Pango.Weight.BOLD),
                        {align: 0.5, valign: 0.5, inkCenter: true});
                }
                titleX = margin + d + Math.round(8 * m.s);
            }
        }
        setSource(cr, fg);
        text.draw(this.titleText(), titleX, margin, font(m.title, Pango.Weight.BOLD));
        const count = this.titleCount();
        if (count) {
            setSource(cr, ACCENT_BLUE);
            text.draw(count, w - margin, margin, font(Math.max(14, m.bigValue ?? 18), Pango.Weight.BOLD),
                {align: 1});
        }

        const listTop = margin + m.title + (this._gapAfterTitle ? this._gapAfterTitle(m) : m.gapAfterTitle);
        const rows = this.rows();
        this._rowBoxes = [];

        if (rows.length === 0) {
            this._contentHeight = listTop;
            setSource(cr, fg, 0.5);
            text.draw(this.emptyText(), margin, listTop + Math.round(4 * m.s), font(m.headline),
                {maxWidth: w - 2 * margin});
            return;
        }

        const textW = w - 2 * margin;
        const heights = rows.map(row => this._rowHeight(text, row, textW, m));
        const total = heights.reduce((a, b) => a + b, 0);
        this._contentHeight = listTop + total;

        cr.save();
        cr.rectangle(0, listTop, w, Math.max(1, h - listTop - margin * 0.5));
        cr.clip();

        let y = listTop;
        rows.forEach((row, i) => {
            const rowH = heights[i];
            const drawY = y - this._scroll;
            this._rowBoxes.push({x: margin, y: drawY, w: textW, h: rowH});
            if (drawY + rowH >= listTop - 1 && drawY <= h) {
                // Hairline separator between rows, inset to the text margin.
                if (i > 0) {
                    const dc = dividerColor(colors);
                    if (dc)
                        cr.setSourceRGBA(dc[0], dc[1], dc[2], dc[3]);
                    else
                        setSource(cr, fg, 0.12);
                    cr.setLineWidth(1);
                    cr.moveTo(margin, drawY + 0.5);
                    cr.lineTo(w - margin, drawY + 0.5);
                    cr.stroke();
                }
                this._paintRow(cr, text, row, margin, drawY, textW, rowH, m, colors);
            }
            y += rowH;
        });

        cr.restore();
    }

    _paintRow(cr, text, row, x, y, w, h, m, colors) {
        const fg = colors.foreground;
        let textX = x;

        // Optional left color bar (list color dot style, kept for callers).
        if (row.color) {
            setSource(cr, row.color);
            roundedRect(cr, x, y + h / 2 - Math.round(7 * m.s), 3, Math.round(14 * m.s), 1.5);
            cr.fill();
            textX += Math.round(10 * m.s);
        }

        // Custom extra (checkbox / sparkline slot), returns width used.
        const extraW = this.paintRowExtra(cr, row, x, y, w, h) ?? 0;
        textX += extraW;

        const titleFont = this.titleFontFor(row, m);
        const valueFont = font(m.headline, Pango.Weight.SEMIBOLD);
        const value2Font = font(m.subhead, Pango.Weight.SEMIBOLD);
        const bigValueFont = font(m.bigValue ?? m.leading, Pango.Weight.BOLD);
        const rightReserve = (row.value
            ? Math.max(text.width(row.value, row.bigValue ? bigValueFont : valueFont), row.valueSub ? text.width(row.valueSub, value2Font) : 0) +
              Math.round(14 * m.s)
            : 0) + (row.rightExtra ?? 0);
        const titleW = Math.max(10, x + w - rightReserve - textX);
        const padV = Math.round(7 * m.s);

        let titleY;
        if (row.subtitle || row.valueSub) {
            titleY = y + padV;
            setSource(cr, fg);
            const titleOpts = {valign: 0, maxWidth: titleW};
            if (row.wrapTitle) {
                titleOpts.wrap = true;
                titleOpts.maxLines = 2;
            }
            text.draw(row.title, textX, titleY, titleFont, titleOpts);
            if (row.subtitle) {
                const subColor = row.subtitleColor ?? colors.secondary ??
                    {r: fg.r, g: fg.g, b: fg.b, a: fg.a};
                const useAlpha = row.subtitleColor ? 1 : (colors.secondary ? 1 : 0.55);
                setSource(cr, subColor, useAlpha);
                const subTop = titleY + (text.measure(row.title, titleFont,
                    row.wrapTitle ? {maxWidth: titleW, wrap: true, maxLines: 2} : {maxWidth: titleW}).logical.height ||
                    m.headline) + Math.round(2 * m.s);
                text.draw(row.subtitle, textX, subTop, font(m.subhead), {maxWidth: titleW});
            }
        } else {
            titleY = y + h / 2;
            setSource(cr, fg);
            const logical = text.draw(row.title, textX, titleY, titleFont,
                {valign: 0.5, maxWidth: titleW});
            void logical;
        }

        if (row.strike) {
            const tw = Math.min(titleW,
                text.width(row.title, titleFont, {maxWidth: titleW}));
            const midY = row.subtitle ? titleY + m.headline * 0.62 : y + h / 2;
            setSource(cr, fg, 0.55);
            cr.setLineWidth(1.2);
            cr.moveTo(textX, midY);
            cr.lineTo(textX + tw, midY);
            cr.stroke();
        }

        if (row.value) {
            if (row.bigValue) {
                setSource(cr, row.valueColor ?? fg);
                text.draw(row.value, x + w, y + padV, bigValueFont, {align: 1, valign: 0});
                if (row.valueSub) {
                    if (row.valueSubPill && row.valueSubColor) {
                        const pillFont = font(10, Pango.Weight.BOLD);
                        const label = row.valueSub;
                        const tw = text.width(label, pillFont);
                        const ph = Math.max(18, Math.round(18 * m.s));
                        const pw = Math.round(tw + 12 * m.s);
                        const px = x + w - pw;
                        const py = y + padV + (m.bigValue ?? m.leading) + Math.round(4 * m.s);
                        setSource(cr, row.valueSubColor);
                        roundedRect(cr, px, py, pw, ph, 6);
                        cr.fill();
                        setSource(cr, {r: 1, g: 1, b: 1, a: 1});
                        text.draw(label, px + pw / 2, py + ph / 2, pillFont, {align: 0.5, valign: 0.5});
                    } else {
                        setSource(cr, row.valueSubColor ?? fg);
                        text.draw(row.valueSub, x + w, y + padV + (m.bigValue ?? m.leading) + Math.round(4 * m.s),
                            value2Font, {align: 1, valign: 0});
                    }
                }
            } else if (row.valueSub) {
                // Right column: a vertical group — price on top (tabular),
                // change pill below, like the macOS stocks widget. The
                // pill sits a clear 3 px below the measured price line,
                // so it can never mount on top of the price.
                setSource(cr, row.valueColor ?? fg);
                const priceH = text.measure(row.value, valueFont,
                    {tabular: !!row.tabular}).logical.height || m.headline;
                text.draw(row.value, x + w, y + padV, valueFont,
                    {align: 1, valign: 0, tabular: !!row.tabular});
                if (row.valueSubPill && row.valueSubColor) {
                    const pillFont = font(10, Pango.Weight.BOLD);
                    const label = row.valueSub;
                    const tw = text.width(label, pillFont, {tabular: true});
                    const ph = Math.max(18, Math.round(18 * m.s));
                    const pw = Math.round(tw + Math.round(10 * m.s));
                    const px = x + w - pw;
                    const py = y + padV + priceH + Math.round(3 * m.s);
                    setSource(cr, row.valueSubColor);
                    roundedRect(cr, px, py, pw, ph, 4);
                    cr.fill();
                    setSource(cr, {r: 1, g: 1, b: 1, a: 1});
                    text.draw(label, px + pw / 2, py + ph / 2, pillFont,
                        {align: 0.5, valign: 0.5, tabular: true});
                } else {
                    setSource(cr, row.valueSubColor ?? fg);
                    text.draw(row.valueSub, x + w, y + padV + priceH + Math.round(3 * m.s),
                        value2Font, {align: 1, valign: 0, tabular: !!row.tabular});
                }
            } else {
                setSource(cr, row.valueColor ?? fg);
                text.draw(row.value, x + w, y + h / 2, valueFont, {align: 1, valign: 0.5});
            }
        }
    }
});

// Small sparkline polyline with a faint fill under it, right-aligned in
// the box (used by Stocks).
export function paintSparkline(cr, points, x, y, w, h, color) {
    if (!points || points.length < 2 || w < 4 || h < 4)
        return;
    const min = Math.min(...points);
    const max = Math.max(...points);
    const range = (max - min) || 1;
    const pts = points.map((p, i) => [x + w * i / (points.length - 1), y + h - (p - min) / range * h]);
    cr.save();
    cr.setLineWidth(1.6);
    cr.setLineCap(Cairo.LineCap.ROUND);
    cr.setLineJoin(Cairo.LineJoin.ROUND);
    // Smooth polyline through the points (quadratic midpoints).
    const smoothPath = () => {
        cr.newSubPath();
        cr.moveTo(pts[0][0], pts[0][1]);
        for (let i = 1; i < pts.length - 1; i++) {
            const mx = (pts[i][0] + pts[i + 1][0]) / 2;
            const my = (pts[i][1] + pts[i + 1][1]) / 2;
            cr.curveTo(pts[i][0], pts[i][1], pts[i][0], pts[i][1], mx, my);
        }
        cr.lineTo(pts[pts.length - 1][0], pts[pts.length - 1][1]);
    };
    // Fill under the line (translucent gradient).
    const fillGrad = new Cairo.LinearGradient(0, y, 0, y + h);
    fillGrad.addColorStopRGBA(0, color.r, color.g, color.b, (color.a ?? 1) * 0.28);
    fillGrad.addColorStopRGBA(1, color.r, color.g, color.b, (color.a ?? 1) * 0.02);
    smoothPath();
    cr.lineTo(pts[pts.length - 1][0], y + h);
    cr.lineTo(pts[0][0], y + h);
    cr.closePath();
    cr.setSource(fillGrad);
    cr.fill();
    // The line itself.
    smoothPath();
    setSource(cr, color);
    cr.stroke();
    cr.restore();
}

// "Separated by a day or more" relative label for Memories/News.
export function timeAgo(ms) {
    if (!ms)
        return '';
    const s = Math.max(0, Math.floor((Date.now() - ms) / 1000));
    if (s < 60)
        return _('now');
    const m = Math.floor(s / 60);
    if (m < 60)
        return _('%d min ago').replace('%d', m);
    const h = Math.floor(m / 60);
    if (h < 24)
        return _('%d h ago').replace('%d', h);
    const d = Math.floor(h / 24);
    if (d === 1)
        return _('Yesterday');
    return _('%d d ago').replace('%d', d);
}
