import { focusWhenAvailable, getFocusableElements, setPageInert } from './modal.js';

const ONBOARDING_STORAGE_KEY = 'willowtab-onboarding-v1';
export const ONBOARDING_STEP_LOCK_MS = 5000;

export function shouldShowChromeFooterStep() {
  if (window.__willowPreferences?.isChromeStore) return true;
  const ua = typeof navigator !== 'undefined' ? (navigator.userAgent || '') : '';
  return /\b(?:Headless)?Chrome\//.test(ua) && !/\bEdg\//.test(ua);
}

export function buildOnboardingSteps() {
  const list = [];
  if (shouldShowChromeFooterStep()) {
    list.push({
      id: 'footer',
      titleKey: 'onboarding.step2.title',
      descKey: 'onboarding.step2.desc',
      spotlightEngine: false,
      showFooterDiagram: true,
      isPracticeStep: false,
    });
  }
  list.push({
    id: 'engine',
    titleKey: 'onboarding.step1.title',
    descKey: 'onboarding.step1.desc',
    spotlightEngine: true,
    showFooterDiagram: false,
    isPracticeStep: true,
  });
  return list;
}

export function initOnboarding({ t }) {
  const backdrop = document.getElementById('onboarding-backdrop');
  const card = document.getElementById('onboarding-card');
  const stepBadge = document.getElementById('onboarding-step-badge');
  const titleEl = document.getElementById('onboarding-title');
  const descEl = document.getElementById('onboarding-desc');
  const visualEl = document.getElementById('onboarding-visual');
  const actionHintEl = document.getElementById('onboarding-action-hint');
  const actionsEl = document.getElementById('onboarding-actions');
  const prevBtn = document.getElementById('onboarding-prev');
  const nextBtn = document.getElementById('onboarding-next');
  const engineToggle = document.getElementById('engine-toggle');
  const engineDropdown = document.getElementById('engine-dropdown');

  if (!card || !stepBadge || !titleEl || !descEl || !nextBtn) {
    return {
      maybeStart() {},
      start() {},
      close() {},
      completeBySettingsOpen() { return false; },
      syncDropdownState() {},
      isSettingsEntryLocked: () => false,
      isOpen: () => false,
    };
  }

  let steps = [];
  let currentStepIndex = 0;
  let active = false;
  let dropdownOpen = false;
  let unlockedStepIds = new Set();
  let lockUntil = 0;
  let lockTimer = null;
  let startedWithCompleted = false;

  function markCompleted() {
    try {
      localStorage.setItem(ONBOARDING_STORAGE_KEY, '1');
    } catch (_) {}
  }

  function hasCompleted() {
    try {
      return localStorage.getItem(ONBOARDING_STORAGE_KEY) === '1';
    } catch (_) {
      return false;
    }
  }

  function clearLockTimer() {
    if (lockTimer !== null) {
      clearTimeout(lockTimer);
      lockTimer = null;
    }
  }

  function getRemainingLockSeconds(step = steps[currentStepIndex]) {
    if (!active || !step || unlockedStepIds.has(step.id)) return 0;
    const remainingMs = lockUntil - Date.now();
    if (remainingMs <= 0) {
      unlockedStepIds.add(step.id);
      lockUntil = 0;
      clearLockTimer();
      return 0;
    }
    return Math.ceil(remainingMs / 1000);
  }

  function isCurrentStepLocked() {
    return getRemainingLockSeconds(steps[currentStepIndex]) > 0;
  }

  function isSettingsEntryLocked() {
    if (!active) return false;
    const step = steps[currentStepIndex];
    if (!step?.isPracticeStep) return true;
    return getRemainingLockSeconds(step) > 0;
  }

  function buildFooterDiagram() {
    const wrap = document.createElement('div');
    wrap.className = 'onboarding-footer-mock';

    const menu = document.createElement('div');
    menu.className = 'onboarding-context-menu';
    const menuItem = document.createElement('span');
    menuItem.className = 'onboarding-menu-item is-highlighted';
    menuItem.textContent = t('onboarding.step2.mockMenu');
    menu.appendChild(menuItem);

    const footerPill = document.createElement('div');
    footerPill.className = 'onboarding-footer-pill';
    const pillLabel = document.createElement('span');
    pillLabel.textContent = t('onboarding.step2.mockFooter');
    footerPill.appendChild(pillLabel);

    wrap.append(menu, footerPill);
    return wrap;
  }

  function renderActionHint(isPracticeStep, remainingSec = 0) {
    if (!actionHintEl) return;
    actionHintEl.textContent = '';
    if (!isPracticeStep) {
      actionHintEl.hidden = true;
      delete actionHintEl.dataset.locked;
      return;
    }
    const locked = remainingSec > 0;
    actionHintEl.dataset.locked = locked ? 'true' : 'false';
    let template;
    if (locked) {
      template = t('onboarding.practiceHintLocked', { seconds: remainingSec });
    } else {
      const key = dropdownOpen ? 'onboarding.practiceHintMenuOpen' : 'onboarding.practiceHint';
      template = t(key);
    }
    const marker = '{shortcut}';
    const parts = template.split(marker);
    parts.forEach((part, index) => {
      if (part) actionHintEl.appendChild(document.createTextNode(part));
      if (index < parts.length - 1) {
        const kbd = document.createElement('kbd');
        kbd.className = 'onboarding-kbd';
        kbd.textContent = 'Alt\u00A0+\u00A0,';
        actionHintEl.appendChild(kbd);
      }
    });
    actionHintEl.hidden = false;
  }

  function getSpotlightBgRegions() {
    return [
      document.querySelector('.clock-section'),
      document.getElementById('search-input'),
      document.getElementById('search-submit'),
      document.querySelector('.wallpaper-attribution'),
    ].filter(Boolean);
  }

  function syncBackgroundInert(step, isActive) {
    const spotlightBgRegions = getSpotlightBgRegions();
    if (!isActive) {
      setPageInert(false);
      spotlightBgRegions.forEach((region) => { region.inert = false; });
      card.setAttribute('aria-modal', 'false');
      return;
    }
    card.setAttribute('aria-modal', 'true');
    if (step?.spotlightEngine) {
      setPageInert(false);
      spotlightBgRegions.forEach((region) => { region.inert = true; });
    } else {
      spotlightBgRegions.forEach((region) => { region.inert = false; });
      setPageInert(true);
    }
  }

  function getAllowedFocusables(step) {
    const allowed = [...getFocusableElements(card)];
    const locked = getRemainingLockSeconds(step) > 0;
    if (
      step?.spotlightEngine
      && !locked
      && engineToggle
      && !engineToggle.disabled
      && !engineToggle.closest('[hidden], [inert]')
      && engineToggle.getClientRects().length > 0
    ) {
      allowed.push(engineToggle);
    }
    return allowed;
  }

  function isTargetAllowed(target, step) {
    if (!target || !(target instanceof Element)) return false;
    if (card.contains(target)) return true;
    const locked = getRemainingLockSeconds(step) > 0;
    if (step?.spotlightEngine && !locked) {
      if (engineToggle && (target === engineToggle || engineToggle.contains(target))) return true;
      if (engineDropdown?.classList.contains('visible') && engineDropdown.contains(target)) return true;
    }
    return false;
  }

  function syncMenuSpotlight(step) {
    if (!engineDropdown) return;
    const locked = getRemainingLockSeconds(step) > 0;
    const shouldHighlight = Boolean(
      active
      && step?.spotlightEngine
      && !locked
      && dropdownOpen
      && engineDropdown.classList.contains('visible'),
    );
    engineDropdown.querySelectorAll('.engine-dropdown-settings').forEach((item) => {
      item.classList.toggle('onboarding-menu-spotlight', shouldHighlight);
      if (shouldHighlight && engineDropdown.scrollHeight > engineDropdown.clientHeight) {
        item.scrollIntoView({ block: 'nearest' });
      }
    });
  }

  function clearCardLayoutOverrides() {
    card.classList.remove('is-anchored', 'is-compact', 'is-micro', 'is-banner');
    card.style.removeProperty('top');
    card.style.removeProperty('left');
    card.style.removeProperty('max-height');
  }

  function placeCardInVerticalSlot({ left, slotTop, slotHeight, anchorToBottom, viewportWidth, margin }) {
    const safeSlot = Math.max(48, Math.floor(slotHeight));
    let rect = card.getBoundingClientRect();
    if (rect.height > safeSlot) {
      card.classList.add('is-compact');
      rect = card.getBoundingClientRect();
    }
    if (rect.height > safeSlot) {
      card.classList.add('is-micro');
      rect = card.getBoundingClientRect();
    }
    if (rect.height > safeSlot && actionHintEl && !actionHintEl.hidden) {
      card.classList.add('is-banner');
      rect = card.getBoundingClientRect();
    }
    if (rect.height > safeSlot) {
      card.style.maxHeight = `${safeSlot}px`;
      rect = card.getBoundingClientRect();
    }
    const finalHeight = Math.min(rect.height, safeSlot);
    const clampedLeft = Math.max(margin, Math.min(left, viewportWidth - rect.width - margin));
    const top = anchorToBottom
      ? Math.max(slotTop, slotTop + safeSlot - finalHeight)
      : slotTop;
    card.style.left = `${Math.round(clampedLeft)}px`;
    card.style.top = `${Math.round(top)}px`;
  }

  function getSteadyElementRect(element) {
    if (!element) return null;
    const parent = element.offsetParent;
    if (parent && element.offsetWidth > 0 && element.offsetHeight > 0) {
      const parentRect = parent.getBoundingClientRect();
      const scaleX = parent.offsetWidth > 0 ? parentRect.width / parent.offsetWidth : 1;
      const scaleY = parent.offsetHeight > 0 ? parentRect.height / parent.offsetHeight : 1;
      const left = parentRect.left + (parent.clientLeft + element.offsetLeft - parent.scrollLeft) * scaleX;
      const top = parentRect.top + (parent.clientTop + element.offsetTop - parent.scrollTop) * scaleY;
      const width = element.offsetWidth * scaleX;
      const height = element.offsetHeight * scaleY;
      return {
        left,
        top,
        width,
        height,
        right: left + width,
        bottom: top + height,
      };
    }
    return element.getBoundingClientRect();
  }

  function onDropdownTransitionEnd(event) {
    if (!active || !dropdownOpen || event.target !== engineDropdown || event.propertyName !== 'transform') return;
    positionCard(steps[currentStepIndex]);
  }

  function positionCard(step) {
    if (!active) return;
    const viewportWidth = window.innerWidth || document.documentElement.clientWidth;
    const viewportHeight = window.innerHeight || document.documentElement.clientHeight;
    clearCardLayoutOverrides();

    const isSpotlight = Boolean(step?.spotlightEngine && engineToggle);
    if (!isSpotlight) {
      return;
    }

    const menuOpen = Boolean(dropdownOpen && engineDropdown?.classList.contains('visible'));
    card.classList.add('is-anchored');
    const anchorEl = engineToggle.querySelector('.search-control-visual') || engineToggle;
    const engineRect = anchorEl.getBoundingClientRect();
    const cardRect = card.getBoundingClientRect();
    const tightViewport = viewportWidth <= 480 || viewportHeight <= 540;
    const margin = tightViewport ? 8 : 16;
    const gap = tightViewport ? 8 : 14;

    if (!engineRect.width || !cardRect.width) {
      clearCardLayoutOverrides();
      return;
    }

    if (menuOpen) {
      const ddRect = getSteadyElementRect(engineDropdown);
      const sideGap = tightViewport ? 10 : 16;
      const obsTop = Math.min(engineRect.top, ddRect.top);
      const obsBottom = Math.max(engineRect.bottom, ddRect.bottom);
      const obsRight = Math.max(engineRect.right, ddRect.right);

      if (ddRect.width && obsRight + sideGap + cardRect.width <= viewportWidth - margin) {
        const left = obsRight + sideGap;
        const maxSideHeight = viewportHeight - margin * 2;
        if (cardRect.height > maxSideHeight) {
          card.classList.add('is-compact');
          card.style.maxHeight = `${Math.max(80, Math.floor(maxSideHeight))}px`;
        }
        const finalRect = card.getBoundingClientRect();
        const top = Math.max(margin, Math.min(engineRect.top, viewportHeight - finalRect.height - margin));
        card.style.left = `${Math.round(left)}px`;
        card.style.top = `${Math.round(top)}px`;
        return;
      }

      const availAbove = obsTop - gap - margin;
      const availBelow = viewportHeight - obsBottom - gap - margin;
      const centeredLeft = (viewportWidth - cardRect.width) / 2;

      if (availAbove >= availBelow) {
        placeCardInVerticalSlot({
          left: centeredLeft,
          slotTop: margin,
          slotHeight: availAbove,
          anchorToBottom: true,
          viewportWidth,
          margin,
        });
      } else {
        placeCardInVerticalSlot({
          left: centeredLeft,
          slotTop: obsBottom + gap,
          slotHeight: availBelow,
          anchorToBottom: false,
          viewportWidth,
          margin,
        });
      }
      return;
    }

    const availBelow = viewportHeight - engineRect.bottom - gap - margin;
    const availAbove = engineRect.top - gap - margin;
    const preferredLeft = engineRect.left - 8;

    if (availBelow >= cardRect.height || (availBelow >= availAbove && availBelow >= 120)) {
      placeCardInVerticalSlot({
        left: preferredLeft,
        slotTop: engineRect.bottom + gap,
        slotHeight: availBelow,
        anchorToBottom: false,
        viewportWidth,
        margin,
      });
      return;
    }

    if (availAbove >= availBelow) {
      placeCardInVerticalSlot({
        left: preferredLeft,
        slotTop: margin,
        slotHeight: availAbove,
        anchorToBottom: true,
        viewportWidth,
        margin,
      });
      return;
    }

    placeCardInVerticalSlot({
      left: preferredLeft,
      slotTop: engineRect.bottom + gap,
      slotHeight: availBelow,
      anchorToBottom: false,
      viewportWidth,
      margin,
    });
  }

  function syncLockUI(step, { justUnlocked = false } = {}) {
    if (!active || !step) return;
    const remainingSec = getRemainingLockSeconds(step);
    const locked = remainingSec > 0;
    const isPractice = Boolean(step.isPracticeStep);

    if (engineToggle) {
      const showSpotlight = Boolean(step.spotlightEngine);
      engineToggle.classList.toggle('onboarding-spotlight', showSpotlight);
      engineToggle.classList.toggle('onboarding-spotlight-locked', showSpotlight && locked);
      if (showSpotlight && locked) {
        engineToggle.setAttribute('aria-disabled', 'true');
      } else {
        engineToggle.removeAttribute('aria-disabled');
      }
    }

    if (prevBtn) prevBtn.hidden = currentStepIndex === 0;

    if (isPractice) {
      nextBtn.hidden = true;
      nextBtn.disabled = true;
      nextBtn.setAttribute('aria-disabled', 'true');
    } else {
      nextBtn.hidden = false;
      nextBtn.disabled = locked;
      nextBtn.setAttribute('aria-disabled', String(locked));
      nextBtn.textContent = locked
        ? t('onboarding.nextLocked', { seconds: remainingSec })
        : t('onboarding.next');
    }

    if (actionsEl) {
      actionsEl.hidden = (prevBtn ? prevBtn.hidden : true) && nextBtn.hidden;
    }

    renderActionHint(isPractice, remainingSec);
    syncMenuSpotlight(step);

    if (justUnlocked) {
      if (isPractice) {
        if (document.activeElement !== prevBtn) {
          engineToggle?.focus();
        }
        requestAnimationFrame(() => {
          if (active && steps[currentStepIndex] === step) positionCard(step);
        });
      } else if (!nextBtn.hidden && !nextBtn.disabled) {
        nextBtn.focus();
      }
    }
  }

  function startLockTimer(step, { syncNow = false } = {}) {
    clearLockTimer();
    if (!active || !step || unlockedStepIds.has(step.id)) {
      lockUntil = 0;
      return;
    }

    const tick = () => {
      lockTimer = null;
      if (!active || steps[currentStepIndex] !== step) return;
      const remainingMs = lockUntil - Date.now();
      if (remainingMs <= 0) {
        unlockedStepIds.add(step.id);
        lockUntil = 0;
        syncLockUI(step, { justUnlocked: true });
        return;
      }
      syncLockUI(step);
      const msToNextSecond = ((remainingMs - 1) % 1000) + 1;
      lockTimer = setTimeout(tick, Math.min(msToNextSecond, 200));
    };

    const remainingMs = lockUntil - Date.now();
    if (remainingMs <= 0) {
      unlockedStepIds.add(step.id);
      lockUntil = 0;
      syncLockUI(step, { justUnlocked: true });
      return;
    }
    if (syncNow) syncLockUI(step);
    const initialDelay = Math.min(((remainingMs - 1) % 1000) + 1, 200);
    lockTimer = setTimeout(tick, initialDelay);
  }

  function scheduleStepLock(step) {
    clearLockTimer();
    if (!step || unlockedStepIds.has(step.id)) {
      lockUntil = 0;
      return;
    }
    lockUntil = Date.now() + ONBOARDING_STEP_LOCK_MS;
    startLockTimer(step);
  }

  function resumeStepLock() {
    if (!active) return;
    if (!startedWithCompleted && hasCompleted()) {
      close(false, { force: true, markDone: false });
      return;
    }
    const step = steps[currentStepIndex];
    if (!step || unlockedStepIds.has(step.id)) return;
    if (!lockUntil) {
      lockUntil = Date.now() + ONBOARDING_STEP_LOCK_MS;
    }
    startLockTimer(step, { syncNow: true });
  }

  function renderStep() {
    const step = steps[currentStepIndex];
    if (!step) return;
    const total = steps.length;

    stepBadge.textContent = total === 1
      ? t('onboarding.badgeSingle')
      : t('onboarding.badge', { step: currentStepIndex + 1, total });
    titleEl.textContent = t(step.titleKey);
    descEl.textContent = t(step.descKey);

    if (visualEl) {
      visualEl.innerHTML = '';
      if (step.showFooterDiagram) {
        visualEl.appendChild(buildFooterDiagram());
        visualEl.hidden = false;
      } else {
        visualEl.hidden = true;
      }
    }

    scheduleStepLock(step);
    syncBackgroundInert(step, true);
    syncLockUI(step);

    const locked = getRemainingLockSeconds(step) > 0;
    if (step.isPracticeStep && !locked && document.activeElement === nextBtn) {
      engineToggle?.focus();
    } else if (!isTargetAllowed(document.activeElement, step)) {
      const allowed = getAllowedFocusables(step);
      (allowed[0] || card).focus();
    }

    requestAnimationFrame(() => positionCard(step));
  }

  function close(restoreFocus = false, { force = false, markDone = true } = {}) {
    if (!active) return;
    if (!force) return;
    active = false;
    dropdownOpen = false;
    lockUntil = 0;
    clearLockTimer();
    if (markDone) markCompleted();
    if (engineToggle) {
      engineToggle.classList.remove('onboarding-spotlight', 'onboarding-spotlight-locked');
      engineToggle.removeAttribute('aria-disabled');
    }
    engineDropdown?.removeEventListener('transitionend', onDropdownTransitionEnd);
    engineDropdown?.querySelectorAll('.onboarding-menu-spotlight').forEach((item) => {
      item.classList.remove('onboarding-menu-spotlight');
    });
    syncBackgroundInert(null, false);
    if (backdrop) backdrop.hidden = true;
    card.classList.remove('is-entering', 'is-step-fade');
    card.hidden = true;
    clearCardLayoutOverrides();
    if (restoreFocus) {
      focusWhenAvailable(document.getElementById('search-input'));
    }
  }

  function completeBySettingsOpen() {
    if (!active || isSettingsEntryLocked()) return false;
    close(false, { force: true, markDone: true });
    return true;
  }

  function syncDropdownState(isOpen) {
    dropdownOpen = Boolean(isOpen);
    if (!active) return;
    const step = steps[currentStepIndex];
    syncMenuSpotlight(step);
    renderActionHint(Boolean(step?.isPracticeStep), getRemainingLockSeconds(step));
    requestAnimationFrame(() => {
      syncMenuSpotlight(step);
      positionCard(step);
    });
  }

  function start() {
    clearLockTimer();
    steps = buildOnboardingSteps();
    currentStepIndex = 0;
    unlockedStepIds = new Set();
    lockUntil = 0;
    startedWithCompleted = hasCompleted();
    active = true;
    dropdownOpen = false;
    engineDropdown?.removeEventListener('transitionend', onDropdownTransitionEnd);
    engineDropdown?.addEventListener('transitionend', onDropdownTransitionEnd);
    if (backdrop) backdrop.hidden = false;
    card.hidden = false;
    card.classList.remove('is-entering');
    void card.offsetWidth;
    card.classList.add('is-entering');
    renderStep();
    const step = steps[currentStepIndex];
    const allowed = getAllowedFocusables(step);
    (allowed[0] || card).focus();
  }

  function maybeStart() {
    const panel = document.getElementById('settings-panel');
    if (hasCompleted() || (panel && !panel.hasAttribute('hidden'))) return;
    start();
  }

  if (engineToggle) {
    const blockLockedEngineInteraction = (event) => {
      if (!active || !isSettingsEntryLocked()) return;
      if (event.type === 'keydown' && !['Enter', ' ', 'ArrowDown', 'ArrowUp'].includes(event.key)) return;
      event.preventDefault();
      event.stopImmediatePropagation();
    };
    engineToggle.addEventListener('click', blockLockedEngineInteraction, true);
    engineToggle.addEventListener('keydown', blockLockedEngineInteraction, true);
  }

  if (prevBtn) {
    prevBtn.addEventListener('click', () => {
      if (currentStepIndex > 0) {
        clearLockTimer();
        currentStepIndex -= 1;
        card.classList.remove('is-step-fade');
        void card.offsetWidth;
        card.classList.add('is-step-fade');
        renderStep();
      }
    });
  }

  nextBtn.addEventListener('click', () => {
    if (isCurrentStepLocked()) return;
    if (currentStepIndex < steps.length - 1) {
      clearLockTimer();
      currentStepIndex += 1;
      card.classList.remove('is-step-fade');
      void card.offsetWidth;
      card.classList.add('is-step-fade');
      renderStep();
    }
  });

  document.addEventListener('keydown', (event) => {
    if (!active) return;
    if (event.key === 'Tab') {
      const step = steps[currentStepIndex];
      const allowed = getAllowedFocusables(step);
      event.preventDefault();
      if (!allowed.length) {
        card.focus();
        return;
      }
      const currentIdx = allowed.indexOf(document.activeElement);
      if (currentIdx === -1) {
        (event.shiftKey ? allowed[allowed.length - 1] : allowed[0]).focus();
      } else {
        const nextIdx = (currentIdx + (event.shiftKey ? -1 : 1) + allowed.length) % allowed.length;
        allowed[nextIdx].focus();
      }
    }
  });

  document.addEventListener('focusin', (event) => {
    if (!active) return;
    const step = steps[currentStepIndex];
    if (!isTargetAllowed(event.target, step)) {
      const allowed = getAllowedFocusables(step);
      (allowed[0] || card).focus();
    }
  });

  window.addEventListener('resize', () => {
    if (!active) return;
    requestAnimationFrame(() => {
      if (active) positionCard(steps[currentStepIndex]);
    });
  });

  window.addEventListener('pagehide', clearLockTimer);
  window.addEventListener('pageshow', () => {
    if (!active) return;
    resumeStepLock();
  });
  document.addEventListener('visibilitychange', () => {
    if (!active) return;
    if (document.hidden) {
      clearLockTimer();
    } else {
      resumeStepLock();
    }
  });
  window.addEventListener('storage', (event) => {
    if (event.storageArea !== localStorage) return;
    if (event.key === ONBOARDING_STORAGE_KEY && event.newValue === '1' && active) {
      close(false, { force: true, markDone: false });
    }
  });

  return {
    maybeStart,
    start,
    close,
    completeBySettingsOpen,
    syncDropdownState,
    isSettingsEntryLocked,
    isOpen: () => active,
  };
}
