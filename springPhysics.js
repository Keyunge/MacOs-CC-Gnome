// SPDX-License-Identifier: MIT
//
// Spring feel for the Control Center's existing actors, mapped from the
// reference kit in bilalgursen/liquid-glass (src/components/liquid-glass/).
//
// The reference does not use CSS easings: engine.ts drives every motion with
// a damped spring (stepSpring: omega = speed, zeta = damping ratio, zeta < 1
// bounces), and its SPRINGS table is what these curves stand in for:
//   press:  { omega: 16, zeta: 0.6  }  -> quick in, slight overshoot, settle
//   hoverX: { omega: 17, zeta: 0.42 }  -> hover swell with a wobble
//   PULL release: releaseBounce 0.42   -> the gel swing-back when let go
//   LIGHT riseBounce 0.2               -> a press coming up, small overshoot
// GJS/Clutter has no spring tween, so each spring is approximated by the
// built-in curve with the same character:
//   press / hover in  -> EASE_OUT_BACK    (fast out, small overshoot)
//   let go (circular) -> EASE_OUT_ELASTIC (the bounce back to rest)
//   let go (cards)    -> EASE_OUT_BACK    (firmer settle, no long wobble)
//
// Only paint-time transforms (scale about the centre pivot) are animated, so
// layout, sizes and the stylesheet are never touched. Every actor that gets a
// spring also gets its transitions removed on 'destroy', so a reload of the
// Shell cannot leave a transition running on a dead actor.

import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

const _interfaceSettings = new Gio.Settings({
    schema_id: 'org.gnome.desktop.interface',
});

/** Follow GNOME's accessibility preference for animation. */
export function springAnimationsEnabled() {
    try {
        return _interfaceSettings.get_boolean('enable-animations');
    } catch {
        return true;
    }
}

/**
 * Remove a pending spring from an actor that is going away. Safe to call on
 * an actor that has no transition.
 *
 * @param {Clutter.Actor} actor
 */
export function springReset(actor) {
    if (!actor)
        return;
    try {
        actor.remove_all_transitions();
    } catch {
        // The actor is already gone; there is nothing left to clean up.
    }
}

/**
 * Bind the destroy cleanup once per actor: a spring must not outlive the
 * actor it animates.
 *
 * @param {Clutter.Actor} actor
 * @returns {Clutter.Actor} the same actor, for chaining
 */
export function bindSpringCleanup(actor) {
    if (!actor || actor._ccSpringCleanupBound)
        return actor;
    actor._ccSpringCleanupBound = true;
    actor.connect('destroy', () => springReset(actor));
    return actor;
}

/**
 * Ease an actor's scale about its centre pivot with a spring-like curve.
 * `scaleX`/`scaleY` may be omitted to leave that axis alone.
 *
 * @param {Clutter.Actor} actor
 * @param {object} [options]
 * @param {number} [options.scaleX]
 * @param {number} [options.scaleY]
 * @param {number} [options.duration] ms
 * @param {Clutter.AnimationMode} [options.mode]
 */
export function springScaleTo(actor, {scaleX = null, scaleY = null,
    duration = 260, mode = Clutter.AnimationMode.EASE_OUT_BACK} = {}) {
    if (!actor)
        return;
    bindSpringCleanup(actor);
    actor.set_pivot_point(0.5, 0.5);

    const props = {duration, mode};
    if (scaleX !== null)
        props.scale_x = scaleX;
    if (scaleY !== null)
        props.scale_y = scaleY;

    if (!springAnimationsEnabled()) {
        springReset(actor);
        actor.set(props);
        return;
    }

    try {
        actor.ease(props);
    } catch {
        // Actor disposed mid-flight; the destroy handler owns the cleanup.
    }
}


/** Clamp to [0, 1]. */
const _clamp01 = v => Math.min(1, Math.max(0, v));

/**
 * Attach interactive hover glow tracking to an actor.
 *
 * Tracks the pointer position relative to the actor ([0..1] x [0..1]) and a
 * smoothed intensity (0 -> 1 on hover, back to 0 on leave), eased over
 * ~180 ms. The state lives on `actor._ccHoverGlow` ({x, y, intensity}) so
 * the glass layer can read it per region every frame. The fallback Cairo
 * rim (glass.js) is updated through its `setHoverGlow` method when found.
 *
 * Idempotent: attaching twice is a no-op. All signal handlers and the
 * easing timer are removed on 'destroy'.
 *
 * @param {Clutter.Actor} actor
 * @returns {Clutter.Actor} the same actor, for chaining
 */
export function attachHoverGlow(actor) {
    if (!actor || actor._ccHoverGlowAttached)
        return actor;
    actor._ccHoverGlowAttached = true;

    const state = {x: 0.5, y: 0.5, intensity: 0};
    actor._ccHoverGlow = state;

    let target = 0;
    let timerId = 0;
    let rim = null; // cached GlassRim descendant, found lazily

    const findRim = node => {
        for (const child of node.get_children?.() ?? []) {
            if (typeof child.setHoverGlow === 'function')
                return child;
            const found = findRim(child);
            if (found)
                return found;
        }
        return null;
    };

    const pushToRim = () => {
        if (!rim)
            rim = findRim(actor);
        try {
            rim?.setHoverGlow(state.x, state.y, state.intensity);
        } catch {
            rim = null;
        }
    };

    const stopTimer = () => {
        if (timerId) {
            GLib.source_remove(timerId);
            timerId = 0;
        }
    };

    const setTarget = value => {
        if (target === value)
            return;
        target = value;
        const from = state.intensity;
        const startUs = GLib.get_monotonic_time();
        const durationUs = (value > from ? 180 : 160) * 1000;
        stopTimer();
        const step = () => {
            const t = _clamp01((GLib.get_monotonic_time() - startUs) / durationUs);
            const eased = 1 - Math.pow(1 - t, 3); // easeOutCubic
            state.intensity = from + (target - from) * eased;
            pushToRim();
            try {
                actor.queue_repaint();
            } catch {
                // Actor is going away; destroy cleanup owns the rest.
            }
            if (t >= 1)
                timerId = 0;
            return t < 1 ? GLib.SOURCE_CONTINUE : GLib.SOURCE_REMOVE;
        };
        timerId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 16, step);
    };

    const updatePos = event => {
        try {
            const [sx, sy] = event.get_coords();
            const [lx, ly] = actor.transform_stage_point(sx, sy);
            const w = actor.width || actor.get_width() || 1;
            const h = actor.height || actor.get_height() || 1;
            state.x = _clamp01(lx / w);
            state.y = _clamp01(ly / h);
        } catch {
            // Keep the last known position.
        }
    };

    const ids = [
        actor.connect('enter-event', (_a, event) => {
            updatePos(event);
            setTarget(1);
            pushToRim();
            return Clutter.EVENT_PROPAGATE;
        }),
        actor.connect('motion-event', (_a, event) => {
            updatePos(event);
            if (target === 0)
                setTarget(1);
            pushToRim();
            return Clutter.EVENT_PROPAGATE;
        }),
        actor.connect('leave-event', () => {
            setTarget(0);
            return Clutter.EVENT_PROPAGATE;
        }),
        actor.connect('destroy', () => {
            stopTimer();
            for (const id of ids) {
                try { actor.disconnect(id); } catch {}
            }
            delete actor._ccHoverGlow;
            delete actor._ccHoverGlowAttached;
        }),
    ];

    return actor;
}

/**
 * Attach the press spring to an existing button-like actor.
 *
 * Buttons (St.Button and subclasses, including adopted QuickToggles) are
 * driven by their `hover`/`pressed` properties. Plain actors (the media
 * card) fall back to enter/leave and button-press/release events.
 *
 * @param {Clutter.Actor} actor an actor that already exists and is styled
 * @param {object} [options]
 * @param {number} [options.hoverScale] scale while the pointer rests on it
 * @param {number} [options.pressScale] scale while held down
 * @param {'elastic'|'back'} [options.releaseMode] curve used when let go:
 *   'elastic' for circular buttons, 'back' for the large cards
 * @param {GObject.Object|null} [options.connectionOwner] when given, the
 *   property handlers are owned by it (see GObject connectObject), so
 *   detaching and re-adopting an actor cannot stack them
 * @returns {Clutter.Actor} the same actor, for chaining
 */
export function attachSpringFeedback(actor, {hoverScale = 1.02, pressScale = 0.96,
    releaseMode = 'back', connectionOwner = null} = {}) {
    if (!actor)
        return actor;
    bindSpringCleanup(actor);
    attachHoverGlow(actor);
    actor.set_pivot_point(0.5, 0.5);

    const release = releaseMode === 'elastic'
        ? {duration: 650, mode: Clutter.AnimationMode.EASE_OUT_ELASTIC}
        : {duration: 300, mode: Clutter.AnimationMode.EASE_OUT_BACK};

    const settle = (pressed = false) => {
        if (pressed) {
            // Press: fast in with a small overshoot under the target.
            springScaleTo(actor, {scaleX: pressScale, scaleY: pressScale,
                duration: 160, mode: Clutter.AnimationMode.EASE_OUT_BACK});
        } else if (actor.hover) {
            // Still hovered after letting go: swell back out to the hover size.
            springScaleTo(actor, {scaleX: hoverScale, scaleY: hoverScale,
                duration: 240, mode: Clutter.AnimationMode.EASE_OUT_BACK});
        } else {
            springScaleTo(actor, {scaleX: 1, scaleY: 1, ...release});
        }
    };

    const connect = (signal, callback) => connectionOwner
        ? actor.connectObject(signal, callback, connectionOwner)
        : actor.connect(signal, callback);

    if (typeof actor.pressed === 'boolean' && typeof actor.hover === 'boolean') {
        connect('notify::pressed', () => settle(actor.pressed));
        connect('notify::hover', () => {
            if (!actor.pressed)
                settle(false);
        });
    } else {
        let pressed = false;
        connect('enter-event', () => {
            if (!pressed)
                springScaleTo(actor, {scaleX: hoverScale, scaleY: hoverScale,
                    duration: 240, mode: Clutter.AnimationMode.EASE_OUT_BACK});
            return Clutter.EVENT_PROPAGATE;
        });
        connect('leave-event', () => {
            if (!pressed)
                springScaleTo(actor, {scaleX: 1, scaleY: 1, ...release});
            return Clutter.EVENT_PROPAGATE;
        });
        connect('button-press-event', (_actor, event) => {
            if (event.get_button() === 1) {
                pressed = true;
                settle(true);
            }
            return Clutter.EVENT_PROPAGATE;
        });
        connect('button-release-event', (_actor, event) => {
            if (event.get_button() === 1 && pressed) {
                pressed = false;
                settle(false);
            }
            return Clutter.EVENT_PROPAGATE;
        });
    }

    return actor;
}

/**
 * The slider thumb's held spring: it grows taller while the slider is
 * pressed or dragged and springs back to normal when let go. Only the
 * vertical axis changes, so the knob's travel along the track is untouched.
 *
 * @param {Clutter.Actor} thumb the slider's visible knob actor
 * @param {boolean} held
 */
export function springThumbHeld(thumb, held) {
    if (!thumb)
        return;
    if (held) {
        springScaleTo(thumb, {scaleX: 1, scaleY: 1.18,
            duration: 160, mode: Clutter.AnimationMode.EASE_OUT_BACK});
    } else {
        springScaleTo(thumb, {scaleX: 1, scaleY: 1,
            duration: 500, mode: Clutter.AnimationMode.EASE_OUT_BACK});
    }
}
