// SPDX-License-Identifier: MIT

import Clutter from 'gi://Clutter';
import GLib from 'gi://GLib';
import GObject from 'gi://GObject';
import St from 'gi://St';

import {setIcon} from './icons.js';

export class Spring {
    constructor(value = 1.0, stiffness = 220.0, damping = 16.0) {
        this.value = value;
        this.velocity = 0.0;
        this.target = value;
        this.stiffness = stiffness;
        this.damping = damping;
    }

    get settled() {
        return Math.abs(this.target - this.value) < 0.0006 &&
            Math.abs(this.velocity) < 0.01;
    }

    set_target(target, impulse = 0.0) {
        this.target = target;
        if (impulse)
            this.velocity += impulse;
    }

    step(dt) {
        if (dt <= 0.0)
            return;
        const acceleration = -this.stiffness * (this.value - this.target) -
            this.damping * this.velocity;
        this.velocity += acceleration * dt;
        this.value += this.velocity * dt;
    }
}

const HOLD_MS = 140;
const SKIP_ICON = 13;
const TOGGLE_ICON = 20;

export const SpringMediaButton = GObject.registerClass({
    Signals: {'clicked': {}},
}, class SpringMediaButton extends St.Widget {
    _init({kind, direction = 0, styleClass = '', accessibleName = ''}) {
        super._init({
            style_class: `cc-media-button ${styleClass}`.trim(),
            reactive: true,
            track_hover: true,
            can_focus: true,
            accessible_name: accessibleName,
            x_align: Clutter.ActorAlign.CENTER,
            y_align: Clutter.ActorAlign.CENTER,
        });

        this._kind = kind;
        this._direction = direction;
        this._iconSize = kind === 'toggle' ? TOGGLE_ICON : SKIP_ICON;
        this._spacing = this._iconSize * 0.78;

        this._signalId = 0;
        this._lastUs = 0;
        this._pressed = false;
        this._fading = false;
        this._holdId = 0;
        this._pendingIcon = null;
        this._iconName = 'ext:media-play';

        this._scale = new Spring(1.0, 360.0, 24.0);
        this._opacity = new Spring(1.0, 300.0, 26.0);
        this._phase = new Spring(0.0, 220.0, 16.0);
        this._hover = new Spring(0.0, 320.0, 22.0);
        this.set_pivot_point(0.5, 0.5);

        this.connect('notify::hover', () => {
            this._hover.set_target(this.hover ? 1.0 : 0.0);
            this._ensureTicking();
        });

        if (kind === 'skip') {
            this._rear = this._makeIcon();
            this._lead = this._makeIcon();
            this._incoming = this._makeIcon();
        } else {
            this._icon = this._makeIcon();
            setIcon(this._icon, this._iconName);
        }

        this.connect('button-press-event', () => this._onPress());
        this.connect('button-release-event', () => this._onRelease());
        this.connect('key-press-event', (_actor, event) => this._onKeyPress(event));
        this.connect('notify::allocation', () => this._apply());
        this.connect('destroy', () => this._stopTicking());
    }

    _makeIcon() {
        const icon = new St.Icon({icon_size: this._iconSize});
        setIcon(icon, 'ext:media-play');
        icon.set_size(this._iconSize, this._iconSize);
        icon.set_pivot_point(0.5, 0.5);
        this.add_child(icon);
        return icon;
    }

    setIcon(name) {
        if (this._kind !== 'toggle')
            return;

        if (this._fading || this._pressed) {
            this._pendingIcon = name;
            return;
        }

        this._iconName = name;
        setIcon(this._icon, name);
    }

    _onPress() {
        if (this._kind === 'toggle' && this._fading)
            this._finishSwap();

        this._pressed = true;

        if (this._kind === 'skip') {
            this._phase.value = 0.0;
            this._phase.velocity = 0.0;
            this._phase.set_target(1.0, 3.0);
        } else {
            // Delay the hold shrink so a quick tap does not dip.
            if (this._holdId)
                GLib.source_remove(this._holdId);
            this._holdId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, HOLD_MS, () => {
                this._holdId = 0;
                if (this._pressed && !this._fading)
                    this._scale.set_target(0.82);
                return GLib.SOURCE_REMOVE;
            });
        }

        this._ensureTicking();
        return Clutter.EVENT_STOP;
    }

    _onRelease() {
        if (!this._pressed)
            return Clutter.EVENT_PROPAGATE;

        this._pressed = false;

        if (this._holdId) {
            GLib.source_remove(this._holdId);
            this._holdId = 0;
        }

        if (this._kind === 'skip') {
            this.emit('clicked');
        } else {
            this._fading = true;
            this._scale.set_target(0.55);
            this._opacity.set_target(0.0);
            this.emit('clicked');
        }

        this._ensureTicking();
        return Clutter.EVENT_STOP;
    }

    _onKeyPress(event) {
        const symbol = event.get_key_symbol();
        if (symbol !== Clutter.KEY_Return && symbol !== Clutter.KEY_space &&
            symbol !== Clutter.KEY_KP_Enter)
            return Clutter.EVENT_PROPAGATE;

        this._onPress();
        this._onRelease();
        return Clutter.EVENT_STOP;
    }

    _finishSwap() {
        this._fading = false;
        if (this._pendingIcon) {
            this._iconName = this._pendingIcon;
            this._pendingIcon = null;
            setIcon(this._icon, this._iconName);
        }
        this._scale.value = 1.0;
        this._scale.velocity = 0.0;
        this._scale.target = 1.0;
        this._opacity.value = 1.0;
        this._opacity.velocity = 0.0;
        this._opacity.target = 1.0;
        this._applyToggle();
    }

    _ensureTicking() {
        if (this._signalId)
            return;
        this._lastUs = 0;
        this._signalId = global.stage.connect('before-update', () => this._tick());
    }

    _stopTicking() {
        if (!this._signalId)
            return;
        try {
            global.stage.disconnect(this._signalId);
        } catch {
            // Stage may be gone during teardown.
        }
        this._signalId = 0;
    }

    _tick() {
        const now = GLib.get_monotonic_time();
        if (!this._lastUs) {
            this._lastUs = now;
            this._apply();
            return;
        }

        let dt = (now - this._lastUs) / 1e6;
        this._lastUs = now;
        dt = Math.min(Math.max(dt, 0.001), 0.05);

        this._step(dt);
        this._apply();

        if (this._settled())
            this._stopTicking();
    }

    _step(dt) {
        this._hover.step(dt);

        if (this._kind === 'skip') {
            this._phase.step(dt);
            if (!this._pressed && this._phase.target === 1.0 && this._phase.settled) {
                this._phase.value = 0.0;
                this._phase.velocity = 0.0;
                this._phase.target = 0.0;
            }
            return;
        }

        this._scale.step(dt);
        this._opacity.step(dt);

        if (this._fading && this._opacity.value < 0.15) {
            this._fading = false;
            if (this._pendingIcon) {
                this._iconName = this._pendingIcon;
                this._pendingIcon = null;
                setIcon(this._icon, this._iconName);
            }
            this._opacity.set_target(1.0);
            this._scale.set_target(1.0, 4.5);
        }
    }

    _settled() {
        if (this._pressed)
            return false;
        if (this._kind === 'skip')
            return this._phase.target === 0.0 && this._phase.settled && this._hover.settled;
        return !this._fading && this._scale.settled && this._opacity.settled &&
            this._hover.settled;
    }

    _apply() {
        if (!this.get_stage())
            return;

        const hoverScale = 1.0 + Math.max(0.0, this._hover.value) * 0.12;
        this.scale_x = hoverScale;
        this.scale_y = hoverScale;

        if (this._kind === 'skip')
            this._applyCluster();
        else
            this._applyToggle();
    }

    _place(icon, centerX, centerY, scale, opacity) {
        const size = this._iconSize;
        icon.set_size(size, size);
        icon.set_position(Math.round(centerX - size / 2), Math.round(centerY - size / 2));
        // "Previous" is the same triangle mirrored.
        icon.scale_x = this._direction < 0 ? -scale : scale;
        icon.scale_y = scale;
        icon.opacity = Math.round(Math.max(0.0, Math.min(1.0, opacity)) * 255);
    }

    _applyCluster() {
        const [width, height] = this.get_size();
        if (width <= 0)
            return;

        const dir = this._direction >= 0 ? 1 : -1;
        const size = this._iconSize;
        const gap = this._spacing;
        const cx = width / 2;
        const cy = height / 2;
        const pressDip = this._pressed ? 0.9 : 1.0;
        const p = Math.max(0.0, Math.min(1.15, this._phase.value));

        const rearX = cx - dir * gap / 2;
        const leadX = cx + dir * gap / 2;
        const newX = rearX - dir * gap;
        const rearTip = rearX + dir * size * 0.28;

        const fadeOut = Math.max(0.0, 1.0 - p * 0.95);
        const fadeIn = Math.max(0.0, Math.min(1.0, (p - 0.12) / 0.65));
        const leadScale = Math.max(0.16, 1.0 - p * 0.78) * pressDip;
        const newScale = Math.min(1.14,
            fadeIn * (1.0 + Math.max(0.0, p - 1.0) * 0.45)) * pressDip;

        const movingRearX = rearX + dir * gap * p;
        const incomingRearX = newX + dir * gap * p;
        const leadDrawX = rearTip + (leadX - rearTip) * leadScale;

        this._place(this._rear, movingRearX, cy, pressDip, 1.0);
        this._place(this._lead, leadDrawX, cy, leadScale, fadeOut);
        this._place(this._incoming, incomingRearX, cy, newScale, fadeIn);
    }

    _applyToggle() {
        const [width, height] = this.get_size();
        if (width <= 0)
            return;

        this._place(this._icon, width / 2, height / 2,
            Math.max(0.0, this._scale.value), Math.max(0.0, this._opacity.value));
    }
});
