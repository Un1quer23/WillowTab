let toastHideTimer = null;
let toastShowFrame = null;
let toastCleanupAbort = null;

function cancelToastCleanup() {
  if (toastCleanupAbort) {
    toastCleanupAbort();
    toastCleanupAbort = null;
  }
}

export function clearToast() {
  clearTimeout(toastHideTimer);
  toastHideTimer = null;
  cancelToastCleanup();
  if (toastShowFrame !== null) {
    cancelAnimationFrame(toastShowFrame);
    toastShowFrame = null;
  }
  const region = document.getElementById('toast-region');
  if (region) {
    region.classList.remove('visible');
    delete region.dataset.tone;
    region.textContent = '';
  }
}

function resolveToastDuration(message, options = {}) {
  if (Number.isFinite(options?.duration) && options.duration > 0) {
    return Math.round(options.duration);
  }
  const base = Math.min(6000, Math.max(2500, 1800 + String(message).length * 75));
  if (options?.isError) {
    return Math.max(4500, Math.min(6500, base + 800));
  }
  return base;
}

export function showToast(message, options = {}) {
  const region = document.getElementById('toast-region');
  if (!region || !message) return;
  const duration = resolveToastDuration(message, options);
  clearTimeout(toastHideTimer);
  toastHideTimer = null;
  cancelToastCleanup();
  if (toastShowFrame !== null) {
    cancelAnimationFrame(toastShowFrame);
    toastShowFrame = null;
  }
  region.classList.remove('visible');
  region.textContent = '';
  region.dataset.duration = String(duration);
  region.dataset.tone = options?.isError ? 'error' : 'info';
  toastShowFrame = requestAnimationFrame(() => {
    toastShowFrame = null;
    // Keep this message anchored through drawer transitions, including fade-out.
    const offset = document.body.classList.contains('settings-preview-open')
      ? document.documentElement.style.getPropertyValue('--stage-preview-tx') : '';
    region.style.setProperty('--toast-anchor', offset || '0px');
    region.textContent = message;
    region.classList.add('visible');
  });
  toastHideTimer = setTimeout(() => {
    toastHideTimer = null;
    region.classList.remove('visible');
    cancelToastCleanup();
    const finalize = () => {
      cancelToastCleanup();
      if (!region.classList.contains('visible')) {
        delete region.dataset.tone;
        region.textContent = '';
      }
    };
    const onFadeEnd = (event) => {
      if (event.target === region && event.propertyName === 'opacity') finalize();
    };
    const fallbackTimer = setTimeout(finalize, 260);
    toastCleanupAbort = () => {
      clearTimeout(fallbackTimer);
      region.removeEventListener('transitionend', onFadeEnd);
    };
    region.addEventListener('transitionend', onFadeEnd);
  }, duration);
}
