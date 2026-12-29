export const FOCUSABLE_SELECTOR = [
  'a[href]',
  'button:not([disabled])',
  'input:not([disabled])',
  'select:not([disabled])',
  'textarea:not([disabled])',
  '[tabindex]:not([tabindex="-1"])',
].join(',');

const pendingHides = new Map();
const pendingOpens = new Map();
const SEGMENTED_CONTAINER_SELECTOR = '.mode-toggle, .theme-options, .wallpaper-tabs, .settings-nav';
const observedSegmentedContainers = new WeakSet();
let segmentedResizeObserver = null;

function ensureSegmentedResizeObserver() {
  if (segmentedResizeObserver || typeof ResizeObserver !== 'function') return segmentedResizeObserver;
  segmentedResizeObserver = new ResizeObserver((entries) => {
    syncIndicators(entries.map((entry) => entry.target), true);
  });
  return segmentedResizeObserver;
}

function measureSegmentRect(container, active) {
  if (typeof container.getBoundingClientRect === 'function' && typeof active.getBoundingClientRect === 'function') {
    const containerRect = container.getBoundingClientRect();
    const activeRect = active.getBoundingClientRect();
    if (containerRect.width > 0 && activeRect.width > 0 && activeRect.height > 0) {
      const rawScaleX = container.offsetWidth > 0 ? containerRect.width / container.offsetWidth : 1;
      const rawScaleY = container.offsetHeight > 0 ? containerRect.height / container.offsetHeight : 1;
      const scaleX = Math.abs(rawScaleX - 1) > 0.005 ? rawScaleX : 1;
      const scaleY = Math.abs(rawScaleY - 1) > 0.005 ? rawScaleY : 1;
      return {
        left: (activeRect.left - containerRect.left) / scaleX - (container.clientLeft || 0),
        top: (activeRect.top - containerRect.top) / scaleY - (container.clientTop || 0),
        width: activeRect.width / scaleX,
        height: activeRect.height / scaleY,
      };
    }
  }
  return {
    left: active.offsetLeft,
    top: active.offsetTop,
    width: active.offsetWidth,
    height: active.offsetHeight,
  };
}

const instantFrames = new WeakMap();

function syncIndicators(containers, instant) {
  const visible = [];
  const observer = ensureSegmentedResizeObserver();
  for (const container of containers) {
    if (!container?.matches?.(SEGMENTED_CONTAINER_SELECTOR) || container.closest?.('[hidden]')) continue;
    let indicator = container.querySelector(':scope > .segment-indicator');
    if (!indicator) {
      indicator = document.createElement('span');
      indicator.className = 'segment-indicator';
      indicator.setAttribute('aria-hidden', 'true');
      container.prepend(indicator);
      container.classList.add('has-segment-indicator');
    }
    if (observer && !observedSegmentedContainers.has(container)) {
      observedSegmentedContainers.add(container);
      observer.observe(container);
    }
    const active = container.querySelector(':scope > .active');
    if (active) visible.push({ container, active, indicator });
    else indicator.classList.remove('is-visible');
  }

  // Measure the whole group before applying any size/position changes.
  for (const entry of visible) entry.rect = measureSegmentRect(entry.container, entry.active);
  for (const { container, indicator, rect } of visible) {
    if (!rect.width || !rect.height) continue;
    const snap = instant || !indicator.classList.contains('is-visible') || prefersReducedMotion();
    const pending = instantFrames.get(indicator);
    if (pending != null) cancelAnimationFrame(pending);
    const resume = () => {
      indicator.classList.remove('is-instant');
      container.classList.remove('is-indicator-instant');
      instantFrames.delete(indicator);
    };
    if (snap) {
      container.classList.add('is-indicator-instant');
      indicator.classList.add('is-instant');
      instantFrames.set(indicator, requestAnimationFrame(resume));
    } else if (pending != null) {
      resume();
    }
    // Equal grid tracks can differ by 1/64 px. Animating that difference forces
    // a layout every frame even though the pill only needs to slide.
    for (const dimension of ['width', 'height']) {
      const previous = parseFloat(indicator.style[dimension]);
      if (snap || !previous || Math.abs(previous - rect[dimension]) >= 0.1) {
        indicator.style[dimension] = `${rect[dimension]}px`;
      }
    }
    indicator.style.transform = `translate3d(${rect.left}px, ${rect.top}px, 0)`;
    indicator.classList.add('is-visible');
  }
}

export function syncSegmentedIndicator(container, { instant = false } = {}) {
  syncIndicators([container], instant);
}

export function syncContainerSegmentedIndicators(root, { instant = false } = {}) {
  if (!root?.querySelectorAll || root.closest?.('[hidden]')) return;
  syncIndicators([root, ...root.querySelectorAll(SEGMENTED_CONTAINER_SELECTOR)], instant);
}

export function getFocusableElements(container) {
  if (!container) return [];
  return Array.from(container.querySelectorAll(FOCUSABLE_SELECTOR)).filter((element) => (
    !element.closest('[hidden], [inert]') && element.getClientRects().length > 0
  ));
}

export function trapFocus(event, container) {
  if (event.key !== 'Tab' || !container) return;
  const focusable = getFocusableElements(container);
  if (!focusable.length) {
    event.preventDefault();
    container.focus();
    return;
  }
  const first = focusable[0];
  const last = focusable[focusable.length - 1];
  if (!container.contains(document.activeElement) || document.activeElement === container) {
    event.preventDefault();
    (event.shiftKey ? last : first).focus();
    return;
  }
  if (event.shiftKey && document.activeElement === first) {
    event.preventDefault();
    last.focus();
  } else if (!event.shiftKey && document.activeElement === last) {
    event.preventDefault();
    first.focus();
  }
}

export function setPageInert(inert) {
  [
    document.querySelector('.container'),
    document.querySelector('.wallpaper-attribution'),
  ].filter(Boolean).forEach((region) => {
    region.inert = inert;
  });
}

export function focusWhenAvailable(...candidates) {
  const flatCandidates = candidates.flat();
  const engineToggle = document.getElementById('engine-toggle');
  const target = [...flatCandidates, engineToggle].find((candidate) => (
    candidate
    && candidate.isConnected
    && !candidate.disabled
    && candidate.getAttribute?.('aria-disabled') !== 'true'
    && !candidate.closest('[hidden], [inert]')
    && candidate.getClientRects().length > 0
  ));
  if (target && typeof target.focus === 'function') target.focus();
}

export function prefersReducedMotion() {
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

export function cancelPendingLayerTransitions(element) {
  const openFrame = pendingOpens.get(element);
  if (openFrame !== undefined) {
    cancelAnimationFrame(openFrame);
    pendingOpens.delete(element);
  }
  const pendingHide = pendingHides.get(element);
  if (pendingHide) {
    clearTimeout(pendingHide.timer);
    element.removeEventListener('transitionend', pendingHide.onEnd);
    pendingHides.delete(element);
  }
}

export function openAnimatedLayer(element, overlay, onOpen) {
  if (!element) return;
  cancelPendingLayerTransitions(element);
  element.classList.remove('is-closing');
  if (overlay) overlay.classList.remove('is-closing');
  element.removeAttribute('hidden');
  if (overlay) overlay.removeAttribute('hidden');
  const frame = requestAnimationFrame(() => {
    pendingOpens.delete(element);
    element.classList.add('is-open');
    if (overlay) overlay.classList.add('is-open');
    if (typeof onOpen === 'function') onOpen();
  });
  pendingOpens.set(element, frame);
}

export function closeAnimatedLayer(element, overlay, timeout, onDone) {
  if (!element || element.hasAttribute('hidden')) return false;
  cancelPendingLayerTransitions(element);
  element.classList.add('is-closing');
  element.classList.remove('is-open');
  if (overlay) {
    overlay.classList.add('is-closing');
    overlay.classList.remove('is-open');
  }
  let finished = false;
  const finish = () => {
    if (finished) return;
    finished = true;
    clearTimeout(timer);
    element.removeEventListener('transitionend', onEnd);
    pendingHides.delete(element);
    element.setAttribute('hidden', '');
    element.classList.remove('is-closing');
    if (overlay) {
      overlay.setAttribute('hidden', '');
      overlay.classList.remove('is-closing');
    }
    if (typeof onDone === 'function') onDone();
  };
  const onEnd = (event) => {
    if (event.target === element && ['opacity', 'transform'].includes(event.propertyName)) finish();
  };
  const timer = setTimeout(finish, timeout);
  pendingHides.set(element, { timer, onEnd });
  element.addEventListener('transitionend', onEnd);
  return true;
}

export function syncRadioOptions(container, selector, dataKey, selectedValue) {
  if (!container) return;
  const options = Array.from(container.querySelectorAll(selector));
  let changed = false;
  let tabbableAssigned = false;
  options.forEach((option) => {
    const selected = option.dataset[dataKey] === selectedValue;
    if (option.classList.contains('active') !== selected) changed = true;
    if (option.getAttribute('role') !== 'radio') option.setAttribute('role', 'radio');
    if (option.getAttribute('aria-checked') !== String(selected)) option.setAttribute('aria-checked', String(selected));
    const tabbable = selected && !option.disabled;
    option.tabIndex = tabbable ? 0 : -1;
    if (tabbable) tabbableAssigned = true;
    option.classList.toggle('active', selected);
  });
  if (!tabbableAssigned) {
    const firstEnabled = options.find((option) => !option.disabled);
    if (firstEnabled) firstEnabled.tabIndex = 0;
  }
  if (changed || !observedSegmentedContainers.has(container)) syncSegmentedIndicator(container);
}

export function enableRadioKeyboard(container, selector) {
  if (!container) return;
  container.addEventListener('keydown', (event) => {
    const current = event.target.closest(selector);
    if (!current) return;
    const options = Array.from(container.querySelectorAll(selector)).filter((option) => !option.disabled);
    const currentIndex = options.indexOf(current);
    if (currentIndex < 0) return;
    let nextIndex = currentIndex;
    if (['ArrowRight', 'ArrowDown'].includes(event.key)) nextIndex = (currentIndex + 1) % options.length;
    else if (['ArrowLeft', 'ArrowUp'].includes(event.key)) nextIndex = (currentIndex - 1 + options.length) % options.length;
    else if (event.key === 'Home') nextIndex = 0;
    else if (event.key === 'End') nextIndex = options.length - 1;
    else return;
    event.preventDefault();
    const target = options[nextIndex];
    target.focus();
    if (target.getAttribute('aria-disabled') !== 'true') {
      target.click();
    }
  });
}
