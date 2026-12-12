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
import St from 'gi://St';

import {gettext as _} from 'resource:///org/gnome/shell/extensions/extension.js';

import {DesktopWidget} from '../lib/desktopWidget.js';
import {clipSquircle, setSource, TextPainter} from '../lib/draw.js';

const PREFIX = 'photos';
const FONT_FAMILY = 'SF Pro Display';

const LAYOUT_WIDE = 1;
const LAYOUT_TALL = 2;

const WIDE_FACTOR = 2.1;
const TALL_FACTOR = 1.6;

// Photos are decoded at most this large on either side; the card never needs
// more, and big camera files would use a lot of memory.
const MAX_SOURCE_DIM = 1600;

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

        this._canvas = new St.DrawingArea();
        this._canvas.connect('repaint', () => {
            const cr = this._canvas.get_context();
            this._paint(cr);
            cr.$dispose();
        });
        this.body.add_child(this._canvas);

        settings.connectObject(`changed::${PREFIX}-image`, () => this._loadImage(), this);

        this.start();
        this._loadImage();
    }

    _loadImage() {
        const path = this._settings.get_string(`${PREFIX}-image`);
        if (path === this._imagePath)
            return;

        this._imagePath = path;
        this._surface = null;
        this._error = null;
        this._canvas?.queue_repaint();
        if (!path)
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
            this._canvas?.queue_repaint();
        });
    }

    _onDestroy() {
        this._destroyed = true;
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

    addMenuItems(menu) {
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

        if (this._surface) {
            cr.save();
            clipSquircle(cr, w, h,
                this._settings.get_int('corner-radius'),
                this._settings.get_int('roundness-x10') / 10);
            paintCover(cr, this._surface, 0, 0, w, h);
            cr.restore();
            return;
        }

        const size = Math.max(11, Math.round(Math.min(w, h) * 0.075));
        setSource(cr, colors.foreground, 0.7);
        new TextPainter(cr).draw(this._error ?? _('Click to add a photo'),
            w / 2, h / 2, {family: FONT_FAMILY, size},
            {align: 0.5, valign: 0.5, maxWidth: w * 0.8});
    }
});
