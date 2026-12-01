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
  const skipBtn = document.getElementById('onboarding-skip');
  const prevBtn = document.getElementById('onboarding-prev');
  const openSettingsBtn = document.getElementById('onboarding-open-settings');
  const nextBtn = document.getElementById('onboarding-next');
  const engineToggle = document.getElementById('engine-toggle');

  if (!card || !stepBadge || !titleEl || !descEl || !nextBtn || !skipBtn) {
    return {
      maybeStart() {},
      start() {},
      close() {},
      isOpen: () => false,
    };
  }

  let steps = [];
  let currentStepIndex = 0;
  let active = false;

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
        id: 'engine',
        titleKey: 'onboarding.step1.title',
        descKey: 'onboarding.step1.desc',
        spotlightEngine: true,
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
      id: 'ready',
      titleKey: 'onboarding.step3.title',
      descKey: 'onboarding.step3.desc',
      spotlightEngine: false,
      showFooterDiagram: false,
      isLast: true,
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

  function positionCard(step) {
    if (!active) return;
    const viewportWidth = window.innerWidth || document.documentElement.clientWidth;
    const viewportHeight = window.innerHeight || document.documentElement.clientHeight;
    card.style.removeProperty('top');
    card.style.removeProperty('left');
    card.classList.toggle('is-anchored', Boolean(step?.spotlightEngine && engineToggle && viewportWidth > 640));

    if (!step?.spotlightEngine || !engineToggle || viewportWidth <= 640) {
      return;
    }
    const rect = engineToggle.getBoundingClientRect();
    const cardRect = card.getBoundingClientRect();
    const gap = 14;
    const margin = 16;
    if (!rect.width || !cardRect.width || rect.bottom + gap + cardRect.height > viewportHeight - margin) {
      card.classList.remove('is-anchored');
      return;
    }
    const left = Math.max(margin, Math.min(rect.left - 8, viewportWidth - cardRect.width - margin));
    const top = Math.max(margin, rect.bottom + gap);
    card.style.left = `${Math.round(left)}px`;
    card.style.top = `${Math.round(top)}px`;
  }

  function renderStep() {
    const step = steps[currentStepIndex];
    if (!step) return;
    const total = steps.length;
    const isLast = currentStepIndex === total - 1;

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

    if (prevBtn) prevBtn.hidden = currentStepIndex === 0;
    if (openSettingsBtn) openSettingsBtn.hidden = !isLast;
    nextBtn.textContent = t(isLast ? 'onboarding.finish' : 'onboarding.next');

    requestAnimationFrame(() => positionCard(step));
  }

  function close(restoreFocus = false) {
    if (!active) return;
    active = false;
    markCompleted();
    if (engineToggle) engineToggle.classList.remove('onboarding-spotlight');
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

  function start() {
    steps = buildSteps();
    currentStepIndex = 0;
    active = true;
    if (backdrop) backdrop.hidden = false;
    card.hidden = false;
    renderStep();
    nextBtn.focus();
  }

  function maybeStart() {
    const panel = document.getElementById('settings-panel');
    if (hasCompleted() || (panel && !panel.hasAttribute('hidden'))) return;
    start();
  }

  skipBtn.addEventListener('click', () => close(true));
  backdrop?.addEventListener('click', () => close(true));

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
    } else {
      close(true);
    }
  });

  if (openSettingsBtn) {
    openSettingsBtn.addEventListener('click', () => {
      close(false);
      onOpenSettings?.(engineToggle);
    });
  }

  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && active) {
      event.preventDefault();
      close(true);
    }
  });

  window.addEventListener('resize', () => {
    if (active) positionCard(steps[currentStepIndex]);
  });

  return {
    maybeStart,
    start,
    close,
    isOpen: () => active,
  };
}
