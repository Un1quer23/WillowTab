import { focusWhenAvailable, getFocusableElements, setPageInert } from './modal.js';

const ONBOARDING_STORAGE_KEY = 'willowtab-onboarding-v1';

export function shouldShowChromeFooterStep() {
  if (window.__willowPreferences?.isChromeStore) return true;
  const ua = typeof navigator !== 'undefined' ? (navigator.userAgent || '') : '';
  return /\b(?:Headless)?Chrome\//.test(ua) && !/\bEdg\//.test(ua);
}

export function initOnboarding({ t, onOpenSettings }) {
  const backdrop = document.getElementById('onboarding-backdrop');
  const card = document.getElementById('onboarding-card');
  const stepBadge = document.getElementById('onboarding-step-badge');
  const titleEl = document.getElementById('onboarding-title');
  const descEl = document.getElementById('onboarding-desc');
  const visualEl = document.getElementById('onboarding-visual');
  const actionHintEl = document.getElementById('onboarding-action-hint');
  const skipBtn = document.getElementById('onboarding-skip');
  const prevBtn = document.getElementById('onboarding-prev');
  const openSettingsBtn = document.getElementById('onboarding-open-settings');
  const nextBtn = document.getElementById('onboarding-next');
  const engineToggle = document.getElementById('engine-toggle');
  const engineDropdown = document.getElementById('engine-dropdown');

  if (!card || !stepBadge || !titleEl || !descEl || !nextBtn || !skipBtn) {
    return {
      maybeStart() {},
      start() {},
      close() {},
      completeBySettingsOpen() {},
      syncDropdownState() {},
      isOpen: () => false,
    };
  }

  let steps = [];
  let currentStepIndex = 0;
  let active = false;
  let mandatory = false;
  let dropdownOpen = false;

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

  function buildSteps() {
    const list = [
      {
        id: 'ready',
        titleKey: 'onboarding.step3.title',
        descKey: 'onboarding.step3.desc',
        spotlightEngine: false,
        showFooterDiagram: false,
      },
    ];
    if (shouldShowChromeFooterStep()) {
      list.push({
        id: 'footer',
        titleKey: 'onboarding.step2.title',
        descKey: 'onboarding.step2.desc',
        spotlightEngine: false,
        showFooterDiagram: true,
      });
    }
    list.push({
      id: 'engine',
      titleKey: 'onboarding.step1.title',
      descKey: 'onboarding.step1.desc',
      spotlightEngine: true,
      showFooterDiagram: false,
      isLast: true,
      isPracticeStep: true,
    });
    return list;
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

  function renderActionHint(isMandatoryPractice) {
    if (!actionHintEl) return;
    actionHintEl.textContent = '';
    if (!isMandatoryPractice) {
      actionHintEl.hidden = true;
      return;
    }
    const key = dropdownOpen ? 'onboarding.practiceHintMenuOpen' : 'onboarding.practiceHint';
    const template = t(key);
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
    if (
      step?.spotlightEngine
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
    if (step?.spotlightEngine) {
      if (engineToggle && (target === engineToggle || engineToggle.contains(target))) return true;
      if (engineDropdown?.classList.contains('visible') && engineDropdown.contains(target)) return true;
    }
    return false;
  }

  function syncMenuSpotlight(step) {
    if (!engineDropdown) return;
    const shouldHighlight = Boolean(active && step?.spotlightEngine && dropdownOpen && engineDropdown.classList.contains('visible'));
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
      const ddRect = engineDropdown.getBoundingClientRect();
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

  function renderStep() {
    const step = steps[currentStepIndex];
    if (!step) return;
    const total = steps.length;
    const isLast = currentStepIndex === total - 1;
    const isMandatoryPractice = mandatory && Boolean(step.isPracticeStep);

    stepBadge.textContent = t('onboarding.badge', { step: currentStepIndex + 1, total });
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

    if (engineToggle) {
      engineToggle.classList.toggle('onboarding-spotlight', Boolean(step.spotlightEngine));
    }
    syncBackgroundInert(step, true);
    syncMenuSpotlight(step);

    skipBtn.hidden = mandatory;
    if (prevBtn) prevBtn.hidden = currentStepIndex === 0;
    if (openSettingsBtn) openSettingsBtn.hidden = mandatory || !isLast;
    nextBtn.hidden = isMandatoryPractice;
    nextBtn.textContent = t(isLast ? 'onboarding.finish' : 'onboarding.next');

    renderActionHint(isMandatoryPractice);

    if (isMandatoryPractice && document.activeElement === nextBtn) {
      engineToggle?.focus();
    } else if (!isTargetAllowed(document.activeElement, step)) {
      const allowed = getAllowedFocusables(step);
      (allowed[0] || card).focus();
    }

    requestAnimationFrame(() => positionCard(step));
  }

  function close(restoreFocus = false, { force = false, markDone = true } = {}) {
    if (!active) return;
    if (mandatory && !force) return;
    active = false;
    mandatory = false;
    dropdownOpen = false;
    if (markDone) markCompleted();
    if (engineToggle) engineToggle.classList.remove('onboarding-spotlight');
    engineDropdown?.querySelectorAll('.onboarding-menu-spotlight').forEach((item) => {
      item.classList.remove('onboarding-menu-spotlight');
    });
    syncBackgroundInert(null, false);
    if (backdrop) backdrop.hidden = true;
    card.hidden = true;
    clearCardLayoutOverrides();
    if (restoreFocus) {
      focusWhenAvailable(document.getElementById('search-input'));
    }
  }

  function completeBySettingsOpen() {
    if (!active) return;
    close(false, { force: true, markDone: true });
  }

  function syncDropdownState(isOpen) {
    dropdownOpen = Boolean(isOpen);
    if (!active) return;
    const step = steps[currentStepIndex];
    syncMenuSpotlight(step);
    renderActionHint(mandatory && Boolean(step?.isPracticeStep));
    requestAnimationFrame(() => {
      syncMenuSpotlight(step);
      positionCard(step);
    });
  }

  function start({ mandatory: isMandatory = false } = {}) {
    steps = buildSteps();
    currentStepIndex = 0;
    active = true;
    mandatory = Boolean(isMandatory);
    dropdownOpen = false;
    if (backdrop) backdrop.hidden = false;
    card.hidden = false;
    renderStep();
    if (!nextBtn.hidden) nextBtn.focus();
    else engineToggle?.focus();
  }

  function maybeStart() {
    const panel = document.getElementById('settings-panel');
    if (hasCompleted() || (panel && !panel.hasAttribute('hidden'))) return;
    start({ mandatory: true });
  }

  skipBtn.addEventListener('click', () => {
    if (!mandatory) close(true, { markDone: true });
  });
  backdrop?.addEventListener('click', () => {
    if (!mandatory) close(true, { markDone: true });
  });

  if (prevBtn) {
    prevBtn.addEventListener('click', () => {
      if (currentStepIndex > 0) {
        currentStepIndex -= 1;
        renderStep();
      }
    });
  }

  nextBtn.addEventListener('click', () => {
    if (currentStepIndex < steps.length - 1) {
      currentStepIndex += 1;
      renderStep();
    } else if (!mandatory) {
      close(true, { markDone: true });
    }
  });

  if (openSettingsBtn) {
    openSettingsBtn.addEventListener('click', () => {
      if (mandatory) return;
      close(false, { force: true, markDone: true });
      onOpenSettings?.(engineToggle);
    });
  }

  document.addEventListener('keydown', (event) => {
    if (!active) return;
    if (event.key === 'Escape' && !mandatory && !event.defaultPrevented) {
      event.preventDefault();
      close(true, { markDone: true });
      return;
    }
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

  return {
    maybeStart,
    start,
    close,
    completeBySettingsOpen,
    syncDropdownState,
    isOpen: () => active,
  };
}
