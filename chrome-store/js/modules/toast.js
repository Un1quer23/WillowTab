let toastHideTimer = null;
let toastShowFrame = null;

export function clearToast() {
  clearTimeout(toastHideTimer);
  toastHideTimer = null;
  if (toastShowFrame !== null) {
    cancelAnimationFrame(toastShowFrame);
    toastShowFrame = null;
  }
  const region = document.getElementById('toast-region');
  if (region) {
    region.classList.remove('visible');
    region.textContent = '';
  }
}

export function showToast(message) {
  const region = document.getElementById('toast-region');
  if (!region || !message) return;
  clearTimeout(toastHideTimer);
  toastHideTimer = null;
  if (toastShowFrame !== null) {
    cancelAnimationFrame(toastShowFrame);
    toastShowFrame = null;
  }
  region.classList.remove('visible');
  region.textContent = '';
  toastShowFrame = requestAnimationFrame(() => {
    toastShowFrame = null;
    region.textContent = message;
    region.classList.add('visible');
  });
  toastHideTimer = setTimeout(() => {
    region.classList.remove('visible');
    toastHideTimer = null;
  }, 2500);
}
