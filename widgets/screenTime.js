// Screen Time (macOS Tiempo en pantalla): macOS 27 Golden Gate style.
// Small: "Daily Average" + 7-day bar chart. Wide (2x2): total time on
// top, a segmented category bar, and the top 3 apps with icons and time.
// Data is local only (focused window, polled every 5 seconds), stored in
// ~/.local/state/macos-control-center/screen-time.json (last 30 days).

import Cairo from 'cairo';
import GLib from 'gi://GLib';
import Gio from 'gi://Gio';
import GObject from 'gi://GObject';
import Pango from 'gi://Pango';
import St from 'gi://St';
import Shell from 'gi://Shell';

import {gettext as _} from 'resource:///org/gnome/shell/extensions/extension.js';

import {DesktopWidget} from '../lib/desktopWidget.js';
import {setSource, TextPainter, drawImage} from '../lib/draw.js';
import {font, roundedRect, widgetMetrics} from '../lib/listWidget.js';
import {rgba} from '../lib/colors.js';

const PREFIX = 'screen-time';
const WIDE_FACTOR = 2.1;
const FONT_FAMILY = 'SF Pro Display';
const POLL_SECONDS = 5;
const KEEP_DAYS = 30;

// Golden Gate category colors.
const CATEGORIES = {
    'Productivity': rgba('#007AFF'),
    'Browsers':     rgba('#30D158'),
    'Entertainment':rgba('#FF9F0A'),
    'Communication':rgba('#30D158'),
    'Social':       rgba('#FF9F0A'),
    'Games':        rgba('#FF9F0A'),
    'Creativity':   rgba('#AF52DE'),
    'Other':        rgba('#AF52DE'),
};
const CAT_ORDER = ['Productivity', 'Browsers', 'Communication', 'Entertainment', 'Social', 'Games', 'Creativity', 'Other'];

const CATEGORY_RULES = [
    ['Browsers', /firefox|chrome|chromium|brave|edge|safari|opera|vivaldi|epiphany|midori|falkon/],
    ['Games', /steam|lutris|retroarch|minecraft|gamescope|heroic/],
    ['Entertainment', /spotify|youtube|vlc|mpv|plex|netflix|disney|totem|celluloid|mpd|tidal/],
    ['Communication', /discord|whatsapp|telegram|signal|zoom|teams|skype|thunderbird|geary|mail|messages|weechat/],
    ['Creativity', /gimp|inkscape|blender|krita|obs|audacity|darktable|shotcut|kdenlive/],
    ['Productivity', /code|vscode|codium|terminal|console|files|nautilus|libre|office|onlyoffice|settings|calendar|calculator|gedit|text-editor|builder|idea|eclipse|sublime/],
    ['Social', /instagram|facebook|twitter|tiktok|reddit|mastodon|bluesky|threads/],
];

function categoryOf(id) {
    const s = (id ?? '').toLowerCase();
    for (const [cat, re] of CATEGORY_RULES) {
        if (re.test(s))
            return cat;
    }
    return 'Other';
}

function prettyName(id) {
    if (!id)
        return _('Unknown app');
    const known = {
        'org.mozilla.firefox': 'Firefox', 'firefox': 'Firefox',
        'google-chrome': 'Chrome', 'chromium': 'Chromium', 'brave-browser': 'Brave',
        'code': 'VS Code', 'codium': 'VSCodium', 'spotify': 'Spotify',
        'org.gnome.Nautilus': 'Files', 'nautilus': 'Files',
        'org.gnome.Terminal': 'Terminal', 'gnome-terminal': 'Terminal',
        'org.gnome.TextEditor': 'Text Editor', 'gedit': 'Text Editor',
        'steam': 'Steam', 'discord': 'Discord', 'telegram-desktop': 'Telegram',
    };
    if (known[id])
        return known[id];
    return id.replace(/\.desktop$/i, '').split('.').pop()
        .replace(/[-_]+/g, ' ')
        .replace(/\b\w/g, c => c.toUpperCase());
}

function dayKey(date = new Date()) {
    const p = n => String(n).padStart(2, '0');
    return `${date.getFullYear()}-${p(date.getMonth() + 1)}-${p(date.getDate())}`;
}

function fmtDuration(seconds) {
    seconds = Math.round(seconds || 0);
    const h = Math.floor(seconds / 3600);
    const m = Math.floor((seconds % 3600) / 60);
    if (h > 0 && m > 0)
        return `${h} h ${m} m`;
    if (h > 0)
        return `${h} h`;
    if (m > 0)
        return `${m} m`;
    return `${seconds} s`;
}

function dayInitial(date) {
    // L M X J V S D (Spanish-like, as in macOS es)
    const map = ['D', 'L', 'M', 'X', 'J', 'V', 'S'];
    return map[date.getDay()] ?? '';
}

export const ScreenTimeWidget = GObject.registerClass(
class ScreenTimeWidget extends DesktopWidget {
    _init(extension, settings) {
        super._init(extension, settings, PREFIX);

        this._file = Gio.File.new_for_path(
            GLib.build_filenamev([GLib.get_user_state_dir(), 'macos-control-center', 'screen-time.json']));
        this._data = this._loadData();
        this._lastTick = Date.now();
        this._dirty = false;
        this._lastSave = Date.now();
        this._iconCache = new Map(); // appId -> GdkPixbuf path/surface handled via drawImage not possible; keep Gio.Icon

        this._canvas = new St.DrawingArea({reactive: true});
        this._canvas.connect('repaint', () => {
            const cr = this._canvas.get_context();
            this._paint(cr);
            cr.$dispose();
        });
        this.body.add_child(this._canvas);

        // Real focus tracking: notify::focus-window + 5s poll.
        try {
            this._focusId = global.display.connect('notify::focus-window', () => this._poll());
        } catch (_e) {
            this._focusId = 0;
        }
        this._timerId = GLib.timeout_add_seconds(GLib.PRIORITY_DEFAULT, POLL_SECONDS, () => {
            this._poll();
            return GLib.SOURCE_CONTINUE;
        });

        settings.connectObject(`changed::${PREFIX}-layout`, () => this._loadGeometry(), this);

        this.start();
    }

    // --- tracking ---

    _loadData() {
        try {
            const [, bytes] = GLib.file_get_contents(this._file.get_path());
            const data = JSON.parse(new TextDecoder().decode(bytes));
            if (data && typeof data === 'object' && data.days)
                return data;
        } catch (_e) {}
        return {days: {}};
    }

    _saveData(force = false) {
        if (!this._dirty)
            return;
        const now = Date.now();
        // Avoid disk writes every poll; persist at most once per minute.
        if (!force && (now - this._lastSave) < 60000)
            return;
        this._dirty = false;
        this._lastSave = now;
        try {
            GLib.mkdir_with_parents(this._file.get_parent().get_path(), 0o700);
            const bytes = new TextEncoder().encode(JSON.stringify(this._data));
            GLib.file_set_contents(this._file.get_path(), bytes);
        } catch (e) {
            console.warn(`macos-control-center: screen time save failed: ${e.message}`);
        }
    }

    _focusInfo() {
        try {
            const win = global.display?.get_focus_window?.();
            if (!win)
                return null;
            let app = null;
            try { app = Shell.WindowTracker.get_default()?.get_window_app(win) ?? null; } catch (_e) {}
            const id = app?.get_id?.() ?? win.get_wm_class?.() ?? win.get_title?.() ?? null;
            if (!id)
                return null;
            const name = app?.get_name?.() || prettyName(id);
            let iconName = '';
            try {
                const gicon = app?.get_icon?.();
                iconName = gicon?.to_string?.() ?? '';
            } catch (_e) {}
            return {id, name, iconName, category: categoryOf(id + ' ' + name)};
        } catch (_e) {
            return null;
        }
    }

    _poll() {
        const now = Date.now();
        const delta = Math.round((now - this._lastTick) / 1000);
        this._lastTick = now;
        const info = this._focusInfo();
        if (!info || delta <= 0 || delta > 60)
            return;

        const key = dayKey();
        const cutoff = dayKey(new Date(now - (KEEP_DAYS - 1) * 86400000));
        for (const k of Object.keys(this._data.days)) {
            if (k < cutoff)
                delete this._data.days[k];
        }
        const day = this._data.days[key] ?? (this._data.days[key] = {});
        const entry = day[info.id] ?? (day[info.id] = {name: info.name, seconds: 0, category: info.category, iconName: info.iconName});
        entry.seconds += delta;
        entry.name = info.name || entry.name;
        if (info.iconName)
            entry.iconName = info.iconName;
        this._dirty = true;
        this._saveData();
        this._canvas?.queue_repaint();
    }

    _lastDays(count) {
        const out = [];
        for (let i = count - 1; i >= 0; i--) {
            const date = new Date(Date.now() - i * 86400000);
            const day = this._data.days[dayKey(date)] ?? {};
            let total = 0;
            const byCategory = {};
            for (const app of Object.values(day)) {
                total += app.seconds || 0;
                const cat = app.category ?? 'Other';
                byCategory[cat] = (byCategory[cat] ?? 0) + (app.seconds || 0);
            }
            out.push({date, total, byCategory, apps: day});
        }
        return out;
    }

    _topApps(day, count) {
        return Object.values(day)
            .sort((a, b) => (b.seconds || 0) - (a.seconds || 0))
            .slice(0, count);
    }

    _topCategories(day) {
        const entries = Object.entries(day.byCategory ?? {})
            .filter(([, s]) => s > 0)
            .sort((a, b) => b[1] - a[1]);
        // Keep stable Golden Gate order for known categories, but only present ones.
        const ordered = [];
        for (const cat of CAT_ORDER) {
            const e = entries.find(([n]) => n === cat);
            if (e) ordered.push({name: e[0], seconds: e[1]});
        }
        for (const [name, seconds] of entries) {
            if (!ordered.find(o => o.name === name))
                ordered.push({name, seconds});
        }
        return ordered;
    }

    // --- DesktopWidget hooks ---

    sizeKeys() { return ['size', 'layout']; }

    readSize() {
        const size = this._settings.get_int(`${PREFIX}-size`);
        return this.expanded ? [Math.round(size * WIDE_FACTOR), size] : [size, size];
    }

    get expanded() {
        return this._settings.get_int(`${PREFIX}-layout`) === 1;
    }

    defaultPosition(area, width, height, margin) {
        return [area.x + margin, area.y + area.height - height - margin];
    }

    styleChanged(_colors) { this._canvas?.queue_repaint(); }

    layoutContent(width, height) {
        this._canvas.set_size(width, height);
        this._canvas.queue_repaint();
    }

    layoutOptions() {
        return [[0, _('Small')], [1, _('Wide')]];
    }

    addMenuItems(menu) {
        menu.addAction(_('Refresh'), () => { this._saveData(true); this._canvas?.queue_repaint(); });
    }

    _onDestroy() {
        if (this._focusId) {
            try { global.display.disconnect(this._focusId); } catch (_e) {}
            this._focusId = 0;
        }
        if (this._timerId) { GLib.source_remove(this._timerId); this._timerId = 0; }
        this._saveData(true);
        super._onDestroy();
    }

    // --- painting ---

    _paintChart(cr, days, x, y, w, h, colors, {showAverage = false} = {}) {
        const fg = colors.foreground;
        if (days.length === 0 || w < 10 || h < 10)
            return;
        const max = Math.max(60, ...days.map(d => d.total));
        const labelH = 14;
        const barAreaH = Math.max(6, h - labelH);
        const slot = w / days.length;
        const barW = Math.min(10, Math.max(4, slot * 0.48));
        const todayIdx = days.length - 1;

        // Average dotted line.
        if (showAverage) {
            const avg = days.reduce((a, d) => a + d.total, 0) / days.length;
            if (avg > 0) {
                const ay = y + barAreaH - (barAreaH * (avg / max));
                cr.save();
                cr.setSourceRGBA(0.557, 0.557, 0.576, 0.45); // #8E8E93
                cr.setDash([3, 3], 0);
                cr.setLineWidth(1);
                cr.moveTo(x, ay);
                cr.lineTo(x + w, ay);
                cr.stroke();
                cr.setDash([], 0);
                setSource(cr, {r: 0.557, g: 0.557, b: 0.576, a: 1});
                new TextPainter(cr).draw(_('prom.'), x + w, Math.max(y, ay - 12),
                    {family: FONT_FAMILY, size: 9}, {align: 1});
                cr.restore();
            }
        }

        days.forEach((day, i) => {
            const bx = x + slot * i + (slot - barW) / 2;
            const isToday = i === todayIdx;
            const barH = day.total > 0 ? Math.max(4, barAreaH * (day.total / max)) : 3;
            const by = y + barAreaH - barH;

            if (day.total <= 0) {
                setSource(cr, fg, 0.12);
                roundedRect(cr, bx, y + barAreaH - 3, barW, 3, 3);
                cr.fill();
            } else {
                cr.save();
                // Today amber Golden Gate, others blue.
                const barColor = isToday ? {r: 1, g: 0.624, b: 0.039, a: 1} : {r: 0, g: 0.478, b: 1, a: 1};
                cr.setSourceRGBA(barColor.r, barColor.g, barColor.b, 1);
                roundedRect(cr, bx, by, barW, barH, 3);
                cr.fill();
                cr.restore();
            }

            // Day initial below.
            const initial = dayInitial(day.date);
            const labelColor = isToday ? {r: 1, g: 0.624, b: 0.039, a: 1} : {r: 0.557, g: 0.557, b: 0.576, a: 1};
            cr.save();
            setSource(cr, labelColor, 1);
            new TextPainter(cr).draw(initial, bx + barW / 2, y + barAreaH + 2,
                {family: FONT_FAMILY, size: 9.5, weight: isToday ? Pango.Weight.BOLD : Pango.Weight.NORMAL},
                {align: 0.5});
            cr.restore();
        });
    }

    _paint(cr) {
        const colors = this.colors;
        if (!colors)
            return;
        const [w, h] = this._canvas.get_surface_size();
        if (w < 1 || h < 1)
            return;

        const fg = colors.foreground;
        const secondary = colors.secondary ?? {r: fg.r, g: fg.g, b: fg.b, a: 0.62};
        const m = widgetMetrics(h);
        const text = new TextPainter(cr);
        const margin = m.margin;
        const days = this._lastDays(7);
        const today = days[days.length - 1];
        const yesterday = days.length > 1 ? days[days.length - 2] : {total: 0};
        const weekTotal = days.reduce((a, d) => a + d.total, 0);
        const dailyAverage = weekTotal / 7;

        if (this.expanded) {
            this._paintWide(cr, text, fg, secondary, w, h, m, margin, days, today, yesterday, weekTotal, dailyAverage);
            return;
        }

        // Small: title + big average + today + chart.
        setSource(cr, fg);
        text.draw(_('Screen Time'), margin, margin, font(m.title, Pango.Weight.BOLD));
        let y = margin + m.title + Math.round(10 * m.s);
        setSource(cr, secondary, 1);
        text.draw(_('DAILY AVERAGE'), margin, y,
            font(m.footnote, Pango.Weight.SEMIBOLD), {letterSpacing: 0.8});
        y += m.footnote + Math.round(4 * m.s);
        setSource(cr, fg);
        text.draw(fmtDuration(dailyAverage), margin, y,
            font(m.bigValue, Pango.Weight.BOLD), {tabular: true});
        y += m.bigValue + Math.round(4 * m.s);
        setSource(cr, secondary, 1);
        text.draw(`${_('Today')} ${fmtDuration(today.total)}`, margin, y, font(m.subhead), {tabular: true});

        const chartTop = y + m.subhead + Math.round(10 * m.s);
        const chartH = Math.max(10, h - chartTop - margin);
        this._paintChart(cr, days, margin, chartTop, w - 2 * margin, chartH, colors, {showAverage: true});
    }

    _paintWide(cr, text, fg, secondary, w, h, m, margin, days, today, yesterday, weekTotal, dailyAverage) {
        // Header: upper-case label + big total + comparison pill.
        setSource(cr, secondary, 1);
        text.draw(_('SCREEN TIME'), margin, margin,
            {family: FONT_FAMILY, size: 10, weight: Pango.Weight.BOLD}, {letterSpacing: 0.6});
        const topLabelH = 10 + Math.round(6 * m.s);
        const totalStr = fmtDuration(today.total);
        setSource(cr, fg);
        text.draw(totalStr, margin, margin + topLabelH,
            {family: FONT_FAMILY, size: 26, weight: Pango.Weight.BOLD}, {tabular: true});

        // Comparison pill (right side).
        let pillText = _('Today');
        let pillColor = {r: 1, g: 0.624, b: 0.039, a: 1}; // amber
        if (yesterday.total > 0 && today.total > 0) {
            const pct = Math.round(((today.total - yesterday.total) / yesterday.total) * 100);
            if (pct < 0) { pillText = `↓ ${Math.abs(pct)}% ${_('vs. yesterday')}`; pillColor = {r: 0.204, g: 0.780, b: 0.349, a: 1}; }
            else if (pct > 0) { pillText = `↑ ${pct}% ${_('vs. yesterday')}`; pillColor = {r: 1, g: 0.271, b: 0.227, a: 1}; }
            else { pillText = `= ${_('vs. yesterday')}`; pillColor = {r: 0.557, g: 0.557, b: 0.576, a: 1}; }
        }
        const pillFont = {family: FONT_FAMILY, size: 10.5, weight: Pango.Weight.SEMIBOLD};
        const pillTw = text.width(pillText, pillFont, {tabular: true});
        const pillPw = Math.round(pillTw + 14);
        const pillPh = 20;
        const pillX = w - margin - pillPw;
        const pillY = margin + topLabelH + 3;
        cr.save();
        setSource(cr, pillColor, 0.18);
        roundedRect(cr, pillX, pillY, pillPw, pillPh, 10);
        cr.fill();
        setSource(cr, pillColor, 1);
        text.draw(pillText, pillX + pillPw / 2, pillY + pillPh / 2, pillFont, {align: 0.5, valign: 0.5});
        cr.restore();

        // Segmented category bar.
        const barY = margin + topLabelH + 26 + Math.round(10 * m.s);
        const barH = 10;
        const barW = w - 2 * margin;
        const cats = this._topCategories(today);
        const total = Math.max(1, today.total);
        cr.save();
        // Track.
        setSource(cr, fg, 0.10);
        roundedRect(cr, margin, barY, barW, barH, 5);
        cr.fill();
        if (cats.length > 0) {
            let bx = margin;
            cats.forEach((c, i) => {
                const segW = (c.seconds / total) * barW;
                if (segW < 1) return;
                const last = i === cats.length - 1;
                const wseg = last ? (margin + barW - bx) : segW;
                if (wseg < 2) return;
                setSource(cr, CATEGORIES[c.name] ?? CATEGORIES.Other, 1);
                // Flat middle segments; only the bar ends are rounded.
                const segR = (cats.length === 1) ? 5
                    : (i === 0 ? [5, 0] : (i === cats.length - 1 ? [0, 5] : [0, 0]));
                if (Array.isArray(segR) && (segR[0] || segR[1])) {
                    const [rL, rR] = segR;
                    const x1 = bx, x2 = bx + wseg;
                    const y1 = barY, y2 = barY + barH;
                    cr.newSubPath();
                    if (rL > 0) cr.arc(x1 + rL, y1 + barH / 2, rL, Math.PI / 2, Math.PI * 1.5);
                    else { cr.moveTo(x1, y2); cr.lineTo(x1, y1); }
                    cr.lineTo(x2 - rR, y1);
                    if (rR > 0) cr.arc(x2 - rR, y1 + barH / 2, rR, -Math.PI / 2, Math.PI / 2);
                    else cr.lineTo(x2, y2);
                    cr.lineTo(x1 + rL, y2);
                    cr.closePath();
                } else {
                    cr.rectangle(bx, barY, wseg, barH);
                }
                cr.fill();
                bx += segW;
            });
            // Re-clip to rounded ends for a clean pill.
        }
        cr.restore();

        // Top 3 apps list.
        const listTop = barY + barH + Math.round(14 * m.s);
        const rowH = Math.round(28 * m.s);
        const apps = this._topApps(today.apps, 3);
        if (apps.length === 0) {
            setSource(cr, secondary, 1);
            text.draw(_('No activity recorded yet'), margin, listTop, font(m.subhead));
            return;
        }
        const maxApp = Math.max(1, apps[0].seconds || 1);
        apps.forEach((app, i) => {
            const ry = listTop + i * rowH;
            if (ry + rowH > h - margin + 4) return;
            const iconSize = 18;
            const iconX = margin;
            const iconY = ry + Math.max(0, (rowH - iconSize) / 2) - 4;
            // App icon: draw a rounded colored tile with initial (real icon
            // rendering would need St.Icon snapshot; this is reliable).
            const cat = app.category ?? 'Other';
            const catColor = CATEGORIES[cat] ?? CATEGORIES.Other;
            cr.save();
            setSource(cr, catColor, 0.18);
            roundedRect(cr, iconX, iconY, iconSize, iconSize, 5);
            cr.fill();
            setSource(cr, catColor, 1);
            const initial = (app.name || '?').trim().charAt(0).toUpperCase();
            text.draw(initial, iconX + iconSize / 2, iconY + iconSize / 2,
                {family: FONT_FAMILY, size: 10, weight: Pango.Weight.BOLD}, {align: 0.5, valign: 0.5, inkCenter: true});
            cr.restore();

            const nameX = iconX + iconSize + Math.round(8 * m.s);
            const timeStr = fmtDuration(app.seconds);
            const timeW = text.width(timeStr, {family: FONT_FAMILY, size: 11}, {tabular: true});
            const timeX = w - margin;
            const nameW = Math.max(20, timeX - timeW - nameX - 10);
            const nameY = ry + Math.round(2 * m.s);
            setSource(cr, fg);
            text.draw(app.name ?? _('Unknown app'), nameX, nameY,
                {family: FONT_FAMILY, size: 11.5, weight: Pango.Weight.SEMIBOLD},
                {maxWidth: nameW});
            setSource(cr, secondary, 1);
            text.draw(timeStr, timeX, nameY,
                {family: FONT_FAMILY, size: 11}, {align: 1, tabular: true});

            // Thin progress bar.
            const barY2 = nameY + 14;
            const barW2 = w - margin - nameX;
            setSource(cr, fg, 0.10);
            roundedRect(cr, nameX, barY2, barW2, 3, 1.5);
            cr.fill();
            setSource(cr, catColor, 0.95);
            roundedRect(cr, nameX, barY2, Math.max(3, barW2 * ((app.seconds || 0) / maxApp)), 3, 1.5);
            cr.fill();
        });
    }
});
