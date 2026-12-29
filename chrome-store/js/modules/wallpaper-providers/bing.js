import { analyzeWallpaperImage, compressImage, getTargetWallpaperMaxEdge } from '../wallpaper-view.js';

export const BING_ORIGIN = 'https://www.bing.com';
export const BING_CN_ORIGIN = 'https://cn.bing.com';
export const BING_ALLOWED_ORIGINS = [BING_ORIGIN, BING_CN_ORIGIN];
export const BING_HOST_PATTERN = 'https://www.bing.com/*';
export const BING_CN_HOST_PATTERN = 'https://cn.bing.com/*';
export const BING_HOST_PATTERNS = [BING_HOST_PATTERN, BING_CN_HOST_PATTERN];

const ORIGIN_TO_PATTERN = {
  [BING_ORIGIN]: BING_HOST_PATTERN,
  [BING_CN_ORIGIN]: BING_CN_HOST_PATTERN,
};
const MAX_BING_IMAGE_BYTES = 20 * 1024 * 1024;
export const BING_FEED_TIMEOUT_MS = 10_000;
export const BING_UHD_TIMEOUT_MS = 8_000;
export const BING_IMAGE_TIMEOUT_MS = 15_000;

let lastWorkingOrigin = '';

export function getLocalDateKey(date = new Date()) {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}${month}${day}`;
}

export function resolveBingUrl(rawUrl, baseOrigin = BING_ORIGIN) {
  if (typeof rawUrl !== 'string') return '';
  const trimmed = rawUrl.trim();
  if (!trimmed) return '';
  const safeBase = BING_ALLOWED_ORIGINS.includes(baseOrigin) ? baseOrigin : BING_ORIGIN;
  try {
    const resolved = new URL(trimmed, safeBase);
    if (resolved.protocol !== 'https:' || !BING_ALLOWED_ORIGINS.includes(resolved.origin)) {
      return '';
    }
    return resolved.href;
  } catch (_) {
    return '';
  }
}

export function rewriteBingOrigin(rawUrl, targetOrigin) {
  if (!BING_ALLOWED_ORIGINS.includes(targetOrigin)) return '';
  const safeUrl = resolveBingUrl(rawUrl, targetOrigin);
  if (!safeUrl) return '';
  try {
    const parsed = new URL(safeUrl);
    return `${targetOrigin}${parsed.pathname}${parsed.search}`;
  } catch (_) {
    return '';
  }
}

export function normalizeBingImageItem(raw, baseOrigin = BING_ORIGIN) {
  if (!raw || typeof raw !== 'object') return null;
  const dateKey = String(raw.enddate || raw.startdate || '').trim();
  if (!/^\d{8}$/.test(dateKey)) return null;

  const rawUrlBase = typeof raw.urlbase === 'string' ? raw.urlbase.trim() : '';
  const rawImagePath = raw.url || (rawUrlBase ? `${rawUrlBase}_1920x1080.jpg` : '');
  const imageUrl = resolveBingUrl(rawImagePath, baseOrigin);
  if (!imageUrl) return null;
  const uhdImageUrl = rawUrlBase ? resolveBingUrl(`${rawUrlBase}_UHD.jpg`, baseOrigin) : '';

  const copyright = String(raw.copyright || '').trim();
  const rawTitle = String(raw.title || '').trim();
  const fallbackTitle = copyright.replace(/\s*\(©[^)]*\)\s*$/, '').trim();
  const title = rawTitle || fallbackTitle || `Bing ${dateKey}`;
  const copyrightLink = resolveBingUrl(raw.copyrightlink, baseOrigin);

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

function isZhLocale(lang) {
  const candidate = lang
    || (typeof window !== 'undefined' ? window.__i18n?.lang : '')
    || (typeof document !== 'undefined' ? document.documentElement?.lang : '')
    || (typeof navigator !== 'undefined' ? navigator.language : '')
    || '';
  return String(candidate).toLowerCase().startsWith('zh');
}

function isDeviceOffline() {
  return typeof navigator !== 'undefined' && navigator.onLine === false;
}

function createTimeoutController(parentSignal, timeoutMs) {
  const controller = new AbortController();
  let timedOut = false;
  const onParentAbort = () => controller.abort();
  if (parentSignal) {
    if (parentSignal.aborted) {
      controller.abort();
    } else {
      parentSignal.addEventListener('abort', onParentAbort, { once: true });
    }
  }
  const timer = Number.isFinite(timeoutMs) && timeoutMs > 0
    ? setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, timeoutMs)
    : null;
  return {
    signal: controller.signal,
    didTimeout: () => timedOut,
    cleanup() {
      if (timer !== null) clearTimeout(timer);
      if (parentSignal) parentSignal.removeEventListener('abort', onParentAbort);
    },
  };
}

function makeTimeoutError(timeoutMs) {
  return Object.assign(new Error(`Bing request timed out after ${timeoutMs}ms`), {
    name: 'TimeoutError',
    isTimeoutError: true,
    isNetworkError: true,
  });
}

function isChromeStoreBuild() {
  return Boolean(window.__willowPreferences?.isChromeStore);
}

async function getPermittedOrigins() {
  if (!isChromeStoreBuild()) return [...BING_ALLOWED_ORIGINS];
  const permissionApi = globalThis.chrome?.permissions;
  if (!permissionApi?.contains) return [];
  const permitted = [];
  for (const origin of BING_ALLOWED_ORIGINS) {
    try {
      const has = await permissionApi.contains({ origins: [ORIGIN_TO_PATTERN[origin]] });
      if (has) permitted.push(origin);
    } catch (_) {}
  }
  return permitted;
}

function getOrderedOrigins(lang, permittedOrigins) {
  const baseOrder = isZhLocale(lang)
    ? [BING_CN_ORIGIN, BING_ORIGIN]
    : [BING_ORIGIN, BING_CN_ORIGIN];
  const ordered = baseOrder.filter((origin) => permittedOrigins.includes(origin));
  if (lastWorkingOrigin && ordered.includes(lastWorkingOrigin)) {
    return [lastWorkingOrigin, ...ordered.filter((origin) => origin !== lastWorkingOrigin)];
  }
  return ordered;
}

export const bingWallpaperProvider = {
  id: 'bing',
  origin: BING_HOST_PATTERN,
  origins: BING_HOST_PATTERNS,

  async hasPermission() {
    if (!isChromeStoreBuild()) return true;
    const permitted = await getPermittedOrigins();
    return permitted.length > 0;
  },

  async requestPermission() {
    if (!isChromeStoreBuild()) return true;
    const permissionApi = globalThis.chrome?.permissions;
    if (!permissionApi?.request) return false;
    try {
      return Boolean(await permissionApi.request({ origins: BING_HOST_PATTERNS }));
    } catch (_) {
      return false;
    }
  },

  async revokePermission() {
    lastWorkingOrigin = '';
    if (!isChromeStoreBuild()) return true;
    const permissionApi = globalThis.chrome?.permissions;
    if (!permissionApi?.remove) return true;
    try {
      const granted = [];
      if (permissionApi.contains) {
        for (const pattern of BING_HOST_PATTERNS) {
          if (await permissionApi.contains({ origins: [pattern] })) {
            granted.push(pattern);
          }
        }
      }
      const toRemove = granted.length > 0 ? granted : BING_HOST_PATTERNS;
      return Boolean(await permissionApi.remove({ origins: toRemove }));
    } catch (_) {
      return false;
    }
  },

  async fetchFeed(lang = 'zh-CN', signal, { timeoutMs = BING_FEED_TIMEOUT_MS } = {}) {
    const market = isZhLocale(lang) ? 'zh-CN' : 'en-US';
    const permitted = await getPermittedOrigins();
    const origins = getOrderedOrigins(lang, permitted);
    if (!origins.length) {
      throw Object.assign(new Error('Bing permission not granted'), { isPermissionError: true });
    }

    let lastError = null;
    for (const origin of origins) {
      if (signal?.aborted) {
        const abortErr = new Error('Aborted');
        abortErr.name = 'AbortError';
        throw abortErr;
      }
      if (isChromeStoreBuild() && !(await getPermittedOrigins()).includes(origin)) continue;
      signal?.throwIfAborted();
      const endpoint = `${origin}/HPImageArchive.aspx?format=js&idx=0&n=8&mkt=${market}`;
      const timeoutCtrl = createTimeoutController(signal, timeoutMs);
      try {
        let response;
        try {
          response = await fetch(endpoint, {
            signal: timeoutCtrl.signal, credentials: 'omit',
            redirect: isChromeStoreBuild() ? 'error' : 'follow',
          });
        } catch (error) {
          if (timeoutCtrl.didTimeout() && !signal?.aborted) {
            throw makeTimeoutError(timeoutMs);
          }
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
        let finalOrigin = origin;
        if (response.url) {
          const safeResponseUrl = resolveBingUrl(response.url, origin);
          if (!safeResponseUrl) {
            throw new Error('Unexpected redirect origin for Bing feed');
          }
          finalOrigin = new URL(safeResponseUrl).origin;
        }
        let payload;
        try {
          payload = await response.json();
        } catch (error) {
          if (timeoutCtrl.didTimeout() && !signal?.aborted) {
            throw makeTimeoutError(timeoutMs);
          }
          throw error;
        }
        const images = Array.isArray(payload?.images) ? payload.images : [];
        const seen = new Set();
        const normalized = [];
        for (const raw of images) {
          const item = normalizeBingImageItem(raw, finalOrigin);
          if (!item || seen.has(item.dateKey)) continue;
          seen.add(item.dateKey);
          normalized.push(item);
        }
        if (!normalized.length) throw new Error('Bing archive contained no valid images');
        lastWorkingOrigin = finalOrigin;
        normalized.sort((a, b) => b.dateKey.localeCompare(a.dateKey));
        return normalized;
      } catch (error) {
        if (signal?.aborted || error?.name === 'AbortError') {
          throw error;
        }
        lastError = error;
        if (isDeviceOffline() || error?.status === 429) throw error;
      } finally {
        timeoutCtrl.cleanup();
      }
    }
    throw lastError || new Error('Bing archive request failed');
  },

  async downloadImageAsset(url, maxEdge, signal, { timeoutMs = BING_IMAGE_TIMEOUT_MS } = {}) {
    const safeUrl = resolveBingUrl(url);
    if (!safeUrl) {
      throw Object.assign(new Error('Unsafe Bing image URL'), { isItemError: true });
    }
    if (isChromeStoreBuild() && !(await getPermittedOrigins()).includes(new URL(safeUrl).origin)) {
      throw Object.assign(new Error('Bing permission not granted'), { isPermissionError: true });
    }
    signal?.throwIfAborted();
    const timeoutCtrl = createTimeoutController(signal, timeoutMs);
    let blob;
    let resolvedOrigin = new URL(safeUrl).origin;
    try {
      let response;
      try {
        response = await fetch(safeUrl, {
          signal: timeoutCtrl.signal, credentials: 'omit',
          redirect: isChromeStoreBuild() ? 'error' : 'follow',
        });
      } catch (error) {
        if (timeoutCtrl.didTimeout() && !signal?.aborted) {
          throw makeTimeoutError(timeoutMs);
        }
        if (error?.name !== 'AbortError' && !signal?.aborted && error && typeof error === 'object') {
          try { error.isNetworkError = true; } catch (_) {}
        }
        throw error;
      }
      if (!response.ok) {
        throw Object.assign(new Error(`Bing image download failed: ${response.status}`), {
          status: response.status,
          isItemError: response.status < 500,
          isServerError: response.status >= 500,
        });
      }
      if (response.url) {
        const safeRedirect = resolveBingUrl(response.url, resolvedOrigin);
        if (!safeRedirect) {
          throw Object.assign(new Error('Unexpected redirect origin for Bing image'), { isItemError: true });
        }
        resolvedOrigin = new URL(safeRedirect).origin;
      }
      const contentType = response.headers?.get?.('content-type') || '';
      if (contentType && !/^image\//i.test(contentType.split(';')[0].trim())) {
        throw Object.assign(new Error(`Unexpected Bing image content type: ${contentType}`), { isItemError: true });
      }
      try {
        blob = await response.blob();
      } catch (error) {
        if (timeoutCtrl.didTimeout() && !signal?.aborted) {
          throw makeTimeoutError(timeoutMs);
        }
        if (error?.name !== 'AbortError' && !signal?.aborted && error && typeof error === 'object') {
          try { error.isNetworkError = true; } catch (_) {}
        }
        throw error;
      }
    } finally {
      timeoutCtrl.cleanup();
    }

    if (!blob || blob.size <= 0 || blob.size > MAX_BING_IMAGE_BYTES) {
      throw Object.assign(new Error('Bing image size outside allowed limits'), { isItemError: true });
    }
    signal?.throwIfAborted();
    let processed;
    let analyzed;
    try {
      processed = await compressImage(blob, maxEdge);
      signal?.throwIfAborted();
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
    lastWorkingOrigin = resolvedOrigin;
    return {
      data: processed.data,
      thumbnail: analyzed.thumbnail,
      brightness: analyzed.brightness,
      complexity: analyzed.complexity,
    };
  },

  async downloadImage(item, signal, {
    lang,
    uhdTimeoutMs = BING_UHD_TIMEOUT_MS,
    imageTimeoutMs = BING_IMAGE_TIMEOUT_MS,
  } = {}) {
    const maxEdge = getTargetWallpaperMaxEdge();
    const rawUhd = maxEdge > 1920 ? resolveBingUrl(item?.uhdImageUrl) : '';
    const rawFallback = resolveBingUrl(item?.imageUrl);
    if (!rawUhd && !rawFallback) {
      throw Object.assign(new Error('Unsafe Bing image URL'), { isItemError: true });
    }

    const permitted = await getPermittedOrigins();
    const origins = getOrderedOrigins(lang, permitted);
    if (!origins.length) {
      throw Object.assign(new Error('Bing permission not granted'), { isPermissionError: true });
    }

    // A cached item can outlive a locale change. Try its original, permitted host first.
    const original = new URL(rawFallback || rawUhd).origin;
    origins.sort((a, b) => Number(b === original) - Number(a === original));
    const deadline = Date.now() + uhdTimeoutMs + imageTimeoutMs;
    let lastError = null;
    for (const origin of origins) {
      const uhd = rawUhd && rewriteBingOrigin(rawUhd, origin);
      const standard = rawFallback && rewriteBingOrigin(rawFallback, origin);
      const attempts = [];
      if (uhd && uhd !== standard) attempts.push([uhd, uhdTimeoutMs]);
      if (standard) attempts.push([standard, imageTimeoutMs]);
      for (const [url, limit] of attempts) {
        signal?.throwIfAborted();
        const remaining = deadline - Date.now();
        if (remaining <= 0) throw lastError || makeTimeoutError(limit);
        try {
          return await this.downloadImageAsset(url, maxEdge, signal, { timeoutMs: Math.min(limit, remaining) });
        } catch (error) {
          if (error?.name === 'AbortError' || signal?.aborted || error?.isPermissionError
            || error?.status === 429 || isDeviceOffline()) throw error;
          lastError = error;
          if (error?.isNetworkError && !error.isTimeoutError) break;
        }
      }
    }

    throw lastError || Object.assign(new Error('Bing image download failed'), { isItemError: true });
  },
};
