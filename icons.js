// SPDX-License-Identifier: MIT
//
// The extension's own icons (icons/, made by tools/convert_icons.py from the Apple
// glyphs) next to the theme's.
//
// An icon is named either as a theme icon ("bluetooth-symbolic") or as one of ours
// with a prefix: "ext:wifi-3" is icons/cc-wifi-3-symbolic.svg. Where an icon is
// named in the code it can therefore be either, and setIcon() / iconProps() do the
// right thing for each.
//
// Nothing here can leave a button without an icon: if the extension's directory is
// not known or a file is missing, the nearest theme icon is used instead.

import Gio from 'gi://Gio';
import St from 'gi://St';

import {isActorValid} from './lg/actors/lifecycle.js';

const PREFIX = 'ext:';

// macOS glyphs bundled with the extension. Controls without a matching asset
// continue to use their semantically correct GNOME symbolic icon.
const SF_SYMBOL_FILES = {
    'ethernet': 'ethernet-symbolic.svg',
    'ethernet-black': 'ethernet-symbolic-black.svg',
    // Battery levels are resolved by batteryAsset() below: 0%–100% in 5% steps,
    // in white, black and the yellow Power Saver tone.
    'wifi-1': 'wifi.weak.svg',
    'wifi-2': 'wifi.medium.svg',
    'wifi-3': 'wifi.svg',
    'wifi-blue': 'wifi-blue.svg',
    'wifi-white': 'wifi.svg',
    'wifi-white-black': 'wifi.black.svg',
    'wifi-error': 'wifi.exclamationmark.svg',
    'wifi-disabled': 'wifi.slash.svg',
    'wifi-1-black': 'wifi.weak.black.svg',
    'wifi-2-black': 'wifi.medium.black.svg',
    'wifi-3-black': 'wifi.black.svg',
    'wifi-error-black': 'wifi.exclamationmark.black.svg',
    'wifi-disabled-black': 'wifi.slash.black.svg',
    'spotlight-panel': 'spotlight-panel-white.svg',
    'spotlight-panel-black': 'spotlight-panel-black.svg',
    'siri-panel': 'siri-2024-white.svg',
    'siri-panel-black': 'siri-2024-black.svg',
    'bluetooth': 'icons8-bluetooth-48.png',
    'bluetooth-black': 'icons8-bluetooth-black.png',
    'bluetooth-white-black': 'icons8-bluetooth-black.png',
    'bluetooth-blue': 'icons8-bluetooth-blue-48.png',
    'bluetooth-white': 'icons8-bluetooth-48.png',
    'bluetooth-connected': 'icons8-bluetooth-connected-48.png',
    'airdrop': 'airdrop.svg',
    'airdrop-white': 'airdrop.svg',
    'airdrop-white-black': 'airdrop-black.svg',
    'airdrop-black': 'airdrop-black.svg',
    'airdrop-blue': 'airdrop-blue.svg',
    'airplane': 'airplane.svg',
    'airplane-black': 'airplane-black.svg',
    'airplay-audio': 'airplay-audio.svg',
    'airplay-audio-black': 'airplay-audio-black.svg',
    'caffeine': 'caffeine-symbolic.svg',
    'caffeine-black': 'caffeine-symbolic-black.svg',
    'control-center': 'control-center-symbolic.svg',
    'control-center-panel-black': 'control-center-black.svg',
    'control-center-panel-white': 'control-center-white.svg',
    'control-center-panel-white-black': 'control-center-panel-black.svg',
    'apps-grid': 'apps-grid-white.svg',
    'apps-grid-black': 'apps-grid-black.svg',
    'appstore': 'appstore-white.svg',
    'appstore-black': 'appstore-black.svg',
    'dark-mode': 'dark-mode-svgrepo-com.svg',
    'dark-mode-blue': 'dark-mode-blue.svg',
    'dark-mode-black': 'dark-mode-black.svg',
    'mirror': 'mirror-symbolic.svg',
    'mirror-black': 'mirror-symbolic-black.svg',
    'moon': 'moon-symbolic.svg',
    'moon-white': 'moon-symbolic.svg',
    'moon-black': 'moon-black.svg',
    'moon-blue': 'moon-blue.svg',
    'screenshot': 'screenshot-symbolic.svg',
    'screenshot-black': 'screenshot-symbolic-black.svg',
    'shortcuts': 'shortcuts-white.svg',
    'shortcuts-black': 'shortcuts-black.svg',
    'media-previous': 'rewind-symbolic.svg',
    'media-previous-black': 'rewind-symbolic-black.svg',
    'media-play': 'play-symbolic.svg',
    'media-play-black': 'play-symbolic-black.svg',
    'media-pause': 'pause-symbolic.svg',
    'media-pause-black': 'pause-symbolic-black.svg',
    'media-next': 'forward-symbolic.svg',
    'media-next-black': 'forward-symbolic-black.svg',
    'speaker-low': 'speaker-low-symbolic.svg',
    'speaker-low-black': 'speaker-low-symbolic-black.svg',
    'speaker-high': 'speaker-high-symbolic.svg',
    'speaker-high-black': 'speaker-high-symbolic-black.svg',
    'record': 'record-symbolic.svg',
    'record-black': 'record-symbolic-black.svg',
    'record-red': 'record-symbolic-red.svg',
    'timer': 'timer-symbolic.svg',
    'timer-black': 'timer-symbolic-black.svg',
    'calculator': 'calculator-symbolic.svg',
    'calculator-black': 'calculator-symbolic-black.svg',
    'battery-low-mode': 'battery-low-mode/battery-low-mode-white.svg',
    'battery-low-mode-black': 'battery-low-mode/battery-low-mode-black.svg',
    'battery-low-mode-orange': 'battery-low-mode/battery-low-mode-orange.svg',
    // Display slider sun icons. The drawing must not change: no theme fallback.
    'sun-max-simbolic': 'sun-max-symbolic.svg',
    'sun-max-simbolic-black': 'sun-max-symbolic-black.svg',
    'sun-min-simbolic': 'sun-min-symbolic.svg',
    'sun-min-simbolic-black': 'sun-min-symbolic-black.svg',
};

// The battery artwork lives in icons-sfsymbols/battery/, one file per 5% step
// and tone: `battery-045-white.svg`, `battery-045-black.svg`, `battery-045-yellow.svg`.
// The charging artwork is the same capsule in green with the bolt:
// `battery-charging-045-bolt-white.svg` and `-bolt-black.svg`.
const BATTERY_KEY = /^battery-(\d{3})(-black|-yellow)?$/;
const BATTERY_CHARGING_KEY = /^battery-charging-(\d{3})-bolt-(white|black)$/;

/**
 * @param {string} key the name after the prefix
 * @returns {string|null} the bundled file, or null when the key is not a battery level
 */
function batteryAsset(key) {
    const charging = BATTERY_CHARGING_KEY.exec(key);
    if (charging)
        return `battery/battery-charging-${charging[1]}-bolt-${charging[2]}.svg`;

    const match = BATTERY_KEY.exec(key);
    if (!match)
        return null;

    const tone = match[2] === '-black' ? 'black'
        : match[2] === '-yellow' ? 'yellow' : 'white';
    return `battery/battery-${match[1]}-${tone}.svg`;
}

let iconsPath = null;
const cache = new Map();

/** @param {string|null} path the extension's directory */
export function setIconsPath(path) {
    iconsPath = path;
    cache.clear();
}

/**
 * The theme icon that stands in for one of ours.
 *
 * @param {string} key the name after the prefix
 * @returns {string}
 */
function fallbackFor(key) {
    const charging = BATTERY_CHARGING_KEY.exec(key);
    if (charging) {
        // The theme has ten-level artwork; the panel asks for five-level steps.
        const level = Math.min(100, Math.round(Number(charging[1]) / 10) * 10);
        return `battery-level-${level}-charging-symbolic`;
    }

    const battery = /^battery-(\d{3})(?:-(?:white|black|yellow))?$/.exec(key);
    if (battery) {
        // The theme has ten-level artwork; the panel asks for five-level steps.
        const level = Math.min(100, Math.round(Number(battery[1]) / 10) * 10);
        return `battery-level-${level}-symbolic`;
    }

    if (key === 'sun-min-simbolic' || key === 'sun-min-simbolic-black')
        return 'display-brightness-symbolic';
    if (key === 'sun-max-simbolic' || key === 'sun-max-simbolic-black')
        return 'brightness-high-symbolic';
    if (key.startsWith('apps-grid'))
        return 'view-app-grid-symbolic';

    return {
        'ethernet': 'network-wired-symbolic',
        'wifi-1': 'network-wireless-signal-weak-symbolic',
        'wifi-2': 'network-wireless-signal-ok-symbolic',
        'wifi-3': 'network-wireless-signal-excellent-symbolic',
        'wifi-error': 'network-wireless-no-route-symbolic',
        'airpods': 'audio-headphones-symbolic',
        'airplane': 'airplane-mode-symbolic',
        'airplane-black': 'airplane-mode-symbolic',
        'siri-panel': 'audio-input-microphone-symbolic',
        'shortcuts': 'system-run-symbolic',
        'folder': 'folder-symbolic',
        'clipboard': 'edit-paste-symbolic',
    }[key] ?? 'image-missing-symbolic';
}

/**
 * The props that make a St.Icon show `name`: {gicon} for one of ours,
 * {icon_name} for a theme icon.
 *
 * @param {string} name
 * @returns {{gicon: Gio.Icon}|{icon_name: string}}
 */
export function iconProps(name) {
    if (!name.startsWith(PREFIX))
        return {icon_name: name};

    const key = name.slice(PREFIX.length);

    if (!cache.has(key)) {
        let icon = null;
        if (iconsPath) {
            const sfSymbol = SF_SYMBOL_FILES[key];
            const battery = batteryAsset(key);
            const candidates = [
                ...(sfSymbol ? [`${iconsPath}/icons-sfsymbols/${sfSymbol}`] : []),
                ...(battery ? [`${iconsPath}/icons-sfsymbols/${battery}`] : []),
                `${iconsPath}/icons/cc-${key}-symbolic.svg`,
            ];
            for (const path of candidates) {
                const file = Gio.File.new_for_path(path);
                if (file.query_exists(null)) {
                    icon = new Gio.FileIcon({file});
                    break;
                }
            }
        }
        cache.set(key, icon);
    }

    const icon = cache.get(key);
    return icon ? {gicon: icon} : {icon_name: fallbackFor(key)};
}

/**
 * The foreground the Control Center menu is using, read from the theming
 * class on one of the icon's ancestors (controlCenterPanel.js sets
 * `cc-theme-light` / `cc-theme-dark` from the brightness behind the menu).
 *
 * @param {Clutter.Actor} actor
 * @returns {'light'|'dark'|null} null outside the Control Center menu
 */
function menuToneOf(actor) {
    for (let parent = actor; parent; parent = parent.get_parent?.()) {
        if (parent.has_style_class_name?.('cc-theme-light'))
            return 'light';
        if (parent.has_style_class_name?.('cc-theme-dark'))
            return 'dark';
    }
    return null;
}

/**
 * An explicit-colour glyph has no `color` to follow, so on a light Control
 * Center menu it takes its dark twin, when one is bundled. Icons without a
 * pair (the coloured Wi-Fi and Bluetooth states) stay as they are. A
 * switched-on function keeps its own artwork too: the accent is the glyph on a
 * white disc, so the dark twin is still the legible one there.
 *
 * @param {Clutter.Actor} actor where the icon lives
 * @param {string} key the name after the prefix
 * @returns {string}
 */
function tonedKey(actor, key) {
    const tone = menuToneOf(actor);
    if (tone === null)
        return key;

    if (key.endsWith('-black'))
        return key;

    if (!SF_SYMBOL_FILES[`${key}-black`])
        return key;
    return tone === 'light' ? `${key}-black` : key;
}

/**
 * Changes an existing St.Icon to `name`. Only touches it if something changes,
 * so it is cheap to call on every refresh.
 *
 * @param {St.Icon} actor
 * @param {string} name
 */
export function setIcon(actor, name) {
    // A D-Bus or theme update can arrive after the Shell destroyed the actor
    // from C (lock screen, logout), when no JS destroy() ran.
    if (!isActorValid(actor))
        return;

    // Kept so a change of menu foreground can re-apply the same icon (see
    // refreshIconTone()).
    actor._ccIconName = name;

    const actual = name.startsWith(PREFIX)
        ? `${PREFIX}${tonedKey(actor, name.slice(PREFIX.length))}`
        : name;
    const props = iconProps(actual);

    if (props.gicon) {
        if (actor.gicon !== props.gicon)
            actor.gicon = props.gicon;
        return;
    }

    // A theme icon: the file icon, if any, has to go first, or it would stay.
    if (actor.gicon)
        actor.gicon = null;
    if (actor.icon_name !== props.icon_name)
        actor.icon_name = props.icon_name;
}

/**
 * Re-applies every icon of ours under `root` after the menu foreground changed.
 *
 * @param {Clutter.Actor} root
 */
export function refreshIconTone(root) {
    if (!isActorValid(root))
        return;

    const visit = actor => {
        if (actor instanceof St.Icon && actor._ccIconName)
            setIcon(actor, actor._ccIconName);
        for (const child of actor.get_children?.() ?? [])
            visit(child);
    };
    visit(root);
}

const PANEL_DARK_VARIANTS = new Set([
    'ext:wifi-1', 'ext:wifi-2', 'ext:wifi-3',
    'ext:wifi-error', 'ext:wifi-disabled',
    'ext:bluetooth',
    'ext:ethernet',
    'ext:airplane',
    'ext:spotlight-panel',
    'ext:siri-panel',
    'ext:control-center-panel-white',
    'ext:dark-mode', 'ext:mirror', 'ext:screenshot', 'ext:caffeine',
]);

/** Applies Kiwi's dark panel foreground to our explicit-color panel glyphs. */
export function setPanelIcon(actor, name, darkText) {
    // Battery levels are built from the percentage, so their dark twin is not
    // in the static list above; their black artwork is bundled all the same.
    // A key that already names a tone (the yellow Power Saver artwork, or a
    // black one) is left alone. The charging artwork names its tone in the
    // suffix (`-bolt-white` / `-bolt-black`), so its twin is a rename.
    const key = name.startsWith(PREFIX) ? name.slice(PREFIX.length) : name;
    const batteryKey = BATTERY_KEY.exec(key);
    const chargingKey = BATTERY_CHARGING_KEY.exec(key);
    const hasDarkTwin = PANEL_DARK_VARIANTS.has(name) ||
        (batteryKey !== null && !batteryKey[2]) ||
        (chargingKey !== null && chargingKey[2] === 'white');
    const themedName = !darkText || !hasDarkTwin ? name
        : chargingKey !== null ? `${name.slice(0, -'-bolt-white'.length)}-bolt-black`
            : `${name}-black`;
    setIcon(actor, themedName);
}
