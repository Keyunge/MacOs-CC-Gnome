// News (macOS Noticias): headlines from an RSS/Atom feed (default BBC).
// The lead story shows its photo on top, like the macOS News "Today"
// widget; the other rows carry a small thumbnail on the right. Click a
// headline to open the story in the browser. Layouts: 0 Small, 1 Wide.
// Change the feed URL in Settings.

import Cairo from 'cairo';
import GdkPixbuf from 'gi://GdkPixbuf';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import GObject from 'gi://GObject';
import Pango from 'gi://Pango';
import Soup from 'gi://Soup?version=3.0';

import {gettext as _} from 'resource:///org/gnome/shell/extensions/extension.js';

import {font, ListWidgetBase, roundedRect, timeAgo} from '../lib/listWidget.js';
import {setSource} from '../lib/draw.js';
import {NewsClient} from '../lib/newsData.js';

const PREFIX = 'news';
const WIDE_FACTOR = 2.1;
const NEWS_CACHE = GLib.build_filenamev([GLib.get_user_cache_dir(), 'macos-cc-gnome', 'news_cache.json']);

function fallbackNews() {
    return [
        {title: _('Technology and culture lead the day'), source: 'BBC News', time: 0, image: '', link: 'https://www.bbc.com/mundo'},
        {title: _('New scientific advances open doors to important discoveries'), source: 'BBC News', time: 0, image: '', link: 'https://www.bbc.com/mundo'},
        {title: _('The world closely follows international events'), source: 'BBC News', time: 0, image: '', link: 'https://www.bbc.com/mundo'},
    ];
}

function readNewsCache() {
    try {
        const [ok, bytes] = GLib.file_get_contents(NEWS_CACHE);
        if (!ok) return [];
        const data = JSON.parse(new TextDecoder().decode(bytes));
        const items = Array.isArray(data?.items) ? data.items : Array.isArray(data) ? data : [];
        return items.filter(i => i && i.title).slice(0, 8);
    } catch (_e) {
        return [];
    }
}

let _lastNewsCacheJson = '';
function writeNewsCache(items) {
    try {
        const json = JSON.stringify({items: (items ?? []).slice(0, 8)});
        if (json === _lastNewsCacheJson)
            return;
        const dir = GLib.path_get_dirname(NEWS_CACHE);
        GLib.mkdir_with_parents(dir, 0o700);
        GLib.file_set_contents(NEWS_CACHE, json);
        _lastNewsCacheJson = json;
    } catch (_e) {}
}

// Cairo in GJS can only read PNG from a file, so the scaled thumbnail takes
// a short trip through a temporary PNG in the user cache directory (the same
// route Fotos/Recuerdos use). The file goes away as soon as the surface is
// in memory.
function surfaceFromPixbuf(pixbuf) {
    const dir = GLib.build_filenamev([GLib.get_user_cache_dir(), 'liquidglass-widgets']);
    GLib.mkdir_with_parents(dir, 0o700);
    const path = GLib.build_filenamev([dir, `news-${GLib.uuid_string_random()}.png`]);
    try {
        const [, buffer] = pixbuf.save_to_bufferv('png', [], []);
        GLib.file_set_contents(path, buffer);
        return Cairo.ImageSurface.createFromPNG(path);
    } finally {
        GLib.unlink(path);
    }
}

// Paints `surface` over the box, cropping the overflow (PreserveAspectCrop).
function paintCover(cr, surface, x, y, w, h) {
    const sw = surface.getWidth();
    const sh = surface.getHeight();
    const scale = Math.max(w / sw, h / sh);
    cr.save();
    cr.rectangle(x, y, w, h);
    cr.clip();
    cr.translate(x + (w - sw * scale) / 2, y + (h - sh * scale) / 2);
    cr.scale(scale, scale);
    cr.setSourceSurface(surface, 0, 0);
    cr.getSource().setFilter(Cairo.Filter.GOOD);
    cr.paint();
    cr.restore();
}

// Paints `surface` fully visible inside the box (no crop), centered.
function paintContain(cr, surface, x, y, w, h) {
    const sw = surface.getWidth();
    const sh = surface.getHeight();
    const scale = Math.min(w / sw, h / sh);
    cr.save();
    cr.rectangle(x, y, w, h);
    cr.clip();
    cr.translate(x + (w - sw * scale) / 2, y + (h - sh * scale) / 2);
    cr.scale(scale, scale);
    cr.setSourceSurface(surface, 0, 0);
    cr.getSource().setFilter(Cairo.Filter.GOOD);
    cr.paint();
    cr.restore();
}

export const NewsWidget = GObject.registerClass(
class NewsWidget extends ListWidgetBase {
    _init(extension, settings) {
        super._init(extension, settings, PREFIX);

        this._destroyed = false;
        this._thumbs = new Map();   // image URL -> Cairo surface (loaded)
        this._thumbLoading = new Set();
        this._session = new Soup.Session({
            user_agent: 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36',
            timeout: 20,
        });

        this._client = new NewsClient(() => {
            this._ensureThumbs();
            if (this._client.items?.length && !this._isFallbackItems(this._client.items))
                writeNewsCache(this._client.items);
            this._fallbackActive = false;
            this._canvas?.queue_repaint();
        });
        const cached = readNewsCache();
        const isFallback = !cached.length;
        // Synchronous cache/fallback so the widget never opens empty.
        this._client.items = cached.length ? cached : fallbackNews();
        this._fallbackActive = isFallback;
        if (isFallback)
            this._client.error = null;
        this._client.setFeed(this._settings.get_string(`${PREFIX}-feed`));

        settings.connectObject(`changed::${PREFIX}-feed`, () => {
            this._thumbs.clear();
            this._client.setFeed(this._settings.get_string(`${PREFIX}-feed`));
        }, this);
        settings.connectObject(`changed::${PREFIX}-layout`, () => this._loadGeometry(), this);

        this.start();
    }

    _isFallbackItems(items) {
        // Items are fallback when they came from fallbackNews(), not the
        // network/cache. Detect by the translated titles matching.
        const titles = new Set(fallbackNews().map(i => i.title));
        return items?.length > 0 && items.every(i => titles.has(i.title));
    }

    titleText() { return _('News'); }

    // Compact 2x2 fit (only when there is room to scroll is space kept
    // generous). The Cairo equivalent of the requested small padding:
    // margin 11 px, tiny gap under the header, tight gaps between rows.
    _cardMargin(m) { return Math.round(14 * m.s); }
    _gapAfterTitle(m) { return Math.round(8 * m.s); }

    headerGlyph() { return {color: {r: 0.980, g: 0.176, b: 0.282, a: 1}, letter: 'N', square: true, size: 18, radius: 5, letterScale: 0.62}; }

    emptyText() {
        return this._client.error ? _('News unavailable') : _('Loading headlines…');
    }

    rows() {
        return this._client.items.map(item => {
            const when = timeAgo(item.time);
            return {
                item,
                title: item.title,
                wrapTitle: true,
                // "BBC News · 2 h ago", like the source line under an
                // Apple News headline.
                subtitle: [item.source, when].filter(Boolean).join(' · '),
                leading: item === this._client.items[0],
                image: item.image ?? '',
                thumb: item.image ? (this._thumbs.get(item.image) ?? null) : null,
            };
        });
    }

    onRowClick(row) {
        const link = row?.item?.link;
        if (!link)
            return;
        try {
            Gio.AppInfo.launch_default_for_uri(link, null);
        } catch (e) {
            console.warn(`liquidglass-widgets: cannot open news link: ${e.message}`);
        }
    }

    // --- Thumbnails ---

    _ensureThumbs() {
        // Only load thumbnails for the rows that can be visible.
        for (const item of this._client.items.slice(0, 3))
            this._ensureThumb(item.image);
    }

    _ensureThumb(url) {
        if (!url || this._thumbs.has(url) || this._thumbLoading.has(url))
            return;
        this._thumbLoading.add(url);
        const msg = Soup.Message.new('GET', url);
        this._session.send_and_read_async(msg, GLib.PRIORITY_LOW, null, (_s, res) => {
            this._thumbLoading.delete(url);
            if (this._destroyed)
                return;
            try {
                const bytes = this._session.send_and_read_finish(res);
                if (msg.get_status() !== Soup.Status.OK)
                    return;
                const stream = Gio.MemoryInputStream.new_from_bytes(bytes);
                // Small decode size: thumbnails are shown at ~56x42 px.
                GdkPixbuf.Pixbuf.new_from_stream_at_scale_async(stream, 160, 160, true,
                    null, (_st, r) => {
                        if (this._destroyed)
                            return;
                        try {
                            this._thumbs.set(url, surfaceFromPixbuf(
                                GdkPixbuf.Pixbuf.new_from_stream_finish(r)));
                        } catch (_e) { /* feed image not decodable: skip it */ }
                        this._canvas?.queue_repaint();
                    });
            } catch (_e) { /* thumbnail failed: the row just has no photo */ }
        });
    }

    // --- Row layout ---

    _leadPhotoH(availW, m) {
        // Lead photo a bit taller so the image is not cramped.
        return Math.round(Math.min(availW * 0.46, 120 * m.s));
    }

    _rowHeight(text, row, availW, m) {
        if (!row.leading)
            return super._rowHeight(text, row, availW, m) + Math.round(6 * m.s);
        const titleH = text.measure(row.title, font(m.headline, Pango.Weight.BOLD),
            {maxWidth: availW, wrap: true, maxLines: 2}).logical.height || m.headline;
        let h = this._leadPhotoH(availW, m) + Math.round(8 * m.s) + titleH;
        if (row.subtitle)
            h += Math.round(m.subhead * 1.45) + Math.round(4 * m.s);
        return Math.round(h + Math.round(6 * m.s));
    }

    _paintRow(cr, text, row, x, y, w, h, m, colors) {
        const fg = colors.foreground;
        if (!row.leading) {
            // Small thumbnail on the right, headline on the left.
            // Rounded rectangle thumbnail: full image visible (no crop).
            let textW = w;
            if (row.image) {
                const tw = Math.round(46 * m.s);
                const th = Math.round(46 * m.s);
                const tx = x + w - tw;
                const ty = y + Math.max(0, (h - th) / 2);
                const radius = Math.round(8 * m.s);
                cr.save();
                roundedRect(cr, tx, ty, tw, th, radius);
                cr.clip();
                setSource(cr, fg, 0.08);
                cr.rectangle(tx, ty, tw, th);
                cr.fill();
                if (row.thumb)
                    paintContain(cr, row.thumb, tx, ty, tw, th);
                cr.restore();
                // Subtle border so the rectangle reads clearly on light photos.
                setSource(cr, fg, 0.10);
                cr.setLineWidth(1);
                roundedRect(cr, tx + 0.5, ty + 0.5, tw - 1, th - 1, radius);
                cr.stroke();
                textW = w - tw - Math.round(10 * m.s);
            }
            super._paintRow(cr, text, row, x, y, textW, h, m, colors);
            return;
        }

        // Lead story: photo in a rounded rectangle on top, headline and
        // source below. Full image visible (contain); the rectangle keeps a
        // soft background so nothing looks cut off.
        const photoH = this._leadPhotoH(w, m);
        const photoR = Math.round(10 * m.s);
        cr.save();
        roundedRect(cr, x, y, w, photoH, photoR);
        cr.clip();
        setSource(cr, fg, 0.08);
        cr.rectangle(x, y, w, photoH);
        cr.fill();
        if (row.thumb)
            paintContain(cr, row.thumb, x, y, w, photoH);
        cr.restore();
        setSource(cr, fg, 0.10);
        cr.setLineWidth(1);
        roundedRect(cr, x + 0.5, y + 0.5, w - 1, photoH - 1, photoR);
        cr.stroke();

        const titleY = y + photoH + Math.round(8 * m.s);
        const titleFont = font(m.headline, Pango.Weight.BOLD);
        setSource(cr, fg);
        const logical = text.draw(row.title, x, titleY, titleFont,
            {valign: 0, maxWidth: w, wrap: true, maxLines: 2});
        if (row.subtitle) {
            setSource(cr, fg, 0.55);
            text.draw(row.subtitle, x,
                titleY + (logical.height || m.headline) + Math.round(4 * m.s),
                font(m.subhead), {maxWidth: w});
        }
    }

    // --- DesktopWidget hooks ---

    sizeKeys() { return ['size', 'layout']; }

    readSize() {
        const size = this._settings.get_int(`${PREFIX}-size`);
        return this.expanded ? [Math.round(size * WIDE_FACTOR), size] : [size, size];
    }

    defaultPosition(area, width, _height, margin) {
        return [Math.round(area.x + (area.width - width) / 2), area.y + margin];
    }

    layoutOptions() {
        return [[0, _('Small')], [1, _('Wide')]];
    }

    addMenuItems(menu) {
        menu.addAction(_('Refresh'), () => this._client.refresh());
    }

    _onDestroy() {
        this._destroyed = true;
        this._session.abort();
        this._client.destroy();
        super._onDestroy();
    }
});
