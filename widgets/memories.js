// Memories (macOS Recuerdos): "On this day" photo cards plus recent
// pictures. Picks a photo from the Memories folder (Pictures by default),
// preferring older photos from the same season. Rotates on the interval
// from Settings. Layouts: 0 Small, 1 Wide, 2 Tall.

import Cairo from 'cairo';
import Clutter from 'gi://Clutter';
import GdkPixbuf from 'gi://GdkPixbuf';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import GObject from 'gi://GObject';
import Pango from 'gi://Pango';
import St from 'gi://St';

import {gettext as _} from 'resource:///org/gnome/shell/extensions/extension.js';

import {DesktopWidget} from '../lib/desktopWidget.js';
import {clipSquircle, setSource, TextPainter} from '../lib/draw.js';
import {collectImages, fileTimeMs} from '../lib/photoFolder.js';

const PREFIX = 'memories';
const FONT_FAMILY = 'SF Pro Display';
const WIDE_FACTOR = 2.1;
const TALL_FACTOR = 1.6;
const MAX_SOURCE_DIM = 900;
const CLICK_SLOP = 6;

const SURFACE_CACHE = new Map();
const SURFACE_CACHE_MAX = 3;
function cachedSurface(path) {
    const s = SURFACE_CACHE.get(path);
    if (s) {
        SURFACE_CACHE.delete(path);
        SURFACE_CACHE.set(path, s);
    }
    return s ?? null;
}
function storeSurface(path, surface) {
    if (!surface)
        return;
    SURFACE_CACHE.set(path, surface);
    while (SURFACE_CACHE.size > SURFACE_CACHE_MAX)
        SURFACE_CACHE.delete(SURFACE_CACHE.keys().next().value);
}

function surfaceFromPixbuf(pixbuf) {
    const dir = GLib.build_filenamev([GLib.get_user_cache_dir(), 'liquidglass-widgets']);
    GLib.mkdir_with_parents(dir, 0o700);
    const path = GLib.build_filenamev([dir, `memory-${GLib.uuid_string_random()}.png`]);
    try {
        const [, buffer] = pixbuf.save_to_bufferv('png', [], []);
        GLib.file_set_contents(path, buffer);
        return Cairo.ImageSurface.createFromPNG(path);
    } finally {
        GLib.unlink(path);
    }
}

function loadSurface(path, callback) {
    Gio.File.new_for_path(path).read_async(GLib.PRIORITY_DEFAULT, null, (file, result) => {
        let stream;
        try {
            stream = file.read_finish(result);
        } catch (e) {
            callback(null, e);
            return;
        }
        GdkPixbuf.Pixbuf.new_from_stream_at_scale_async(stream, MAX_SOURCE_DIM, MAX_SOURCE_DIM, true,
            null, (_s, res) => {
                try {
                    callback(surfaceFromPixbuf(GdkPixbuf.Pixbuf.new_from_stream_finish(res)), null);
                } catch (e) {
                    callback(null, e);
                }
            });
    });
}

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

export const MemoriesWidget = GObject.registerClass(
class MemoriesWidget extends DesktopWidget {
    _init(extension, settings) {
        super._init(extension, settings, PREFIX);

        this._surface = null;
        this._path = null;
        this._caption = '';
        this._images = [];
        this._index = -1;
        this._destroyed = false;
        this._timerId = 0;
        this._pressStart = null;
        this._iconDir = `${extension.dir.get_path()}/icons/photos`;

        this._canvas = new St.DrawingArea();
        this._canvas.connect('repaint', () => {
            const cr = this._canvas.get_context();
            this._paint(cr);
            cr.$dispose();
        });
        this.body.add_child(this._canvas);

        settings.connectObject(`changed::${PREFIX}-folder`, () => this._rescan(), this);
        settings.connectObject(`changed::${PREFIX}-rotate-seconds`, () => this._restartTimer(), this);
        settings.connectObject(`changed::${PREFIX}-layout`, () => this._loadGeometry(), this);

        this.start();
        this._rescan();
    }

    _folder() {
        return this._settings.get_string(`${PREFIX}-folder`);
    }

    _rescan() {
        this._images = collectImages(this._folder());
        this._index = -1;
        if (this._images.length)
            this._advance(true);
        this._restartTimer();
    }

    _restartTimer() {
        if (this._timerId) {
            GLib.source_remove(this._timerId);
            this._timerId = 0;
        }
        const seconds = Math.max(5, this._settings.get_int(`${PREFIX}-rotate-seconds`) || 300);
        this._timerId = GLib.timeout_add_seconds(GLib.PRIORITY_LOW, seconds, () => {
            this._advance(false);
            return GLib.SOURCE_CONTINUE;
        });
    }

    _pickIndex(first) {
        const n = this._images.length;
        if (!n)
            return -1;
        if (n === 1)
            return 0;
        // Prefer photos taken on this day in other years, then oldest.
        const now = new Date();
        const monthDay = `${now.getMonth()}-${now.getDate()}`;
        const onThisDay = [];
        for (let i = 0; i < n; i++) {
            const t = fileTimeMs(this._images[i]);
            if (!t)
                continue;
            const d = new Date(t);
            if (`${d.getMonth()}-${d.getDate()}` === monthDay && d.getFullYear() < now.getFullYear())
                onThisDay.push(i);
        }
        if (onThisDay.length && first)
            return onThisDay[Math.floor(Math.random() * onThisDay.length)];
        let next = this._index + 1;
        if (next >= n)
            next = 0;
        if (next === this._index)
            next = (next + 1) % n;
        return next;
    }

    _advance(first) {
        const idx = this._pickIndex(first);
        if (idx < 0)
            return;
        this._index = idx;
        const path = this._images[idx];
        if (path === this._path)
            return;
        this._path = path;
        const t = fileTimeMs(path);
        this._caption = t ? new Date(t).toLocaleDateString('en-US',
            {day: 'numeric', month: 'long', year: 'numeric'}) : GLib.path_get_basename(path);
        const cached = cachedSurface(path);
        if (cached) {
            this._surface = cached;
            this._canvas.queue_repaint();
            return;
        }
        // Keep the previous photo visible until the new one is ready.
        this._canvas.queue_repaint();
        loadSurface(path, (surface, error) => {
            if (this._destroyed || this._path !== path)
                return;
            this._surface = surface;
            storeSurface(path, surface);
            if (error)
                console.warn(`liquidglass-widgets: memory ${path}: ${error.message}`);
            this._canvas?.queue_repaint();
        });
    }

    // --- DesktopWidget hooks ---

    sizeKeys() { return ['size', 'layout']; }

    readSize() {
        const size = this._settings.get_int(`${PREFIX}-size`);
        switch (this._settings.get_int(`${PREFIX}-layout`)) {
        case 1: return [Math.round(size * WIDE_FACTOR), size];
        case 2: return [size, Math.round(size * TALL_FACTOR)];
        default: return [size, size];
        }
    }

    defaultPosition(area, width, _height, margin) {
        return [area.x + margin, Math.round(area.y + margin + 60)];
    }

    styleChanged(_colors) {
        this._canvas?.queue_repaint();
    }

    layoutContent(width, height) {
        this._canvas.set_size(width, height);
        this._canvas.queue_repaint();
    }

    layoutOptions() {
        return [[0, _('Small')], [1, _('Wide')], [2, _('Tall')]];
    }

    addMenuItems(menu) {
        menu.addAction(_('Next Memory'), () => this._advance(false));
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
            this._advance(false);
        return click ? Clutter.EVENT_STOP : Clutter.EVENT_PROPAGATE;
    }

    _onDestroy() {
        this._destroyed = true;
        if (this._timerId)
            GLib.source_remove(this._timerId);
        this._timerId = 0;
        super._onDestroy();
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
        // macOS scale: 16 pt margin, Title 3 15, Footnote 10-11. Over a
        // photo the text is clear white on a bottom scrim (clear glass).
        const s = Math.max(0.72, Math.min(h / 220, 1.6));
        const m = Math.round(16 * s);
        const titleSize = Math.max(11, Math.round(15 * s));
        const subSize = Math.max(9, Math.round(11 * s));

        if (this._surface) {
            cr.save();
            clipSquircle(cr, w, h,
                this._settings.get_int('corner-radius'),
                this._settings.get_int('roundness-x10') / 10);
            // Aspect-fill cover: 100% of the card, no white bands.
            paintCover(cr, this._surface, 0, 0, w, h);

            // macOS 27 bottom scrim (transparent at 55% height, dark at 100%).
            const scrimTop = h * 0.55;
            const grad = new Cairo.LinearGradient(0, scrimTop, 0, h);
            grad.addColorStopRGBA(0, 0, 0, 0, 0);
            grad.addColorStopRGBA(1, 0, 0, 0, 0.75);
            cr.setSource(grad);
            cr.rectangle(0, scrimTop, w, h - scrimTop);
            cr.fill();

            const pad = 14;
            const tSize = 13;
            const dSize = 10.5;
            const tH = text.measure(_('Memories'),
                {family: FONT_FAMILY, size: tSize, weight: Pango.Weight.BOLD}).logical.height || tSize;
            const dH = text.measure(this._caption,
                {family: FONT_FAMILY, size: dSize, weight: Pango.Weight.NORMAL}).logical.height || dSize;
            const bottom = h - pad;
            const titleY = bottom - dH - Math.round(3 * s) - tH;
            setSource(cr, {r: 1, g: 1, b: 1, a: 1});
            text.draw(_('Memories'), pad, Math.max(h * 0.62, titleY),
                {family: FONT_FAMILY, size: tSize, weight: Pango.Weight.BOLD},
                {maxWidth: w - 2 * pad});
            setSource(cr, {r: 1, g: 1, b: 1, a: 0.85});
            text.draw(this._caption, pad, bottom - dH,
                {family: FONT_FAMILY, size: dSize, weight: Pango.Weight.NORMAL},
                {maxWidth: w - 2 * pad});
            cr.restore();
            return;
        }

        // Empty/loading state.
        setSource(cr, fg);
        text.draw(_('Memories'), m, m,
            {family: FONT_FAMILY, size: titleSize, weight: Pango.Weight.BOLD});
        setSource(cr, fg, 0.55);
        const msg = this._images.length ? _('Loading…') : _('No photos found');
        text.draw(msg, m, m + Math.round(titleSize * 1.6),
            {family: FONT_FAMILY, size: subSize},
            {maxWidth: w - 2 * m});
    }
});
