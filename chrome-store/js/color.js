(() => {
  const clamp = (value, min = 0, max = 1) => Math.min(max, Math.max(min, value));

  const LIGHT_PRESETS = Object.freeze([
    Object.freeze({ id: 'sky-aero', swatch: '#CFDCE8', labelKey: 'color.skyAero' }),
    Object.freeze({ id: 'aqua-mint', swatch: '#CBE0DE', labelKey: 'color.aquaMint' }),
    Object.freeze({ id: 'meadow-breeze', swatch: '#D3E0D3', labelKey: 'color.meadowBreeze' }),
    Object.freeze({ id: 'morning-pearl', swatch: '#DDE3EA', labelKey: 'color.morningPearl' }),
    Object.freeze({ id: 'iris-mist', swatch: '#D8DAE9', labelKey: 'color.irisMist' }),
    Object.freeze({ id: 'sunlit-peach', swatch: '#E8DCD3', labelKey: 'color.sunlitPeach' }),
  ]);

  const DARK_PRESETS = Object.freeze([
    Object.freeze({ id: 'midnight-aero', swatch: '#131E2C', labelKey: 'color.midnightAero' }),
    Object.freeze({ id: 'aurora-teal', swatch: '#102226', labelKey: 'color.auroraTeal' }),
    Object.freeze({ id: 'twilight-iris', swatch: '#191A2C', labelKey: 'color.twilightIris' }),
    Object.freeze({ id: 'obsidian-glass', swatch: '#151920', labelKey: 'color.obsidianGlass' }),
  ]);

  const LEGACY_LIGHT_PALETTE_MAP = Object.freeze({
    sage: 'meadow-breeze',
    'warm-oat': 'morning-pearl',
    'mist-pine': 'aqua-mint',
    'mist-blue': 'sky-aero',
    'soft-lavender': 'iris-mist',
    'soft-clay': 'sunlit-peach',
  });

  const LEGACY_DARK_PALETTE_MAP = Object.freeze({
    'warm-charcoal': 'obsidian-glass',
    'deep-pine': 'aurora-teal',
    'night-slate': 'midnight-aero',
    'dusk-plum': 'twilight-iris',
  });

  const LEGACY_HEX_TO_LIGHT_PALETTE = Object.freeze({
    '#bfbb98': 'meadow-breeze',
    '#e7e1d3': 'morning-pearl',
    '#c9d5cf': 'aqua-mint',
    '#c8d4e3': 'sky-aero',
    '#d7cedc': 'iris-mist',
    '#ddbfb2': 'sunlit-peach',
    '#b8e2fb': 'sky-aero',
    '#b0ebe6': 'aqua-mint',
    '#c2eab8': 'meadow-breeze',
    '#d9e7f5': 'morning-pearl',
    '#cfd6f7': 'iris-mist',
    '#fbdac4': 'sunlit-peach',
  });

  function parseHex(value) {
    if (typeof value !== 'string') return null;
    const match = /^#([0-9a-f]{6})$/i.exec(value.trim());
    if (!match) return null;
    return {
      r: parseInt(match[1].slice(0, 2), 16),
      g: parseInt(match[1].slice(2, 4), 16),
      b: parseInt(match[1].slice(4, 6), 16),
    };
  }

  function toHex(color) {
    const channel = (value) => Math.round(clamp(value, 0, 255)).toString(16).padStart(2, '0');
    return `#${channel(color.r)}${channel(color.g)}${channel(color.b)}`;
  }

  function mix(from, to, amount) {
    return {
      r: from.r + (to.r - from.r) * amount,
      g: from.g + (to.g - from.g) * amount,
      b: from.b + (to.b - from.b) * amount,
    };
  }

  function composite(foreground, background, alpha) {
    return mix(background, foreground, clamp(alpha));
  }

  function linearChannel(channel) {
    const value = channel / 255;
    return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
  }

  // ImageData channels are bytes. Keep full precision for fractional composited colors.
  const linearBytes = Float64Array.from({ length: 256 }, (_, i) => linearChannel(i));
  function convert(channel) {
    return linearBytes[channel] ?? linearChannel(channel);
  }

  function relativeLuminance(color) {
    return 0.2126 * convert(color.r) + 0.7152 * convert(color.g) + 0.0722 * convert(color.b);
  }

  function contrast(first, second) {
    const firstLuminance = typeof first === 'number' ? first : relativeLuminance(first);
    const secondLuminance = typeof second === 'number' ? second : relativeLuminance(second);
    const high = Math.max(firstLuminance, secondLuminance);
    const low = Math.min(firstLuminance, secondLuminance);
    return (high + 0.05) / (low + 0.05);
  }

  function minimumContrast(color, surfaces) {
    return Math.min(...surfaces.map((surface) => contrast(color, surface)));
  }

  function srgbToLinear(value) {
    const channel = value / 255;
    return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
  }

  function linearToSrgb(value) {
    const channel = value <= 0.0031308 ? value * 12.92 : 1.055 * (value ** (1 / 2.4)) - 0.055;
    return channel * 255;
  }

  function rgbToOklch(color) {
    const r = srgbToLinear(color.r);
    const g = srgbToLinear(color.g);
    const b = srgbToLinear(color.b);
    const l = 0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b;
    const m = 0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b;
    const s = 0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b;
    const lRoot = Math.cbrt(l);
    const mRoot = Math.cbrt(m);
    const sRoot = Math.cbrt(s);
    const lightness = 0.2104542553 * lRoot + 0.793617785 * mRoot - 0.0040720468 * sRoot;
    const a = 1.9779984951 * lRoot - 2.428592205 * mRoot + 0.4505937099 * sRoot;
    const labB = 0.0259040371 * lRoot + 0.7827717662 * mRoot - 0.808675766 * sRoot;
    const chroma = Math.sqrt(a * a + labB * labB);
    const hue = chroma < 0.00001 ? 0 : (Math.atan2(labB, a) * 180 / Math.PI + 360) % 360;
    return { l: lightness, c: chroma, h: hue };
  }

  function oklchToRgb(color) {
    const hue = color.h * Math.PI / 180;
    const a = color.c * Math.cos(hue);
    const labB = color.c * Math.sin(hue);
    const lRoot = color.l + 0.3963377774 * a + 0.2158037573 * labB;
    const mRoot = color.l - 0.1055613458 * a - 0.0638541728 * labB;
    const sRoot = color.l - 0.0894841775 * a - 1.291485548 * labB;
    const l = lRoot ** 3;
    const m = mRoot ** 3;
    const s = sRoot ** 3;
    const r = 4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s;
    const g = -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s;
    const b = -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s;
    return { r: linearToSrgb(r), g: linearToSrgb(g), b: linearToSrgb(b) };
  }

  function gamutMappedOklch(color) {
    let chroma = Math.max(0, color.c);
    for (let index = 0; index < 32; index += 1) {
      const candidate = oklchToRgb({ l: clamp(color.l), c: chroma, h: color.h });
      const inGamut = [candidate.r, candidate.g, candidate.b].every((channel) => channel >= 0 && channel <= 255);
      if (inGamut) return candidate;
      chroma *= 0.9;
    }
    return oklchToRgb({ l: clamp(color.l), c: 0, h: color.h });
  }

  function readableColor(surfaces, desired, endpoint, target) {
    const desiredColor = typeof desired === 'string' ? parseHex(desired) : desired;
    const endpointColor = typeof endpoint === 'string' ? parseHex(endpoint) : endpoint;
    const desiredOklch = rgbToOklch(desiredColor);
    const minSurfaceLum = Math.min(...surfaces.map((surface) => relativeLuminance(surface)));
    const maxSurfaceLum = Math.max(...surfaces.map((surface) => relativeLuminance(surface)));
    const endpointIsDark = relativeLuminance(endpointColor) < minSurfaceLum;
    const desiredLum = relativeLuminance(desiredColor);
    const desiredOnCorrectSide = endpointIsDark
      ? desiredLum <= minSurfaceLum
      : desiredLum >= maxSurfaceLum;
    const desiredRatio = minimumContrast(desiredColor, surfaces);
    if (desiredOnCorrectSide && desiredRatio >= target) {
      return {
        hex: toHex(desiredColor),
        ratio: desiredRatio,
        amount: 0,
        previousHex: null,
        previousRatio: 0,
        target,
      };
    }

    const seen = new Set();
    let best = null;
    let undershoot = null;

    const scanChroma = (chromaScale) => {
      for (let step = 0; step <= 2048; step += 1) {
        const lightness = step / 2048;
        const candidateRgb = gamutMappedOklch({
          l: lightness,
          c: desiredOklch.c * chromaScale,
          h: desiredOklch.h,
        });
        const hex = toHex(candidateRgb);
        if (seen.has(hex)) continue;
        seen.add(hex);
        const candidate = parseHex(hex);
        const candidateLuminance = relativeLuminance(candidate);
        const onCorrectSide = endpointIsDark
          ? candidateLuminance <= minSurfaceLum
          : candidateLuminance >= maxSurfaceLum;
        if (!onCorrectSide) continue;
        const ratio = minimumContrast(candidate, surfaces);
        if (ratio >= target) {
          const distance = Math.abs(lightness - desiredOklch.l) + Math.abs(1 - chromaScale) * 0.05;
          if (!best || distance < best.distance || (distance === best.distance && ratio > best.ratio)) {
            best = { hex, ratio, distance, lightness };
          }
        } else if (!undershoot || ratio > undershoot.ratio) {
          undershoot = { hex, ratio };
        }
      }
    };

    scanChroma(1);
    const endpointHex = toHex(endpointColor);
    if (!best || best.hex === endpointHex) {
      [0.75, 0.5, 0.25, 0.1, 0].forEach(scanChroma);
    }

    if (best) {
      return {
        hex: best.hex,
        ratio: best.ratio,
        amount: best.distance,
        previousHex: undershoot ? undershoot.hex : null,
        previousRatio: undershoot ? undershoot.ratio : 0,
        target,
      };
    }

    const hex = toHex(endpointColor);
    return {
      hex,
      ratio: minimumContrast(parseHex(hex), surfaces),
      amount: 1,
      previousHex: undershoot ? undershoot.hex : null,
      previousRatio: undershoot ? undershoot.ratio : 0,
      target,
    };
  }

  function colorDistance(first, second) {
    const a = rgbToOklch(typeof first === 'string' ? parseHex(first) : first);
    const b = rgbToOklch(typeof second === 'string' ? parseHex(second) : second);
    const hueDelta = Math.min(Math.abs(a.h - b.h), 360 - Math.abs(a.h - b.h)) / 180;
    return Math.sqrt((a.l - b.l) ** 2 + (a.c - b.c) ** 2 + (hueDelta * Math.min(a.c, b.c)) ** 2);
  }

  function findNearestLightPalette(hex) {
    const parsed = parseHex(hex);
    if (!parsed) return null;
    const normalized = toHex(parsed);
    const exactMatch = LIGHT_PRESETS.find((preset) => preset.swatch.toLowerCase() === normalized);
    if (exactMatch) return { id: exactMatch.id, exact: true };
    if (LEGACY_HEX_TO_LIGHT_PALETTE[normalized]) {
      return { id: LEGACY_HEX_TO_LIGHT_PALETTE[normalized], exact: true };
    }
    const sourceOklch = rgbToOklch(parsed);
    const chromaFactor = Math.min(sourceOklch.c, 0.06) / 0.06;
    let best = LIGHT_PRESETS[0];
    let bestDistance = Infinity;
    for (const preset of LIGHT_PRESETS) {
      const targetOklch = rgbToOklch(parseHex(preset.swatch));
      const hueDelta = Math.min(
        Math.abs(sourceOklch.h - targetOklch.h),
        360 - Math.abs(sourceOklch.h - targetOklch.h),
      ) / 180;
      // Weight normalized hue alignment so chromatic legacy colors land in their hue family.
      const distance = Math.sqrt(
        (sourceOklch.l - targetOklch.l) ** 2 * 0.15
        + (sourceOklch.c - targetOklch.c) ** 2
        + (hueDelta * chromaFactor) ** 2,
      );
      if (distance < bestDistance) {
        bestDistance = distance;
        best = preset;
      }
    }
    return { id: best.id, exact: false };
  }

  function deriveWallpaperSuggestionsPalette(dominantColor, tone = 'light') {
    const parsed = typeof dominantColor === 'string'
      ? parseHex(dominantColor)
      : (dominantColor && typeof dominantColor === 'object' ? dominantColor : null);
    const sourceOklch = parsed ? rgbToOklch(parsed) : null;
    const hasChroma = Boolean(sourceOklch && sourceOklch.c >= 0.015);
    const hue = hasChroma ? sourceOklch.h : 220;
    const baseChroma = hasChroma ? sourceOklch.c : 0.014;
    const rgbaStr = (rgb, alpha) => `rgba(${Math.round(clamp(rgb.r, 0, 255))}, ${Math.round(clamp(rgb.g, 0, 255))}, ${Math.round(clamp(rgb.b, 0, 255))}, ${alpha})`;

    // Use a translucent surface that preserves 4.5:1 text and 3:1 icons on black or white backdrops.
    if (tone === 'dark') {
      const surfaceAlpha = 0.505;
      const surfaceRgb = gamutMappedOklch({ l: 0.975, c: Math.min(baseChroma * 0.30, 0.030), h: hue });
      const borderRgb = gamutMappedOklch({ l: 0.30, c: Math.min(baseChroma * 0.36, 0.042), h: hue });
      const textRgb = gamutMappedOklch({ l: 0.162, c: Math.min(baseChroma * 0.14, 0.008), h: hue });
      const activeTextRgb = gamutMappedOklch({ l: 0.118, c: Math.min(baseChroma * 0.14, 0.010), h: hue });
      const iconRgb = gamutMappedOklch({ l: 0.28, c: Math.min(baseChroma * 0.18, 0.014), h: hue });
      const hoverRgb = gamutMappedOklch({ l: 0.22, c: Math.min(baseChroma * 0.24, 0.022), h: hue });
      return {
        tone: 'dark',
        surfaceRgb,
        surfaceAlpha,
        surface: rgbaStr(surfaceRgb, surfaceAlpha),
        border: rgbaStr(borderRgb, 0.24),
        text: toHex(textRgb),
        activeText: toHex(activeTextRgb),
        icon: rgbaStr(iconRgb, 0.94),
        hoverBg: rgbaStr(hoverRgb, 0.045),
        controlHoverBg: rgbaStr(hoverRgb, 0.07),
        hoverRgb,
        hoverAlpha: 0.045,
      };
    }

    const surfaceAlpha = 0.605;
    const surfaceRgb = gamutMappedOklch({ l: 0.16, c: Math.min(baseChroma * 0.30, 0.030), h: hue });
    const borderRgb = gamutMappedOklch({ l: 0.86, c: Math.min(baseChroma * 0.35, 0.042), h: hue });
    const textRgb = gamutMappedOklch({ l: 0.96, c: Math.min(baseChroma * 0.14, 0.008), h: hue });
    const iconRgb = gamutMappedOklch({ l: 0.881, c: Math.min(baseChroma * 0.18, 0.014), h: hue });
    const hoverRgb = gamutMappedOklch({ l: 0.95, c: Math.min(baseChroma * 0.24, 0.022), h: hue });
    return {
      tone: 'light',
      surfaceRgb,
      surfaceAlpha,
      surface: rgbaStr(surfaceRgb, surfaceAlpha),
      border: rgbaStr(borderRgb, 0.32),
      text: toHex(textRgb),
      activeText: '#fcfdfe',
      icon: rgbaStr(iconRgb, 0.92),
      hoverBg: rgbaStr(hoverRgb, 0.055),
      controlHoverBg: rgbaStr(hoverRgb, 0.08),
      hoverRgb,
      hoverAlpha: 0.055,
    };
  }

  function wallpaperTint(dominantColor, l, chromaScale, maxChroma) {
    const rgb = typeof dominantColor === 'string' ? parseHex(dominantColor) : dominantColor;
    const source = rgb && rgbToOklch(rgb);
    const { c, h } = source?.c >= 0.015 ? source : { c: 0.025, h: 220 };
    return gamutMappedOklch({ l, c: Math.min(c * chromaScale, maxChroma), h });
  }

  function wallpaperBarGlass(dominantColor, effective, complexity, lightTheme = false) {
    const light = wallpaperTint(dominantColor, 0.96, 0.15, 0.014);
    const dark = wallpaperTint(dominantColor, 0.20, 0.30, 0.028);
    // In the light theme use a cool, translucent tint on midtones. Keep the
    // original dark tint over bright areas where white text needs protection.
    const frost = lightTheme ? clamp((0.56 - effective) / 0.16) : 0;
    const base = mix(dark, { r: 119, g: 151, b: 184 }, frost);
    return {
      tint: mix(light, base, clamp((effective - 0.26) / 0.18)),
      alpha: Math.min(0.26, 0.12 + 0.12 * clamp((effective - 0.26) / 0.44) + Math.min(0.04, complexity * 0.10)),
      brightness: effective <= 0.34 && complexity < 0.25 ? 1
        : Math.max(0.76, 1 - Math.max(0, effective - 0.30) * 0.42 - Math.max(0, complexity - 0.18) * 0.22),
    };
  }

  function deriveWallpaperMenuSelectionPalette(dominantColor, isDarkMenu = false) {
    return isDarkMenu ? {
      surfaceRgb: wallpaperTint(dominantColor, 0.42, 0.56, 0.064),
      surfaceAlpha: 0.36,
      // Seed slightly soft so readableColor() lands tightly on the 4.5:1 WCAG boundary.
      textHex: toHex(wallpaperTint(dominantColor, 0.56, 0.16, 0.012)),
    } : {
      surfaceRgb: wallpaperTint(dominantColor, 0.89, 0.48, 0.042),
      surfaceAlpha: 0.46,
      textHex: toHex(wallpaperTint(dominantColor, 0.54, 0.55, 0.065)),
    };
  }

  // CSS saturate() followed by brightness(), in sRGB.
  function filterWallpaperGlass(rgb, brightness, saturation = 1.68) {
    const gray = 0.213 * rgb.r + 0.715 * rgb.g + 0.072 * rgb.b;
    const channel = (value) => clamp((gray + saturation * (value - gray)) * brightness, 0, 255);
    return { r: channel(rgb.r), g: channel(rgb.g), b: channel(rgb.b) };
  }

  function solveWallpaperGlassSurface({
    tint,
    boostTint = null,
    baseAlpha,
    maxAlpha = 0.82,
    baseBrightness = 1,
    targetBrightness = null,
    saturation = 1.68,
    sheen = null,
    worstSurface,
    inkHex,
    target = 4.5,
  }) {
    const ink = parseHex(inkHex);
    const endTint = boostTint || tint;
    const endBrightness = targetBrightness == null ? baseBrightness : targetBrightness;
    const evalAt = (t) => {
      const curTint = t === 0 ? tint : mix(tint, endTint, t);
      const alpha = baseAlpha + (maxAlpha - baseAlpha) * t;
      const brightness = baseBrightness + (endBrightness - baseBrightness) * t;
      const filtered = filterWallpaperGlass(worstSurface, brightness, saturation);
      const baseSurface = composite(curTint, filtered, alpha);
      const surface = sheen?.a ? composite(sheen, baseSurface, sheen.a) : baseSurface;
      return { tint: curTint, alpha, brightness, surface, contrast: contrast(ink, surface) };
    };
    const initial = evalAt(0);
    if (initial.contrast >= target || maxAlpha <= baseAlpha) {
      return { ...initial, boosted: false };
    }
    let low = 0;
    let high = 1;
    for (let i = 0; i < 14; i += 1) {
      const mid = (low + high) / 2;
      if (evalAt(mid).contrast >= target) high = mid;
      else low = mid;
    }
    return { ...evalAt(high), boosted: true };
  }

  function solveWallpaperMenu(dominantColor, isDarkMenu, sample = null, lightTheme = false) {
    const MENU_TARGET = 4.52;
    const white = parseHex('#ffffff');
    const idleTextHex = isDarkMenu ? '#e8f1fa' : '#132336';
    const hoverTextHex = isDarkMenu ? '#ffffff' : '#0f1e30';
    const idleInk = parseHex(idleTextHex);
    const hoverInk = parseHex(hoverTextHex);
    const baseTint = isDarkMenu ? wallpaperTint(dominantColor, 0.17, 0.30, 0.028)
      : wallpaperTint(dominantColor, 0.975, 0.22, 0.018);
    const peak = sample?.textExtreme || (isDarkMenu ? white : parseHex('#000000'));
    const softGlass = lightTheme && isDarkMenu;
    // Keep the original backing for bright peaks. A subtle cool reflection
    // neutralizes the brown cast on midtone wallpaper without bleaching highlights.
    const tint = softGlass ? mix(baseTint, { r: 30, g: 43, b: 59 }, 1 - relativeLuminance(peak)) : baseTint;
    function evaluate(alpha, brightness, hoverAlpha) {
      const surface = composite(tint, filterWallpaperGlass(peak, brightness, sample?.saturation), alpha);
      // White sheen is strongest at the top. Dark ink is worst at the transparent end.
      const menuSurfaceWorstRgb = isDarkMenu ? composite(white, surface, 0.055) : surface;
      const hover = composite(isDarkMenu ? white : parseHex('#132336'), menuSurfaceWorstRgb, hoverAlpha);
      const idleContrast = contrast(idleInk, menuSurfaceWorstRgb);
      const hoverContrast = contrast(hoverInk, hover);
      return {
        tint,
        alpha,
        brightness,
        hoverAlpha,
        idleText: idleTextHex,
        hoverText: hoverTextHex,
        menuSurfaceWorstRgb,
        idleContrast,
        hoverContrast,
        minContrast: Math.min(idleContrast, hoverContrast),
      };
    }
    if (!sample) return isDarkMenu ? evaluate(0.515, 0.75, 0.055) : evaluate(0.56, 1.06, 0.05);

    const p = clamp(sample.percentile);
    // Let more of the wallpaper through when the local contrast budget allows it.
    const a0 = isDarkMenu ? (softGlass ? 0.16 : 0.24) + 0.16 * p : 0.50 - 0.16 * p;
    const b0 = isDarkMenu ? (softGlass ? 0.99 : 0.92) - 0.14 * p : 1.04;
    const at = (t) => evaluate(
      a0 + ((isDarkMenu ? 0.62 : 0.74) - a0) * t,
      b0 + ((isDarkMenu ? 0.72 : 1.08) - b0) * t,
      isDarkMenu ? 0.055 : 0.05,
    );
    const initial = at(0);
    if (initial.minContrast >= MENU_TARGET) return initial;
    let low = 0;
    let high = 1;
    for (let i = 0; i < 14; i++) {
      const mid = (low + high) / 2;
      if (at(mid).minContrast >= MENU_TARGET) high = mid;
      else low = mid;
    }
    return at(high);
  }

  function solveClearScrim(surface, ink, tint, maxAlpha) {
    // Leave room for the reflection painted above a narrow highlight.
    const CLEAR_TARGET = 3.55;
    if (contrast(ink, surface) >= CLEAR_TARGET) return 0;
    let low = 0;
    let high = maxAlpha;
    for (let i = 0; i < 14; i++) {
      const mid = (low + high) / 2;
      if (contrast(ink, composite(tint, surface, mid)) >= CLEAR_TARGET) high = mid;
      else low = mid;
    }
    return high;
  }

  const api = {
    LIGHT_PRESETS,
    DARK_PRESETS,
    LEGACY_LIGHT_PALETTE_MAP,
    LEGACY_DARK_PALETTE_MAP,
    parseHex,
    toHex,
    mix,
    composite,
    relativeLuminance,
    contrast,
    minimumContrast,
    rgbToOklch,
    oklchToRgb,
    gamutMappedOklch,
    readableColor,
    colorDistance,
    findNearestLightPalette,
    deriveWallpaperSuggestionsPalette,
    wallpaperTint,
    wallpaperBarGlass,
    filterWallpaperGlass,
    solveWallpaperGlassSurface,
    solveWallpaperMenu,
    solveClearScrim,
    deriveWallpaperMenuSelectionPalette,
  };

  if (typeof window !== 'undefined') window.__willowColor = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})();
