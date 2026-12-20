// Photos: one photo on the desktop, in three layouts picked in the settings:
//   0 Small  square tile
//   1 Wide   twice as wide as it is tall
//   2 Tall   taller than it is wide
//
// One click on the card opens a file chooser; the photo picked fills the card.
// The photo is cropped to cover the card and clipped to the glass squircle,
// so it follows the same corner shape as every other widget. Without a photo
// the card shows a hint over the glass.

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
import {clipSquircle, drawImage, setSource, TextPainter} from '../lib/draw.js';
import {collectImages} from '../lib/photoFolder.js';

const PREFIX = 'photos';
const FONT_FAMILY = 'SF Pro Display';

const LAYOUT_WIDE = 1;
const LAYOUT_TALL = 2;

const WIDE_FACTOR = 2.1;
const TALL_FACTOR = 1.6;

// Photos are decoded at most this large on either side; the card never needs
// more, and big camera files would use a lot of memory. 900 px still looks
// sharp on a widget card (including on HiDPI) and decodes ~3x faster than
// the old 1600 px limit.
const MAX_SOURCE_DIM = 900;

// A press and release closer than this counts as a click, not a drag.
const CLICK_SLOP = 5;

// Built when the chooser opens: gettext only works inside the extension.
function imageFilter() {
    return `--file-filter=${_('Images')} | *.png *.jpg *.jpeg *.webp *.bmp *.gif *.tif *.tiff`;
}

// Cairo in GJS can only read PNG from a file, so the scaled photo takes a
// short trip through a temporary PNG in the user cache directory (the same
// route the album art uses). The file goes away as soon as the surface is
// in memory.
function surfaceFromPixbuf(pixbuf) {
    const dir = GLib.build_filenamev([GLib.get_user_cache_dir(), 'liquidglass-widgets']);
    GLib.mkdir_with_parents(dir, 0o700);
    const path = GLib.build_filenamev([dir, `photo-${GLib.uuid_string_random()}.png`]);
    try {
        const [, buffer] = pixbuf.save_to_bufferv('png', [], []);
        GLib.file_set_contents(path, buffer);
        return Cairo.ImageSurface.createFromPNG(path);
    } finally {
        GLib.unlink(path);
    }
}

// Reads and scales the photo in the background; `callback` gets
// (surface, null) or (null, error).
function loadPhoto(path, callback) {
    Gio.File.new_for_path(path).read_async(GLib.PRIORITY_DEFAULT, null, (file, result) => {
        let stream;
        try {
            stream = file.read_finish(result);
        } catch (e) {
            callback(null, e);
            return;
        }
        GdkPixbuf.Pixbuf.new_from_stream_at_scale_async(stream, MAX_SOURCE_DIM, MAX_SOURCE_DIM, true,
            null, (_stream, res) => {
                try {
                    callback(surfaceFromPixbuf(GdkPixbuf.Pixbuf.new_from_stream_finish(res)), null);
                } catch (e) {
                    callback(null, e);
                }
            });
    });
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

// Pixel cache for Photos/Memories: keeps the last few decoded photos so
// rotation back to a recent photo does not decode again.
const SURFACE_CACHE = new Map();
const SURFACE_CACHE_MAX = 3;
function cachedSurface(path) {
    const s = SURFACE_CACHE.get(path);
    if (s) {
        SURFACE_CACHE.delete(path);
        SURFACE_CACHE.set(path, s); // refresh LRU order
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

export const PhotosWidget = GObject.registerClass(
class PhotosWidget extends DesktopWidget {
    _init(extension, settings) {
        super._init(extension, settings, PREFIX);

        this._surface = null;   // Cairo surface of the chosen photo
        this._imagePath = null;
        this._error = null;
        this._destroyed = false;
        this._chooser = null;
        this._pressStart = null;
        this._folderImages = [];
        this._folderIndex = -1;
        this._timerId = 0;
        this._iconDir = `${extension.dir.get_path()}/icons/photos`;

        this._canvas = new St.DrawingArea();
        this._canvas.connect('repaint', () => {
            const cr = this._canvas.get_context();
            this._paint(cr);
            cr.$dispose();
        });
        this.body.add_child(this._canvas);

        settings.connectObject(`changed::${PREFIX}-image`, () => this._loadImage(), this);
        settings.connectObject(`changed::${PREFIX}-folder`, () => this._rescanFolder(), this);
        settings.connectObject(`changed::${PREFIX}-rotate-seconds`, () => this._restartTimer(), this);

        this.start();
        this._rescanFolder();
        this._loadImage();
    }

    _rescanFolder() {
        this._folderImages = collectImages(this._settings.get_string(`${PREFIX}-folder`));
        this._folderIndex = -1;
        this._restartTimer();
        if (this._folderImages.length)
            this._advanceFolder();
    }

    _restartTimer() {
        if (this._timerId) {
            GLib.source_remove(this._timerId);
            this._timerId = 0;
        }
        if (!this._folderImages.length)
            return;
        const seconds = Math.max(1, this._settings.get_int(`${PREFIX}-rotate-seconds`) || 60);
        this._timerId = GLib.timeout_add_seconds(GLib.PRIORITY_LOW, seconds, () => {
            this._advanceFolder();
            return GLib.SOURCE_CONTINUE;
        });
    }

    _advanceFolder() {
        const n = this._folderImages.length;
        if (!n)
            return;
        this._folderIndex = (this._folderIndex + 1) % n;
        const path = this._folderImages[this._folderIndex];
        this._imagePath = path;
        this._error = null;
        const cached = cachedSurface(path);
        if (cached) {
            this._surface = cached;
            this._canvas?.queue_repaint();
            return;
        }
        // Keep the previous photo visible until the new one is ready.
        this._canvas?.queue_repaint();
        loadPhoto(path, (surface, error) => {
            if (this._destroyed || this._imagePath !== path)
                return;
            if (error) {
                this._error = _('Could not open this photo');
                console.warn(`liquidglass-widgets: photo ${path}: ${error.message}`);
            }
            this._surface = surface;
            storeSurface(path, surface);
            this._canvas?.queue_repaint();
        });
    }

    _loadImage() {
        const path = this._settings.get_string(`${PREFIX}-image`);
        if (path === this._imagePath)
            return;

        this._imagePath = path;
        this._error = null;
        const cached = cachedSurface(path);
        this._surface = cached;
        this._canvas?.queue_repaint();
        if (!path || cached)
            return;

        loadPhoto(path, (surface, error) => {
            // The widget may be gone, or a newer photo may have won.
            if (this._destroyed || this._imagePath !== path)
                return;
            if (error) {
                this._error = _('Could not open this photo');
                console.warn(`liquidglass-widgets: photo ${path}: ${error.message}`);
            }
            this._surface = surface;
            storeSurface(path, surface);
            this._canvas?.queue_repaint();
        });
    }

    _onDestroy() {
        this._destroyed = true;
        if (this._timerId)
            GLib.source_remove(this._timerId);
        this._timerId = 0;
        super._onDestroy();
    }

    // One click is enough: the chooser writes the picked path to the settings,
    // and the changed::photos-image handler loads it.
    _choosePhoto() {
        if (this._chooser)
            return;

        let proc;
        try {
            proc = Gio.Subprocess.new(
                ['zenity', '--file-selection', `--title=${_('Choose a Photo')}`, imageFilter()],
                Gio.SubprocessFlags.STDOUT_PIPE);
        } catch (e) {
            console.warn(`liquidglass-widgets: cannot open the photo chooser: ${e.message}`);
            return;
        }

        this._chooser = proc;
        proc.communicate_utf8_async(null, null, (p, result) => {
            this._chooser = null;
            try {
                const [, stdout] = p.communicate_utf8_finish(result);
                if (!p.get_successful())
                    return;
                const path = (stdout ?? '').trim().split('\n')[0];
                if (path)
                    this._settings.set_string(`${PREFIX}-image`, path);
            } catch (e) {
                console.warn(`liquidglass-widgets: photo chooser: ${e.message}`);
            }
        });
    }

    // --- DesktopWidget hooks ---

    sizeKeys() {
        return ['size', 'layout'];
    }

    readSize() {
        const size = this._settings.get_int(`${PREFIX}-size`);
        switch (this._settings.get_int(`${PREFIX}-layout`)) {
        case LAYOUT_WIDE: return [Math.round(size * WIDE_FACTOR), size];
        case LAYOUT_TALL: return [size, Math.round(size * TALL_FACTOR)];
        default: return [size, size];
        }
    }

    defaultPosition(area, width, height) {
        // Centre of the work area.
        return [
            Math.round(area.x + (area.width - width) / 2),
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
            [0, _('Small')],
            [1, _('Wide')],
            [2, _('Tall')],
        ];
    }

    addMenuItems(menu) {
        menu.addAction(_('Next Photo'), () => this._advanceFolder());
        menu.addAction(_('Choose Photo…'), () => this._choosePhoto());
        const remove = menu.addAction(_('Remove Photo'), () => this._settings.set_string(`${PREFIX}-image`, ''));
        remove.setSensitive(this._settings.get_string(`${PREFIX}-image`) !== '');
    }

    // A click without a drag opens the chooser; dragging still moves the card.
    vfunc_button_press_event(event) {
        if (event.get_button() !== Clutter.BUTTON_PRIMARY)
            return super.vfunc_button_press_event(event);

        const [sx, sy] = event.get_coords();
        this._pressStart = [sx, sy];
        super.vfunc_button_press_event(event);
        return Clutter.EVENT_STOP;
    }

    vfunc_button_release_event(event) {
        const click = event.get_button() === Clutter.BUTTON_PRIMARY && this._isClick(event);
        this._pressStart = null;
        super.vfunc_button_release_event(event);
        if (click)
            this._choosePhoto();
        return click ? Clutter.EVENT_STOP : Clutter.EVENT_PROPAGATE;
    }

    _isClick(event) {
        if (!this._pressStart)
            return false;
        const [sx, sy] = event.get_coords();
        return Math.hypot(sx - this._pressStart[0], sy - this._pressStart[1]) <= CLICK_SLOP;
    }

    // --- Painting ---

    _paint(cr) {
        const colors = this.colors;
        if (!colors)
            return;

        const [w, h] = this._canvas.get_surface_size();
        if (w < 1 || h < 1)
            return;

        cr.save();
        clipSquircle(cr, w, h,
            this._settings.get_int('corner-radius'),
            this._settings.get_int('roundness-x10') / 10);

        if (this._surface) {
            // Aspect-fill cover: the photo covers 100% of the card with
            // no white bands and no deformation (same math as paintCover).
            paintCover(cr, this._surface, 0, 0, w, h);
            cr.restore();
            return;
        }

        // Empty state: icon + hint on the solid/card background.
        const fg = colors.foreground;
        const text = this._error ?? _('Click to add a photo');
        const s = Math.max(0.72, Math.min(h / 220, 1.6));
        const m = Math.round(16 * s);
        const titleSize = Math.max(11, Math.round(15 * s));
        const bodyFont = {family: FONT_FAMILY, size: Math.max(11, Math.round(13 * s))};
        const painter = new TextPainter(cr);

        setSource(cr, fg);
        painter.draw(_('Photos'), m, m,
            {family: FONT_FAMILY, size: titleSize, weight: Pango.Weight.BOLD});

        const maxTextWidth = w * 0.78;
        const {logical} = painter.measure(text, bodyFont, {maxWidth: maxTextWidth});
        const darkTheme = 0.299 * fg.r + 0.587 * fg.g + 0.114 * fg.b > 0.5;
        const iconFile = darkTheme ? 'photos-dark.png' : 'photos-light.png';
        const iconSize = Math.max(36, Math.min(120, Math.round(Math.min(w, h) * 0.40)));
        const gap = Math.round(iconSize * 0.28);
        const textHeight = logical.height || bodyFont.size;
        const contentTop = m + titleSize + Math.round(10 * s);
        const availH = h - contentTop - m;
        const totalHeight = iconSize + gap + textHeight;
        const iconX = (w - iconSize) / 2;
        const iconY = contentTop + Math.max(0, (availH - totalHeight) / 2);
        drawImage(cr, `${this._iconDir}/${iconFile}`, iconX, iconY, iconSize);

        setSource(cr, fg, 0.62);
        painter.draw(text, w / 2, iconY + iconSize + gap, bodyFont,
            {align: 0.5, valign: 0, maxWidth: maxTextWidth});
        cr.restore();
    }
});
