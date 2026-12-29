function currentLang() {
  return window.__i18n?.lang || document.documentElement.lang || 'zh-CN';
}

export function formatNextSwitchTime(timestampMs) {
  if (!Number.isFinite(timestampMs) || timestampMs <= 0) return '';
  try {
    return new Intl.DateTimeFormat(currentLang(), {
      month: 'short',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    }).format(new Date(timestampMs));
  } catch (_) {
    const d = new Date(timestampMs);
    const pad = (n) => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
  }
}

export function syncWallpaperSource({ status, bar, text, button, active, settings, disabled, t }) {
  if (status) {
    status.hidden = !active;
    status.classList.toggle('is-active', active);
    status.closest('[role="tab"]')?.setAttribute('aria-current', String(active));
  }
  if (bar) bar.hidden = false;
  if (text) {
    let key = 'wallpaper.sourceSolidColor';
    if (settings.bgMode === 'wallpaper') {
      if (settings.wallpaperSource === 'bing' && settings.bingEnabled) key = 'wallpaper.sourceBing';
      if (settings.wallpaperSource === 'local' && settings.wallpapers?.length) key = 'wallpaper.sourceLocal';
    }
    const label = t(key);
    if (text.textContent !== label) text.textContent = label;
  }
  if (button) {
    button.hidden = active;
    button.disabled = disabled;
  }
}
