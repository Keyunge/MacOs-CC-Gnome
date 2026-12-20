// Stock quotes from Yahoo Finance's public chart endpoint (no key).
// Returns [{symbol, price, changePct, spark: [closes]}] via onChanged.

import GLib from 'gi://GLib';
import Gio from 'gi://Gio';
import Soup from 'gi://Soup?version=3.0';

const REFRESH_SECONDS = 5 * 60;

export class StockClient {
    constructor(onChanged) {
        this._onChanged = onChanged;
        this._session = new Soup.Session({
            user_agent: 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36',
            timeout: 20,
        });
        this._symbols = [];
        this._cancellable = null;
        this._refreshId = 0;
        this.quotes = [];
        this.error = null;
    }

    setSymbols(symbols) {
        const list = symbols.map(s => s.trim().toUpperCase()).filter(Boolean).slice(0, 6);
        if (list.join(',') === this._symbols.join(',') && this.quotes.length)
            return;
        this._symbols = list;
        this.refresh();
        if (!this._refreshId) {
            this._refreshId = GLib.timeout_add_seconds(GLib.PRIORITY_LOW, REFRESH_SECONDS, () => {
                this._load();
                return GLib.SOURCE_CONTINUE;
            });
        }
    }

    refresh() {
        this._load();
    }

    destroy() {
        if (this._refreshId)
            GLib.source_remove(this._refreshId);
        this._cancellable?.cancel();
        this._session.abort();
        this._onChanged = () => {};
    }

    async _load() {
        if (!this._symbols.length || this._cancellable)
            return;
        this._cancellable = new Gio.Cancellable();
        const cancellable = this._cancellable;
        const results = [];
        for (const symbol of this._symbols) {
            try {
                const url = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(symbol)}?range=5d&interval=1d`;
                const msg = Soup.Message.new('GET', url);
                const bytes = await new Promise((resolve, reject) => {
                    this._session.send_and_read_async(msg, GLib.PRIORITY_DEFAULT, cancellable,
                        (_s, res) => {
                            try {
                                resolve(this._session.send_and_read_finish(res));
                            } catch (e) { reject(e); }
                        });
                });
                if (msg.get_status() !== Soup.Status.OK)
                    throw new Error(`HTTP ${msg.get_status()}`);
                const json = JSON.parse(new TextDecoder().decode(bytes.get_data()));
                const r = json.chart?.result?.[0];
                const meta = r?.meta;
                if (!meta)
                    continue;
                const price = meta.regularMarketPrice ?? 0;
                const prev = meta.chartPreviousClose ?? meta.previousClose ?? price;
                const closes = (r.indicators?.quote?.[0]?.close ?? []).filter(v => v != null);
                results.push({
                    symbol: meta.symbol ?? symbol,
                    name: meta.longName ?? meta.shortName ?? symbol,
                    price,
                    changePct: prev ? (price - prev) / prev * 100 : 0,
                    spark: closes.length ? closes : [prev, price],
                });
            } catch (e) {
                if (e.matches?.(Gio.IOErrorEnum, Gio.IOErrorEnum.CANCELLED))
                    return;
                console.warn(`liquidglass-widgets: stock ${symbol}: ${e.message}`);
            }
        }
        if (cancellable !== this._cancellable)
            return;
        this._cancellable = null;
        this.quotes = results;
        this.error = results.length ? null : 'Unavailable';
        this._onChanged();
    }
}
