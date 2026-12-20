// Reminders (macOS Recordatorios): open tasks from Evolution Data Server
// (the same lists GNOME Tasks / GNOME Calendar use). Click a row to mark
// it complete; click again to reopen. Layouts: 0 Small, 1 Wide.

import Cairo from 'cairo';
import GObject from 'gi://GObject';
import Pango from 'gi://Pango';

import {gettext as _} from 'resource:///org/gnome/shell/extensions/extension.js';

import {ACCENT_BLUE, ListWidgetBase, font, roundedRect, widgetMetrics} from '../lib/listWidget.js';
import {RemindersClient} from '../lib/remindersData.js';
import {setSource} from '../lib/draw.js';

const PREFIX = 'reminders';
const WIDE_FACTOR = 2.1;

function dueLabel(dueMs) {
    if (!dueMs)
        return '';
    const d = new Date(dueMs);
    const now = new Date();
    const startOf = x => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
    const days = Math.round((startOf(d) - startOf(now)) / 86400000);
    if (days < 0)
        return _('Overdue');
    if (days === 0)
        return _('Today');
    if (days === 1)
        return _('Tomorrow');
    return d.toLocaleDateString('en-US', {weekday: 'short', day: 'numeric', month: 'short'});
}

export const RemindersWidget = GObject.registerClass(
class RemindersWidget extends ListWidgetBase {
    _init(extension, settings) {
        super._init(extension, settings, PREFIX);

        this._client = new RemindersClient(extension, () => this._canvas?.queue_repaint());
        this._client.start();

        settings.connectObject(`changed::${PREFIX}-layout`, () => this._loadGeometry(), this);

        this.start();
    }

    titleText() { return _('Reminders'); }

    titleCount() {
        const open = this._client.tasks.filter(t => !t.completed).length;
        return open ? String(open) : '';
    }

    headerGlyph() { return {color: ACCENT_BLUE}; }

    emptyText() {
        if (this._client.failed)
            return _('Couldn’t read your tasks');
        return this._client.loaded ? _('No reminders') : _('Loading reminders…');
    }

    rows() {
        const open = this._client.tasks.filter(t => !t.completed);
        const done = this._client.tasks.filter(t => t.completed);
        return [...open, ...done].map(t => {
            const due = dueLabel(t.due ? t.due * 1000 : 0);
            const overdue = due === _('Overdue');
            return {
                task: t,
                title: t.summary,
                wrapTitle: false,
                subtitle: due,
                subtitleColor: overdue ? {r: 1, g: 0.27, b: 0.23, a: 1} : null,
                strike: t.completed,
            };
        });
    }

    onRowClick(row) {
        if (row?.task)
            this._client.setCompleted(row.task, !row.task.completed);
    }

    paintRowExtra(cr, row, x, y, _w, h) {
        const done = row.task?.completed;
        const m = widgetMetrics(this._canvas.get_surface_size()[1]);
        // macOS 27: 16px circular check at the leading edge.
        const d = 16;
        const cx = x + d / 2;
        const cy = y + h / 2;
        if (done) {
            setSource(cr, ACCENT_BLUE);
            cr.arc(cx, cy, d / 2, 0, 2 * Math.PI);
            cr.fill();
            cr.save();
            cr.setLineWidth(Math.max(1.5, d * 0.12));
            cr.setLineCap(Cairo.LineCap.ROUND);
            cr.setLineJoin(Cairo.LineJoin.ROUND);
            setSource(cr, {r: 1, g: 1, b: 1, a: 1});
            cr.newSubPath();
            cr.moveTo(cx - d * 0.28, cy + d * 0.02);
            cr.lineTo(cx - d * 0.08, cy + d * 0.24);
            cr.lineTo(cx + d * 0.3, cy - d * 0.24);
            cr.stroke();
            cr.restore();
        } else {
            // Empty circle: light gray border, transparent fill (never filled).
            const border = this._palette.isSolid
                ? (this._palette.isLight ? {r: 0.78, g: 0.78, b: 0.80, a: 1} : {r: 0.45, g: 0.45, b: 0.47, a: 1})
                : null;
            if (border)
                setSource(cr, border);
            else
                setSource(cr, this._palette.foreground, 0.35);
            cr.setLineWidth(1.5);
            cr.arc(cx, cy, d / 2 - 0.75, 0, 2 * Math.PI);
            cr.stroke();
        }
        void roundedRect;
        void font;
        void Pango;
        return d + Math.round(12 * m.s);
    }

    // --- DesktopWidget hooks ---

    sizeKeys() { return ['size', 'layout']; }

    readSize() {
        const size = this._settings.get_int(`${PREFIX}-size`);
        return this.expanded ? [Math.round(size * WIDE_FACTOR), size] : [size, size];
    }

    defaultPosition(area, _width, height, margin) {
        return [area.x + margin, Math.round(area.y + (area.height - height) / 2)];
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
