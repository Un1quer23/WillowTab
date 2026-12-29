(() => {
  const ANALYSIS_CACHE_LIMIT = 32;
  const SOLVER_VERSION = 'paired-wcag-tight-v15';
  const CONTROL_DARK_ENDPOINT = '#132336';
  const CONTROL_LIGHT_ENDPOINT = '#f4f8fc';
  const analysisCache = new Map();

  function colorApi() {
    if (typeof window !== 'undefined' && window.__willowColor) return window.__willowColor;
    if (typeof require === 'function') return require('./color.js');
    return null;
  }

  function clamp(value, minimum = 0, maximum = 1) {
    return Math.min(maximum, Math.max(minimum, value));
  }

  function normalizeColor(value, fallback = { r: 0, g: 0, b: 0, a: 0 }) {
    if (!value) return { ...fallback };
    if (typeof value === 'object') {
      return {
        r: clamp(Number(value.r) || 0, 0, 255),
        g: clamp(Number(value.g) || 0, 0, 255),
        b: clamp(Number(value.b) || 0, 0, 255),
        a: clamp(value.a == null ? 1 : Number(value.a)),
      };
    }
    const text = String(value).trim();
    const hex = /^#([0-9a-f]{6})$/i.exec(text);
    if (hex) {
      return {
        r: parseInt(hex[1].slice(0, 2), 16),
        g: parseInt(hex[1].slice(2, 4), 16),
        b: parseInt(hex[1].slice(4, 6), 16),
        a: 1,
      };
    }
    const rgba = /^rgba?\(\s*([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)(?:\s*[,/]\s*([\d.]+%?))?\s*\)$/i.exec(text);
    if (!rgba) return { ...fallback };
    const rawAlpha = rgba[4] == null ? 1 : parseFloat(rgba[4]);
    return {
      r: clamp(parseFloat(rgba[1]), 0, 255),
      g: clamp(parseFloat(rgba[2]), 0, 255),
      b: clamp(parseFloat(rgba[3]), 0, 255),
      a: clamp(rgba[4]?.endsWith('%') ? rawAlpha / 100 : rawAlpha),
    };
  }

  function composite(base, overlay) {
    const alpha = clamp(overlay.a == null ? 1 : overlay.a);
    return {
      r: base.r * (1 - alpha) + overlay.r * alpha,
      g: base.g * (1 - alpha) + overlay.g * alpha,
      b: base.b * (1 - alpha) + overlay.b * alpha,
    };
  }

  function loadImage(source) {
    return new Promise((resolve, reject) => {
      const image = new Image();
      image.onload = () => resolve(image);
      image.onerror = () => reject(new Error('Unable to load wallpaper image.'));
      image.src = source;
    });
  }

  let supportsFilterCache = null;

  function canvasSupportsFilter() {
    if (supportsFilterCache !== null) return supportsFilterCache;
    const canvas = document.createElement('canvas');
    const context = canvas.getContext('2d');
    if (!context || !('filter' in context)) {
      supportsFilterCache = false;
      return false;
    }
    context.filter = 'blur(1px)';
    supportsFilterCache = context.filter === 'blur(1px)';
    return supportsFilterCache;
  }

  function boxBlurAxis(source, width, height, radius, horizontal) {
    const output = new Uint8ClampedArray(source.length);
    const span = radius * 2 + 1;
    const outer = horizontal ? height : width;
    const inner = horizontal ? width : height;
    for (let line = 0; line < outer; line += 1) {
      const sums = [0, 0, 0, 0];
      const pixelIndex = (position) => {
        const bounded = Math.max(0, Math.min(inner - 1, position));
        const x = horizontal ? bounded : line;
        const y = horizontal ? line : bounded;
        return (y * width + x) * 4;
      };
      for (let offset = -radius; offset <= radius; offset += 1) {
        const index = pixelIndex(offset);
        for (let channel = 0; channel < 4; channel += 1) sums[channel] += source[index + channel];
      }
      for (let position = 0; position < inner; position += 1) {
        const index = pixelIndex(position);
        for (let channel = 0; channel < 4; channel += 1) output[index + channel] = Math.round(sums[channel] / span);
        const removeIndex = pixelIndex(position - radius);
        const addIndex = pixelIndex(position + radius + 1);
        for (let channel = 0; channel < 4; channel += 1) {
          sums[channel] += source[addIndex + channel] - source[removeIndex + channel];
        }
      }
    }
    return output;
  }

  function threePassBoxBlur(imageData, radius) {
    const { width, height } = imageData;
    const passRadius = Math.max(1, Math.round(radius * 0.58));
    let pixels = new Uint8ClampedArray(imageData.data);
    for (let pass = 0; pass < 3; pass += 1) {
      pixels = boxBlurAxis(pixels, width, height, passRadius, true);
      pixels = boxBlurAxis(pixels, width, height, passRadius, false);
    }
    return new ImageData(pixels, width, height);
  }

  function applyBackdropLayers(imageData, region, context) {
    const pixels = imageData.data;
    const background = normalizeColor(context.backgroundColor, { r: 26, g: 26, b: 26, a: 1 });
    const dpr = context.viewport.dpr;
    const overlay = clamp(context.overlayAlpha || 0);
    const protection = normalizeColor(context.protectionColor);
    const protectionAlpha = context.readability ? clamp(context.protectionAlpha || protection.a || 0) : 0;
    const vignetteAlpha = context.readability
      ? clamp(context.bottomVignetteAlpha == null ? 0.08 : Number(context.bottomVignetteAlpha))
      : 0;
    const viewportWidth = context.viewport.width;
    const viewportHeight = context.viewport.height;
    const originX = viewportWidth * 0.5;
    const originY = viewportHeight * 0.42;
    const radialStop = Math.max(
      Math.hypot(originX, originY),
      Math.hypot(viewportWidth - originX, viewportHeight - originY),
    ) * 0.58;
    for (let y = 0; y < imageData.height; y += 1) {
      for (let x = 0; x < imageData.width; x += 1) {
        const index = (y * imageData.width + x) * 4;
        let color = composite(background, {
          r: pixels[index],
          g: pixels[index + 1],
          b: pixels[index + 2],
          a: pixels[index + 3] / 255,
        });
        color = composite(color, { r: 0, g: 0, b: 0, a: overlay });
        if (context.readability && (vignetteAlpha > 0 || protectionAlpha > 0)) {
          const cssX = region.left + (x + 0.5) / dpr;
          const cssY = region.top + (y + 0.5) / dpr;
          if (context.searchLayers) {
            // Mirror the two ellipses and three-stop vignette on .newtab-stage::after.
            const u = cssX / viewportWidth;
            const v = cssY / viewportHeight;
            const edge = Math.hypot((u - 0.5) / 1.22, (v - 0.5) / 1.12);
            const vertical = 0.04 * clamp(1 - v / 0.24) + 0.12 * clamp((v - 0.74) / 0.26);
            const fade = (1 - vertical * context.readabilityScale)
              * (1 - 0.14 * context.readabilityScale * clamp((edge - 0.58) / 0.42));
            const distance = Math.hypot((u - 0.5) / 0.68, (v - 0.42) / 0.54);
            color = composite({ r: color.r * fade, g: color.g * fade, b: color.b * fade },
              { ...protection, a: protectionAlpha * clamp(1 - distance / 0.66) });
          } else if (vignetteAlpha > 0) {
            const bottomAlpha = vignetteAlpha * clamp(cssY / viewportHeight);
            color = composite(color, { r: 0, g: 0, b: 0, a: bottomAlpha });
          }
          if (!context.searchLayers && protectionAlpha > 0) {
            const distance = Math.hypot(cssX - originX, cssY - originY);
            const localAlpha = protectionAlpha * clamp(1 - distance / radialStop);
            color = composite(color, { ...protection, a: localAlpha });
          }
        }
        pixels[index] = Math.round(color.r);
        pixels[index + 1] = Math.round(color.g);
        pixels[index + 2] = Math.round(color.b);
        pixels[index + 3] = 255;
      }
    }
  }

  function blurCanvas(source, radius) {
    const output = document.createElement('canvas');
    output.width = source.width;
    output.height = source.height;
    const context = output.getContext('2d', { willReadFrequently: true });
    if (canvasSupportsFilter()) {
      context.filter = `blur(${radius}px)`;
      context.drawImage(source, 0, 0);
      context.filter = 'none';
      return { canvas: output, fallback: false };
    }
    const sourceContext = source.getContext('2d', { willReadFrequently: true });
    context.putImageData(threePassBoxBlur(
      sourceContext.getImageData(0, 0, source.width, source.height),
      radius,
    ), 0, 0);
    return { canvas: output, fallback: true };
  }

  function svgMask(svg, visualRect, svgRect, width, height, dpr) {
    return new Promise((resolve) => {
      if (!svg) {
        resolve(null);
        return;
      }
      const clone = svg.cloneNode(true);
      clone.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
      clone.setAttribute('x', String(svgRect.left - visualRect.left));
      clone.setAttribute('y', String(svgRect.top - visualRect.top));
      clone.setAttribute('width', String(svgRect.width));
      clone.setAttribute('height', String(svgRect.height));
      clone.setAttribute('color', '#000');
      clone.style.color = '#000';
      const wrapper = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${visualRect.width} ${visualRect.height}">${clone.outerHTML}</svg>`;
      const image = new Image();
      image.onload = () => {
        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        const context = canvas.getContext('2d', { willReadFrequently: true });
        context.drawImage(image, 0, 0, width, height);
        resolve(context.getImageData(0, 0, width, height).data);
      };
      image.onerror = () => resolve(null);
      image.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(wrapper)}`;
    });
  }

  function surfaceLimits(imageData, mask, surfaceOverlays, lowChannelAdjustment = 0, tail = 0.1) {
    // Order only the buckets containing the three required percentiles. Keep exact
    // luminance and insertion order within each bucket, including equal values.
    const buckets = new Array(256);
    let count = 0;
    const api = colorApi();
    for (let index = 0; index < imageData.data.length; index += 4) {
      if (mask && mask[index + 3] < 8) continue;
      let color = {
        r: imageData.data[index],
        g: imageData.data[index + 1],
        b: imageData.data[index + 2],
      };
      surfaceOverlays.forEach((surfaceOverlay) => {
        color = composite(color, surfaceOverlay);
      });
      const luminance = api.relativeLuminance(color);
      const bucket = Math.min(255, Math.floor(luminance * 256));
      (buckets[bucket] ??= []).push({ color, luminance });
      count++;
    }
    const fallback = { color: { r: 127, g: 127, b: 127 }, luminance: 0.212 };
    const last = count - 1;
    const targets = [
      count >= 16 ? Math.floor(last * tail) : 0,
      Math.floor(last * 0.5),
      count >= 16 ? Math.ceil(last * (1 - tail)) : last,
    ];
    const limits = [];
    let offset = 0;
    for (const bucket of buckets) {
      if (!bucket) continue;
      const end = offset + bucket.length;
      if (targets[limits.length] < end) {
        bucket.sort((a, b) => a.luminance - b.luminance);
        while (targets[limits.length] < end) limits.push(bucket[targets[limits.length] - offset]);
        if (limits.length === targets.length) break;
      }
      offset = end;
    }
    const [lowLimit = fallback, medianLimit = fallback, highLimit = fallback] = limits;
    const adjustedLow = lowChannelAdjustment
      ? {
        r: clamp(lowLimit.color.r - lowChannelAdjustment, 0, 255),
        g: clamp(lowLimit.color.g - lowChannelAdjustment, 0, 255),
        b: clamp(lowLimit.color.b - lowChannelAdjustment, 0, 255),
      }
      : lowLimit.color;
    return {
      surfaces: [adjustedLow, highLimit.color],
      minLuminance: colorApi().relativeLuminance(adjustedLow),
      maxLuminance: highLimit.luminance,
      medianLuminance: medianLimit.luminance,
      coveredPixels: count,
      rawMinLuminance: lowLimit.luminance,
    };
  }

  function getStageRect(element) {
    if (!element?.getBoundingClientRect) return null;
    const rect = element.getBoundingClientRect();
    const stage = element.closest?.('#newtab-stage');
    if (!stage) return rect;
    const stageRect = stage.getBoundingClientRect();
    const baseWidth = stage.offsetWidth || stageRect.width;
    const baseHeight = stage.offsetHeight || stageRect.height;
    if (!stageRect.width || !stageRect.height || !baseWidth || !baseHeight) return rect;
    const scaleX = baseWidth / stageRect.width;
    const scaleY = baseHeight / stageRect.height;
    if (
      Math.abs(scaleX - 1) <= 1e-4
      && Math.abs(scaleY - 1) <= 1e-4
      && Math.abs(stageRect.left) <= 0.5
      && Math.abs(stageRect.top) <= 0.5
    ) {
      return rect;
    }
    const left = (rect.left - stageRect.left) * scaleX;
    const top = (rect.top - stageRect.top) * scaleY;
    const width = rect.width * scaleX;
    const height = rect.height * scaleY;
    return {
      x: left,
      y: top,
      left,
      top,
      right: left + width,
      bottom: top + height,
      width,
      height,
    };
  }

  // Include the filter halo while drawing, but never include it in the statistics.
  function sampleBackdrop(image, rect, context, includeTextPeak = false) {
    const { viewport } = context;
    const { dpr } = viewport;
    const scale = Math.max(viewport.width / image.naturalWidth, viewport.height / image.naturalHeight);
    const drawnWidth = image.naturalWidth * scale;
    const drawnHeight = image.naturalHeight * scale;
    const offsetX = (viewport.width - drawnWidth) / 2;
    const offsetY = (viewport.height - drawnHeight) / 2;
    const halo = Math.max(48, (context.blurRadius || 16) * 3);
    const expanded = {
      left: rect.left - halo,
      top: rect.top - halo,
      width: rect.width + halo * 2,
      height: rect.height + halo * 2,
    };
    const source = document.createElement('canvas');
    source.width = Math.max(1, Math.ceil(expanded.width * dpr));
    source.height = Math.max(1, Math.ceil(expanded.height * dpr));
    const sourceContext = source.getContext('2d', { willReadFrequently: true });
    sourceContext.drawImage(
      image,
      (offsetX - expanded.left) * dpr,
      (offsetY - expanded.top) * dpr,
      drawnWidth * dpr,
      drawnHeight * dpr,
    );
    const layered = sourceContext.getImageData(0, 0, source.width, source.height);
    applyBackdropLayers(layered, expanded, context);
    sourceContext.putImageData(layered, 0, 0);
    const width = Math.max(1, Math.round(rect.width * dpr));
    const height = Math.max(1, Math.round(rect.height * dpr));
    const edge = Math.round(halo * dpr);
    function crop(radius) {
      const { canvas, fallback } = blurCanvas(source, radius * dpr);
      const pixels = canvas.getContext('2d').getImageData(edge, edge, width, height);
      return { pixels, fallback };
    }
    const result = crop(context.blurRadius || 16);
    // Canvas blur attenuates small highlights/shadows more than Chromium's compositor.
    if (includeTextPeak) {
      const peakRadius = typeof includeTextPeak === 'number' ? includeTextPeak : 12;
      result.textPixels = crop(peakRadius).pixels;
    }
    return result;
  }

  function sampleMenuBackdrop(context, rect, isDarkMenu, cache) {
    const key = JSON.stringify([
      rect, context.viewport, context.blurRadius, context.backgroundColor, context.overlayAlpha,
      context.readabilityScale, context.protectionColor, context.saturation, isDarkMenu,
    ]);
    if (cache.key === key && cache.image === context.image) return cache.sample;

    const { pixels, textPixels } = sampleBackdrop(context.image, rect, context, true);
    const { width, height, data } = pixels;
    const histogram = new Uint32Array(256);
    for (let i = 0; i < data.length; i += 4) {
      histogram[Math.round(0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2])]++;
    }
    let rank = Math.ceil(width * height * (isDarkMenu ? 0.92 : 0.08));
    let bin = 0;
    while (rank > histogram[bin]) rank -= histogram[bin++];
    cache.key = key;
    cache.image = context.image;
    cache.sample = { percentile: bin / 255, textPixels };
    return cache.sample;
  }

  function analyzeMenuSurface(context, menu, isDarkMenu, cache = {}) {
    if (!context.image?.naturalWidth || !menu.clientWidth || !menu.clientHeight) return null;
    // Use final layout coordinates even while the opening transform is animating.
    const parent = getStageRect(menu.offsetParent);
    const rect = {
      left: parent.left + menu.offsetLeft + menu.clientLeft,
      top: parent.top + menu.offsetTop + menu.clientTop,
      width: menu.clientWidth,
      height: menu.clientHeight,
    };
    const bounds = menu.getBoundingClientRect();
    const sx = menu.offsetWidth / bounds.width;
    const sy = menu.offsetHeight / bounds.height;
    const regions = [];
    function include(box) {
      regions.push({
        left: (box.left - bounds.left) * sx - menu.clientLeft,
        top: (box.top - bounds.top) * sy - menu.clientTop,
        right: (box.right - bounds.left) * sx - menu.clientLeft,
        bottom: (box.bottom - bounds.top) * sy - menu.clientTop,
      });
    }
    for (const el of menu.querySelectorAll('.engine-dropdown-name, .engine-dropdown-icon, .engine-dropdown-kbd')) {
      include(el.getBoundingClientRect());
      if (el.classList.contains('engine-dropdown-name')) {
        const range = document.createRange();
        range.selectNodeContents(el);
        include(range.getBoundingClientRect());
      }
    }
    const active = menu.querySelector('.engine-dropdown-item.active');
    if (active) {
      const box = active.getBoundingClientRect();
      const right = box.right - parseFloat(getComputedStyle(active).paddingRight) / sx;
      const y = (box.top + box.bottom) / 2;
      include({ left: right - 6 / sx, right, top: y - 3 / sy, bottom: y + 3 / sy });
    }

    const { percentile, textPixels } = sampleMenuBackdrop(context, rect, isDarkMenu, cache);
    const { width, height } = textPixels;
    const api = colorApi();
    let textExtreme = null;
    let extreme = isDarkMenu ? -Infinity : Infinity;
    const text = textPixels.data;
    for (const region of regions) {
      const endX = Math.min(width, Math.ceil(region.right));
      const endY = Math.min(height, Math.ceil(region.bottom));
      for (let y = Math.max(0, Math.floor(region.top)); y < endY; y++) {
        for (let x = Math.max(0, Math.floor(region.left)); x < endX; x++) {
          const i = (y * width + x) * 4;
          const rgb = { r: text[i], g: text[i + 1], b: text[i + 2] };
          const value = api.relativeLuminance(api.filterWallpaperGlass(rgb, 1, context.saturation));
          if (isDarkMenu ? value > extreme : value < extreme) {
            extreme = value;
            textExtreme = rgb;
          }
        }
      }
    }
    return textExtreme ? { percentile, textExtreme, saturation: context.saturation } : null;
  }

  function filterGlassPixels(pixels, brightness, saturation) {
    const { data } = pixels;
    const api = colorApi();
    for (let i = 0; i < data.length; i += 4) {
      const rgb = api.filterWallpaperGlass({ r: data[i], g: data[i + 1], b: data[i + 2] }, brightness, saturation);
      data[i] = rgb.r;
      data[i + 1] = rgb.g;
      data[i + 2] = rgb.b;
    }
  }

  function analyzeClearSurface(context, rect, darkInk) {
    // The badge is sampled at full strength. Only the final alpha scales with the slider.
    const { r, g, b } = context.protectionColor;
    const key = JSON.stringify([
      'clear', context.wallpaperId, context.viewport, context.overlayAlpha, context.backgroundColor, context.blurRadius,
      context.searchGlassStyle, context.settingsPreviewOpen, rect.left, rect.top, rect.width, rect.height,
      r, g, b, context.protectionAlpha, context.inputColor, context.backdropBrightness, context.saturation, darkInk,
    ]);
    if (analysisCache.has(key)) return analysisCache.get(key);
    const { pixels, textPixels } = sampleBackdrop(context.image, rect, { ...context, readabilityScale: 1 }, 8);
    const surface = worstRegionSurface([pixels, textPixels], darkInk, context);
    analysisCache.set(key, surface);
    if (analysisCache.size > ANALYSIS_CACHE_LIMIT) analysisCache.delete(analysisCache.keys().next().value);
    return surface;
  }

  // Keep narrow highlights that a canvas blur can attenuate more than the CSS filter.
  // Only extrema are needed here. Avoid sorting every pixel on each slider update.
  function worstRegionSurface(samples, darkInk, glass = null) {
    const api = colorApi();
    let worst = null;
    let limit = darkInk ? Infinity : -Infinity;
    for (const { data } of samples) {
      for (let i = 0; i < data.length; i += 4) {
        let pixel = { r: data[i], g: data[i + 1], b: data[i + 2] };
        if (glass) {
          const filtered = api.filterWallpaperGlass(pixel, glass.backdropBrightness, glass.saturation);
          pixel = composite(filtered, glass.inputColor);
        }
        const lum = api.relativeLuminance(pixel);
        if (darkInk ? lum < limit : lum > limit) {
          limit = lum;
          worst = pixel;
        }
      }
    }
    return worst;
  }

  function analyzeRegionSurface(context, rect, darkInk) {
    if (!context?.image?.naturalWidth || !rect || !rect.width || !rect.height) return null;
    const { r, g, b } = context.protectionColor || { r: 0, g: 0, b: 0 };
    const key = JSON.stringify([
      'region', context.wallpaperId, context.viewport, context.overlayAlpha, context.backgroundColor, context.blurRadius,
      context.settingsPreviewOpen, Math.round(rect.left), Math.round(rect.top), Math.round(rect.width), Math.round(rect.height),
      r, g, b, context.protectionAlpha, context.readability, context.searchLayers, context.bottomVignetteAlpha, context.readabilityScale, darkInk,
    ]);
    if (analysisCache.has(key)) return analysisCache.get(key);
    const { pixels, textPixels } = sampleBackdrop(context.image, rect, context, true);
    const result = { worstSurface: worstRegionSurface([pixels, textPixels], darkInk) };
    analysisCache.set(key, result);
    if (analysisCache.size > ANALYSIS_CACHE_LIMIT) analysisCache.delete(analysisCache.keys().next().value);
    return result;
  }

  function cacheKey(context) {
    const controls = Object.entries(context.controls || {}).map(([name, control]) => {
      const visualRect = getStageRect(control.visual);
      return [name, visualRect.left, visualRect.top, visualRect.width, visualRect.height, control.svg?.outerHTML || ''];
    });
    return JSON.stringify([
      'controls',
      context.wallpaperId || context.wallpaperUrl,
      context.viewport,
      context.backgroundColor,
      context.overlayAlpha,
      context.readability,
      context.protectionColor,
      context.protectionAlpha,
      context.bottomVignetteAlpha ?? (context.readability ? 0.08 : 0),
      context.inputColor,
      context.hoverColor,
      context.blurRadius,
      context.backdropBrightness ?? 1,
      context.saturation,
      context.targetContrast,
      context.solverVersion || SOLVER_VERSION,
      controls,
    ]);
  }

  async function analyzeControlSurface(context) {
    if (typeof document === 'undefined' || (!context?.wallpaperUrl && !context?.image)) return null;
    const key = cacheKey(context);
    if (analysisCache.has(key)) return analysisCache.get(key);
    const image = context.image?.complete && context.image.naturalWidth > 0 && context.image.naturalHeight > 0
      ? context.image
      : await loadImage(context.wallpaperUrl);
    if (!image || !image.naturalWidth || !image.naturalHeight) return null;
    const dpr = clamp(context.viewport?.dpr || window.devicePixelRatio || 1, 1, 4);
    const viewport = {
      width: context.viewport?.width || window.innerWidth,
      height: context.viewport?.height || window.innerHeight,
      dpr,
    };
    const normalizedContext = { ...context, viewport };
    const halo = Math.max(48, (context.blurRadius || 16) * 3);
    const results = {};
    let usedBlurFallback = false;

    for (const [name, control] of Object.entries(context.controls || {})) {
      const visualRect = getStageRect(control.visual);
      const svgRect = getStageRect(control.svg);
      if (!svgRect || !visualRect.width || !visualRect.height) continue;
      const { pixels, fallback } = sampleBackdrop(image, visualRect, normalizedContext);
      usedBlurFallback ||= fallback;
      const { width, height } = pixels;
      const backdropBrightness = Number.isFinite(context.backdropBrightness) ? context.backdropBrightness : 1;
      // Other themes keep their existing brightness-only paired icon analysis.
      if (backdropBrightness !== 1 || context.saturation != null) {
        filterGlassPixels(pixels, backdropBrightness, context.saturation ?? 1);
      }
      const mask = await svgMask(control.svg, visualRect, svgRect, width, height, dpr);
      results[name] = {
        normal: surfaceLimits(
          pixels,
          mask,
          [normalizeColor(context.inputColor)],
          1,
        ),
        hover: surfaceLimits(
          pixels,
          mask,
          [normalizeColor(context.inputColor), normalizeColor(context.hoverColor)],
          1,
        ),
        diagnostics: {
          visualRect: { x: visualRect.x, y: visualRect.y, width: visualRect.width, height: visualRect.height },
          svgRect: { x: svgRect.x, y: svgRect.y, width: svgRect.width, height: svgRect.height },
        },
      };
    }
    const analysis = {
      controls: results,
      diagnostics: {
        cacheKey: key,
        dpr,
        halo,
        usedBlurFallback,
        hoverLowChannelAdjustment: 1,
      },
    };
    api.lastAnalysis = analysis;
    analysisCache.set(key, analysis);
    if (analysisCache.size > ANALYSIS_CACHE_LIMIT) analysisCache.delete(analysisCache.keys().next().value);
    return analysis;
  }

  function textCacheKey(context, rect) {
    return JSON.stringify([
      'text', context.searchLayers, context.readabilityScale,
      context.wallpaperId || context.wallpaperUrl,
      context.viewport,
      context.backgroundColor,
      context.overlayAlpha,
      context.readability,
      context.protectionColor,
      context.protectionAlpha,
      context.bottomVignetteAlpha ?? (context.readability ? 0.08 : 0),
      context.solverVersion || SOLVER_VERSION,
      [rect.left, rect.top, rect.width, rect.height],
    ]);
  }

  async function analyzeTextSurface(context) {
    if (typeof document === 'undefined' || (!context?.wallpaperUrl && !context?.image) || !context?.element) return null;
    const rect = getStageRect(context.element);
    if (!rect || !rect.width || !rect.height) return null;
    const dpr = clamp(context.viewport?.dpr || window.devicePixelRatio || 1, 1, 4);
    const viewport = {
      width: context.viewport?.width || window.innerWidth,
      height: context.viewport?.height || window.innerHeight,
      dpr,
    };
    const normalizedContext = { ...context, viewport };
    const key = textCacheKey(normalizedContext, rect);
    if (analysisCache.has(key)) return analysisCache.get(key);

    const image = context.image?.complete && context.image.naturalWidth > 0 && context.image.naturalHeight > 0
      ? context.image
      : await loadImage(context.wallpaperUrl);
    if (!image || !image.naturalWidth || !image.naturalHeight) return null;
    const scale = Math.max(viewport.width / image.naturalWidth, viewport.height / image.naturalHeight);
    const drawnWidth = image.naturalWidth * scale;
    const drawnHeight = image.naturalHeight * scale;
    const offsetX = (viewport.width - drawnWidth) / 2;
    const offsetY = (viewport.height - drawnHeight) / 2;
    const width = Math.max(1, Math.ceil(rect.width * dpr));
    const height = Math.max(1, Math.ceil(rect.height * dpr));
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const canvasContext = canvas.getContext('2d', { willReadFrequently: true });
    canvasContext.drawImage(
      image,
      (offsetX - rect.left) * dpr,
      (offsetY - rect.top) * dpr,
      drawnWidth * dpr,
      drawnHeight * dpr,
    );
    const pixels = canvasContext.getImageData(0, 0, width, height);
    applyBackdropLayers(pixels, rect, normalizedContext);
    // A narrow highlight may cross just one digit.
    const limits = surfaceLimits(pixels, null, [], 0, 0.02);
    const analysis = {
      ...limits,
      diagnostics: {
        cacheKey: key,
        dpr,
        rect: { x: rect.x, y: rect.y, width: rect.width, height: rect.height },
      },
    };
    api.lastTextAnalysis = analysis;
    analysisCache.set(key, analysis);
    if (analysisCache.size > ANALYSIS_CACHE_LIMIT) analysisCache.delete(analysisCache.keys().next().value);
    return analysis;
  }

  function minimumContrast(candidate, surfaces) {
    return colorApi().minimumContrast(candidate, surfaces);
  }

  function solveState(state, desiredColor, target, preferredPolarity = null) {
    const api = colorApi();
    const desired = api.parseHex(desiredColor) || api.parseHex('#1b5d99');
    const darkEndpoint = api.parseHex(CONTROL_DARK_ENDPOINT);
    const lightEndpoint = api.parseHex(CONTROL_LIGHT_ENDPOINT);
    const surfaces = state.surfaces;
    let endpoint;
    if (preferredPolarity === 'light') {
      endpoint = lightEndpoint;
    } else if (preferredPolarity === 'dark') {
      endpoint = darkEndpoint;
    } else {
      const darkRatio = minimumContrast(darkEndpoint, surfaces);
      const lightRatio = minimumContrast(lightEndpoint, surfaces);
      if (
        Number.isFinite(state.medianLuminance)
        && darkRatio < target
        && lightRatio < target
      ) {
        endpoint = state.medianLuminance < 0.42 ? lightEndpoint : darkEndpoint;
      } else {
        endpoint = darkRatio >= lightRatio ? darkEndpoint : lightEndpoint;
      }
    }
    const readable = api.readableColor(surfaces, desired, endpoint, target);
    const endpointHex = api.toHex(endpoint);
    const endpointRatio = minimumContrast(endpoint, surfaces);
    let resolved = readable.ratio >= target
      ? { color: readable.hex, ratio: readable.ratio }
      : { color: endpointHex, ratio: endpointRatio };
    if (preferredPolarity && controlPolarity(resolved.color) !== preferredPolarity) {
      resolved = { color: endpointHex, ratio: endpointRatio };
    }
    const meetsTarget = resolved.ratio >= target;
    return {
      color: resolved.color,
      scrim: 'rgba(0, 0, 0, 0.0000)',
      scrimAlpha: 0,
      minimumContrast: resolved.ratio,
      target,
      meetsTarget,
      bestEffort: !meetsTarget,
      surfaces,
    };
  }

  function controlResult(color, surfaces, target) {
    const api = colorApi();
    const minimum = minimumContrast(api.parseHex(color), surfaces);
    const meetsTarget = minimum >= target;
    return {
      color,
      scrim: 'rgba(0, 0, 0, 0.0000)',
      scrimAlpha: 0,
      minimumContrast: minimum,
      target,
      meetsTarget,
      bestEffort: !meetsTarget,
      surfaces,
    };
  }

  function oklchDistance(first, second) {
    const api = colorApi();
    const fallback = api.parseHex('#1b5d99');
    const resolve = (value) => (typeof value === 'string' ? api.parseHex(value) : value) || fallback;
    const a = api.rgbToOklch(resolve(first));
    const b = api.rgbToOklch(resolve(second));
    const hueDelta = Math.min(Math.abs(a.h - b.h), 360 - Math.abs(a.h - b.h)) / 180;
    return Math.sqrt(
      (a.l - b.l) ** 2
      + (a.c - b.c) ** 2
      + (hueDelta * Math.min(a.c, b.c)) ** 2,
    );
  }

  function controlPolarity(color) {
    return oklchDistance(color, CONTROL_LIGHT_ENDPOINT)
      <= oklchDistance(color, CONTROL_DARK_ENDPOINT) ? 'light' : 'dark';
  }

  function evaluatePairedCandidate(candidate, engineState, submitState, desiredColor, target) {
    const engine = controlResult(candidate.color, engineState.surfaces, target);
    const submit = controlResult(candidate.color, submitState.surfaces, target);
    return {
      ...candidate,
      engine,
      submit,
      sharedMinimumContrast: Math.min(engine.minimumContrast, submit.minimumContrast),
      ratioDifference: Math.abs(engine.minimumContrast - submit.minimumContrast),
      meetsTarget: engine.meetsTarget && submit.meetsTarget,
      desiredDistance: oklchDistance(candidate.color, desiredColor),
      polarity: controlPolarity(candidate.color),
    };
  }

  function solvePairedState(engineState, submitState, desiredColor, target, preferredPolarity = null) {
    const engineCandidate = solveState(engineState, desiredColor, target, preferredPolarity);
    const submitCandidate = solveState(submitState, desiredColor, target, preferredPolarity);
    const candidates = engineCandidate.color === submitCandidate.color
      ? [{ source: 'identical', color: engineCandidate.color }]
      : [
        { source: 'engine', color: engineCandidate.color },
        { source: 'submit', color: submitCandidate.color },
      ];
    const evaluated = candidates.map((candidate) => evaluatePairedCandidate(
      candidate,
      engineState,
      submitState,
      desiredColor,
      target,
    )).sort((first, second) => {
      if (first.meetsTarget !== second.meetsTarget) return second.meetsTarget - first.meetsTarget;
      if (Math.abs(first.sharedMinimumContrast - second.sharedMinimumContrast) > 1e-9) {
        return second.sharedMinimumContrast - first.sharedMinimumContrast;
      }
      if (Math.abs(first.desiredDistance - second.desiredDistance) > 1e-9) {
        return first.desiredDistance - second.desiredDistance;
      }
      if (Math.abs(first.ratioDifference - second.ratioDifference) > 1e-9) {
        return first.ratioDifference - second.ratioDifference;
      }
      return first.source.localeCompare(second.source);
    });
    const selected = evaluated[0];
    return {
      engine: selected.engine,
      submit: selected.submit,
      diagnostics: {
        shared: true,
        color: selected.color,
        selectionSource: selected.source,
        selectedPolarity: selected.polarity,
        sharedMinimumContrast: selected.sharedMinimumContrast,
        engineRatio: selected.engine.minimumContrast,
        submitRatio: selected.submit.minimumContrast,
        ratioDifference: selected.ratioDifference,
        meetsTarget: selected.meetsTarget,
        bestEffort: !selected.meetsTarget,
        candidates: evaluated.map((candidate) => ({
          source: candidate.source,
          color: candidate.color,
          polarity: candidate.polarity,
          sharedMinimumContrast: candidate.sharedMinimumContrast,
          engineRatio: candidate.engine.minimumContrast,
          submitRatio: candidate.submit.minimumContrast,
          ratioDifference: candidate.ratioDifference,
          meetsTarget: candidate.meetsTarget,
          desiredDistance: candidate.desiredDistance,
        })),
      },
    };
  }

  function solveControlPair(engineAnalysis, submitAnalysis, desiredColor, target = 3.0, lockedPolarity = null) {
    if (!engineAnalysis?.normal || !engineAnalysis?.hover
      || !submitAnalysis?.normal || !submitAnalysis?.hover) return null;
    const enforcedPolarity = lockedPolarity === 'light' || lockedPolarity === 'dark' ? lockedPolarity : null;
    const normal = solvePairedState(
      engineAnalysis.normal,
      submitAnalysis.normal,
      desiredColor,
      target,
      enforcedPolarity,
    );
    const hover = solvePairedState(
      engineAnalysis.hover,
      submitAnalysis.hover,
      desiredColor,
      target,
      enforcedPolarity || normal.diagnostics.selectedPolarity,
    );
    return {
      engine: { normal: normal.engine, hover: hover.engine },
      submit: { normal: normal.submit, hover: hover.submit },
      diagnostics: {
        target,
        solverVersion: SOLVER_VERSION,
        normal: normal.diagnostics,
        hover: hover.diagnostics,
      },
    };
  }

  function solveControlStyle(analysis, desiredColor, target = 3.0, lockedPolarity = null) {
    if (!analysis?.normal || !analysis?.hover) return null;
    const enforcedPolarity = lockedPolarity === 'light' || lockedPolarity === 'dark' ? lockedPolarity : null;
    return {
      normal: solveState(analysis.normal, desiredColor, target, enforcedPolarity),
      hover: solveState(analysis.hover, desiredColor, target, enforcedPolarity),
    };
  }

  function solveTextStyle(analysis, desiredColor, target = 3.0, lockedPolarity = null, readabilityScale = 1, protectionTint = null) {
    if (!analysis?.surfaces?.length) return null;
    const color = colorApi();
    const darkEndpoint = color.parseHex(CONTROL_DARK_ENDPOINT);
    const lightEndpoint = color.parseHex(CONTROL_LIGHT_ENDPOINT);
    const enforcedPolarity = lockedPolarity === 'light' || lockedPolarity === 'dark' ? lockedPolarity : null;
    let endpoint;
    if (enforcedPolarity === 'light') {
      endpoint = lightEndpoint;
    } else if (enforcedPolarity === 'dark') {
      endpoint = darkEndpoint;
    } else {
      const darkRatio = minimumContrast(darkEndpoint, analysis.surfaces);
      const lightRatio = minimumContrast(lightEndpoint, analysis.surfaces);
      if (
        Number.isFinite(analysis.medianLuminance)
        && darkRatio < target
        && lightRatio < target
      ) {
        endpoint = analysis.medianLuminance < 0.42 ? lightEndpoint : darkEndpoint;
      } else {
        endpoint = darkRatio >= lightRatio ? darkEndpoint : lightEndpoint;
      }
    }
    const readable = color.readableColor(analysis.surfaces, desiredColor, endpoint, target);
    const endpointHex = color.toHex(endpoint);
    const endpointRatio = minimumContrast(endpoint, analysis.surfaces);
    let resolved = readable.ratio >= target
      ? { color: readable.hex, ratio: readable.ratio }
      : { color: endpointHex, ratio: endpointRatio };
    if (enforcedPolarity && (endpointRatio < target || controlPolarity(resolved.color) !== enforcedPolarity)) {
      resolved = { color: endpointHex, ratio: endpointRatio };
    }
    // A locked foreground cannot switch polarity over a local patch of sky or shadow.
    // At the clock corners the CSS gradient retains 98% of the center opacity. Solve for that edge.
    let surfaces = analysis.surfaces;
    let scrim = 'rgba(0, 0, 0, 0.0000)';
    let scrimAlpha = 0;
    if (enforcedPolarity && resolved.ratio < target && readabilityScale > 0) {
      const tint = protectionTint || (enforcedPolarity === 'light' ? darkEndpoint : lightEndpoint);
      const ink = color.parseHex(resolved.color);
      const tinted = (a) => analysis.surfaces.map((base) => composite(base, { ...tint, a }));
      let low = 0;
      let high = 1;
      for (let i = 0; i < 14; i++) {
        const mid = (low + high) / 2;
        if (minimumContrast(ink, tinted(mid * 0.98)) < target) low = mid;
        else high = mid;
      }
      // Apply the chosen strength before calculating contrast on the rendered surfaces.
      scrimAlpha = Math.min(1, high) * clamp(readabilityScale);
      surfaces = tinted(scrimAlpha);
      scrim = `rgba(${tint.r}, ${tint.g}, ${tint.b}, ${scrimAlpha})`;
      resolved.ratio = minimumContrast(ink, surfaces);
    }
    return {
      color: resolved.color,
      scrim,
      scrimAlpha,
      minimumContrast: resolved.ratio,
      fallback: scrimAlpha > 0,
      meetsTarget: resolved.ratio >= target,
      surfaces,
    };
  }

  const api = {
    getStageRect,
    analyzeMenuSurface,
    analyzeClearSurface,
    analyzeRegionSurface,
    analyzeControlSurface,
    analyzeTextSurface,
    solveControlPair,
    solveControlStyle,
    solveTextStyle,
    solverVersion: SOLVER_VERSION,
    normalizeColor,
    composite,
    clearCache: () => analysisCache.clear(),
    lastAnalysis: null,
    lastTextAnalysis: null,
    lastTextResult: null,
  };

  if (typeof window !== 'undefined') window.__willowWallpaperColor = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})();
