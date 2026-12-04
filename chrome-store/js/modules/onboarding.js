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

  function syncMenuSpotlight(step) {
    if (!engineDropdown) return;
    const shouldHighlight = Boolean(active && step?.spotlightEngine && dropdownOpen && engineDropdown.classList.contains('visible'));
    engineDropdown.querySelectorAll('.engine-dropdown-settings').forEach((item) => {
      item.classList.toggle('onboarding-menu-spotlight', shouldHighlight);
    });
  }

  function positionCard(step) {
    if (!active) return;
    const viewportWidth = window.innerWidth || document.documentElement.clientWidth;
    const viewportHeight = window.innerHeight || document.documentElement.clientHeight;
    card.style.removeProperty('top');
    card.style.removeProperty('left');

    const isSpotlight = Boolean(step?.spotlightEngine && engineToggle);
    const menuOpen = Boolean(isSpotlight && dropdownOpen && engineDropdown?.classList.contains('visible'));

    if (!isSpotlight || (!menuOpen && viewportWidth <= 640)) {
      card.classList.remove('is-anchored');
      return;
    }

    card.classList.add('is-anchored');
    const anchorEl = engineToggle.querySelector('.search-control-visual') || engineToggle;
    const engineRect = anchorEl.getBoundingClientRect();
    const cardRect = card.getBoundingClientRect();
    const margin = 16;

    if (menuOpen) {
      const ddRect = engineDropdown.getBoundingClientRect();
      const gap = 16;
      if (ddRect.width && cardRect.width && ddRect.right + gap + cardRect.width <= viewportWidth - margin) {
        const left = ddRect.right + gap;
        const top = Math.max(margin, Math.min(engineRect.top, viewportHeight - cardRect.height - margin));
        card.style.left = `${Math.round(left)}px`;
        card.style.top = `${Math.round(top)}px`;
        return;
      }
      if (cardRect.height && engineRect.top - gap - cardRect.height >= margin) {
        const left = Math.max(margin, Math.min((viewportWidth - cardRect.width) / 2, viewportWidth - cardRect.width - margin));
        const top = engineRect.top - gap - cardRect.height;
        card.style.left = `${Math.round(left)}px`;
        card.style.top = `${Math.round(top)}px`;
        return;
      }
      const left = Math.max(margin, Math.min((viewportWidth - cardRect.width) / 2, viewportWidth - cardRect.width - margin));
      card.style.left = `${Math.round(left)}px`;
      card.style.top = `${margin}px`;
      return;
    }

    const gap = 14;
    if (!engineRect.width || !cardRect.width) {
      card.classList.remove('is-anchored');
      return;
    }
    const left = Math.max(margin, Math.min(engineRect.left - 8, viewportWidth - cardRect.width - margin));
    if (engineRect.bottom + gap + cardRect.height <= viewportHeight - margin) {
      const top = Math.max(margin, engineRect.bottom + gap);
      card.style.left = `${Math.round(left)}px`;
      card.style.top = `${Math.round(top)}px`;
      return;
    }
    if (engineRect.top - gap - cardRect.height >= margin) {
      const top = engineRect.top - gap - cardRect.height;
      card.style.left = `${Math.round(left)}px`;
      card.style.top = `${Math.round(top)}px`;
      return;
    }
    card.classList.remove('is-anchored');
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
    syncMenuSpotlight(step);

    skipBtn.hidden = mandatory;
    if (prevBtn) prevBtn.hidden = currentStepIndex === 0;
    if (openSettingsBtn) openSettingsBtn.hidden = mandatory || !isLast;
    nextBtn.hidden = isMandatoryPractice;
    nextBtn.textContent = t(isLast ? 'onboarding.finish' : 'onboarding.next');

    renderActionHint(isMandatoryPractice);

    if (isMandatoryPractice && document.activeElement === nextBtn) {
      engineToggle?.focus();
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
    if (backdrop) backdrop.hidden = true;
    card.hidden = true;
    card.classList.remove('is-anchored');
    card.style.removeProperty('top');
    card.style.removeProperty('left');
    if (restoreFocus) {
      const searchInput = document.getElementById('search-input');
      searchInput?.focus();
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
    requestAnimationFrame(() => positionCard(step));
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
    if (event.key === 'Escape' && active && !mandatory) {
      event.preventDefault();
      close(true, { markDone: true });
    }
  });

  window.addEventListener('resize', () => {
    if (active) positionCard(steps[currentStepIndex]);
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
