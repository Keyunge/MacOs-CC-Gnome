// Notes (macOS Notas): a small notepad card. The text lives in the
// `notes-text` setting; edit it from the right-click menu ("Edit Note…")
// or in Settings. Clicking the card also opens the editor. Layouts:
// 0 Small, 1 Wide.

import Cairo from 'cairo';
import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import GObject from 'gi://GObject';
import Pango from 'gi://Pango';
import St from 'gi://St';

import {gettext as _} from 'resource:///org/gnome/shell/extensions/extension.js';

import {DesktopWidget} from '../lib/desktopWidget.js';
import {setSource, TextPainter} from '../lib/draw.js';

const PREFIX = 'notes';
const FONT_FAMILY = 'SF Pro Display';
const WIDE_FACTOR = 2.1;
const CLICK_SLOP = 6;

function roundedRectPath(cr, x, y, w, h, r) {
    r = Math.max(0, Math.min(r, w / 2, h / 2));
    cr.newSubPath();
    cr.arc(x + w - r, y + r, r, -Math.PI / 2, 0);
    cr.arc(x + w - r, y + h - r, r, 0, Math.PI / 2);
    cr.arc(x + r, y + h - r, r, Math.PI / 2, Math.PI);
    cr.arc(x + r, y + r, r, Math.PI, 3 * Math.PI / 2);
    cr.closePath();
}

export const NotesWidget = GObject.registerClass(
class NotesWidget extends DesktopWidget {
    _init(extension, settings) {
        super._init(extension, settings, PREFIX);

        this._pressStart = null;
        this._editor = null;

        this._canvas = new St.DrawingArea();
        this._canvas.connect('repaint', () => {
            const cr = this._canvas.get_context();
            this._paint(cr);
            cr.$dispose();
        });
        this.body.add_child(this._canvas);

        settings.connectObject(`changed::${PREFIX}-text`, () => this._canvas?.queue_repaint(), this);
        settings.connectObject(`changed::${PREFIX}-layout`, () => this._loadGeometry(), this);

        this.start();
    }

    get expanded() {
        return this._settings.get_int(`${PREFIX}-layout`) === 1;
    }

    _editNote() {
        if (this._editor)
            return;
        let proc;
        try {
            proc = Gio.Subprocess.new(
                ['zenity', '--text-info', '--editable', `--title=${_('Edit Note')}`,
                    `--text=${_('Write your note:')}`],
                Gio.SubprocessFlags.STDOUT_PIPE | Gio.SubprocessFlags.STDIN_PIPE);
        } catch (e) {
            console.warn(`liquidglass-widgets: cannot open the note editor: ${e.message}`);
            return;
        }
        this._editor = proc;
        const current = this._settings.get_string(`${PREFIX}-text`);
        proc.communicate_utf8_async(current, null, (p, result) => {
            this._editor = null;
            try {
                const [, stdout] = p.communicate_utf8_finish(result);
                if (p.get_successful())
                    this._settings.set_string(`${PREFIX}-text`, (stdout ?? '').replace(/\s+$/, ''));
            } catch (e) {
                console.warn(`liquidglass-widgets: note editor: ${e.message}`);
            }
        });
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
        menu.addAction(_('Edit Note…'), () => this._editNote());
        menu.addAction(_('Clear Note'), () => this._settings.set_string(`${PREFIX}-text`, ''));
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
            this._editNote();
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
        const s = Math.max(0.72, Math.min(h / 220, 1.6));
        const m = Math.round(14 * s);
        const bandH = 34;
        const bodyTop = bandH + Math.round(12 * s);
        const bodySize = Math.max(11, Math.round(11.5 * s));

        // Apple Notes header band: Golden Gate yellow #FFD60A -> #FFBF00.
        const grad = new Cairo.LinearGradient(0, 0, 0, bandH);
        grad.addColorStopRGBA(0, 1, 0.839, 0.039, 1);
        grad.addColorStopRGBA(1, 1, 0.749, 0.000, 1);
        const bandR = Math.min(24, bandH / 2, w / 2);
        cr.setSource(grad);
        cr.newSubPath();
        cr.arc(w - bandR, bandR, bandR, -Math.PI / 2, 0);
        cr.lineTo(w, bandH);
        cr.lineTo(0, bandH);
        cr.lineTo(0, bandR);
        cr.arc(bandR, bandR, bandR, Math.PI, 3 * Math.PI / 2);
        cr.closePath();
        cr.fill();
        // Thin divider under the band.
        cr.save();
        const dc = colors.divider;
        if (dc)
            cr.setSourceRGBA(dc[0], dc[1], dc[2], Math.max(dc[3], 0.12));
        else
            setSource(cr, fg, 0.15);
        cr.setLineWidth(1);
        cr.moveTo(0, bandH + 0.5);
        cr.lineTo(w, bandH + 0.5);
        cr.stroke();
        cr.restore();

        // Note glyph: small white rounded square with lines.
        const iconSize = 18;
        const iconX = m;
        const iconY = (bandH - iconSize) / 2;
        cr.save();
        cr.setSourceRGBA(1, 1, 1, 0.95);
        roundedRectPath(cr, iconX, iconY, iconSize, iconSize, 4);
        cr.fill();
        cr.setSourceRGBA(0.55, 0.42, 0.0, 0.9);
        cr.setLineWidth(1.2);
        for (let i = 0; i < 3; i++) {
            const ly = iconY + 5 + i * 4.5;
            cr.moveTo(iconX + 3.5, ly);
            cr.lineTo(iconX + iconSize - 3.5, ly);
            cr.stroke();
        }
        cr.restore();

        const darkOnYellow = {r: 0.20, g: 0.16, b: 0.0, a: 1};
        setSource(cr, darkOnYellow);
        const notesTitleSize = Math.max(12, Math.round(13 * s));
        const notesTitleH = text.measure('Ag',
            {family: FONT_FAMILY, size: notesTitleSize, weight: Pango.Weight.BOLD}).logical.height || notesTitleSize;
        text.draw(_('Notes'), iconX + iconSize + Math.round(8 * s), (bandH - notesTitleH) / 2,
            {family: FONT_FAMILY, size: notesTitleSize, weight: Pango.Weight.BOLD});

        // Ruled lines in the body: line-height 1.45 under each text line.
        const lineGap = Math.round(bodySize * 1.45);
        cr.save();
        if (dc)
            cr.setSourceRGBA(dc[0], dc[1], dc[2], Math.max(dc[3] * 0.7, 0.05));
        else
            setSource(cr, fg, 0.08);
        cr.setLineWidth(1);
        for (let y = bodyTop + lineGap - 6; y < h - 4; y += lineGap) {
            cr.moveTo(m, y + 0.5);
            cr.lineTo(w - m, y + 0.5);
            cr.stroke();
        }
        cr.restore();

        const note = this._settings.get_string(`${PREFIX}-text`) ?? '';
        cr.save();
        cr.rectangle(0, bodyTop, w, Math.max(1, h - bodyTop - m));
        cr.clip();
        if (note.trim()) {
            const lines = note.split('\n');
            const first = lines[0];
            setSource(cr, fg);
            const firstH = text.draw(first, m, bodyTop,
                {family: FONT_FAMILY, size: bodySize, weight: Pango.Weight.BOLD},
                {maxWidth: w - 2 * m}).height;
            const rest = lines.slice(1).join('\n');
            if (rest.trim()) {
                setSource(cr, fg, 0.85);
                text.draw(rest, m, bodyTop + firstH + Math.round(4 * s),
                    {family: FONT_FAMILY, size: bodySize},
                    {maxWidth: w - 2 * m});
            }
        } else {
            setSource(cr, fg, 0.45);
            text.draw(_('Haz clic para escribir una nota...'), m, bodyTop,
                {family: FONT_FAMILY, size: bodySize},
                {maxWidth: w - 2 * m});
        }
        cr.restore();
    }
});
