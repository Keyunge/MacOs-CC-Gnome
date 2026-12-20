// Stocks (macOS Bolsa): a watchlist — symbol + name on the left, price
// top-right, change pill a clear 3 px below the price, sparkline 46x20 in
// the centre column. Data comes from Yahoo Finance (lib/stockData.js),
// refreshed every five minutes. Layouts:
// 0 Small, 1 Wide (the sparkline gets room to breathe).

import GObject from 'gi://GObject';
import Pango from 'gi://Pango';
import St from 'gi://St';

import {gettext as _} from 'resource:///org/gnome/shell/extensions/extension.js';

import {GREEN, ListWidgetBase, RED, font, paintSparkline, widgetMetrics} from '../lib/listWidget.js';
import {StockClient} from '../lib/stockData.js';
import {setSource, TextPainter} from '../lib/draw.js';
import {rgba} from '../lib/colors.js';

const PREFIX = 'stocks';
const WIDE_FACTOR = 2.1;
// Sparkline curve colours (Golden Gate / requested): down red, up green.
const SPARK_DOWN = rgba('#FF3B30');
const SPARK_UP = rgba('#34C759');

function fmtPrice(v) {
    return v >= 1000 ? v.toLocaleString('en-US', {maximumFractionDigits: 0})
        : v.toLocaleString('en-US', {minimumFractionDigits: 2, maximumFractionDigits: 2});
}

export const StocksWidget = GObject.registerClass(
class StocksWidget extends ListWidgetBase {
    _init(extension, settings) {
        super._init(extension, settings, PREFIX);

        this._client = new StockClient(() => this._canvas?.queue_repaint());
        this._client.setSymbols(this._symbols());

        settings.connectObject(`changed::${PREFIX}-symbols`, () =>
            this._client.setSymbols(this._symbols()), this);
        settings.connectObject(`changed::${PREFIX}-layout`, () => this._loadGeometry(), this);

        this.start();
    }

    _symbols() {
        return (this._settings.get_string(`${PREFIX}-symbols`) ?? '')
            .split(',').map(s => s.trim()).filter(Boolean);
    }

    titleText() { return _('Stocks'); }

    emptyText() {
        return this._client.error ? _('Stock data unavailable') : _('Loading quotes…');
    }

    rows() {
        const quotes = this._client.quotes;
        // Small layout (like the macOS widget gallery): one large price with
        // the change under it. Wide layout: one row per watchlist symbol,
        // with the sparkline in the middle.
        if (!this.expanded && quotes.length === 1) {
            const q = quotes[0];
            const up = q.changePct >= 0;
            const changeColor = up ? GREEN : RED;
            return [{
                quote: q,
                title: q.symbol,
                subtitle: q.name ?? '',
                value: fmtPrice(q.price),
                valueSub: `${q.change >= 0 ? '+' : ''}${fmtPrice(Math.abs(q.change)).replace('-', '')} ${up ? '+' : ''}${q.changePct.toFixed(2)}%`,
                valueColor: this._palette?.foreground,
                valueSubColor: changeColor,
                sparkColor: changeColor,
                tabular: true,
                bigValue: true,
            }];
        }
        return quotes.map(q => {
            const up = q.changePct >= 0;
            const changeColor = up ? GREEN : RED;
            return {
                quote: q,
                title: q.symbol,
                subtitle: q.name ?? '',
                value: fmtPrice(q.price),
                valueSub: `${up ? '+' : ''}${q.changePct.toFixed(2)}%`,
                valueColor: this._palette?.foreground,
                valueSubColor: changeColor,
                valueSubPill: true,
                tabular: true,
                sparkColor: up ? SPARK_UP : SPARK_DOWN,
                // Keep room for the 52x24 sparkline + gaps in the centre.
                rightExtra: 52 + 24,
            };
        });
    }

    paintRowExtra(cr, row, x, y, w, h) {
        const q = row.quote;
        if (!q?.spark?.length)
            return 0;
        if (row.bigValue) {
            // Small gallery layout: a wide chart under the price block.
            const m = widgetMetrics(this._canvas.get_surface_size()[1]);
            const chartTop = y + Math.round(h * 0.58);
            const chartH = Math.max(10, h - Math.round(h * 0.58) - Math.round(4 * m.s));
            paintSparkline(cr, q.spark, x, chartTop, w, chartH, row.sparkColor);
            return 0;
        }
        // Sparkline in the centre column (between the name and the price).
        // Fixed 46x20 box (line width 1.6 inside paintSparkline). Only
        // the name gets truncated when space is tight — the sparkline
        // always draws in the wide (2x2) layout.
        const text = new TextPainter(cr);
        const m = widgetMetrics(this._canvas.get_surface_size()[1]);
        const boxW = 52;
        const boxH = 24;
        const valueColW = Math.max(
            60,
            text.width(row.value, font(m.headline, Pango.Weight.SEMIBOLD)),
            text.width(row.valueSub, font(m.subhead, Pango.Weight.BOLD)));
        const right = x + w;
        const boxX = right - valueColW - Math.round(14 * m.s) - boxW;
        if (boxX > x + 10)
            paintSparkline(cr, q.spark, boxX, y + (h - boxH) / 2, boxW, boxH, row.sparkColor);
        // Space is reserved by row.rightExtra (used by the base layout).
        return 0;
    }

    // --- DesktopWidget hooks ---

    sizeKeys() { return ['size', 'layout']; }

    readSize() {
        const size = this._settings.get_int(`${PREFIX}-size`);
        return this.expanded ? [Math.round(size * WIDE_FACTOR), size] : [size, size];
    }

    defaultPosition(area, width, _height, margin) {
        return [area.x + margin, Math.round(area.y + margin + 60)];
    }

    layoutOptions() {
        return [[0, _('Small')], [1, _('Wide')]];
    }

    addMenuItems(menu) {
        menu.addAction(_('Refresh'), () => this._client.refresh());
    }

    _onDestroy() {
        this._client.destroy();
        super._onDestroy();
    }
});
