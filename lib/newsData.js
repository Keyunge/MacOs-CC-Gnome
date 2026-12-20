// RSS/Atom headlines for the News widget. Parses <item> and <entry> blocks
// with a small regex reader (titles, links, dates) — good enough for news
// feeds, and tolerant of CDATA.

import GLib from 'gi://GLib';
import Gio from 'gi://Gio';
import Soup from 'gi://Soup?version=3.0';

const REFRESH_SECONDS = 15 * 60;

function decodeEntities(text) {
    return (text ?? '')
        .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
        .replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>')
        .replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'").replace(/&nbsp;/g, ' ')
        .replace(/&#(\d+);/g, (_m, n) => String.fromCodePoint(Number(n)))
        .replace(/<[^>]+>/g, '')
        .replace(/\s+/g, ' ').trim();
}

function tag(block, name) {
    const m = block.match(new RegExp(`<${name}[^>]*>([\\s\\S]*?)</${name}>`, 'i'));
    return m ? decodeEntities(m[1]) : '';
}

function linkOf(block) {
    const atom = block.match(/<link[^>]*href="([^"]+)"/i);
    if (atom)
        return atom[1];
    return tag(block, 'link');
}

function imageOf(block) {
    const media = block.match(/<media:(?:thumbnail|content)[^>]*url="([^"]+)"/i);
    if (media)
        return media[1].replace(/&amp;/g, '&');
    const enc = block.match(/<enclosure[^>]*url="([^"]+)"[^>]*type="image[^"]*"/i);
    return enc ? enc[1].replace(/&amp;/g, '&') : '';
}

function sourceOf(block, fallback) {
    const src = tag(block, 'source') || tag(block, 'dc:creator');
    if (src)
        return src;
    try {
        const host = new URL(linkOf(block)).hostname.replace(/^www\./, '');
        return host || fallback;
    } catch (_e) {
        return fallback;
    }
}

export function parseFeed(xml) {
    const items = [];
    const channelTitle = tag((xml.match(/<channel[^>]*>[\s\S]*?<item/i)?.[0] ?? ''), 'title') || 'News';
    const blocks = xml.match(/<item[^>]*>[\s\S]*?<\/item>|<entry[^>]*>[\s\S]*?<\/entry>/gi) ?? [];
    for (const block of blocks.slice(0, 12)) {
        const title = tag(block, 'title');
        if (!title)
            continue;
        const dateStr = tag(block, 'pubDate') || tag(block, 'updated') || tag(block, 'published');
        const t = dateStr ? Date.parse(dateStr) : NaN;
        items.push({
            title,
            link: linkOf(block),
            time: Number.isFinite(t) ? t : 0,
            image: imageOf(block),
            source: sourceOf(block, channelTitle),
        });
    }
    return items;
}

export class NewsClient {
    constructor(onChanged) {
        this._onChanged = onChanged;
        this._session = new Soup.Session({
            user_agent: 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36',
            timeout: 20,
        });
        this._url = '';
        this._cancellable = null;
        this._refreshId = 0;
        this.items = [];
        this.error = null;
    }

    setFeed(url) {
        if (url === this._url)
            return;
        this._url = url;
        this.items = [];
        this.refresh();
        if (!this._refreshId) {
            this._refreshId = GLib.timeout_add_seconds(GLib.PRIORITY_LOW, REFRESH_SECONDS, () => {
                this._load();
                return GLib.SOURCE_CONTINUE;
            });
        }
    }

    refresh() { this._load(); }

    destroy() {
        if (this._refreshId)
            GLib.source_remove(this._refreshId);
        this._cancellable?.cancel();
        this._session.abort();
        this._onChanged = () => {};
    }

    async _load() {
        if (!this._url || this._cancellable)
            return;
        this._cancellable = new Gio.Cancellable();
        const cancellable = this._cancellable;
        try {
            const msg = Soup.Message.new('GET', this._url);
            const bytes = await new Promise((resolve, reject) => {
                this._session.send_and_read_async(msg, GLib.PRIORITY_DEFAULT, cancellable,
                    (_s, res) => {
                        try { resolve(this._session.send_and_read_finish(res)); } catch (e) { reject(e); }
                    });
            });
            if (msg.get_status() !== Soup.Status.OK)
                throw new Error(`HTTP ${msg.get_status()}`);
            this.items = parseFeed(new TextDecoder().decode(bytes.get_data()));
            this.error = this.items.length ? null : 'Empty feed';
        } catch (e) {
            if (e.matches?.(Gio.IOErrorEnum, Gio.IOErrorEnum.CANCELLED))
                return;
            console.warn(`liquidglass-widgets: news: ${e.message}`);
            this.error = 'Unavailable';
        }
        if (cancellable !== this._cancellable)
            return;
        this._cancellable = null;
        this._onChanged();
    }
}
