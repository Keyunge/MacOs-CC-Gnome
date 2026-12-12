// SPDX-License-Identifier: MIT
//
// Blur My Shell bridge for the extension's surfaces.
//
// The extension used to render its own Liquid Glass (a vendored copy of the
// Liquid Glass extension's shader renderer). That renderer is gone. The
// Control Center, its status menus and Spotlight are blurred by Blur My Shell
// through its documented `bms-popup-blur-target` opt-in class, and by GNOME
// Shell's own BlurEffect when Blur My Shell is not running.
//
// This module keeps the small surface the rest of the extension uses: the
// settings object, the helpers that opt actors into Blur My Shell, the
// backdrop-brightness reader used by the adaptive theme, and the per-frame
// loop that keeps the offers in sync while an overlay is open.

import GdkPixbuf from 'gi://GdkPixbuf';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Meta from 'gi://Meta';
import Shell from 'gi://Shell';
import St from 'gi://St';

import * as Main from 'resource:///org/gnome/shell/ui/main.js';

const LOG_PREFIX = '[macos-control-center/blur]';

/**
 * The extension no longer draws a glass layer of its own. Kept as an exported
 * constant because the call sites branch on it to choose between a renderer
 * and the plain Shell blur.
 */
export const glassAvailable = false;

/* ------------------------------------------------------------------------ *
 * Blur My Shell detection.
 * ------------------------------------------------------------------------ */

const BLUR_MY_SHELL_UUID = 'blur-my-shell@aunetx';

/**
 * Whether Blur My Shell is running and able to blur opted-in surfaces.
 *
 * Recent versions expose themselves on `global.blur_my_shell`, and their popup
 * component must be enabled for the opt-in class to do anything. Without the
 * global the extension is still detected through the extension manager, which
 * covers a load order where Blur My Shell came second.
 *
 * @returns {boolean}
 */
export function blurMyShellActive() {
    try {
        const bms = globalThis.blur_my_shell;
        if (bms)
            return !bms._popup || bms._popup.enabled !== false;

        const extension = Main.extensionManager?.lookup?.(BLUR_MY_SHELL_UUID);
        // ExtensionState.ENABLED is 1; the enum itself lives in the Shell.
        return extension?.state === 1;
    } catch {
        return false;
    }
}

/* ------------------------------------------------------------------------ *
 * The settings the extension still reads (dock geometry and legacy keys).
 * ------------------------------------------------------------------------ */

/** GSettings keys of each group of surfaces, by material property. */
const LOOK_KEYS = {
    menu: {
        blurRadius: 'menu-blur',
        tintStrength: 'menu-tint',
        brightness: 'menu-brightness',
        saturation: 'menu-saturation',
    },
    spotlight: {
        blurRadius: 'spot-blur',
        tintStrength: 'spot-tint',
        brightness: 'spot-brightness',
        saturation: 'spot-saturation',
    },
    dock: {
        blurRadius: 'dock-blur',
        tintStrength: 'dock-tint',
        brightness: 'dock-brightness',
        saturation: 'dock-saturation',
        cornerRadius: 'dock-corner',
    },
};

const SMOOTHING_KEY = 'corner-smoothing';

let glassSettings = null;
let glassSettingsId = 0;
const lookListeners = new Set();
const blurMyShellOffers = new Map();

function removeBlurMyShellOffers() {
    for (const [actor, destroyId] of blurMyShellOffers) {
        try {
            actor.remove_style_class_name(BMS_BLUR_TARGET);
            if (destroyId)
                actor.disconnect(destroyId);
        } catch {
            // The popup may have disappeared during a settings change.
        }
    }
    blurMyShellOffers.clear();
}

/**
 * Hands the module the extension's settings (or null to let go of them).
 *
 * @param {Gio.Settings|null} settings
 */
export function setGlassSettings(settings) {
    if (glassSettings && glassSettingsId)
        glassSettings.disconnect(glassSettingsId);

    glassSettings = settings;
    glassSettingsId = settings
        ? settings.connect('changed', () => {
            if (!glassSetting('follow-bms', false))
                removeBlurMyShellOffers();
            lookListeners.forEach(listener => listener());
        })
        : 0;

    lookListeners.forEach(listener => listener());
}

/**
 * One of the stored settings, or `fallback` when it is not there (a schema that
 * has not been compiled yet).
 *
 * `follow-bms` is deliberately no longer read from the key: Blur My Shell is
 * the provider whenever it is running, which is what this fork is for.
 *
 * @param {string} key
 * @param {boolean|number} fallback its type is the type read
 */
export function glassSetting(key, fallback) {
    if (key === 'follow-bms')
        return blurMyShellActive();

    try {
        if (!glassSettings)
            return fallback;
        if (typeof fallback === 'boolean')
            return glassSettings.get_boolean(key);
        if (typeof fallback === 'string')
            return glassSettings.get_string(key);
        return glassSettings.get_double(key);
    } catch {
        return fallback;
    }
}

/**
 * @param {() => void} callback called when any stored setting changes
 * @returns {() => void} the function that stops the calls
 */
export function onGlassSettingsChanged(callback) {
    lookListeners.add(callback);
    return () => lookListeners.delete(callback);
}

/**
 * Kept for the dock module, which only runs when a built-in renderer exists.
 * There is none now, so it always reports null and the dock watcher stands down.
 * @returns {null}
 */
export function glassModules() {
    return null;
}

/**
 * @param {'menu'|'spotlight'|'dock'} group
 * @returns {object} the stored material properties of the group
 */
export function chosenLook(group) {
    const look = {};
    if (!glassSettings)
        return look;

    for (const [property, key] of Object.entries(LOOK_KEYS[group])) {
        try {
            look[property] = glassSettings.get_double(key);
        } catch {
            // A schema that predates the key: the default stays.
        }
    }
    return look;
}

/** @returns {number|null} the corner smoothing that was stored */
export function chosenSmoothing() {
    try {
        return glassSettings?.get_double(SMOOTHING_KEY) ?? null;
    } catch {
        return null;
    }
}

/* ------------------------------------------------------------------------ *
 * Blur My Shell opt-in.
 * ------------------------------------------------------------------------ */

/**
 * Blur My Shell blurs the actors that carry its opt-in class like its popups,
 * and marks the ones it blurs, which then get no effect of ours.
 */
const BMS_BLUR_TARGET = 'bms-popup-blur-target';
const BMS_BLURRED = 'bms-popup-blurred';

/**
 * Offers actors to Blur My Shell. Popups are marked as soon as they are built
 * because BMS does not revisit a popup it has already scanned.
 *
 * @param {St.Widget[]} actors
 */
export function offerToBlurMyShell(actors) {
    if (!glassSetting('follow-bms', false))
        return;
    for (const actor of actors) {
        if (actor.has_style_class_name(BMS_BLUR_TARGET))
            continue;
        actor.add_style_class_name(BMS_BLUR_TARGET);
        const destroyId = actor.connect('destroy', () => blurMyShellOffers.delete(actor));
        blurMyShellOffers.set(actor, destroyId);
    }
}

/**
 * Asks Blur My Shell to rescan an opted-in surface after the provider changes
 * while its containing overlay is already mapped. BMS watches child insertion
 * and the containing overlay's allocation; changing only the target's style
 * class does not make an existing full-screen overlay get scanned again.
 * Reinsert its root at the same child index so the compositor sees the same
 * stacking order, while BMS receives the child-added signal it uses to scan.
 *
 * @param {Clutter.Actor} actor any descendant of the offered surface
 */
export function refreshBlurMyShell(actor) {
    let root = actor;
    while (root?.get_parent() && root.get_parent() !== Main.uiGroup)
        root = root.get_parent();

    if (!root || root.get_parent() !== Main.uiGroup)
        return;

    const parent = root.get_parent();
    const index = parent.get_children().indexOf(root);
    if (index < 0)
        return;

    parent.remove_child(root);
    parent.insert_child_at_index(root, index);
}

/**
 * @param {St.Widget} actor
 * @returns {boolean} whether Blur My Shell blurs the actor, so it needs no effect
 */
export function blurredByBlurMyShell(actor) {
    return actor.has_style_class_name(BMS_BLURRED);
}

/** @returns {boolean} whether Blur My Shell gives its blurred popups a dark fill */
export function blurMyShellIsDark() {
    return Main.uiGroup.has_style_class_name('bms-popup-background-dark') ||
        Main.uiGroup.has_style_class_name('bms-popup-surface-dark');
}

/* ------------------------------------------------------------------------ *
 * Geometry.
 * ------------------------------------------------------------------------ */

/**
 * An actor's on-screen rect [x, y, w, h] with every ancestor transform applied,
 * which is what a material has to follow while a menu or an animation scales
 * it.
 *
 * @param {Clutter.Actor} actor
 * @returns {number[]}
 */
export function screenRect(actor) {
    const [x, y] = actor.get_transformed_position();
    const [width, height] = actor.get_transformed_size();
    return [x, y, width, height];
}

/**
 * The part of an actor that can be seen: its on-screen rect, cut to the scroll
 * views it sits in. A row scrolled out of a list has no surface.
 *
 * @param {Clutter.Actor} actor
 * @returns {number[]|null} [x, y, w, h], or null when nothing of it shows
 */
export function visibleRect(actor) {
    let [x0, y0, w, h] = screenRect(actor);
    let x1 = x0 + w;
    let y1 = y0 + h;

    for (let parent = actor.get_parent(); parent; parent = parent.get_parent()) {
        if (!(parent instanceof St.ScrollView))
            continue;

        const [cx, cy, cw, ch] = screenRect(parent);
        x0 = Math.max(x0, cx);
        y0 = Math.max(y0, cy);
        x1 = Math.min(x1, cx + cw);
        y1 = Math.min(y1, cy + ch);
    }

    return x1 - x0 >= 1 && y1 - y0 >= 1 ? [x0, y0, x1 - x0, y1 - y0] : null;
}

/* ------------------------------------------------------------------------ *
 * Reading the screen behind an open menu.
 *
 * The brightness is taken from the screen: Shell.Screenshot.screenshot_area()
 * captures two narrow strips beside the menu. They stay outside the controls,
 * and are downscaled before their luminance is read.
 * ------------------------------------------------------------------------ */

/** Gap from a sample rect and width of each cropped edge strip, in px. */
const SCREEN_SAMPLE_GAP = 2;
const SCREEN_SAMPLE_BAND = 6;
const SCREEN_SAMPLE_PIXBUF_EDGE = 8;

let screenAreaReady = false;

/** @returns {Shell.Screenshot} an async reader for cropped stage areas */
function screenAreaReader() {
    if (!screenAreaReady) {
        Gio._promisify(Shell.Screenshot.prototype,
            'screenshot_area', 'screenshot_area_finish');
        screenAreaReady = true;
    }
    return new Shell.Screenshot();
}

/**
 * Narrow rectangles on free edges around `rect`, clipped to its monitor. The
 * menu inset keeps its edge strips in the transparent padding, away from its
 * foreground controls.
 *
 * @param {number[]} rect [x, y, w, h] in stage coordinates
 * @returns {number[][]} [x, y, width, height] screen rectangles
 */
function ringSampleRects(rect) {
    const [x, y, width, height] = rect;
    const monitors = Main.layoutManager.monitors;
    const monitor = monitors.find(m =>
        x >= m.x && y >= m.y && x < m.x + m.width && y < m.y + m.height) ??
        Main.layoutManager.primaryMonitor;
    if (!monitor)
        return [];

    const band = SCREEN_SAMPLE_BAND;
    const gap = SCREEN_SAMPLE_GAP;
    const candidates = [
        // Control Center is at the right of the top bar; use its left and lower edges.
        [x - gap - band, y + band, band, height - band * 2],
        [x + band, y + height + gap, width - band * 2, band],
        // If those edges meet monitor bounds, use the other two free edges.
        [x + width + gap, y + band, band, height - band * 2],
        [x + band, y - gap - band, width - band * 2, band],
    ];

    const bounds = [monitor.x, monitor.y,
        monitor.x + monitor.width, monitor.y + monitor.height];
    const strips = [];
    for (const [sx, sy, sw, sh] of candidates) {
        if (sw < 1 || sh < 1)
            continue;

        const left = Math.max(sx, bounds[0]);
        const top = Math.max(sy, bounds[1]);
        const right = Math.min(sx + sw, bounds[2]);
        const bottom = Math.min(sy + sh, bounds[3]);
        if (right - left < 1 || bottom - top < 1)
            continue;

        strips.push([Math.round(left), Math.round(top),
            Math.max(1, Math.round(right - left)),
            Math.max(1, Math.round(bottom - top))]);
        if (strips.length === 2)
            break;
    }
    return strips;
}

/** @param {Shell.Screenshot} screenshot @param {number[]} rect */
async function captureStripLuminance(screenshot, rect) {
    const [x, y, width, height] = rect;
    const output = Gio.MemoryOutputStream.new_resizable();
    let outputClosed = false;
    try {
        const captured = await screenshot.screenshot_area(
            x, y, width, height, output);
        output.close(null);
        outputClosed = true;
        if (captured === false || (Array.isArray(captured) && captured[0] === false))
            return null;

        const input = Gio.MemoryInputStream.new_from_bytes(output.steal_as_bytes());
        try {
            const pixbuf = GdkPixbuf.Pixbuf.new_from_stream_at_scale(
                input, SCREEN_SAMPLE_PIXBUF_EDGE, SCREEN_SAMPLE_PIXBUF_EDGE, false, null);
            const pixels = pixbuf.get_pixels();
            const channels = pixbuf.get_n_channels();
            const rowstride = pixbuf.get_rowstride();
            let sum = 0;
            let count = 0;
            for (let py = 0; py < pixbuf.get_height(); py++) {
                for (let px = 0; px < pixbuf.get_width(); px++) {
                    const offset = py * rowstride + px * channels;
                    sum += 0.299 * pixels[offset] +
                        0.587 * pixels[offset + 1] +
                        0.114 * pixels[offset + 2];
                    count++;
                }
            }
            return count > 0 ? sum / (255 * count) : null;
        } finally {
            input.close(null);
        }
    } finally {
        if (!outputClosed) {
            try {
                output.close(null);
            } catch {
                // Preserve the original screenshot or decode error.
            }
        }
    }
}

/**
 * The average brightness beside a rect: 0 is black, 1 white. Each cropped
 * strip is reduced to 8x8 before averaging so moving backdrops stay cheap.
 *
 * @param {number[]} rect [x, y, w, h] in stage coordinates
 * @returns {Promise<number|null>} null when nothing could be read
 */
export async function sampleScreenLuminance(rect) {
    if (!rect || !rect.every(Number.isFinite) || rect[2] < 1 || rect[3] < 1)
        return null;

    const strips = ringSampleRects(rect);
    if (strips.length === 0)
        return null;

    const screenshot = screenAreaReader();
    let sum = 0;
    let count = 0;

    for (const strip of strips) {
        try {
            const luminance = await captureStripLuminance(screenshot, strip);
            if (luminance === null)
                continue;
            sum += luminance;
            count++;
        } catch {
            // A failed edge does not discard a successful sample from another.
        }
    }

    return count > 0 ? sum / count : null;
}

/* ------------------------------------------------------------------------ *
 * Frame loop.
 * ------------------------------------------------------------------------ */

/**
 * Runs `step` once per stage frame, from before the frame is laid out and
 * painted, which is when the overlay must refresh what it offers to Blur My
 * Shell. It does not ask for frames of its own: an idle stage stays idle.
 */
export class FrameLoop {
    #step;
    #signalId = 0;
    #laterId = 0;
    #lastUs = 0;
    #failed = false;

    /** @param {() => void} step */
    constructor(step) {
        this.#step = step;
    }

    start() {
        if (this.#signalId)
            return;

        this.#signalId = global.stage.connect('before-update', () => this.#tick());
        // The frame the loop starts in has already begun.
        this.#laterId = global.compositor.get_laters().add(Meta.LaterType.BEFORE_REDRAW, () => {
            this.#laterId = 0;
            this.#tick();
            return GLib.SOURCE_REMOVE;
        });
    }

    stop() {
        if (this.#signalId) {
            global.stage.disconnect(this.#signalId);
            this.#signalId = 0;
        }
        if (this.#laterId) {
            global.compositor.get_laters().remove(this.#laterId);
            this.#laterId = 0;
        }
    }

    /** Runs the step now, outside the frame clock. */
    runNow() {
        this.#run();
    }

    #tick() {
        // Several stage views update in one frame; the step runs once.
        const nowUs = GLib.get_monotonic_time();
        if (nowUs - this.#lastUs < 4000)
            return;
        this.#lastUs = nowUs;
        this.#run();
    }

    #run() {
        try {
            this.#step();
        } catch (e) {
            // One failure must not stop the loop; it is logged once.
            if (!this.#failed) {
                this.#failed = true;
                console.warn(`${LOG_PREFIX} sync failed: ${e.message}`);
            }
        }
    }
}

/**
 * The monitor a menu or an overlay is on.
 *
 * @param {Clutter.Actor} actor
 * @returns {object}
 */
export function monitorOf(actor) {
    const index = Main.layoutManager.findIndexForActor(actor);
    return Main.layoutManager.monitors[index] ?? Main.layoutManager.primaryMonitor;
}