// Port of 1-common/components/MacOSColors.qml (the tokens the GNOME
// widgets use). Same two axes:
//   styleMode:  0 = Glass, 1 = Solid
//   appearance: 0 = Dark, 1 = Light, 2 = Follow system
// Colors are {r, g, b, a} with channels in 0..1.

export function rgba(hex, alpha = 1) {
    const h = hex.replace('#', '');
    return {
        r: parseInt(h.slice(0, 2), 16) / 255,
        g: parseInt(h.slice(2, 4), 16) / 255,
        b: parseInt(h.slice(4, 6), 16) / 255,
        a: alpha,
    };
}

export function withAlpha(c, a) {
    return {r: c.r, g: c.g, b: c.b, a};
}

export function macColors(styleMode, appearance, systemIsDark) {
    const isGlass = styleMode === 0;
    const isSolid = styleMode === 1;
    const wantsLight = appearance === 1 || (appearance === 2 && !systemIsDark);

    // isLight is light *solid* mode only; light glass is glassIsLight.
    const isLight = !isGlass && wantsLight;
    const glassIsLight = isGlass && wantsLight;

    // Solid mode uses macOS 27 Golden Gate tones: warm pearl cards,
    // near-black warm text, gray #636366 / #8E8E93 secondaries.
    const solidFg = isLight ? '#1C1C1E' : '#F5F5F7';
    const solidFg2 = isLight ? '#636366' : '#8E8E93';
    const solidDivider = isLight ? [0, 0, 0, 0.08] : [1, 1, 1, 0.10];

    return {
        isGlass,
        isSolid,
        isLight,
        glassIsLight,
        foreground: rgba(isGlass ? (glassIsLight ? '#1A1B1E' : '#ffffff') : solidFg),
        secondary: rgba(isGlass ? (glassIsLight ? '#3A3A3C' : '#EBEBF5')
            : solidFg2, isGlass ? 0.62 : 1),
        divider: isGlass
            ? (glassIsLight ? [0, 0, 0, 0.12] : [1, 1, 1, 0.18])
            : solidDivider,
        glassTint: rgba(glassIsLight ? '#ffffff' : '#000000'),
        solidBackground: rgba(isLight ? '#FAF9F6' : '#1A191C'),
        accentRed: rgba('#FF3B30'),

        // Calendar: today badge is always the macOS red accent in solid mode.
        todayAccent: isGlass && !glassIsLight
            ? rgba('#ffffff')
            : rgba('#FF3B30'),
        punchOutText: isGlass,

        // Cards (calendar events, timer presets): white on dark, black on light.
        cardBackground: rgba(isLight || glassIsLight ? '#000000' : '#ffffff'),
        cardBackgroundOpacity: isLight || glassIsLight ? 0.06 : 0.10,
        cardHoverOpacity: isLight || glassIsLight ? 0.10 : 0.17,
        cardPressOpacity: isLight || glassIsLight ? 0.16 : 0.22,

        // Timer: solid-filled action buttons on glass, tinted ones on solid.
        countdownText: rgba(isGlass && !glassIsLight ? '#ffffff' : '#FF8B00'),
        actionGreen: rgba('#00A832'),
        actionOrange: rgba('#FF8E00'),
        buttonIcon: rgba(isGlass ? (glassIsLight ? '#1A1B1E' : '#ffffff') : solidFg),
        cancelButtonBg: isGlass
            ? (glassIsLight ? rgba('#000000', 0.12) : rgba('#ffffff', 0.25))
            : rgba(isLight ? '#1D1D1F' : '#F5F5F7', 0.10),
        actionGreenBg: isGlass ? rgba('#00A832') : rgba('#00A832', 0.18),
        actionOrangeBg: isGlass ? rgba('#FF8E00') : rgba('#FF8E00', 0.18),

        // Weather: text and the mono icons follow the glass tint; Solid draws
        // white on the weather gradient with the colored icons.
        weatherForeground: rgba(isGlass && glassIsLight ? '#1A1B1E' : '#ffffff'),
        weatherIconSet: isGlass ? (glassIsLight ? 'mono-dark' : 'mono-light') : 'default',
        weatherSeparator: isGlass && glassIsLight
            ? rgba('#000000', 0.12)
            : rgba('#ffffff', isGlass ? 0.15 : 0.20),
        weatherRangeBarBg: isGlass && glassIsLight
            ? rgba('#000000', 0.10)
            : rgba('#ffffff', isGlass ? 0.12 : 0.15),
        weatherRangeBarFill: isGlass && glassIsLight
            ? rgba('#000000', 0.45)
            : rgba('#ffffff', isGlass ? 0.50 : 0.60),
    };
}

// Solid-style weather backdrop, [top, bottom], by gradient category.
// [top, bottom] for the solid backdrop. Day clear runs bright blue at the
// top to a deeper blue at the bottom; cloudy/rain is slate; night is near
// black-blue. Text stays white on all of them.
const WEATHER_GRADIENTS = {
    clear: ['#4A90D9', '#1D5A96'],
    cloudy: ['#60738A', '#3A4A5E'],
    rain: ['#60738A', '#3A4A5E'],
    storm: ['#2C3040', '#1A1A2E'],
    snow: ['#B0C4DE', '#708090'],
    fog: ['#9CA3AF', '#6B7280'],
    nightclear: ['#1E293B', '#0F172A'],
    nightcloudy: ['#2C3040', '#1A1E2A'],
};

export function weatherGradient(category) {
    const [top, bottom] = WEATHER_GRADIENTS[category] ?? WEATHER_GRADIENTS.clear;
    return [rgba(top), rgba(bottom)];
}
