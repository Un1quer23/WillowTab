const WALLPAPER_CONTROL_TARGET = 4.5;
const WALLPAPER_TIME_TARGET = 4.5;

export async function compressImage(dataUrl, maxEdge = 1920) {
  const wallpaperAssets = window.__wallpaperAssets;
  const policy = window.__willowWallpaperPolicy;
  if (!wallpaperAssets?.isSafeImageDataUrl?.(dataUrl)) {
    throw new Error('Unsafe wallpaper image data URL');
  }
  const image = new Image();
  image.src = dataUrl;
  await image.decode();
  const { naturalWidth: sourceWidth, naturalHeight: sourceHeight } = image;
  if (!sourceWidth || !sourceHeight) {
    throw new Error('Invalid wallpaper image dimensions');
  }
  const maxPixels = policy?.LIMITS?.maxPixels || 64_000_000;
  const longEdge = Math.max(sourceWidth, sourceHeight);
  if (longEdge <= maxEdge || sourceWidth * sourceHeight > maxPixels) {
    return { data: dataUrl, sourceWidth, sourceHeight, image };
  }
  const scale = maxEdge / longEdge;
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(sourceWidth * scale));
  canvas.height = Math.max(1, Math.round(sourceHeight * scale));
  canvas.getContext('2d').drawImage(image, 0, 0, canvas.width, canvas.height);
  return { data: canvas.toDataURL('image/webp', 0.85), sourceWidth, sourceHeight };
}

function summarizeImageData(imageData, width, height) {
  let total = 0;
  let totalR = 0;
  let totalG = 0;
  let totalB = 0;
  const pixels = imageData.data;
  const samples = [];
  for (let i = 0; i < pixels.length; i += 4) {
    const color = { r: pixels[i], g: pixels[i + 1], b: pixels[i + 2] };
    const value = (0.299 * color.r + 0.587 * color.g + 0.114 * color.b) / 255;
    samples.push({ value, color });
    total += value;
    totalR += color.r;
    totalG += color.g;
    totalB += color.b;
  }
  const brightness = samples.length ? total / samples.length : -1;
  const color = samples.length
    ? { r: totalR / samples.length, g: totalG / samples.length, b: totalB / samples.length }
    : null;
  let variance = 0;
  let neighborDiff = 0;
  let neighborCount = 0;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const index = y * width + x;
      const value = samples[index].value;
      variance += (value - brightness) ** 2;
      if (x + 1 < width) {
        neighborDiff += Math.abs(value - samples[index + 1].value);
        neighborCount++;
      }
      if (y + 1 < height) {
        neighborDiff += Math.abs(value - samples[index + width].value);
        neighborCount++;
      }
    }
  }
  const deviation = samples.length ? Math.sqrt(variance / samples.length) : 0;
  const texture = neighborCount ? neighborDiff / neighborCount : 0;
  const complexity = Math.min(1, Math.max(0, deviation * 1.35 + texture * 2.4));
  const sorted = [...samples].sort((a, b) => a.value - b.value);
  const lowSample = sorted.length ? sorted[0] : null;
  const highSample = sorted.length ? sorted[sorted.length - 1] : null;
  return {
    brightness,
    complexity,
    color,
    lowBrightness: lowSample ? lowSample.value : brightness,
    highBrightness: highSample ? highSample.value : brightness,
    lowColor: lowSample ? lowSample.color : color,
    highColor: highSample ? highSample.color : color,
  };
}

export async function analyzeWallpaperImage(sourceOrImage, includeThumbnail = false) {
  const wallpaperAssets = window.__wallpaperAssets;
  try {
    let image = sourceOrImage;
    if (typeof sourceOrImage === 'string') {
      if (!wallpaperAssets?.isSafeImageDataUrl?.(sourceOrImage)) {
        return { brightness: -1, complexity: 0 };
      }
      image = new Image();
      image.src = sourceOrImage;
      await image.decode();
    }
    if (!image || !image.naturalWidth || !image.naturalHeight) {
      return { brightness: -1, complexity: 0 };
    }
    const size = 64;
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    ctx.fillStyle = getComputedStyle(document.documentElement).getPropertyValue('--wallpaper-background-color').trim() || '#1a1a1a';
    ctx.fillRect(0, 0, size, size);
    ctx.drawImage(image, 0, 0, size, size);
    const analysis = summarizeImageData(ctx.getImageData(0, 0, size, size), size, size);
    if (includeThumbnail && wallpaperAssets) {
      try { analysis.thumbnail = wallpaperAssets.makeThumbnail(image); } catch (_) {}
    }
    return analysis;
  } catch (_) {
    return { brightness: -1, complexity: 0 };
  }
}

export function createWallpaperView({ settings, updateLibrary, onLibraryApplied, isPanelVisible }) {
  const wallpaperAssets = window.__wallpaperAssets;
  const { ROTATION_INTERVALS } = wallpaperAssets;

  let wallpaperApplyToken = 0;
  let wallpaperRotationTimer = null;
  let activeWallpaperId = '';
  let activeWallpaperData = '';
  let activeWallpaperImage = null;
  let activeWallpaperDominantColor = null;
  let wallpaperSurfaceAnalysisToken = 0;
  let resizeSyncTimer = null;

  function pickReadableColor(surfaces, desired, endpoint, targetContrast = 4.5) {
    return window.__willowColor.readableColor(surfaces, desired, endpoint, targetContrast).hex;
  }

  function getActiveWallpaper() {
    if (settings.bgMode !== 'wallpaper') return null;
    if (settings.wallpaperSource === 'bing' && settings.bingEnabled) {
      const items = Array.isArray(settings.onlineWallpapers) ? settings.onlineWallpapers : [];
      const match = items.find((item) => item.dateKey === settings.activeBingDateKey);
      if (match?.hasData || match?.data) return match;
      return items.find((item) => item.hasData || item.data) || null;
    }
    return settings.wallpapers.find((wallpaper) => wallpaper.id === settings.activeWallpaperId) || null;
  }

  function syncAttribution(active = getActiveWallpaper()) {
    const box = document.getElementById('wallpaper-attribution');
    const link = document.getElementById('wallpaper-attribution-link');
    const text = document.getElementById('wallpaper-attribution-text');
    if (!box || !link || !text) return;

    const show = Boolean(
      settings.bgMode === 'wallpaper'
      && settings.wallpaperSource === 'bing'
      && settings.bingEnabled
      && settings.showWallpaperAttribution !== false
      && active
      && (active.title || active.copyright),
    );
    box.hidden = !show;
    if (!show) {
      text.textContent = '';
      link.removeAttribute('href');
      return;
    }

    const label = active.copyright || active.title || '';
    text.textContent = label;
    link.title = label;
    let safeHref = '';
    if (active.copyrightLink) {
      try {
        const parsed = new URL(active.copyrightLink, 'https://www.bing.com');
        if (parsed.protocol === 'https:' && parsed.origin === 'https://www.bing.com') {
          safeHref = parsed.href;
        }
      } catch (_) {}
    }
    link.href = safeHref || 'https://www.bing.com';
  }

  function getCachedBingPool() {
    if (!settings.bingEnabled || !Array.isArray(settings.onlineWallpapers)) return [];
    return settings.onlineWallpapers.filter((item) => item?.hasData || item?.data);
  }

  function hasEnoughWallpapersForRotation() {
    if (settings.wallpaperSource === 'bing') {
      return getCachedBingPool().length >= 2;
    }
    return settings.wallpapers.length >= 2;
  }

  function getRotationInterval() {
    return ROTATION_INTERVALS[settings.wallpaperRotation] || 0;
  }

  function canRotateWallpaper() {
    if (settings.bgMode !== 'wallpaper' || getRotationInterval() <= 0 || !hasEnoughWallpapersForRotation()) {
      return false;
    }
    if (settings.wallpaperSource === 'bing') {
      return Boolean(settings.bingEnabled && settings.activeBingDateKey);
    }
    return Boolean(settings.activeWallpaperId);
  }

  async function rotateWallpaperIfDue() {
    if (!canRotateWallpaper()) return;
    await updateLibrary(() => wallpaperAssets.rotateIfDue(Date.now()), false);
    scheduleWallpaperRotation();
  }

  function scheduleWallpaperRotation() {
    clearTimeout(wallpaperRotationTimer);
    wallpaperRotationTimer = null;
    if (!canRotateWallpaper()) return;

    const interval = getRotationInterval();
    const elapsed = Date.now() - (settings.lastWallpaperRotationAt || Date.now());
    const delay = Math.max(1000, interval - elapsed);
    wallpaperRotationTimer = setTimeout(rotateWallpaperIfDue, Math.min(delay, 2147483647));
  }

  function clearWallpaperAdaptiveVars() {
    const root = document.documentElement;
    [
      '--wallpaper-text-color',
      '--wallpaper-motto-text',
      '--wallpaper-time-color',
      '--wallpaper-greeting-color',
      '--wallpaper-input-bg',
      '--wallpaper-button-bg',
      '--wallpaper-button-hover-bg',
      '--wallpaper-menu-selected-bg',
      '--wallpaper-menu-selected-text',
      '--wallpaper-surface-border',
      '--wallpaper-protection-bg',
      '--wallpaper-search-control-color',
      '--wallpaper-engine-color',
      '--wallpaper-submit-color',
      '--wallpaper-engine-hover-color',
      '--wallpaper-submit-hover-color',
      '--wallpaper-search-focus-stroke',
      '--wallpaper-action-border',
      '--wallpaper-search-backdrop-brightness',
      '--wallpaper-suggest-bg',
      '--wallpaper-suggest-border',
      '--wallpaper-suggest-text',
      '--wallpaper-suggest-active-text',
      '--wallpaper-suggest-icon',
      '--wallpaper-suggest-hover-bg',
      '--wallpaper-suggest-control-hover-bg',
      '--wallpaper-analysis-min',
      '--wallpaper-analysis-max',
      '--wallpaper-analysis-target',
      '--wallpaper-time-analysis-min',
      '--wallpaper-time-analysis-target',
    ].forEach((prop) => root.style.removeProperty(prop));
  }

  function applyWallpaperMottoColor(textColor, inputSurfaceColor, inputAlpha, surfaceBrightness) {
    const colorApi = window.__willowColor;
    const primaryText = colorApi.parseHex(textColor);
    if (!primaryText) return inputAlpha;
    const tone = Math.min(1, Math.max(0, surfaceBrightness)) * 255;
    const wallpaperSurface = { r: tone, g: tone, b: tone };
    const primaryLuminance = colorApi.relativeLuminance(primaryText);
    const contrastAt = (alpha) => {
      const surface = colorApi.mix(wallpaperSurface, inputSurfaceColor, alpha);
      return colorApi.contrast(primaryLuminance, colorApi.relativeLuminance(surface));
    };
    let resolvedInputAlpha = inputAlpha;
    const targetPrimaryContrast = 4.5;
    if (contrastAt(inputAlpha) < targetPrimaryContrast && contrastAt(1) >= targetPrimaryContrast) {
      let low = inputAlpha;
      let high = 1;
      for (let i = 0; i < 20; i += 1) {
        const middle = (low + high) / 2;
        if (contrastAt(middle) >= targetPrimaryContrast) high = middle;
        else low = middle;
      }
      resolvedInputAlpha = high;
    }
    const inputSurface = colorApi.mix(wallpaperSurface, inputSurfaceColor, resolvedInputAlpha);
    const useDarkText = primaryLuminance < colorApi.relativeLuminance(inputSurface);
    const minAlpha = useDarkText ? 0.44 : 0.50;
    const maxAlpha = useDarkText ? 0.68 : 0.72;
    let mottoAlpha = minAlpha;
    const mottoContrastAt = (alpha) => colorApi.contrast(
      colorApi.relativeLuminance(colorApi.mix(inputSurface, primaryText, alpha)),
      colorApi.relativeLuminance(inputSurface),
    );
    if (mottoContrastAt(minAlpha) < 2.6) {
      let lo = minAlpha;
      let hi = maxAlpha;
      for (let i = 0; i < 16; i += 1) {
        const mid = (lo + hi) / 2;
        if (mottoContrastAt(mid) >= 2.6) hi = mid;
        else lo = mid;
      }
      mottoAlpha = hi;
    }
    const motto = `rgba(${primaryText.r}, ${primaryText.g}, ${primaryText.b}, ${mottoAlpha.toFixed(2)})`;
    const root = document.documentElement;
    root.style.setProperty('--wallpaper-motto-text', motto);
    root.style.setProperty('--wallpaper-search-control-color', textColor);
    root.style.setProperty('--wallpaper-search-focus-stroke', textColor);
    root.style.setProperty('--wallpaper-action-border', textColor);
    return resolvedInputAlpha;
  }

  function applyWallpaperMenuSelectionColors(
    surfaceBrightness,
    menuSurfaceColor,
    menuSurfaceAlpha,
    selectedSurfaceColor,
    selectedSurfaceAlpha,
    selectedTextColor,
  ) {
    const colorApi = window.__willowColor;
    const root = document.documentElement;
    if (!activeWallpaperDominantColor && activeWallpaperImage) {
      activeWallpaperDominantColor = computeDominantColor(activeWallpaperImage);
    }
    const isDarkSelection = colorApi.relativeLuminance(selectedSurfaceColor) < 0.35;
    const derived = colorApi?.deriveWallpaperMenuSelectionPalette
      ? colorApi.deriveWallpaperMenuSelectionPalette(activeWallpaperDominantColor, isDarkSelection)
      : null;
    const resolvedBgColor = derived ? derived.surfaceRgb : selectedSurfaceColor;
    const resolvedBgAlpha = derived ? derived.surfaceAlpha : selectedSurfaceAlpha;
    const desiredTextHex = derived ? derived.textHex : selectedTextColor;
    const tone = Math.min(1, Math.max(0, surfaceBrightness)) * 255;
    const wallpaperSurface = { r: tone, g: tone, b: tone };
    const menuSurface = colorApi.mix(wallpaperSurface, menuSurfaceColor, menuSurfaceAlpha);
    const selectedText = colorApi.parseHex(desiredTextHex) || colorApi.parseHex('#f4f8fc');
    const selectedSurface = colorApi.mix(menuSurface, resolvedBgColor, resolvedBgAlpha);
    const useDarkText = colorApi.relativeLuminance(selectedText) < colorApi.relativeLuminance(selectedSurface);
    const resolvedSelectedText = pickReadableColor(
      [selectedSurface],
      selectedText,
      colorApi.parseHex(useDarkText ? '#000000' : '#ffffff'),
      4.5,
    );

    root.style.setProperty(
      '--wallpaper-menu-selected-bg',
      `rgba(${Math.round(resolvedBgColor.r)},${Math.round(resolvedBgColor.g)},${Math.round(resolvedBgColor.b)},${resolvedBgAlpha.toFixed(3)})`,
    );
    root.style.setProperty('--wallpaper-menu-selected-text', resolvedSelectedText);
  }

  function sampleSurfaceImage(img) {
    const target = document.querySelector('.search-input-wrapper') || document.querySelector('.search-input');
    if (!target || !img || !img.naturalWidth || !img.naturalHeight) return null;
    const rect = window.__willowWallpaperColor?.getStageRect?.(target) || target.getBoundingClientRect();
    if (!rect.width || !rect.height) return null;

    const { width: viewportWidth, height: viewportHeight } = getStageViewport();
    const scale = Math.max(viewportWidth / img.naturalWidth, viewportHeight / img.naturalHeight);
    const drawnWidth = img.naturalWidth * scale;
    const drawnHeight = img.naturalHeight * scale;
    const offsetX = (viewportWidth - drawnWidth) / 2;
    const offsetY = (viewportHeight - drawnHeight) / 2;
    const padding = 20;
    const region = {
      left: rect.left - padding,
      top: rect.top - padding,
      width: rect.width + padding * 2,
      height: rect.height + padding * 2,
    };
    const sampleWidth = 48;
    const sampleHeight = 18;
    const regionSx = Math.max(0, Math.min(img.naturalWidth, (region.left - offsetX) / scale));
    const regionSy = Math.max(0, Math.min(img.naturalHeight, (region.top - offsetY) / scale));
    const regionSw = Math.max(1, Math.min(img.naturalWidth - regionSx, region.width / scale));
    const regionSh = Math.max(1, Math.min(img.naturalHeight - regionSy, region.height / scale));
    const canvas = document.createElement('canvas');
    canvas.width = sampleWidth;
    canvas.height = sampleHeight;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    ctx.fillStyle = getComputedStyle(document.documentElement).getPropertyValue('--wallpaper-background-color').trim() || '#1a1a1a';
    ctx.fillRect(0, 0, sampleWidth, sampleHeight);
    ctx.drawImage(img, regionSx, regionSy, regionSw, regionSh, 0, 0, sampleWidth, sampleHeight);
    return summarizeImageData(ctx.getImageData(0, 0, sampleWidth, sampleHeight), sampleWidth, sampleHeight);
  }

  function computeDominantColor(img) {
    if (!img || !img.naturalWidth || !img.naturalHeight) return null;
    try {
      const size = 24;
      const canvas = document.createElement('canvas');
      canvas.width = size;
      canvas.height = size;
      const ctx = canvas.getContext('2d', { willReadFrequently: true });
      if (!ctx) return null;
      ctx.drawImage(img, 0, 0, size, size);
      const pixels = ctx.getImageData(0, 0, size, size).data;
      const colorApi = window.__willowColor;
      let weightedR = 0;
      let weightedG = 0;
      let weightedB = 0;
      let totalWeight = 0;
      let rawR = 0;
      let rawG = 0;
      let rawB = 0;
      let count = 0;
      for (let i = 0; i < pixels.length; i += 4) {
        if (pixels[i + 3] < 32) continue;
        const r = pixels[i];
        const g = pixels[i + 1];
        const b = pixels[i + 2];
        rawR += r;
        rawG += g;
        rawB += b;
        count += 1;
        let weight = 1;
        if (colorApi?.rgbToOklch) {
          const oklch = colorApi.rgbToOklch({ r, g, b });
          if (oklch.l < 0.06 || oklch.l > 0.96) continue;
          weight = 0.08 + oklch.c * 8;
        }
        weightedR += r * weight;
        weightedG += g * weight;
        weightedB += b * weight;
        totalWeight += weight;
      }
      if (totalWeight > 0) {
        return {
          r: Math.round(weightedR / totalWeight),
          g: Math.round(weightedG / totalWeight),
          b: Math.round(weightedB / totalWeight),
        };
      }
      if (count > 0) {
        return {
          r: Math.round(rawR / count),
          g: Math.round(rawG / count),
          b: Math.round(rawB / count),
        };
      }
      return null;
    } catch (_) {
      return null;
    }
  }

  function applyWallpaperSuggestionsTheme() {
    const colorApi = window.__willowColor;
    if (!colorApi?.deriveWallpaperSuggestionsPalette) return;
    if (!activeWallpaperDominantColor && activeWallpaperImage) {
      activeWallpaperDominantColor = computeDominantColor(activeWallpaperImage);
    }
    const tone = document.body.dataset.wallpaperSearchTone === 'dark' ? 'dark' : 'light';
    const palette = colorApi.deriveWallpaperSuggestionsPalette(activeWallpaperDominantColor, tone);
    const root = document.documentElement;
    root.style.setProperty('--wallpaper-suggest-bg', palette.surface);
    root.style.setProperty('--wallpaper-suggest-border', palette.border);
    root.style.setProperty('--wallpaper-suggest-text', palette.text);
    root.style.setProperty('--wallpaper-suggest-active-text', palette.activeText);
    root.style.setProperty('--wallpaper-suggest-icon', palette.icon);
    root.style.setProperty('--wallpaper-suggest-hover-bg', palette.hoverBg);
    root.style.setProperty('--wallpaper-suggest-control-hover-bg', palette.controlHoverBg);
  }

  function computeAmbientColor(img, overlayStrength = settings.overlayStrength) {
    if (!img || !img.naturalWidth || !img.naturalHeight) return '';
    try {
      const size = 16;
      const canvas = document.createElement('canvas');
      canvas.width = size;
      canvas.height = size;
      const ctx = canvas.getContext('2d', { willReadFrequently: true });
      if (!ctx) return '';
      ctx.drawImage(img, 0, 0, size, size);
      const pixels = ctx.getImageData(0, 0, size, size).data;
      const count = pixels.length / 4;
      if (!count) return '';
      let r = 0;
      let g = 0;
      let b = 0;
      for (let i = 0; i < pixels.length; i += 4) {
        r += pixels[i];
        g += pixels[i + 1];
        b += pixels[i + 2];
      }
      const factor = Math.max(0, Math.min(1, 1 - (Number(overlayStrength) || 0) / 100));
      const hex = (channel) => Math.round(Math.min(255, Math.max(0, (channel / count) * factor)))
        .toString(16)
        .padStart(2, '0');
      return `#${hex(r)}${hex(g)}${hex(b)}`;
    } catch (_) {
      return '';
    }
  }

  function analyzeWallpaperSurfaceRegion(sourceOrImage) {
    if (!sourceOrImage) return Promise.resolve(null);
    if (typeof sourceOrImage !== 'string') {
      return Promise.resolve(sampleSurfaceImage(sourceOrImage));
    }
    if (!wallpaperAssets.isSafeImageDataUrl(sourceOrImage)) return Promise.resolve(null);
    return new Promise((resolve) => {
      const img = new Image();
      img.onload = () => resolve(sampleSurfaceImage(img));
      img.onerror = () => resolve(null);
      img.src = sourceOrImage;
    });
  }

  function applyWallpaperTextColor(brightness, complexity = 0, surfaceAnalysis = null, { preserveSolved = false } = {}) {
    const root = document.documentElement;
    const preserved = preserveSolved ? {
      time: root.style.getPropertyValue('--wallpaper-time-color').trim(),
      engine: root.style.getPropertyValue('--wallpaper-engine-color').trim(),
      submit: root.style.getPropertyValue('--wallpaper-submit-color').trim(),
      engineHover: root.style.getPropertyValue('--wallpaper-engine-hover-color').trim(),
      submitHover: root.style.getPropertyValue('--wallpaper-submit-hover-color').trim(),
    } : null;
    clearWallpaperAdaptiveVars();
    const effective = brightness * (1 - settings.overlayStrength / 100);
    const lightSurface = window.__theme.isLightWallpaperSurface(brightness, effective);
    root.style.setProperty('--wallpaper-time-color', lightSurface ? '#132336' : '#f4f8fc');
    document.body.dataset.wallpaperTimeTone = lightSurface ? 'dark' : 'light';
    const surfaceMode = settings.wallpaperSurfaceMode || 'light';
    const surfaceBrightness = surfaceAnalysis ? surfaceAnalysis.brightness : brightness;
    const surfaceEffective = surfaceBrightness * (1 - settings.overlayStrength / 100);
    const adaptiveLightSurface = window.__theme.isLightWallpaperSurface(surfaceBrightness, surfaceEffective);
    const useLightSurface = surfaceMode === 'light' || (surfaceMode === 'auto' && adaptiveLightSurface);
    const useDarkPanel = settings.wallpaperReadability ? !useLightSurface : surfaceMode === 'dark';
    document.body.dataset.wallpaperSurface = useDarkPanel ? 'dark' : 'light';
    document.body.dataset.wallpaperPanelTone = useDarkPanel
      ? 'dark'
      : (adaptiveLightSurface ? 'light' : 'crystal');
    document.body.dataset.wallpaperSearchTone = (useLightSurface && adaptiveLightSurface) ? 'dark' : 'light';
    const protectionBoost = Math.min(0.18, Math.max(0, complexity) * 0.18);
    const surfaceComplexity = Math.max(0, surfaceAnalysis ? surfaceAnalysis.complexity : complexity);
    const surfaceBoost = Math.min(0.18, surfaceComplexity * 0.18);

    const applyBaseVars = () => {
      if (settings.wallpaperReadability) {
        if (lightSurface) {
          const brightnessReference = Math.max(effective, brightness * 0.82);
          const protection = Math.min(0.46, Math.max(0.16, 0.1 + (brightnessReference - 0.58) * 0.65 + protectionBoost));
          root.style.setProperty('--wallpaper-time-color', '#132336');
          root.style.setProperty('--wallpaper-greeting-color', '#2c4866');
          root.style.setProperty('--wallpaper-protection-bg', `rgba(255,255,255,${protection.toFixed(3)})`);
        } else {
          const protection = Math.min(
            0.46,
            (effective < 0.36 ? 0.14 : (0.24 + Math.max(0, effective - 0.36) * 0.45)) + protectionBoost,
          );
          root.style.setProperty('--wallpaper-time-color', '#f4f8fc');
          root.style.setProperty('--wallpaper-greeting-color', '#dcebf8');
          root.style.setProperty('--wallpaper-protection-bg', `rgba(10,20,34,${protection.toFixed(3)})`);
        }
        if (useLightSurface) {
          const textColor = adaptiveLightSurface ? '#132336' : '#f4f8fc';
          const backdropBrightness = adaptiveLightSurface
            ? 1.04
            : (surfaceEffective <= 0.36 && surfaceComplexity < 0.25)
              ? 1
              : Math.max(0.66, 1 - Math.max(0, surfaceEffective - 0.34) * 0.95 - Math.max(0, surfaceComplexity - 0.20) * 0.28);
          const inputAlpha = adaptiveLightSurface
            ? Math.min(0.66, Math.max(0.46, 0.44 + surfaceBoost * 0.6))
            : backdropBrightness < 0.99
              ? Math.min(0.22, 0.14 + surfaceBoost * 0.28)
              : Math.min(0.32, 0.18 + surfaceBoost * 0.52);
          const buttonAlpha = Math.min(0.24, 0.14 + surfaceBoost * 0.32);
          const buttonHoverAlpha = Math.min(0.28, 0.18 + surfaceBoost * 0.32);
          root.style.setProperty('--wallpaper-search-backdrop-brightness', backdropBrightness.toFixed(3));
          const resolvedInputAlpha = applyWallpaperMottoColor(
            textColor,
            { r: 248, g: 252, b: 255 },
            inputAlpha,
            Math.min(1, surfaceEffective * backdropBrightness),
          );
          root.style.setProperty('--wallpaper-text-color', textColor);
          root.style.setProperty('--wallpaper-input-bg', `rgba(248,252,255,${resolvedInputAlpha.toFixed(3)})`);
          root.style.setProperty('--wallpaper-button-bg', `rgba(248,252,255,${buttonAlpha.toFixed(3)})`);
          root.style.setProperty('--wallpaper-button-hover-bg', `rgba(248,252,255,${buttonHoverAlpha.toFixed(3)})`);
          applyWallpaperMenuSelectionColors(
            surfaceEffective,
            { r: 244, g: 249, b: 255 },
            resolvedInputAlpha,
            { r: 203, g: 230, b: 252 },
            0.78,
            '#0b467a',
          );
          root.style.setProperty('--wallpaper-surface-border', 'rgba(255,255,255,0.48)');
        } else {
          const veryDark = surfaceEffective < 0.36;
          const backdropBrightness = surfaceEffective > 0.42
            ? Math.max(0.76, 1 - (surfaceEffective - 0.42) * 0.7)
            : 1;
          const inputAlpha = veryDark
            ? Math.min(0.46, 0.32 + surfaceBoost * 0.72)
            : Math.min(0.48, 0.34 + surfaceBoost * 0.72);
          const buttonAlpha = veryDark
            ? Math.min(0.36, 0.24 + surfaceBoost * 0.52)
            : Math.min(0.38, 0.26 + surfaceBoost * 0.52);
          const buttonHoverAlpha = veryDark
            ? Math.min(0.42, 0.3 + surfaceBoost * 0.52)
            : Math.min(0.44, 0.32 + surfaceBoost * 0.52);
          root.style.setProperty('--wallpaper-search-backdrop-brightness', backdropBrightness.toFixed(3));
          const resolvedInputAlpha = applyWallpaperMottoColor(
            '#f4f8fc',
            { r: 16, g: 28, b: 44 },
            inputAlpha,
            surfaceEffective * backdropBrightness,
          );
          root.style.setProperty('--wallpaper-text-color', '#f4f8fc');
          root.style.setProperty('--wallpaper-input-bg', `rgba(16,28,44,${resolvedInputAlpha.toFixed(3)})`);
          root.style.setProperty('--wallpaper-button-bg', `rgba(16,28,44,${buttonAlpha.toFixed(3)})`);
          root.style.setProperty('--wallpaper-button-hover-bg', `rgba(16,28,44,${buttonHoverAlpha.toFixed(3)})`);
          applyWallpaperMenuSelectionColors(
            surfaceEffective,
            { r: 16, g: 28, b: 44 },
            resolvedInputAlpha,
            { r: 30, g: 66, b: 102 },
            0.72,
            '#eef7ff',
          );
          root.style.setProperty('--wallpaper-surface-border', 'rgba(215,236,255,0.3)');
        }
        return;
      }

      root.style.setProperty('--wallpaper-search-backdrop-brightness', '1');
      if (surfaceMode === 'light') {
        const textColor = adaptiveLightSurface ? '#132336' : '#f4f8fc';
        const inputAlpha = applyWallpaperMottoColor(
          textColor,
          { r: 248, g: 252, b: 255 },
          0.18,
          surfaceEffective,
        );
        root.style.setProperty('--wallpaper-text-color', textColor);
        root.style.setProperty('--wallpaper-input-bg', `rgba(248,252,255,${inputAlpha.toFixed(3)})`);
        root.style.setProperty('--wallpaper-button-bg', 'rgba(248,252,255,0.16)');
        root.style.setProperty('--wallpaper-button-hover-bg', 'rgba(248,252,255,0.24)');
        applyWallpaperMenuSelectionColors(
          surfaceEffective,
          { r: 244, g: 249, b: 255 },
          inputAlpha,
          { r: 203, g: 230, b: 252 },
          0.78,
          '#0b467a',
        );
        root.style.setProperty('--wallpaper-surface-border', 'rgba(255,255,255,0.48)');
        return;
      }
      if (surfaceMode === 'dark') {
        const inputAlpha = applyWallpaperMottoColor(
          '#f4f8fc',
          { r: 16, g: 28, b: 44 },
          0.36,
          surfaceEffective,
        );
        root.style.setProperty('--wallpaper-text-color', '#f4f8fc');
        root.style.setProperty('--wallpaper-input-bg', `rgba(16,28,44,${inputAlpha.toFixed(3)})`);
        root.style.setProperty('--wallpaper-button-bg', 'rgba(16,28,44,0.32)');
        root.style.setProperty('--wallpaper-button-hover-bg', 'rgba(16,28,44,0.42)');
        applyWallpaperMenuSelectionColors(
          surfaceEffective,
          { r: 16, g: 28, b: 44 },
          inputAlpha,
          { r: 30, g: 66, b: 102 },
          0.72,
          '#eef7ff',
        );
        root.style.setProperty('--wallpaper-surface-border', 'rgba(215,236,255,0.3)');
        return;
      }

      if (effective < 0.4) {
        const inputAlpha = applyWallpaperMottoColor(
          '#eef6ff',
          { r: 248, g: 252, b: 255 },
          0.2,
          effective,
        );
        root.style.setProperty('--wallpaper-text-color', '#eef6ff');
        root.style.setProperty('--wallpaper-input-bg', `rgba(248,252,255,${inputAlpha.toFixed(3)})`);
        applyWallpaperMenuSelectionColors(
          surfaceEffective,
          { r: 244, g: 249, b: 255 },
          inputAlpha,
          { r: 203, g: 230, b: 252 },
          0.78,
          '#0b467a',
        );
      } else if (effective < 0.6 || !lightSurface) {
        const inputAlpha = applyWallpaperMottoColor(
          '#f4f8fc',
          { r: 248, g: 252, b: 255 },
          0.2,
          effective,
        );
        root.style.setProperty('--wallpaper-text-color', '#f4f8fc');
        root.style.setProperty('--wallpaper-input-bg', `rgba(248,252,255,${inputAlpha.toFixed(3)})`);
        applyWallpaperMenuSelectionColors(
          surfaceEffective,
          { r: 244, g: 249, b: 255 },
          inputAlpha,
          { r: 203, g: 230, b: 252 },
          0.78,
          '#0b467a',
        );
      } else {
        document.body.dataset.wallpaperSearchTone = 'dark';
        root.style.setProperty('--wallpaper-text-color', '#132336');
        root.style.removeProperty('--wallpaper-input-bg');
        applyWallpaperMottoColor('#132336', { r: 248, g: 252, b: 255 }, 0.18, effective);
        applyWallpaperMenuSelectionColors(
          surfaceEffective,
          { r: 244, g: 249, b: 255 },
          0.18,
          { r: 203, g: 230, b: 252 },
          0.78,
          '#0b467a',
        );
      }
    };

    applyBaseVars();
    applyWallpaperSuggestionsTheme();

    if (preserveSolved && preserved) {
      const colorApi = window.__willowColor;
      if (preserved.time && colorApi?.parseHex) {
        const parsedTime = colorApi.parseHex(preserved.time);
        if (parsedTime && (colorApi.relativeLuminance(parsedTime) < 0.35) === lightSurface) {
          root.style.setProperty('--wallpaper-time-color', preserved.time);
        }
      }
      if (preserved.engine && colorApi?.parseHex) {
        const parsedEngine = colorApi.parseHex(preserved.engine);
        const expectDarkControl = settings.wallpaperReadability
          ? Boolean(useLightSurface && adaptiveLightSurface)
          : document.body.dataset.wallpaperSearchTone === 'dark';
        if (parsedEngine && (colorApi.relativeLuminance(parsedEngine) < 0.35) === expectDarkControl) {
          root.style.setProperty('--wallpaper-engine-color', preserved.engine);
          if (preserved.submit) root.style.setProperty('--wallpaper-submit-color', preserved.submit);
          if (preserved.engineHover) root.style.setProperty('--wallpaper-engine-hover-color', preserved.engineHover);
          if (preserved.submitHover) root.style.setProperty('--wallpaper-submit-hover-color', preserved.submitHover);
        }
      }
    }
  }

  function getStageViewport() {
    const stage = document.getElementById('newtab-stage');
    return {
      width: stage?.offsetWidth || window.innerWidth || document.documentElement.clientWidth,
      height: stage?.offsetHeight || window.innerHeight || document.documentElement.clientHeight,
      dpr: window.devicePixelRatio || 1,
    };
  }

  async function syncWallpaperTimeStyle(token, applyToken) {
    const analyzer = window.__willowWallpaperColor;
    const time = document.getElementById('clock-stage') || document.querySelector('.time-display');
    if (!analyzer || !time) return;

    const root = document.documentElement;
    const styles = getComputedStyle(root);
    const protection = analyzer.normalizeColor(styles.getPropertyValue('--wallpaper-protection-bg'));
    try {
      const analysis = await analyzer.analyzeTextSurface({
        wallpaperUrl: activeWallpaperData,
        image: activeWallpaperImage,
        wallpaperId: getActiveWallpaper()?.id || '',
        element: time,
        viewport: getStageViewport(),
        overlayAlpha: settings.overlayStrength / 100,
        backgroundColor: styles.getPropertyValue('--wallpaper-background-color').trim(),
        readability: settings.wallpaperReadability,
        protectionColor: protection,
        protectionAlpha: protection.a,
        targetContrast: WALLPAPER_TIME_TARGET,
        solverVersion: analyzer.solverVersion,
      });
      if (token !== wallpaperSurfaceAnalysisToken || applyToken !== wallpaperApplyToken || !analysis) return;
      const desired = styles.getPropertyValue('--wallpaper-time-color').trim() || '#f4f8fc';
      const result = analyzer.solveTextStyle(analysis, desired, WALLPAPER_TIME_TARGET);
      if (!result) return;
      root.style.setProperty('--wallpaper-time-color', result.color);
      const colorApi = window.__willowColor;
      const solvedHex = colorApi?.parseHex?.(result.color);
      const isDarkTime = solvedHex ? colorApi.relativeLuminance(solvedHex) < 0.35 : false;
      document.body.dataset.wallpaperTimeTone = isDarkTime ? 'dark' : 'light';
      root.style.setProperty('--wallpaper-greeting-color', isDarkTime ? '#253b52' : '#e6f0fa');
      root.style.setProperty('--wallpaper-time-analysis-min', result.minimumContrast.toFixed(3));
      root.style.setProperty('--wallpaper-time-analysis-target', WALLPAPER_TIME_TARGET.toFixed(1));
      analyzer.lastTextResult = { analysis, result };
    } catch (_) {
      // Keep the best-effort light or dark time color when wallpaper analysis fails.
    }
  }

  async function syncWallpaperControlStyles(token, applyToken) {
    const analyzer = window.__willowWallpaperColor;
    const engine = document.getElementById('engine-toggle');
    const submit = document.getElementById('search-submit');
    const engineVisual = engine?.querySelector('.search-control-visual');
    const submitVisual = submit?.querySelector('.search-control-visual');
    const engineSvg = engineVisual?.querySelector('svg');
    const submitSvg = submitVisual?.querySelector('svg');
    if (!analyzer || !engineVisual || !submitVisual || !engineSvg || !submitSvg) return;

    const root = document.documentElement;
    const styles = getComputedStyle(root);
    const protection = analyzer.normalizeColor(styles.getPropertyValue('--wallpaper-protection-bg'));
    try {
      const analysis = await analyzer.analyzeControlSurface({
        wallpaperUrl: activeWallpaperData,
        image: activeWallpaperImage,
        wallpaperId: getActiveWallpaper()?.id || '',
        viewport: getStageViewport(),
        overlayAlpha: settings.overlayStrength / 100,
        backgroundColor: styles.getPropertyValue('--wallpaper-background-color').trim(),
        readability: settings.wallpaperReadability,
        protectionColor: protection,
        protectionAlpha: protection.a,
        inputColor: styles.getPropertyValue('--wallpaper-input-bg'),
        hoverColor: styles.getPropertyValue('--wallpaper-button-hover-bg') || styles.getPropertyValue('--wallpaper-button-bg'),
        blurRadius: parseFloat(styles.getPropertyValue('--wallpaper-surface-blur')) || 18,
        backdropBrightness: parseFloat(styles.getPropertyValue('--wallpaper-search-backdrop-brightness')) || 1,
        targetContrast: WALLPAPER_CONTROL_TARGET,
        solverVersion: analyzer.solverVersion,
        controls: {
          engine: { visual: engineVisual, svg: engineSvg },
          submit: { visual: submitVisual, svg: submitSvg },
        },
      });
      if (token !== wallpaperSurfaceAnalysisToken || applyToken !== wallpaperApplyToken || !analysis) return;
      const desired = styles.getPropertyValue('--wallpaper-text-color').trim()
        || styles.getPropertyValue('--wallpaper-search-control-color').trim()
        || '#f4f8fc';
      const pair = analyzer.solveControlPair(
        analysis.controls.engine,
        analysis.controls.submit,
        desired,
        WALLPAPER_CONTROL_TARGET,
      );
      if (!pair) return;
      const { engine: engineStyle, submit: submitStyle } = pair;
      root.style.setProperty('--wallpaper-engine-color', engineStyle.normal.color);
      root.style.setProperty('--wallpaper-submit-color', submitStyle.normal.color);
      root.style.setProperty('--wallpaper-engine-hover-color', engineStyle.hover.color);
      root.style.setProperty('--wallpaper-submit-hover-color', submitStyle.hover.color);
      const colorApi = window.__willowColor;
      const controlHex = colorApi?.parseHex?.(engineStyle.normal.color);
      if (controlHex) {
        document.body.dataset.wallpaperSearchTone = colorApi.relativeLuminance(controlHex) < 0.35 ? 'dark' : 'light';
      }
      applyWallpaperSuggestionsTheme();
      root.style.setProperty('--wallpaper-analysis-min', Math.min(
        engineStyle.normal.minimumContrast,
        submitStyle.normal.minimumContrast,
      ).toFixed(3));
      root.style.setProperty('--wallpaper-analysis-max', Math.max(
        engineStyle.hover.minimumContrast,
        submitStyle.hover.minimumContrast,
      ).toFixed(3));
      root.style.setProperty('--wallpaper-analysis-target', WALLPAPER_CONTROL_TARGET.toFixed(1));
      analyzer.lastResult = {
        analysis,
        engine: engineStyle,
        submit: submitStyle,
        pair: pair.diagnostics,
      };
    } catch (_) {
      // Keep the theme-provided control colors if the wallpaper cannot be analyzed.
    }
  }

  const STARTUP_APPEARANCE_VARS = [
    '--wallpaper-text-color',
    '--wallpaper-motto-text',
    '--wallpaper-time-color',
    '--wallpaper-greeting-color',
    '--wallpaper-input-bg',
    '--wallpaper-button-bg',
    '--wallpaper-button-hover-bg',
    '--wallpaper-menu-selected-bg',
    '--wallpaper-menu-selected-text',
    '--wallpaper-surface-border',
    '--wallpaper-protection-bg',
    '--wallpaper-search-control-color',
    '--wallpaper-engine-color',
    '--wallpaper-submit-color',
    '--wallpaper-engine-hover-color',
    '--wallpaper-submit-hover-color',
    '--wallpaper-search-focus-stroke',
    '--wallpaper-action-border',
    '--wallpaper-search-backdrop-brightness',
    '--wallpaper-suggest-bg',
    '--wallpaper-suggest-border',
    '--wallpaper-suggest-text',
    '--wallpaper-suggest-active-text',
    '--wallpaper-suggest-icon',
    '--wallpaper-suggest-hover-bg',
    '--wallpaper-suggest-control-hover-bg',
    '--input-shadow',
  ];

  function clearWallpaperImages(keepEl = null) {
    const stage = document.getElementById('newtab-stage');
    if (!stage) return;
    stage.querySelectorAll('.wallpaper-image').forEach((img) => {
      if (img !== keepEl) img.remove();
    });
  }

  function persistStartupAppearance(active) {
    if (!active?.id || settings.bgMode !== 'wallpaper' || !wallpaperAssets?.saveStartupAppearance) return;
    const key = wallpaperAssets.getStartupAppearanceKey?.({
      id: active.id,
      overlayStrength: settings.overlayStrength,
      readability: settings.wallpaperReadability,
      surfaceMode: settings.wallpaperSurfaceMode || 'light',
    });
    if (!key) return;
    const rootStyle = document.documentElement.style;
    const vars = {};
    for (const prop of STARTUP_APPEARANCE_VARS) {
      const val = rootStyle.getPropertyValue(prop).trim();
      if (val) vars[prop] = val;
    }
    wallpaperAssets.saveStartupAppearance(key, {
      surface: document.body.dataset.wallpaperSurface === 'dark' ? 'dark' : 'light',
      readable: settings.wallpaperReadability !== false,
      timeTone: document.body.dataset.wallpaperTimeTone === 'dark' ? 'dark' : 'light',
      searchTone: document.body.dataset.wallpaperSearchTone === 'dark' ? 'dark' : 'light',
      bgColor: computeAmbientColor(activeWallpaperImage, settings.overlayStrength),
      vars,
    });
  }

  function syncWallpaperSurfaceAnalysis(brightness, complexity, applyToken = wallpaperApplyToken, precomputedSurface = undefined) {
    if (!activeWallpaperData) return;
    const token = ++wallpaperSurfaceAnalysisToken;
    requestAnimationFrame(() => {
      const surfacePromise = precomputedSurface !== undefined
        ? Promise.resolve(precomputedSurface)
        : ['auto', 'light'].includes(settings.wallpaperSurfaceMode)
          ? analyzeWallpaperSurfaceRegion(activeWallpaperImage || activeWallpaperData)
          : Promise.resolve(null);
      surfacePromise.then((surfaceAnalysis) => {
        if (token !== wallpaperSurfaceAnalysisToken || applyToken !== wallpaperApplyToken) return;
        if (precomputedSurface === undefined && surfaceAnalysis && surfaceAnalysis.brightness >= 0) {
          applyWallpaperTextColor(brightness, complexity, surfaceAnalysis);
        }
        return Promise.all([
          syncWallpaperControlStyles(token, applyToken),
          syncWallpaperTimeStyle(token, applyToken),
        ]).then(() => {
          if (token !== wallpaperSurfaceAnalysisToken || applyToken !== wallpaperApplyToken) return;
          persistStartupAppearance(getActiveWallpaper());
        });
      });
    });
  }

  function applyShadowStrength() {
    const scale = settings.shadowStrength / 25;
    const root = document.documentElement;
    const hasWallpaper = document.body.classList.contains('has-wallpaper');
    const isDark = root.dataset.colorScheme === 'dark';

    if (hasWallpaper) {
      root.style.setProperty('--input-shadow',
        `0 2px 8px rgba(0,0,0,${(0.25 * scale).toFixed(3)}), 0 4px 20px rgba(0,0,0,${(0.15 * scale).toFixed(3)})`);
      root.style.setProperty('--shadow-sm', `0 2px 6px rgba(0,0,0,${(0.2 * scale).toFixed(3)})`);
      root.style.setProperty('--shadow-md', `0 4px 20px rgba(0,0,0,${(0.3 * scale).toFixed(3)})`);
      root.style.setProperty('--shadow-lg', `0 12px 40px rgba(0,0,0,${(0.4 * scale).toFixed(3)})`);
      root.style.setProperty('--input-shadow-focus',
        `0 2px 8px rgba(0,0,0,${(0.15 * scale).toFixed(3)}), 0 6px 24px color-mix(in srgb, var(--wallpaper-search-focus-stroke) ${(15 * scale).toFixed(1)}%, transparent)`);
      root.style.setProperty('--text-shadow-time',
        `0 0 16px rgba(255,255,255,${(0.25 * scale).toFixed(3)}), 0 2px 8px rgba(0,0,0,${(0.5 * scale).toFixed(3)})`);
      root.style.setProperty('--text-shadow-greeting', `0 1px 6px rgba(0,0,0,${(0.4 * scale).toFixed(3)})`);
    } else if (isDark) {
      root.style.setProperty('--input-shadow', scale === 0
        ? 'none'
        : `0 2px 8px rgba(0,0,0,${(0.25 * scale).toFixed(3)}), 0 4px 20px rgba(0,0,0,${(0.14 * scale).toFixed(3)})`);
      root.style.setProperty('--shadow-sm', scale === 0 ? 'none' : `0 2px 6px rgba(0,0,0,${(0.18 * scale).toFixed(3)})`);
      root.style.setProperty('--shadow-md', `0 4px 20px rgba(0,0,0,${(0.26 * scale).toFixed(3)})`);
      root.style.setProperty('--shadow-lg', `0 12px 40px rgba(0,0,0,${(0.34 * scale).toFixed(3)})`);
      root.style.setProperty('--input-shadow-focus',
        `0 0 0 1px color-mix(in srgb, var(--search-focus-stroke) ${(15 * scale).toFixed(1)}%, transparent)`);
      root.style.setProperty('--text-shadow-time', `0 2px 10px rgba(0,0,0,${(0.35 * scale).toFixed(3)})`);
      root.style.setProperty('--text-shadow-greeting', `0 1px 6px rgba(0,0,0,${(0.28 * scale).toFixed(3)})`);
    } else {
      root.style.setProperty('--input-shadow',
        `0 2px 6px rgba(8,36,68,${(0.06 * scale).toFixed(3)}), 0 6px 20px rgba(8,36,68,${(0.05 * scale).toFixed(3)})`);
      root.style.setProperty('--shadow-sm', `0 1px 3px rgba(8,36,68,${(0.05 * scale).toFixed(3)})`);
      root.style.setProperty('--shadow-md', `0 6px 20px rgba(8,36,68,${(0.09 * scale).toFixed(3)})`);
      root.style.setProperty('--shadow-lg', `0 16px 44px rgba(8,36,68,${(0.14 * scale).toFixed(3)})`);
      root.style.setProperty('--input-shadow-focus',
        `0 2px 6px rgba(8,36,68,${(0.08 * scale).toFixed(3)}), 0 8px 26px color-mix(in srgb, var(--search-focus-stroke) ${(14 * scale).toFixed(1)}%, transparent)`);
      root.style.setProperty('--text-shadow-time', `0 2px 10px rgba(8,36,68,${(0.14 * scale).toFixed(3)})`);
      root.style.setProperty('--text-shadow-greeting', `0 1px 4px rgba(8,36,68,${(0.1 * scale).toFixed(3)})`);
    }
  }

  function applyBackground() {
    const token = ++wallpaperApplyToken;
    const root = document.documentElement;
    const body = document.body;
    const active = getActiveWallpaper();

    wallpaperSurfaceAnalysisToken++;
    syncAttribution(active);

    if (active) {
      if (!body.classList.contains('has-wallpaper')) {
        if (root.dataset.startupWallpaperSurface === 'dark') body.dataset.wallpaperSurface = 'dark';
        if (root.dataset.startupWallpaperTimeTone) body.dataset.wallpaperTimeTone = root.dataset.startupWallpaperTimeTone;
        if (root.dataset.startupWallpaperSearchTone) body.dataset.wallpaperSearchTone = root.dataset.startupWallpaperSearchTone;
      }
      body.classList.add('has-wallpaper');
      body.classList.toggle('wallpaper-readable', settings.wallpaperReadability);
      root.style.setProperty('--overlay-strength', settings.overlayStrength / 100);

      const renderWallpaper = async (record) => {
        if (token !== wallpaperApplyToken) return;
        const source = record?.data ? record : active;
        const rawData = typeof source?.data === 'string' ? source.data.trim() : '';
        if (!wallpaperAssets.isSafeImageDataUrl(rawData)) {
          body.classList.remove('has-wallpaper', 'wallpaper-readable', 'wallpaper-image-ready');
          delete body.dataset.wallpaperSurface;
          delete body.dataset.wallpaperPanelTone;
          delete body.dataset.wallpaperTimeTone;
          delete body.dataset.wallpaperSearchTone;
          clearWallpaperImages();
          body.style.removeProperty('--wallpaper');
          activeWallpaperId = '';
          activeWallpaperData = '';
          activeWallpaperImage = null;
          activeWallpaperDominantColor = null;
          root.style.removeProperty('--overlay-strength');
          clearWallpaperAdaptiveVars();
          window.__theme.syncPalette(settings);
          window.__theme.finishStartupBackground();
          return;
        }

        const hasStartupPreview = wallpaperAssets.hasCurrentStartupPreview
          ? wallpaperAssets.hasCurrentStartupPreview(active.id)
          : Boolean(wallpaperAssets.getStartupPreview(active.id));
        const needsPreview = Boolean(record?.data && !hasStartupPreview);
        const sameWallpaper = Boolean(
          active.id
          && (activeWallpaperId === active.id || (!activeWallpaperId && root.style.getPropertyValue('--wallpaper-engine-color').trim())),
        );
        const stage = document.getElementById('newtab-stage');
        const imageEl = document.createElement('img');
        imageEl.className = 'wallpaper-image';
        imageEl.alt = '';
        imageEl.setAttribute('aria-hidden', 'true');
        imageEl.decoding = 'async';
        imageEl.src = rawData;
        if (stage) {
          stage.insertBefore(imageEl, stage.querySelector('.container') || null);
        }

        let decodedImage = null;
        try {
          await imageEl.decode();
          if (imageEl.naturalWidth > 0 && imageEl.naturalHeight > 0) {
            decodedImage = imageEl;
          }
        } catch (_) {}

        if (token !== wallpaperApplyToken) {
          imageEl.remove();
          return;
        }
        if (decodedImage) {
          imageEl.classList.add('is-ready');
          body.classList.add('wallpaper-image-ready');
        } else {
          imageEl.remove();
          body.classList.remove('wallpaper-image-ready');
        }
        body.style.setProperty('--wallpaper', `url("${rawData}")`);
        activeWallpaperId = active.id || '';
        activeWallpaperData = rawData;
        activeWallpaperImage = decodedImage;
        activeWallpaperDominantColor = computeDominantColor(decodedImage);
        requestAnimationFrame(() => {
          requestAnimationFrame(() => {
            if (token !== wallpaperApplyToken) return;
            clearWallpaperImages(decodedImage ? imageEl : null);
            window.__theme.finishStartupBackground();
          });
        });
        if (decodedImage && needsPreview) wallpaperAssets.saveStartupPreview(active.id, decodedImage, rawData);

        const brightness = active.brightness ?? source.brightness;
        const complexity = active.complexity ?? source.complexity;
        const detectSurface = () => (['auto', 'light'].includes(settings.wallpaperSurfaceMode)
          ? sampleSurfaceImage(decodedImage)
          : null);
        if (brightness == null || complexity == null) {
          analyzeWallpaperImage(decodedImage || rawData).then((analysis) => {
            if (token !== wallpaperApplyToken) return;
            if (analysis.brightness >= 0) {
              const surfaceAnalysis = detectSurface();
              applyWallpaperTextColor(analysis.brightness, analysis.complexity, surfaceAnalysis, { preserveSolved: sameWallpaper });
              syncWallpaperSurfaceAnalysis(analysis.brightness, analysis.complexity, token, surfaceAnalysis);
            }
            if (record) {
              wallpaperAssets.updateAnalysis(active.id, analysis.brightness, analysis.complexity)
                .then(({ state }) => onLibraryApplied(state)).catch(() => {});
            }
          });
        } else if (brightness >= 0) {
          const surfaceAnalysis = detectSurface();
          applyWallpaperTextColor(brightness, complexity, surfaceAnalysis, { preserveSolved: sameWallpaper });
          syncWallpaperSurfaceAnalysis(brightness, complexity, token, surfaceAnalysis);
        }
      };

      if (wallpaperAssets) {
        wallpaperAssets.get(active.id).then(renderWallpaper, () => {
          if (active.data) return renderWallpaper(null);
        });
      } else {
        renderWallpaper(null);
      }
    } else {
      body.classList.remove('has-wallpaper', 'wallpaper-readable', 'wallpaper-image-ready');
      delete body.dataset.wallpaperSurface;
      delete body.dataset.wallpaperPanelTone;
      delete body.dataset.wallpaperTimeTone;
      delete body.dataset.wallpaperSearchTone;
      clearWallpaperImages();
      body.style.removeProperty('--wallpaper');
      activeWallpaperId = '';
      activeWallpaperData = '';
      activeWallpaperImage = null;
      activeWallpaperDominantColor = null;
      root.style.removeProperty('--overlay-strength');
      clearWallpaperAdaptiveVars();
      window.__theme.syncPalette(settings);
      window.__theme.finishStartupBackground();
    }

    applyShadowStrength();
  }

  function updateWallpaperPresentation() {
    const root = document.documentElement;
    const body = document.body;
    const active = getActiveWallpaper();
    syncAttribution(active);
    if (settings.bgMode !== 'wallpaper' || !active || !body.classList.contains('has-wallpaper')) {
      applyBackground();
      return;
    }

    body.classList.toggle('wallpaper-readable', settings.wallpaperReadability);
    root.style.setProperty('--overlay-strength', settings.overlayStrength / 100);
    if (active.brightness == null || active.complexity == null) {
      applyBackground();
      return;
    }
    const surfaceAnalysis = ['auto', 'light'].includes(settings.wallpaperSurfaceMode) && activeWallpaperImage
      ? sampleSurfaceImage(activeWallpaperImage)
      : null;
    applyWallpaperTextColor(active.brightness, active.complexity, surfaceAnalysis, { preserveSolved: true });
    syncWallpaperSurfaceAnalysis(active.brightness, active.complexity, wallpaperApplyToken, surfaceAnalysis);
    applyShadowStrength();
  }

  const schemeObserver = new MutationObserver(() => {
    window.__theme?.syncPalette(settings);
    if (settings.bgMode !== 'wallpaper') applyBackground();
    if (isPanelVisible()) onLibraryApplied(null, true);
  });
  schemeObserver.observe(document.documentElement, { attributes: true, attributeFilter: ['data-color-scheme'] });

  const engineIconObserver = new MutationObserver(() => {
    const active = getActiveWallpaper();
    if (settings.bgMode === 'wallpaper' && active && activeWallpaperData) {
      syncWallpaperSurfaceAnalysis(active.brightness ?? 0, active.complexity ?? 0);
    }
  });
  const engineToggle = document.getElementById('engine-toggle');
  function observeEngineIcon() {
    if (engineToggle) engineIconObserver.observe(engineToggle, { childList: true, subtree: true });
  }
  observeEngineIcon();

  window.addEventListener('resize', () => {
    clearTimeout(resizeSyncTimer);
    resizeSyncTimer = setTimeout(() => {
      if (settings.bgMode === 'wallpaper') {
        updateWallpaperPresentation();
      }
    }, 150);
  });

  function clearTimersAndObservers() {
    clearTimeout(wallpaperRotationTimer);
    wallpaperRotationTimer = null;
    clearTimeout(resizeSyncTimer);
    resizeSyncTimer = null;
    engineIconObserver.disconnect();
  }

  return {
    applyBackground,
    updateWallpaperPresentation,
    syncAttribution,
    applyShadowStrength,
    hasEnoughWallpapersForRotation,
    rotateWallpaperIfDue,
    scheduleWallpaperRotation,
    observeEngineIcon,
    clearTimersAndObservers,
    hasActiveWallpaperData() {
      return Boolean(activeWallpaperData);
    },
  };
}
