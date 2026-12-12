// Draws the batteries card: four rings in a 2 x 2 grid, each with a device
// icon inside and an arc for the charge. The grid keeps the same spacing and
// ring size at every widget size, so the card stays symmetric.
//
// Pure Cairo, so the layout can be rendered outside the shell too.

import Cairo from 'cairo';
import Pango from 'gi://Pango';

import {TextPainter} from './draw.js';

// Ring radius, stroke and icon box, as shares of the card's shorter side.
const RING_RADIUS = 0.165;
const RING_THICKNESS = 0.032;
const ICON_BOX = 0.60;

const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

function roundedRect(cr, x, y, w, h, r) {
    r = Math.max(0, Math.min(r, w / 2, h / 2));
    cr.newSubPath();
    cr.arc(x + w - r, y + r, r, -Math.PI / 2, 0);
    cr.arc(x + w - r, y + h - r, r, 0, Math.PI / 2);
    cr.arc(x + r, y + h - r, r, Math.PI / 2, Math.PI);
    cr.arc(x + r, y + r, r, Math.PI, 3 * Math.PI / 2);
    cr.closePath();
}

function strokePath(cr, lineWidth) {
    cr.setLineWidth(lineWidth);
    cr.setLineJoin(Cairo.LineJoin.ROUND);
    cr.setLineCap(Cairo.LineCap.ROUND);
    cr.stroke();
}

// Icons are line art in a size x size box at (cx, cy). Each one is a rough
// outline so the four ring shapes read at a glance.
const ICONS = {
    phone(cr, cx, cy, s) {
        const w = s * 0.52;
        const h = s * 0.92;
        const x = cx - w / 2;
        const y = cy - h / 2;
        roundedRect(cr, x, y, w, h, s * 0.11);
        strokePath(cr, s * 0.085);
        roundedRect(cr, x + w * 0.16, y + h * 0.14, w * 0.68, h * 0.62, s * 0.03);
        cr.fill();
        cr.newSubPath();
        cr.arc(cx, y + h * 0.88, s * 0.035, 0, 2 * Math.PI);
        cr.fill();
    },

    watch(cr, cx, cy, s) {
        const w = s * 0.58;
        const h = s * 0.62;
        roundedRect(cr, cx - w / 2, cy - h / 2, w, h, s * 0.13);
        strokePath(cr, s * 0.085);
        // Crown on the right, straps above and below.
        cr.newSubPath();
        cr.moveTo(cx + w / 2, cy - h * 0.12);
        cr.lineTo(cx + w / 2 + s * 0.09, cy - h * 0.12);
        cr.lineTo(cx + w / 2 + s * 0.09, cy + h * 0.12);
        cr.lineTo(cx + w / 2, cy + h * 0.12);
        strokePath(cr, s * 0.06);
        for (const dir of [-1, 1]) {
            const y = dir < 0 ? cy - h / 2 - s * 0.20 : cy + h / 2 + s * 0.02;
            roundedRect(cr, cx - w * 0.32, y, w * 0.64, s * 0.18, s * 0.06);
            cr.fill();
        }
    },

    headphones(cr, cx, cy, s) {
        // Headband
        cr.newSubPath();
        cr.arc(cx, cy, s * 0.40, Math.PI * 1.06, Math.PI * 1.94);
        strokePath(cr, s * 0.085);
        // Ear cups
        for (const dir of [-1, 1]) {
            const x = cx + dir * s * 0.40 - s * 0.10;
            roundedRect(cr, x, cy - s * 0.02, s * 0.20, s * 0.34, s * 0.08);
            cr.fill();
        }
    },

    laptop(cr, cx, cy, s) {
        const w = s * 0.78;
        const h = s * 0.52;
        roundedRect(cr, cx - w / 2, cy - s * 0.34, w, h, s * 0.05);
        strokePath(cr, s * 0.075);
        // Base
        roundedRect(cr, cx - s * 0.50, cy + s * 0.26, s, s * 0.09, s * 0.045);
        cr.fill();
        cr.newSubPath();
        cr.moveTo(cx, cy + s * 0.26);
        cr.lineTo(cx, cy + s * 0.35);
        cr.stroke();
    },

    keyboard(cr, cx, cy, s) {
        roundedRect(cr, cx - s * 0.46, cy - s * 0.25, s * 0.92, s * 0.5, s * 0.09);
        strokePath(cr, s * 0.075);
        for (let i = -1; i <= 1; i++) {
            cr.newSubPath();
            cr.arc(cx + i * s * 0.20, cy - s * 0.04, s * 0.035, 0, 2 * Math.PI);
            cr.fill();
        }
        roundedRect(cr, cx - s * 0.18, cy + s * 0.12, s * 0.36, s * 0.045, s * 0.02);
        cr.fill();
    },

    mouse(cr, cx, cy, s) {
        roundedRect(cr, cx - s * 0.26, cy - s * 0.42, s * 0.52, s * 0.84, s * 0.24);
        strokePath(cr, s * 0.075);
        cr.newSubPath();
        cr.moveTo(cx, cy - s * 0.40);
        cr.lineTo(cx, cy - s * 0.12);
        cr.stroke();
    },

    gamepad(cr, cx, cy, s) {
        roundedRect(cr, cx - s * 0.46, cy - s * 0.22, s * 0.92, s * 0.44, s * 0.18);
        strokePath(cr, s * 0.075);
        for (const dir of [-1, 1]) {
            cr.newSubPath();
            cr.arc(cx + dir * s * 0.20, cy, s * 0.06, 0, 2 * Math.PI);
            cr.fill();
        }
    },

    speaker(cr, cx, cy, s) {
        roundedRect(cr, cx - s * 0.27, cy - s * 0.44, s * 0.54, s * 0.88, s * 0.12);
        strokePath(cr, s * 0.075);
        cr.newSubPath();
        cr.arc(cx, cy - s * 0.16, s * 0.09, 0, 2 * Math.PI);
        cr.stroke();
        cr.newSubPath();
        cr.arc(cx, cy + s * 0.20, s * 0.16, 0, 2 * Math.PI);
        cr.stroke();
    },

    other(cr, cx, cy, s) {
        roundedRect(cr, cx - s * 0.34, cy - s * 0.40, s * 0.68, s * 0.80, s * 0.16);
        strokePath(cr, s * 0.075);
        cr.newSubPath();
        cr.arc(cx, cy, s * 0.12, 0, 2 * Math.PI);
        cr.fill();
    },
};

function setColor(cr, c, opacity = 1) {
    cr.setSourceRGBA(c.r, c.g, c.b, (c.a ?? 1) * opacity);
}

function drawRing(cr, cx, cy, radius, thickness, level, colors) {
    cr.newSubPath();
    cr.arc(cx, cy, radius, 0, 2 * Math.PI);
    cr.setLineWidth(thickness);
    cr.setLineCap(Cairo.LineCap.ROUND);
    setColor(cr, colors.track);
    cr.stroke();

    if (level === null || level === undefined)
        return;

    const fraction = clamp(level / 100, 0, 1);
    if (fraction <= 0)
        return;

    // Clockwise from the top, like the reference card.
    const start = -Math.PI / 2;
    cr.newSubPath();
    cr.arc(cx, cy, radius, start, start + 2 * Math.PI * fraction);
    setColor(cr, level < 20 ? colors.low : colors.accent);
    cr.stroke();
}

// devices: up to four {type, level} objects (level 0..100 or null). Missing
// slots draw an empty ring, so the grid always has the same shape.
export function paintBatteryRings(cr, width, height, devices, colors) {
    const min = Math.min(width, height);
    const radius = min * RING_RADIUS;
    const thickness = min * RING_THICKNESS;
    const iconSize = radius * ICON_BOX;

    const centers = [
        [width * 0.25, height * 0.25],
        [width * 0.75, height * 0.25],
        [width * 0.25, height * 0.75],
        [width * 0.75, height * 0.75],
    ];

    centers.forEach(([cx, cy], i) => {
        const device = devices[i] ?? null;
        drawRing(cr, cx, cy, radius, thickness, device?.level ?? null, colors);
        if (!device)
            return;
        const icon = ICONS[device.type] ?? ICONS.other;
        cr.save();
        setColor(cr, colors.icon);
        icon(cr, cx, cy, iconSize);
        cr.restore();
    });
}

// Single device in the small layout: one ring with its icon in the upper
// left, a little toward the centre, and the charge in bold below the ring.
export function paintBatterySingle(cr, width, height, device, colors, {fontFamily = 'SF Pro Display'} = {}) {
    const min = Math.min(width, height);
    const radius = min * 0.175;
    const thickness = radius * 0.21;
    const iconSize = radius * 0.72;
    const cx = min * 0.33;
    const cy = min * 0.30;

    drawRing(cr, cx, cy, radius, thickness, device?.level ?? null, colors);

    if (device) {
        const icon = ICONS[device.type] ?? ICONS.other;
        cr.save();
        setColor(cr, colors.icon);
        icon(cr, cx, cy, iconSize);
        cr.restore();
    }

    if (typeof device?.level !== 'number')
        return;

    cr.save();
    setColor(cr, colors.icon);
    new TextPainter(cr).draw(`${Math.round(device.level)}%`, width / 2, height * 0.78,
        {family: fontFamily, size: min * 0.28, weight: Pango.Weight.BOLD},
        {align: 0.5, valign: 0.5, maxWidth: width * 0.9});
    cr.restore();
}

// Wide layout: the same rings in one row, with the charge in percent under
// each ring. Four cells across the width keep the spacing even.
export function paintBatteryWide(cr, width, height, devices, colors, {fontFamily = 'SF Pro Display'} = {}) {
    const cell = width / 4;
    const radius = Math.min(cell * 0.30, height * 0.19);
    const thickness = Math.max(2, radius * 0.19);
    const iconSize = radius * 0.62;
    const cy = height * 0.38;
    const textSize = Math.max(11, height * 0.15);
    const painter = new TextPainter(cr);

    for (let i = 0; i < 4; i++) {
        const cx = cell * (i + 0.5);
        const device = devices[i] ?? null;
        drawRing(cr, cx, cy, radius, thickness, device?.level ?? null, colors);
        if (!device)
            continue;

        const icon = ICONS[device.type] ?? ICONS.other;
        cr.save();
        setColor(cr, colors.icon);
        icon(cr, cx, cy, iconSize);
        cr.restore();

        if (typeof device.level !== 'number')
            continue;

        cr.save();
        setColor(cr, colors.icon, 0.92);
        painter.draw(`${Math.round(device.level)}%`, cx, height * 0.80,
            {family: fontFamily, size: textSize},
            {align: 0.5, valign: 0.5});
        cr.restore();
    }
}
