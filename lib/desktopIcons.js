// SPDX-License-Identifier: MIT
//
// Desktop Icons NG (DING) support, macOS 27 style: widgets and desktop
// icons share the desktop instead of covering each other.
//
// What DING offers the Shell:
//   - The integration extension (ding@rastersoft.com) exposes a
//     VisibleArea: other extensions call
//     setMarginsForExtension(uuid, {workspace: {top,bottom,left,right}})
//     and DING then keeps its icon grid out of those margins. Margins
//     are per monitor edge only, not arbitrary boxes.
//   - The icons themselves live in DING's own GTK process; their
//     positions are GLib file metadata (metadata::nautilus-icon-position
//     / nautilus-drop-position) that DING re-reads. The Shell cannot
//     move them, and there is no D-Bus call to do it. DING also has no
//     API to mark grid cells as taken by a widget.
//
// So this module does the part that works from the Shell side and is
// honest about the rest:
//   1. For every live widget it reserves a margin box in DING's
//      VisibleArea (the widget's stage box, per monitor). When DING
//      re-arranges, its grid skips the reserved area: icons move out
//      of the widget's way, like macOS 27.
//   2. Widgets do not overlap each other: when a widget is placed or
//      dropped on top of another widget, it nudges to the nearest free
//      spot. That gives the same "make room" result for widgets and,
//      with DING's reserved margins, keeps the desktop shared.
//   3. DING icon positions are GLib file metadata owned by the DING
//      process. The Shell cannot move a DING icon safely from here, so
//      icon-vs-widget conflicts are resolved by reserving the widget
//      area with DING and by moving the widget when needed.
//
// Everything is released in disable(): margins are cleared with null.

import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

import * as Main from 'resource:///org/gnome/shell/ui/main.js';

// The extension manager knows DING by its uuid; the VisibleArea object
// itself carries a different internal uuid for the margins map.
const DING_UUID = 'ding@rastersoft.com';

// One shared desktop grid, owned by the widgets, with free placement:
// a widget can sit at any point of the desktop, at its own size. The
// only limits are the monitor edges and the other widgets. DING keeps
// its icon size: its icons land in the nearest free DING cell to the
// requested point, outside every widget (see _relocateDingIcons()).
// DESKTOP_GRID_STEP is only the search granularity used to nudge a
// widget/icon out of an overlap, never a placement grid.
export const DESKTOP_GRID_STEP = 8;
const GRID_MARGIN = 0;

const _widgets = new Set();
let _scheduled = false;

function _visibleArea() {
    try {
        // stateObj is the live DING extension instance; its .data
        // holds the VisibleArea once innerEnable created it. The
        // class default field also points at the same object.
        const ext = Main.extensionManager.lookup(DING_UUID);
        const stateObj = ext?.stateObj;
        const area = stateObj?.data?.visibleArea ?? stateObj?.DesktopIconsUsableArea;
        return area && typeof area.setMarginsForExtension === 'function' ? area : null;
    } catch {
        return null;
    }
}

function _box(widget) {
    try {
        return widget?.getReservedBox?.() ?? null;
    } catch {
        return null;
    }
}

function _overlaps(a, b, gap = 0) {
    return a.x < b.x + b.width + gap &&
        a.x + a.width + gap > b.x &&
        a.y < b.y + b.height + gap &&
        a.y + a.height + gap > b.y;
}

function _monitorForBox(box) {
    const monitors = Main.layoutManager.monitors ?? [];
    if (!monitors.length)
        return global.stage ? {x: 0, y: 0, width: global.stage.width, height: global.stage.height} : null;
    const cx = box.x + box.width / 2;
    const cy = box.y + box.height / 2;
    return monitors.find(m => cx >= m.x && cx < m.x + m.width && cy >= m.y && cy < m.y + m.height) ??
        monitors[Main.layoutManager.primaryIndex] ?? monitors[0];
}

function _clampToMonitor(box, monitor, margin = GRID_MARGIN) {
    const minX = monitor.x + margin;
    const minY = monitor.y + margin;
    const maxX = monitor.x + monitor.width - box.width - margin;
    const maxY = monitor.y + monitor.height - box.height - margin;
    return {
        x: Math.round(Math.min(Math.max(box.x, minX), Math.max(minX, maxX))),
        y: Math.round(Math.min(Math.max(box.y, minY), Math.max(minY, maxY))),
        width: box.width,
        height: box.height,
    };
}

// Free placement: the exact requested point is kept (rounded to whole
// pixels) and only clamped inside its monitor. The size is never
// changed, so every widget keeps its own size at any place.
export function snapWidgetToGrid(x, y, width, height, monitor = null) {
    const mon = monitor ?? _monitorForBox({x, y, width, height});
    if (!mon)
        return {x: Math.round(x), y: Math.round(y)};
    const minX = mon.x + GRID_MARGIN;
    const minY = mon.y + GRID_MARGIN;
    const maxX = Math.max(minX, mon.x + mon.width - width - GRID_MARGIN);
    const maxY = Math.max(minY, mon.y + mon.height - height - GRID_MARGIN);
    return {
        x: Math.round(Math.min(Math.max(x, minX), maxX)),
        y: Math.round(Math.min(Math.max(y, minY), maxY)),
    };
}

function _snapBoxToGrid(box, monitor) {
    const pos = snapWidgetToGrid(box.x, box.y, box.width, box.height, monitor);
    return {x: pos.x, y: pos.y, width: box.width, height: box.height};
}

// Union of every widget box, intersected with each monitor's geometry,
// expressed as the per-edge margins DING understands. A margin only
// reserves from an edge, so the pushed-out area is the smallest edge
// strip that covers all widget boxes on that monitor. Side-by-side
// widgets on one row stay one strip; a widget in the middle of the
// screen reserves the strip from the nearest edge, which is exactly
// how DING's grid placement reads it.
function _marginsPerMonitor() {
    const boxes = [];
    for (const widget of _widgets) {
        const reserved = _box(widget);
        if (reserved)
            boxes.push(reserved);
    }
    if (!boxes.length)
        return null;

    const margins = {};
    const monitors = Main.layoutManager.monitors;
    for (let i = 0; i < monitors.length; i++) {
        const mon = monitors[i];
        const onMonitor = boxes.filter((b) =>
            b.x < mon.x + mon.width && b.x + b.width > mon.x &&
            b.y < mon.y + mon.height && b.y + b.height > mon.y);
        if (!onMonitor.length)
            continue;
        let top = Infinity, bottom = Infinity, left = Infinity, right = Infinity;
        for (const b of onMonitor) {
            top = Math.min(top, Math.max(0, b.y - mon.y));
            bottom = Math.min(bottom, Math.max(0, mon.y + mon.height - (b.y + b.height)));
            left = Math.min(left, Math.max(0, b.x - mon.x));
            right = Math.min(right, Math.max(0, mon.x + mon.width - (b.x + b.width)));
        }
        const up = (v) => (Number.isFinite(v) ? Math.round(v) : 0);
        margins[i] = {
            top: up(top),
            bottom: up(bottom),
            left: up(left),
            right: up(right),
        };
    }
    return Object.keys(margins).length ? margins : null;
}

function _push() {
    const area = _visibleArea();
    if (!area)
        return;
    try {
        area.setMarginsForExtension(DING_UUID, _marginsPerMonitor());
    } catch (e) {
        console.warn(`macos-control-center: DING area update failed: ${e.message}`);
    }
}

function _schedulePush() {
    if (_scheduled)
        return;
    _scheduled = true;
    _push();
    _scheduled = false;
}

// Reserve (or refresh) the widget's area with DING. Called from
// DesktopWidget._moveTo() on every placement, resize and drag end.
export function reserveWidgetArea(widget) {
    if (!widget?.getReservedBox)
        return;
    _widgets.add(widget);
    _schedulePush();
    _scheduleIconRelocation();
}

// Release one widget's area. Called from DesktopWidget._onDestroy().
export function releaseWidgetArea(widget) {
    if (_widgets.delete(widget))
        _push();
}

// Find a nearby free position for `widget` so it does not cover other
// widgets. This is the Shell-side part of the "make room" behavior. A
// drop on a free point is kept exactly as dropped (any place on the
// desktop); the ring search only runs to escape an overlap. Widget
// sizes are never changed.
export function findFreeWidgetSpot(widget, x, y, width, height) {
    const base = {x: Math.round(x), y: Math.round(y), width, height};
    const monitor = _monitorForBox(base);
    if (!monitor)
        return {x: base.x, y: base.y};

    const others = [];
    for (const other of _widgets) {
        if (other === widget)
            continue;
        const b = _box(other);
        if (b)
            others.push(b);
    }
    const start = _clampToMonitor(_snapBoxToGrid(base, monitor), monitor);
    if (!others.some(b => _overlaps(start, b, 8)))
        return {x: start.x, y: start.y};

    const step = DESKTOP_GRID_STEP;
    const maxRings = 160;
    let best = null;
    for (let ring = 1; ring <= maxRings; ring++) {
        for (let dx = -ring; dx <= ring; dx++) {
            for (let dy = -ring; dy <= ring; dy++) {
                if (Math.max(Math.abs(dx), Math.abs(dy)) !== ring)
                    continue;
                const candidate = _clampToMonitor(_snapBoxToGrid({
                    x: start.x + dx * step,
                    y: start.y + dy * step,
                    width,
                    height,
                }, monitor), monitor);
                if (others.some(b => _overlaps(candidate, b, 8)))
                    continue;
                const score = Math.hypot(candidate.x - start.x, candidate.y - start.y) + (dy < 0 ? 2 : 0);
                if (!best || score < best.score)
                    best = {x: candidate.x, y: candidate.y, score};
            }
        }
        if (best)
            return {x: best.x, y: best.y};
    }
    // Last resort: stack below the lowest overlapping widget, then snap.
    let y2 = start.y;
    for (const b of others) {
        if (_overlaps({...start, y: y2}, b, 8))
            y2 = Math.max(y2, b.y + b.height + step);
    }
    const fallback = _clampToMonitor(_snapBoxToGrid({x: start.x, y: y2, width, height}, monitor), monitor);
    return {x: fallback.x, y: fallback.y};
}

// --- DING icons: out of the widgets, at any free place ---
//
// DING lays its icons out in its own cells (cell size from its
// icon-size setting: the icon size itself is respected and never
// changed here). The Shell can still ask for a free place: the icon
// position lives in the file metadata DING re-reads
// (metadata::nautilus-icon-position), and _visibleArea margins push
// DING's grid out of the widget strips. So when a widget lands on a
// desktop icon, write the nearest point outside every widget into
// that metadata; DING then places the icon in the closest free cell
// to that point. Special icons (Home, Trash, volumes) are not files:
// the margins alone keep their cells out of the widget strips.

const _iconRelocCache = new Map();
let _iconTimerId = 0;

function _dingCellSize() {
    const cells = {tiny: [70, 80], small: [90, 90], standard: [120, 106], large: [130, 138]};
    try {
        const settings = new Gio.Settings({schema_id: 'org.gnome.shell.extensions.ding'});
        return cells[settings.get_string('icon-size')] ?? [90, 90];
    } catch {
        return [90, 90];
    }
}

function _widgetBoxes() {
    const boxes = [];
    for (const widget of _widgets) {
        const reserved = _box(widget);
        if (reserved)
            boxes.push(reserved);
    }
    return boxes;
}

function _pointFreeOfWidgets(x, y, width, height, boxes) {
    const probe = {x, y, width, height};
    return !boxes.some(b => _overlaps(probe, b, 4));
}

function _relocateDingIcons() {
    if (!_visibleArea())
        return;
    const boxes = _widgetBoxes();
    if (!boxes.length)
        return;
    const desktopDir = GLib.get_user_special_dir(GLib.UserDirectory.DIRECTORY_DESKTOP);
    if (!desktopDir)
        return;
    const [cellW, cellH] = _dingCellSize();
    const dir = Gio.File.new_for_path(desktopDir);
    let enumerator = null;
    try {
        enumerator = dir.enumerate_children('standard::name,metadata::*',
            Gio.FileQueryInfoFlags.NONE, null);
    } catch {
        return;
    }
    try {
        let info;
        while ((info = enumerator.next_file(null)) !== null) {
            const pos = info.get_attribute_string('metadata::nautilus-icon-position');
            if (!pos)
                continue;
            const [rawX, rawY] = pos.split(',').map(Number);
            if (!Number.isFinite(rawX) || !Number.isFinite(rawY))
                continue;
            if (_pointFreeOfWidgets(rawX, rawY, cellW, cellH, boxes))
                continue;
            // Nearest free point outside every widget, preferring
            // right/down so the icon stays close to where it was.
            const monitor = _monitorForBox({x: rawX, y: rawY, width: cellW, height: cellH});
            if (!monitor)
                continue;
            let target = null;
            const step = 16;
            for (let ring = 1; ring <= 160 && !target; ring++) {
                for (let dx = -ring; dx <= ring && !target; dx++) {
                    for (let dy = -ring; dy <= ring && !target; dy++) {
                        if (Math.max(Math.abs(dx), Math.abs(dy)) !== ring)
                            continue;
                        const cx = rawX + dx * step;
                        const cy = rawY + dy * step;
                        if (cx < monitor.x || cy < monitor.y ||
                            cx + cellW > monitor.x + monitor.width ||
                            cy + cellH > monitor.y + monitor.height)
                            continue;
                        if (_pointFreeOfWidgets(cx, cy, cellW, cellH, boxes))
                            target = [Math.round(cx), Math.round(cy)];
                    }
                }
            }
            if (!target)
                continue;
            const file = dir.get_child(info.get_name());
            const key = `${file.get_uri()}@${target[0]},${target[1]}`;
            if (_iconRelocCache.has(key))
                continue;
            _iconRelocCache.set(key, true);
            try {
                const attrs = new Gio.FileInfo();
                attrs.set_attribute_string('metadata::nautilus-icon-position', `${target[0]},${target[1]}`);
                file.set_attributes_from_info(attrs, Gio.FileQueryInfoFlags.NONE, null);
            } catch (e) {
                console.warn(`macos-control-center: move desktop icon ${info.get_name()} failed: ${e.message}`);
            }
        }
    } catch (e) {
        console.warn(`macos-control-center: desktop icon scan failed: ${e.message}`);
    } finally {
        try { enumerator.close(null); } catch {}
    }
}

function _scheduleIconRelocation() {
    if (_iconTimerId)
        return;
    _iconTimerId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 350, () => {
        _iconTimerId = 0;
        _relocateDingIcons();
        return GLib.SOURCE_REMOVE;
    });
}

// Clear every reservation. Called when the extension is disabled so
// DING gets its full desktop back.
export function clearWidgetAreas() {
    _widgets.clear();
    const area = _visibleArea();
    if (area) {
        try { area.setMarginsForExtension(DING_UUID, null); } catch {}
    }
}

// True when DING is the running desktop-icons provider.
export function dingIsPresent() {
    return _visibleArea() !== null;
}
