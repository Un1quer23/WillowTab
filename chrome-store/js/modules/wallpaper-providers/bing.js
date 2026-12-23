import { analyzeWallpaperImage, compressImage, getTargetWallpaperMaxEdge } from '../wallpaper-view.js';

export const BING_ORIGIN = 'https://www.bing.com';
export const BING_HOST_PATTERN = 'https://www.bing.com/*';
const MAX_BING_IMAGE_BYTES = 20 * 1024 * 1024;

export function getLocalDateKey(date = new Date()) {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}${month}${day}`;
}

export function resolveBingUrl(rawUrl) {
  if (typeof rawUrl !== 'string') return '';
  const trimmed = rawUrl.trim();
  if (!trimmed) return '';
  try {
    const resolved = new URL(trimmed, BING_ORIGIN);
    if (resolved.protocol !== 'https:' || resolved.origin !== BING_ORIGIN) {
      return '';
    }
    return resolved.href;
  } catch (_) {
    return '';
  }
}

export function normalizeBingImageItem(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const dateKey = String(raw.enddate || raw.startdate || '').trim();
  if (!/^\d{8}$/.test(dateKey)) return null;

  const rawUrlBase = typeof raw.urlbase === 'string' ? raw.urlbase.trim() : '';
  const rawImagePath = raw.url || (rawUrlBase ? `${rawUrlBase}_1920x1080.jpg` : '');
  const imageUrl = resolveBingUrl(rawImagePath);
  if (!imageUrl) return null;
  const uhdImageUrl = rawUrlBase ? resolveBingUrl(`${rawUrlBase}_UHD.jpg`) : '';

  const copyright = String(raw.copyright || '').trim();
  const rawTitle = String(raw.title || '').trim();
  const fallbackTitle = copyright.replace(/\s*\(©[^)]*\)\s*$/, '').trim();
  const title = rawTitle || fallbackTitle || `Bing ${dateKey}`;
  const copyrightLink = resolveBingUrl(raw.copyrightlink);

  return {
    id: `bing:${dateKey}`,
    provider: 'bing',
    dateKey,
    title,
    copyright,
    copyrightLink,
    imageUrl,
    uhdImageUrl,
  };
}

function blobToDataUrl(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(reader.error || new Error('Failed to read image blob'));
    reader.readAsDataURL(blob);
  });
}

function isChromeStoreBuild() {
  return Boolean(window.__willowPreferences?.isChromeStore);
}

export const bingWallpaperProvider = {
  id: 'bing',
  origin: BING_HOST_PATTERN,

  async hasPermission() {
    if (!isChromeStoreBuild()) return true;
    const permissionApi = globalThis.chrome?.permissions;
    if (!permissionApi?.contains) return false;
    try {
      return Boolean(await permissionApi.contains({ origins: [BING_HOST_PATTERN] }));
    } catch (_) {
      return false;
    }
  },

  async requestPermission() {
    if (!isChromeStoreBuild()) return true;
    const permissionApi = globalThis.chrome?.permissions;
    if (!permissionApi?.request) return false;
    try {
      return Boolean(await permissionApi.request({ origins: [BING_HOST_PATTERN] }));
    } catch (_) {
      return false;
    }
  },

  async revokePermission() {
    if (!isChromeStoreBuild()) return true;
    const permissionApi = globalThis.chrome?.permissions;
    if (!permissionApi?.remove) return true;
    try {
      return Boolean(await permissionApi.remove({ origins: [BING_HOST_PATTERN] }));
    } catch (_) {
      return false;
    }
  },

  async fetchFeed(lang = 'zh-CN', signal) {
    const market = String(lang || '').toLowerCase().startsWith('zh') ? 'zh-CN' : 'en-US';
    const endpoint = `${BING_ORIGIN}/HPImageArchive.aspx?format=js&idx=0&n=8&mkt=${market}`;
    let response;
    try {
      response = await fetch(endpoint, { signal, credentials: 'omit' });
    } catch (error) {
      if (error?.name !== 'AbortError' && !signal?.aborted && error && typeof error === 'object') {
        try { error.isNetworkError = true; } catch (_) {}
      }
      throw error;
    }
    if (!response.ok) {
      throw Object.assign(new Error(`Bing archive request failed: ${response.status}`), {
        status: response.status,
        isHttpError: true,
      });
    }
    if (response.url && !resolveBingUrl(response.url)) {
      throw new Error('Unexpected redirect origin for Bing feed');
    }
    const payload = await response.json();
    const images = Array.isArray(payload?.images) ? payload.images : [];
    const seen = new Set();
    const normalized = [];
    for (const raw of images) {
      const item = normalizeBingImageItem(raw);
      if (!item || seen.has(item.dateKey)) continue;
      seen.add(item.dateKey);
      normalized.push(item);
    }
    normalized.sort((a, b) => b.dateKey.localeCompare(a.dateKey));
    return normalized;
  },

  async downloadImageAsset(url, maxEdge, signal) {
    const safeUrl = resolveBingUrl(url);
    if (!safeUrl) {
      throw Object.assign(new Error('Unsafe Bing image URL'), { isItemError: true });
    }
    let response;
    try {
      response = await fetch(safeUrl, { signal, credentials: 'omit' });
    } catch (error) {
      if (error?.name !== 'AbortError' && !signal?.aborted && error && typeof error === 'object') {
        try { error.isNetworkError = true; } catch (_) {}
      }
      throw error;
    }
    if (!response.ok) {
      throw Object.assign(new Error(`Bing image download failed: ${response.status}`), {
        status: response.status,
        isItemError: true,
      });
    }
    if (response.url && !resolveBingUrl(response.url)) {
      throw Object.assign(new Error('Unexpected redirect origin for Bing image'), { isItemError: true });
    }
    const contentType = response.headers?.get?.('content-type') || '';
    if (contentType && !/^image\//i.test(contentType.split(';')[0].trim())) {
      throw Object.assign(new Error(`Unexpected Bing image content type: ${contentType}`), { isItemError: true });
    }
    let blob;
    try {
      blob = await response.blob();
    } catch (error) {
      if (error?.name !== 'AbortError' && !signal?.aborted && error && typeof error === 'object') {
        try { error.isNetworkError = true; } catch (_) {}
      }
      throw error;
    }
    if (!blob || blob.size <= 0 || blob.size > MAX_BING_IMAGE_BYTES) {
      throw Object.assign(new Error('Bing image size outside allowed limits'), { isItemError: true });
    }
    const dataUrl = await blobToDataUrl(blob);
    let processed;
    let analyzed;
    try {
      processed = await compressImage(dataUrl, maxEdge);
      analyzed = await analyzeWallpaperImage(processed.image || processed.data, true);
    } catch (error) {
      if (error && typeof error === 'object') {
        try { error.isItemError = true; } catch (_) {}
      }
      throw error;
    }
    if (analyzed.brightness < 0) {
      throw Object.assign(new Error('Failed to analyze Bing image'), { isItemError: true });
    }
    return {
      data: processed.data,
      thumbnail: analyzed.thumbnail,
      brightness: analyzed.brightness,
      complexity: analyzed.complexity,
    };
  },

  async downloadImage(item, signal) {
    const maxEdge = getTargetWallpaperMaxEdge();
    const safeUhd = maxEdge > 1920 ? resolveBingUrl(item?.uhdImageUrl) : '';
    const safeFallback = resolveBingUrl(item?.imageUrl);
    if (safeUhd && safeUhd !== safeFallback) {
      try {
        return await this.downloadImageAsset(safeUhd, maxEdge, signal);
      } catch (error) {
        if (error?.name === 'AbortError' || signal?.aborted || error?.isNetworkError || !safeFallback) {
          throw error;
        }
      }
    }
    return this.downloadImageAsset(safeFallback, maxEdge, signal);
  },
};
