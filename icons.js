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

const PREFIX = 'ext:';

// macOS glyphs bundled with the extension. Controls without a matching asset
// continue to use their semantically correct GNOME symbolic icon.
const SF_SYMBOL_FILES = {
    'ethernet': 'ethernet-symbolic.svg',
    'ethernet-black': 'ethernet-symbolic-black.svg',
    'battery-0': 'battery-panel-menu-hd-0.png',
    'battery-0-charging': 'battery-panel-menu-hd-0-charging.png',
    'battery-25': 'battery-panel-menu-hd-25.png',
    'battery-25-charging': 'battery-panel-menu-hd-25-charging.png',
    'battery-50': 'battery-panel-menu-hd-50.png',
    'battery-50-charging': 'battery-panel-menu-hd-50-charging.png',
    'battery-75': 'battery-panel-menu-hd-75.png',
    'battery-75-charging': 'battery-panel-menu-hd-75-charging.png',
    'battery-100': 'battery-panel-menu-hd-100.png',
    'battery-100-charging': 'battery-panel-menu-hd-100-charging.png',
    'battery-0-black': 'battery-panel-menu-hd-0-black.png',
    'battery-0-charging-black': 'battery-panel-menu-hd-0-charging-black.png',
    'battery-25-black': 'battery-panel-menu-hd-25-black.png',
    'battery-25-charging-black': 'battery-panel-menu-hd-25-charging-black.png',
    'battery-50-black': 'battery-panel-menu-hd-50-black.png',
    'battery-50-charging-black': 'battery-panel-menu-hd-50-charging-black.png',
    'battery-75-black': 'battery-panel-menu-hd-75-black.png',
    'battery-75-charging-black': 'battery-panel-menu-hd-75-charging-black.png',
    'battery-100-black': 'battery-panel-menu-hd-100-black.png',
    'battery-100-charging-black': 'battery-panel-menu-hd-100-charging-black.png',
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
    'airplay-audio': 'airplay-audio.svg',
    'airplay-audio-black': 'airplay-audio-black.svg',
    'caffeine': 'caffeine-symbolic.svg',
    'caffeine-black': 'caffeine-symbolic-black.svg',
    'control-center': 'control-center-symbolic.svg',
    'control-center-panel-black': 'control-center-panel-black.svg',
    'control-center-panel-white': 'control-center-panel-white.svg',
    'apps-grid': 'apps-grid-white.svg',
    'apps-grid-black': 'apps-grid-black.svg',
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
    'xmark-white': 'xmark-white.svg',
    'xmark-black': 'xmark-black.svg',
};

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
    const battery = /^battery-(\d+)(-charging)?$/.exec(key);
    if (battery)
        return `battery-level-${battery[1]}${battery[2] ?? ''}-symbolic`;

    if (key.startsWith('apps-grid'))
        return 'view-app-grid-symbolic';

    return {
        'ethernet': 'network-wired-symbolic',
        'wifi-1': 'network-wireless-signal-weak-symbolic',
        'wifi-2': 'network-wireless-signal-ok-symbolic',
        'wifi-3': 'network-wireless-signal-excellent-symbolic',
        'wifi-error': 'network-wireless-no-route-symbolic',
        'airpods': 'audio-headphones-symbolic',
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
            const candidates = [
                ...(sfSymbol ? [`${iconsPath}/icons-sfsymbols/${sfSymbol}`] : []),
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
    if (!root)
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
    'ext:battery-0', 'ext:battery-0-charging',
    'ext:battery-25', 'ext:battery-25-charging',
    'ext:battery-50', 'ext:battery-50-charging',
    'ext:battery-75', 'ext:battery-75-charging',
    'ext:battery-100', 'ext:battery-100-charging',
    'ext:wifi-1', 'ext:wifi-2', 'ext:wifi-3',
    'ext:wifi-error', 'ext:wifi-disabled',
    'ext:bluetooth',
    'ext:ethernet',
    'ext:spotlight-panel',
    'ext:dark-mode', 'ext:mirror', 'ext:screenshot', 'ext:caffeine',
]);

/** Applies Kiwi's dark panel foreground to our explicit-color panel glyphs. */
export function setPanelIcon(actor, name, darkText) {
    const themedName = darkText && PANEL_DARK_VARIANTS.has(name)
        ? `${name}-black`
        : name;
    setIcon(actor, themedName);
}
