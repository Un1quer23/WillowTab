export function initSearch({ openSettings, onEngineDropdownToggle } = {}) {
  const preferences = window.__willowPreferences;
  const { isChromeStore } = preferences;
  const t = (key, vars) => (window.__i18n ? window.__i18n.t(key, vars) : key);

  const ENGINES = [
    {
      id: 'google',
      name: 'Google',
      url: 'https://www.google.com/search?q=',
      suggestUrl: 'https://suggestqueries.google.com/complete/search?client=chrome&q=',
      iconClass: 'engine-icon-google',
      logo: '<svg viewBox="1 1 22 22" fill="none"><path d="M19.76 10.77L19.67 10.42H12.23V13.58H16.68C16.4317 14.5443 15.8672 15.3974 15.0767 16.0029C14.2863 16.6084 13.3156 16.9313 12.32 16.92C11.0208 16.9093 9.77254 16.4135 8.81999 15.53C8.35174 15.0685 7.97912 14.5191 7.72344 13.9134C7.46777 13.3077 7.33407 12.6575 7.33 12C7.34511 10.6795 7.86792 9.41544 8.79 8.47002C9.7291 7.58038 10.9764 7.08932 12.27 7.10002C13.3779 7.10855 14.4446 7.52101 15.27 8.26002L17.47 6.00002C16.02 4.70638 14.1432 3.9941 12.2 4.00002C11.131 3.99367 10.0713 4.19793 9.08127 4.60115C8.09125 5.00436 7.19034 5.59863 6.43 6.35002C4.98369 7.8523 4.16827 9.85182 4.15152 11.9371C4.13478 14.0224 4.918 16.0347 6.34 17.56C7.12784 18.3449 8.06422 18.965 9.09441 19.3839C10.1246 19.8029 11.2279 20.0123 12.34 20C13.3484 20.0075 14.3479 19.8102 15.2779 19.42C16.2078 19.0298 17.0488 18.4549 17.75 17.73C19.1259 16.2171 19.8702 14.2347 19.83 12.19C19.8408 11.7156 19.8174 11.2411 19.76 10.77Z" fill="currentColor"/></svg>',
      parseSuggestions(data) {
        return (data && data[1]) ? data[1] : [];
      },
    },
    {
      id: 'baidu',
      get name() { return t('engine.baidu') === 'engine.baidu' ? '百度' : t('engine.baidu'); },
      url: 'https://www.baidu.com/s?wd=',
      suggestUrl: 'https://www.baidu.com/sugrec?prod=pc&wd=',
      iconClass: 'engine-icon-baidu',
      logo: '<svg viewBox="1 1 22 22" fill="currentColor"><g transform="translate(3.65 3.55) scale(0.535)"><path d="M11.156 22.427c-0.597 0.171-1.071 0.596-1.307 1.147l-0.005 0.013c-0.119 0.297-0.187 0.641-0.187 1.001 0 0.207 0.023 0.409 0.066 0.603l-0.003-0.018c0.161 0.759 0.782 1.335 1.551 1.429l0.009 0.001h1.712v-4.174zM17.977 20.994v4.85c0.12 0.516 0.765 0.61 0.765 0.61h2.017v-5.427h2.111v7.225h-4.892c-1.896-0.487-1.987-1.831-1.987-1.831v-5.395zM13.023 18.007l1.927 0.030v10.243h-4.251c-1.144-0.183-2.1-0.864-2.652-1.809l-0.010-0.018c-0.27-0.584-0.427-1.268-0.427-1.988 0-0.333 0.034-0.658 0.098-0.971l-0.005 0.031c0.385-1.436 1.57-2.517 3.037-2.742l0.021-0.003h2.262zM15.815 13.208c-1.754 0.075-3.271 1.020-4.14 2.411l-0.013 0.022c-1.108 1.613-2.393 2.997-3.852 4.174l-0.037 0.029c-0.312 0.386-4.511 2.644-3.579 6.773 0.228 2.191 1.996 3.903 4.192 4.044l0.013 0.001c0.376 0.027 0.815 0.043 1.257 0.043 1.401 0 2.766-0.157 4.078-0.454l-0.123 0.023c0.688-0.153 1.478-0.24 2.289-0.24 1.040 0 2.046 0.144 3 0.412l-0.078-0.019s6.539 2.184 8.329-2.019c0.415-0.734 0.659-1.612 0.659-2.546 0-1.514-0.641-2.878-1.666-3.835l-0.003-0.003c-2.234-1.761-4.18-3.732-5.86-5.917l-0.058-0.078c-0.852-1.624-2.492-2.733-4.397-2.82l-0.011-0zM26.142 10.112c-2.884 0-3.27 2.648-3.27 4.519 0 1.787 0.151 4.28 3.734 4.201s3.19-4.046 3.19-4.984c-0.021-2.026-1.635-3.669-3.648-3.736l-0.006-0zM5.481 7.921q-0.098 0.002-0.195 0.010c-2.647 0.237-3.034 4.049-3.034 4.049-0.359 1.762 0.857 5.53 4.12 4.829 3.27-0.701 2.827-4.599 2.728-5.451-0.313-1.819-1.775-3.219-3.599-3.435l-0.020-0.002zM21.222 1.747c-1.648-0.018-3.539 2.493-3.723 4.165-0.234 2.181 0.312 4.357 2.723 4.667 2.416 0.312 3.968-2.257 4.276-4.204 0.014-0.133 0.023-0.287 0.023-0.444 0-1.916-1.23-3.544-2.943-4.138l-0.031-0.009c-0.098-0.023-0.21-0.037-0.326-0.037h-0zM12.444 1.004c-1.804 0-3.267 2.072-3.267 4.632 0 2.563 1.463 4.636 3.268 4.636 1.807 0 3.267-2.073 3.267-4.636-0.001-2.561-1.461-4.632-3.268-4.632z"/></g></svg>',
      parseSuggestions(data) {
        return (data && data.g) ? data.g.map((item) => item.q) : [];
      },
    },
    {
      id: 'bing',
      name: 'Bing',
      url: 'https://www.bing.com/search?q=',
      suggestUrl: 'https://api.bing.com/osjson.aspx?query=',
      iconClass: 'engine-icon-bing',
      logo: '<svg viewBox="1 1 22 22" fill="currentColor"><g transform="translate(5.58 4) scale(0.801)"><path d="M15.973 8.57a.483.483 0 0 0-.317-.434L6.273 5.23c-.175-.054-.255.039-.178.206L7.84 9.269c.077.168.276.367.442.443l2.394 1.096c.166.076.17.209.008.295L.47 16.535c-.161.086-.182.056-.046-.067l3.924-3.534a.86.86 0 0 0 .248-.558L4.6 1.664a.484.484 0 0 0-.318-.435L.355.014C.18-.04.037.067.037.252v16.25c0 .185.122.423.272.529l3.99 2.827c.15.106.4.115.557.02l10.832-6.523a.658.658 0 0 0 .286-.507V8.57z"/></g></svg>',
      parseSuggestions(data) {
        return (data && data[1]) ? data[1] : [];
      },
    },
    {
      id: 'duckduckgo',
      name: 'DuckDuckGo',
      url: 'https://duckduckgo.com/?q=',
      suggestUrl: 'https://duckduckgo.com/ac/?q=',
      iconClass: 'engine-icon-duckduckgo',
      logo: '<svg viewBox="1 1 22 22" fill="none"><g transform="translate(2.4 2.4) scale(0.100)" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="12"><path d="M96 170c40.869 0 74-33.131 74-74 0-40.87-33.131-74-74-74S22 55.13 22 96c0 40.869 33.131 74 74 74Z"/><path d="M80 166 64.844 94.354C61.318 77.686 74.033 62 91.07 62v0c12.301 0 23.023 8.372 26.006 20.305L118 86c6 28-28 14-20 40s16 38 16 38M90 62c-2-8-10-12-18-12"/><path d="M118 100c6 0 14-2 20-6m-34 18c6 4 16 6 27 4"/></g></svg>',
      parseSuggestions(data) {
        if (Array.isArray(data) && data.length > 0 && typeof data[0] === 'object') {
          return data.map((item) => item.phrase);
        }
        return (data && data[1]) ? data[1].map((item) => item.phrase) : [];
      },
    },
  ];

  if (isChromeStore) {
    ENGINES.unshift({
      id: 'default',
      get name() {
        const translated = t('engine.default');
        if (translated !== 'engine.default') return translated;
        const lang = window.__i18n?.lang || document.documentElement.lang || navigator.language || '';
        const isZh = String(lang).toLowerCase().startsWith('zh');
        return isZh ? '浏览器默认' : 'Browser Default';
      },
      url: '',
      suggestUrl: '',
      iconClass: 'engine-icon-default',
      logo: '<svg viewBox="1 1 22 22" fill="none"><g transform="translate(3.05 3.05) scale(0.746)" stroke="currentColor" stroke-width="2.05" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><line x1="2" y1="12" x2="22" y2="12"/><path d="M12 2a15.3 15.3 0 0 1 4 10 15.3 15.3 0 0 1-4 10 15.3 15.3 0 0 1-4-10 15.3 15.3 0 0 1 4-10z"/></g></svg>',
    });
  }

  const STORAGE_KEY = 'search-engine';
  const permissionApi = isChromeStore ? globalThis.chrome?.permissions : null;
  const SUGGESTION_ORIGINS = ENGINES.filter((engine) => engine.suggestUrl).map(suggestionOrigin);
  const availabilityListeners = new Set();

  const toggle = document.getElementById('engine-toggle');
  const engineDropdown = document.getElementById('engine-dropdown');
  const suggestionsEl = document.getElementById('suggestions-dropdown');
  const form = document.getElementById('search-form');
  const input = document.getElementById('search-input');
  const clearBtn = document.getElementById('search-clear-btn');
  const motto = document.getElementById('search-motto');
  const stage = document.getElementById('newtab-stage');
  const wrapper = document.querySelector('.search-input-wrapper');

  let activeIndex = 0;
  let selectedMenuIndex = 0;
  let selectedSuggestIndex = -1;
  let abortController = null;
  let suggestionRequestId = 0;
  let debounceTimer = null;
  let dropdownFocusTimer = null;
  let dropdownExit = null;
  let composing = false;
  let displayedSuggestions = null;
  let suggestionsEnabled = false;
  let availabilityRequest = 0;
  let permissionRequestPending = false;
  let closingSuggestions = false;

  function readSavedEngineIndex() {
    try {
      const saved = localStorage.getItem(STORAGE_KEY);
      if (saved) {
        const idx = ENGINES.findIndex((e) => e.id === saved);
        if (idx !== -1) return idx;
      }
    } catch (_) {}
    return 0;
  }

  activeIndex = readSavedEngineIndex();

  function renderEngineDropdown() {
    const items = ENGINES.map((engine, i) => `
      <li role="none">
        <button type="button" class="engine-dropdown-item ${i === activeIndex ? 'active' : ''}" data-index="${i}" role="menuitemradio" aria-checked="${i === activeIndex}" tabindex="-1">
          <span class="engine-dropdown-name">${engine.name}</span>
        </button>
      </li>
    `).join('');

    const isZh = (document.documentElement.lang || navigator.language || '').toLowerCase().startsWith('zh');
    const settingsLabel = t('search.settings') === 'search.settings' ? (isZh ? '设置' : 'Settings') : t('search.settings');
    const gearIcon = '<svg class="engine-dropdown-icon" aria-hidden="true" viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 0 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 0 1-2.83-2.83l.06-.06A1.65 1.65 0 0 0 4.68 15a1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 0 1 2.83-2.83l.06.06A1.65 1.65 0 0 0 9 4.68a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 0 1 2.83 2.83l-.06.06A1.65 1.65 0 0 0 19.4 9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"/></svg>';
    const suffix = `
      <li class="engine-dropdown-separator" role="separator"></li>
      <li role="none">
        <button type="button" class="engine-dropdown-item engine-dropdown-settings" data-action="settings" role="menuitem" tabindex="-1">
          ${gearIcon}
          <span class="engine-dropdown-name">${settingsLabel}</span>
          <kbd class="engine-dropdown-kbd" aria-hidden="true">Alt ,</kbd>
        </button>
      </li>
    `;

    engineDropdown.innerHTML = items + suffix;
  }

  function getEngineMenuItems() {
    return Array.from(engineDropdown.querySelectorAll('[role="menuitemradio"], [role="menuitem"]'));
  }

  function focusEngineMenuItem(index) {
    const items = getEngineMenuItems();
    if (!items.length) return;
    selectedMenuIndex = (index + items.length) % items.length;
    items.forEach((item, itemIndex) => {
      item.tabIndex = itemIndex === selectedMenuIndex ? 0 : -1;
    });
    items[selectedMenuIndex].focus();
  }

  function clearEngineDropdownBounds() {
    delete engineDropdown.dataset.placement;
    engineDropdown.style.removeProperty('top');
    engineDropdown.style.removeProperty('bottom');
    engineDropdown.style.removeProperty('margin-top');
    engineDropdown.style.removeProperty('margin-bottom');
    engineDropdown.style.removeProperty('max-height');
    engineDropdown.style.removeProperty('overflow-y');
  }

  function syncEngineDropdownBounds() {
    if (!engineDropdown.classList.contains('visible')) return;
    clearEngineDropdownBounds();
    const wrapperRect = wrapper.getBoundingClientRect();
    const stageRect = stage ? stage.getBoundingClientRect() : null;
    const scale = stage && stage.clientHeight > 0 && stageRect && stageRect.height > 0
      ? stageRect.height / stage.clientHeight
      : 1;
    const topEdge = stageRect ? Math.max(stageRect.top, 0) : 0;
    const bottomEdge = stageRect ? Math.min(stageRect.bottom, window.innerHeight) : window.innerHeight;
    const spaceBelow = Math.floor((bottomEdge - wrapperRect.bottom) / scale - 14);
    const spaceAbove = Math.floor((wrapperRect.top - topEdge) / scale - 14);
    const naturalHeight = engineDropdown.scrollHeight || 220;

    if (spaceBelow >= naturalHeight || (spaceBelow >= spaceAbove && spaceBelow >= 120)) {
      engineDropdown.dataset.placement = 'bottom';
      engineDropdown.style.top = '100%';
      engineDropdown.style.bottom = 'auto';
      engineDropdown.style.marginTop = '6px';
      engineDropdown.style.marginBottom = '0';
      if (spaceBelow < naturalHeight) {
        engineDropdown.style.maxHeight = `${Math.max(88, spaceBelow)}px`;
        engineDropdown.style.overflowY = 'auto';
      }
      return;
    }

    if (spaceAbove > spaceBelow) {
      engineDropdown.dataset.placement = 'top';
      engineDropdown.style.top = 'auto';
      engineDropdown.style.bottom = '100%';
      engineDropdown.style.marginTop = '0';
      engineDropdown.style.marginBottom = '6px';
      if (spaceAbove < naturalHeight) {
        engineDropdown.style.maxHeight = `${Math.max(88, spaceAbove)}px`;
        engineDropdown.style.overflowY = 'auto';
      }
      return;
    }

    engineDropdown.dataset.placement = 'bottom';
    engineDropdown.style.top = '100%';
    engineDropdown.style.bottom = 'auto';
    engineDropdown.style.marginTop = '6px';
    engineDropdown.style.marginBottom = '0';
    engineDropdown.style.maxHeight = `${Math.max(88, spaceBelow)}px`;
    engineDropdown.style.overflowY = 'auto';
  }

  function openEngineDropdown(source = 'pointer', focusIndex = activeIndex) {
    cancelSuggestions();
    clearTimeout(dropdownFocusTimer);
    dropdownFocusTimer = null;
    selectedMenuIndex = focusIndex;
    renderEngineDropdown();
    dropdownExit = null;
    engineDropdown.dataset.openSource = source;
    engineDropdown.classList.add('visible');
    syncEngineDropdownBounds();
    toggle.setAttribute('aria-expanded', 'true');
    onEngineDropdownToggle?.(true);
    dropdownFocusTimer = setTimeout(() => {
      dropdownFocusTimer = null;
      if (!engineDropdown.classList.contains('visible')) return;
      const items = getEngineMenuItems();
      const targetIndex = (source === 'pointer' && toggle.classList.contains('onboarding-spotlight') && items.length > 0)
        ? items.length - 1
        : selectedMenuIndex;
      focusEngineMenuItem(targetIndex);
    }, source === 'keyboard' ? 0 : 50);
  }

  function closeEngineDropdown() {
    clearTimeout(dropdownFocusTimer);
    dropdownFocusTimer = null;
    const wasVisible = engineDropdown.classList.contains('visible');
    engineDropdown.classList.remove('visible');
    if (wasVisible) {
      // Leave placement and clipping intact until the last visible frame.
      const exit = engineDropdown.getAnimations().find((anim) => anim.transitionProperty === 'opacity');
      if (exit) {
        dropdownExit = exit;
        const finish = () => {
          if (dropdownExit !== exit) return;
          dropdownExit = null;
          clearEngineDropdownBounds();
        };
        exit.finished.then(finish, finish);
      } else {
        clearEngineDropdownBounds();
      }
    }
    toggle.setAttribute('aria-expanded', 'false');
    getEngineMenuItems().forEach((item) => { item.tabIndex = -1; });
    if (wasVisible) onEngineDropdownToggle?.(false);
  }

  function updateToggleIcon(animate = false) {
    const engine = ENGINES[activeIndex];
    if (!engine) return;
    const label = t('search.toggleEngineCurrent', { name: engine.name });
    toggle.setAttribute('aria-label', label);
    toggle.setAttribute('title', label);
    if (!engine.logo) return;
    toggle.innerHTML = `<span class="search-control-visual" aria-hidden="true">${engine.logo}</span>`;
    const svg = toggle.querySelector('svg');
    if (svg) {
      svg.classList.add('engine-icon', engine.iconClass);
      if (animate) {
        svg.classList.add('is-switching');
        svg.addEventListener('animationend', () => {
          svg.classList.remove('is-switching');
        }, { once: true });
      }
    }
  }

  function selectEngine(index) {
    const changed = index !== activeIndex;
    cancelSuggestions();
    activeIndex = index;
    try {
      localStorage.setItem(STORAGE_KEY, ENGINES[index].id);
    } catch (_) {}
    updateToggleIcon(changed);
    closeEngineDropdown();
    input.focus();
    refreshAvailability();
  }

  function resetSuggestions() {
    suggestionsEl.scrollTop = 0;
    suggestionsEl.replaceChildren();
    displayedSuggestions = null;
    selectedSuggestIndex = -1;
    input.removeAttribute('aria-activedescendant');
  }

  function closeSuggestions() {
    suggestionsEl.hidden = true;
    suggestionsEl.removeAttribute('aria-busy');
    resetSuggestions();
    wrapper.classList.remove('has-suggestions');
    wrapper.style.removeProperty('--suggestions-max-height');
    wrapper.style.removeProperty('--suggestions-height');
    input.setAttribute('aria-expanded', 'false');
  }

  function syncSuggestionBounds() {
    if (suggestionsEl.hidden) return;
    const wrapperRect = wrapper.getBoundingClientRect();
    const stageRect = stage ? stage.getBoundingClientRect() : null;
    const scale = stage && stage.clientHeight > 0 && stageRect && stageRect.height > 0
      ? stageRect.height / stage.clientHeight
      : 1;
    const bottomEdge = stageRect ? Math.min(stageRect.bottom, window.innerHeight) : window.innerHeight;
    const available = Math.floor((bottomEdge - wrapperRect.bottom) / scale - 16);
    wrapper.style.setProperty('--suggestions-max-height', `${Math.max(44, available)}px`);
  }

  function syncSuggestionHeight() {
    if (suggestionsEl.hidden) return;
    wrapper.style.setProperty('--suggestions-height', `${suggestionsEl.offsetHeight}px`);
  }

  function showSuggestions() {
    suggestionsEl.removeAttribute('aria-busy');
    suggestionsEl.hidden = false;
    wrapper.classList.add('has-suggestions');
    syncSuggestionBounds();
    syncSuggestionHeight();
    input.setAttribute('aria-expanded', 'true');
  }

  function doSearch(query) {
    const q = query.trim();
    if (!q) return;
    cancelSuggestions();
    if (ENGINES[activeIndex].id === 'default') {
      globalThis.chrome?.search?.query({ text: q, disposition: 'CURRENT_TAB' });
      return;
    }
    window.location.href = ENGINES[activeIndex].url + encodeURIComponent(q);
  }

  function escapeHtml(str) {
    const div = document.createElement('div');
    div.textContent = str;
    return div.innerHTML;
  }

  function formatSuggestionMarkup(text, query) {
    const q = String(query || '').trim();
    if (!q) return escapeHtml(text);
    const lowerText = text.toLocaleLowerCase();
    const lowerQuery = q.toLocaleLowerCase();
    const matchIndex = lowerText.indexOf(lowerQuery);
    if (matchIndex === -1) {
      return `<span class="suggest-completion">${escapeHtml(text)}</span>`;
    }
    const before = text.slice(0, matchIndex);
    const matched = text.slice(matchIndex, matchIndex + q.length);
    const after = text.slice(matchIndex + q.length);
    let html = '';
    if (before) html += `<span class="suggest-completion">${escapeHtml(before)}</span>`;
    if (matched) html += `<span class="suggest-match">${escapeHtml(matched)}</span>`;
    if (after) html += `<span class="suggest-completion">${escapeHtml(after)}</span>`;
    return html || escapeHtml(text);
  }

  function renderSuggestions(suggestions, query, engine) {
    selectedSuggestIndex = -1;
    if (!suggestions || suggestions.length === 0) {
      closeSuggestions();
      return;
    }
    suggestionsEl.innerHTML = suggestions.map((text, i) => `
      <li id="suggestion-${i}" class="suggest-item ${i === selectedSuggestIndex ? 'active' : ''}" data-index="${i}" role="option" aria-selected="${i === selectedSuggestIndex}">
        <svg class="suggest-icon" aria-hidden="true" viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round">
          <circle cx="11" cy="11" r="8"/><path d="M21 21l-4.35-4.35"/>
        </svg>
        <span class="suggest-text">${formatSuggestionMarkup(text, query)}</span>
      </li>
    `).join('');
    suggestionsEl.scrollTop = 0;
    displayedSuggestions = { query, engineId: engine.id };
    showSuggestions();
  }

  function suggestionOrigin(engine) {
    return new URL(engine.suggestUrl).origin + '/*';
  }

  function savedSuggestions() {
    try {
      const { value, version, failed } = preferences.readEntry('enableSuggestions');
      if (failed || version === null) {
        return { enabled: false, version: version ?? null };
      }
      return { enabled: value === undefined ? !isChromeStore : value === true, version };
    } catch (_) {
      return { enabled: false, version: null };
    }
  }

  async function hasPermission(origins) {
    try {
      return await permissionApi.contains({ origins });
    } catch (_) {
      return false;
    }
  }

  async function refreshAvailability() {
    const request = ++availabilityRequest;
    cancelSuggestions();
    const { enabled } = savedSuggestions();
    const engine = ENGINES[activeIndex];
    const available = enabled && (!isChromeStore || await hasPermission(
      engine.suggestUrl ? [suggestionOrigin(engine)] : SUGGESTION_ORIGINS,
    ));
    if (request !== availabilityRequest) return;
    suggestionsEnabled = available;
    availabilityListeners.forEach((listener) => listener());
  }

  async function toggleSuggestions() {
    if (permissionRequestPending || closingSuggestions) return;
    const turningOn = !suggestionsEnabled;
    try {
      if (!isChromeStore) {
        preferences.write('enableSuggestions', turningOn);
        return;
      }
      if (!turningOn) {
        closingSuggestions = true;
        cancelSuggestions();
        await navigator.locks.request('willowtab-search-suggestions', async () => {
          preferences.write('enableSuggestions', false);
          await permissionApi.remove({ origins: SUGGESTION_ORIGINS });
        });
        return;
      }
      const { version } = savedSuggestions();
      if (version === null) return;
      permissionRequestPending = true;
      const granted = await permissionApi.request({ origins: SUGGESTION_ORIGINS });
      if (granted) {
        // The prompt waits outside the lock so another tab can turn suggestions off.
        await navigator.locks.request('willowtab-search-suggestions', async () => {
          const current = savedSuggestions();
          if (current.version === version) {
            try {
              preferences.write('enableSuggestions', true);
            } catch (writeErr) {
              await permissionApi.remove({ origins: SUGGESTION_ORIGINS }).catch(() => {});
              throw writeErr;
            }
          } else if (!current.enabled) {
            await permissionApi.remove({ origins: SUGGESTION_ORIGINS });
          }
        });
      }
    } catch (_) {
      // Sending a request still requires a saved preference and permission for its host.
    } finally {
      permissionRequestPending = false;
      closingSuggestions = false;
      refreshAvailability();
    }
  }

  function invalidateRequest() {
    clearTimeout(debounceTimer);
    debounceTimer = null;
    abortController?.abort();
    abortController = null;
    suggestionRequestId += 1;
  }

  function cancelSuggestions() {
    invalidateRequest();
    closeSuggestions();
  }

  function canUseSuggestions(query, engineId) {
    return document.activeElement === input && !document.hidden && !composing && !closingSuggestions &&
      !engineDropdown.classList.contains('visible') && ENGINES[activeIndex].id === engineId &&
      input.value.trim() === query && savedSuggestions().enabled;
  }

  async function fetchSuggestions(query, requestId) {
    const engine = ENGINES[activeIndex];
    const isCurrentRequest = () => requestId === suggestionRequestId && canUseSuggestions(query, engine.id);
    if (!engine.suggestUrl || !isCurrentRequest()) return;
    if (isChromeStore && !(await hasPermission([suggestionOrigin(engine)]))) {
      if (isCurrentRequest()) cancelSuggestions();
      return;
    }
    if (!isCurrentRequest()) return;
    const controller = new AbortController();
    abortController = controller;
    try {
      const response = await fetch(engine.suggestUrl + encodeURIComponent(query), { signal: controller.signal });
      if (!isCurrentRequest()) return;
      if (!response.ok) return closeSuggestions();
      const data = await response.json();
      if (!isCurrentRequest()) return;
      const suggestions = engine.parseSuggestions(data).filter((item) => typeof item === 'string' && item.trim());
      renderSuggestions(suggestions.slice(0, 8), query, engine);
    } catch (error) {
      if (error.name !== 'AbortError' && isCurrentRequest()) closeSuggestions();
    } finally {
      if (abortController === controller) abortController = null;
    }
  }

  function readMottoConfig() {
    let mode = 'default';
    let text = '';
    try {
      const modeEntry = preferences.readEntry('searchMottoMode').value;
      if (modeEntry === 'default' || modeEntry === 'custom' || modeEntry === 'none') {
        mode = modeEntry;
      }
      text = String(preferences.readEntry('searchMottoText').value ?? '').trim().slice(0, 60);
    } catch (_) {
      mode = 'default';
      text = '';
    }
    return { mode, text };
  }

  const CJK_CHAR_RE = /[\u3400-\u9fff\uf900-\ufaff\u3000-\u303f\uff00-\uffef]/;

  function syncClearButton() {
    const hasValue = input.value.length > 0;
    if (wrapper) wrapper.classList.toggle('has-value', hasValue);
    if (clearBtn) clearBtn.hidden = !hasValue;
  }

  function syncMottoVisibility() {
    syncClearButton();
    if (!motto) return;
    const { mode, text } = readMottoConfig();
    let display = '';
    if (mode === 'custom') {
      display = text;
    } else if (mode === 'default') {
      display = t('search.motto');
    }
    motto.textContent = display;
    if (CJK_CHAR_RE.test(display)) {
      motto.dataset.cjk = 'true';
    } else {
      delete motto.dataset.cjk;
    }
    motto.hidden = !display || input.value.length > 0;
  }

  function onInput(event) {
    syncMottoVisibility();
    invalidateRequest();
    const query = input.value.trim();
    const engine = ENGINES[activeIndex];
    if (query.length < 2 || event?.isComposing || !engine.suggestUrl || !canUseSuggestions(query, engine.id)) {
      return closeSuggestions();
    }
    // Preserve the open list's geometry during debounce, never its selectable results.
    if (!suggestionsEl.hidden) {
      suggestionsEl.setAttribute('aria-busy', 'true');
      resetSuggestions();
    }
    const requestId = suggestionRequestId;
    debounceTimer = setTimeout(() => {
      debounceTimer = null;
      fetchSuggestions(query, requestId);
    }, 250);
  }

  toggle.addEventListener('click', (e) => {
    e.stopPropagation();
    if (engineDropdown.classList.contains('visible')) {
      closeEngineDropdown();
    } else {
      openEngineDropdown(e.detail === 0 ? 'keyboard' : 'pointer');
    }
  });

  toggle.addEventListener('keydown', (e) => {
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
    e.preventDefault();
    openEngineDropdown('keyboard', e.key === 'ArrowDown' ? 0 : -1);
  });

  engineDropdown.addEventListener('click', (e) => {
    const settingsItem = e.target.closest('.engine-dropdown-settings');
    if (settingsItem) {
      closeEngineDropdown();
      toggle.focus();
      if (typeof openSettings === 'function') openSettings(toggle);
      else window.__settingsPanel?.open(toggle);
      return;
    }
    const item = e.target.closest('.engine-dropdown-item');
    if (!item) return;
    selectEngine(parseInt(item.dataset.index, 10));
  });

  engineDropdown.addEventListener('keydown', (e) => {
    if (!engineDropdown.classList.contains('visible')) return;
    const items = getEngineMenuItems();
    const currentIndex = Math.max(0, items.indexOf(document.activeElement));
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      focusEngineMenuItem(currentIndex + 1);
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      focusEngineMenuItem(currentIndex - 1);
    } else if (e.key === 'Home') {
      e.preventDefault();
      focusEngineMenuItem(0);
    } else if (e.key === 'End') {
      e.preventDefault();
      focusEngineMenuItem(items.length - 1);
    } else if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      document.activeElement.click();
    } else if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      closeEngineDropdown();
      toggle.focus();
    } else if (e.key === 'Tab') {
      closeEngineDropdown();
    }
  });

  suggestionsEl.addEventListener('mousedown', (event) => {
    event.preventDefault();
  });

  suggestionsEl.addEventListener('click', (e) => {
    const item = e.target.closest('.suggest-item');
    if (!item || !displayedSuggestions || !canUseSuggestions(displayedSuggestions.query, displayedSuggestions.engineId)) return;
    const text = item.querySelector('.suggest-text').textContent;
    doSearch(text);
  });

  document.addEventListener('click', (e) => {
    if (engineDropdown.classList.contains('visible') &&
        !toggle.contains(e.target) && !engineDropdown.contains(e.target)) {
      closeEngineDropdown();
    }
    if (!suggestionsEl.hidden && !input.contains(e.target) && !suggestionsEl.contains(e.target)) {
      closeSuggestions();
    }
  });

  if (clearBtn) {
    clearBtn.addEventListener('mousedown', (event) => {
      event.preventDefault();
    });
    clearBtn.addEventListener('click', () => {
      input.value = '';
      cancelSuggestions();
      syncMottoVisibility();
      input.focus();
    });
  }

  input.addEventListener('input', onInput);
  input.addEventListener('blur', cancelSuggestions);
  input.addEventListener('compositionstart', () => {
    composing = true;
    cancelSuggestions();
  });
  input.addEventListener('compositionend', () => {
    composing = false;
    onInput();
  });
  window.addEventListener('blur', cancelSuggestions);
  window.addEventListener('pagehide', () => {
    clearTimeout(dropdownFocusTimer);
    dropdownFocusTimer = null;
    cancelSuggestions();
  });
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) cancelSuggestions();
  });

  function isSuggestionItemFullyVisible(item) {
    if (!item || suggestionsEl.hidden) return false;
    const listRect = suggestionsEl.getBoundingClientRect();
    const itemRect = item.getBoundingClientRect();
    if (listRect.height <= 0 || itemRect.height <= 0) return false;
    const viewportBottom = window.innerHeight || document.documentElement.clientHeight;
    return itemRect.top >= listRect.top - 1
      && itemRect.bottom <= listRect.bottom + 1
      && itemRect.top >= 0
      && itemRect.bottom <= viewportBottom + 1;
  }

  function scrollActiveSuggestionIntoView(items) {
    if (selectedSuggestIndex < 0 || !items[selectedSuggestIndex]) return;
    const selected = items[selectedSuggestIndex];
    // In a short viewport the separator and the first row may not fit together.
    const top = selected.offsetTop;
    const bottom = top + selected.offsetHeight;
    const height = suggestionsEl.clientHeight;
    if (selectedSuggestIndex === 0) {
      suggestionsEl.scrollTop = Math.max(0, bottom - height);
    } else if (selectedSuggestIndex === items.length - 1) {
      suggestionsEl.scrollTop = Math.min(top, suggestionsEl.scrollHeight - height);
    } else if (top < suggestionsEl.scrollTop) {
      suggestionsEl.scrollTop = top;
    } else if (bottom > suggestionsEl.scrollTop + height) {
      suggestionsEl.scrollTop = bottom - height;
    }
  }

  function updateSuggestHighlight(items) {
    items.forEach((item, i) => {
      const selected = i === selectedSuggestIndex;
      item.classList.toggle('active', selected);
      item.setAttribute('aria-selected', selected ? 'true' : 'false');
    });
    if (selectedSuggestIndex >= 0 && items[selectedSuggestIndex]) {
      const selected = items[selectedSuggestIndex];
      input.setAttribute('aria-activedescendant', selected.id);
      scrollActiveSuggestionIntoView(items);
    } else {
      input.removeAttribute('aria-activedescendant');
    }
  }

  function reconcileActiveSuggestionVisibility() {
    if (suggestionsEl.hidden || selectedSuggestIndex < 0) return;
    const items = suggestionsEl.querySelectorAll('.suggest-item');
    const selected = items[selectedSuggestIndex];
    if (!selected) {
      selectedSuggestIndex = -1;
      updateSuggestHighlight(items);
      return;
    }
    scrollActiveSuggestionIntoView(items);
    if (!isSuggestionItemFullyVisible(selected)) {
      selectedSuggestIndex = -1;
      updateSuggestHighlight(items);
    }
  }

  input.addEventListener('keydown', (event) => {
    if (composing || event.isComposing || event.keyCode === 229) return;
    if (event.key === 'Escape') {
      if (!suggestionsEl.hidden) {
        event.preventDefault();
        event.stopPropagation();
      }
      cancelSuggestions();
      return;
    }
    if (!displayedSuggestions || !canUseSuggestions(displayedSuggestions.query, displayedSuggestions.engineId)) return;
    const items = suggestionsEl.querySelectorAll('.suggest-item');
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      selectedSuggestIndex = Math.min(selectedSuggestIndex + 1, items.length - 1);
      updateSuggestHighlight(items);
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      selectedSuggestIndex = Math.max(selectedSuggestIndex - 1, -1);
      updateSuggestHighlight(items);
    } else if (event.key === 'Enter' && items[selectedSuggestIndex]) {
      if (isSuggestionItemFullyVisible(items[selectedSuggestIndex])) {
        event.preventDefault();
        doSearch(items[selectedSuggestIndex].querySelector('.suggest-text').textContent);
      } else {
        selectedSuggestIndex = -1;
        updateSuggestHighlight(items);
      }
    }
  });

  form.addEventListener('submit', (e) => {
    e.preventDefault();
    if (!composing) doSearch(input.value);
  });

  preferences.subscribe((field) => {
    if (field === 'enableSuggestions' || field === null) refreshAvailability();
    if (field === 'searchMottoMode' || field === 'searchMottoText' || field === null) {
      syncMottoVisibility();
    }
  });

  window.addEventListener('storage', (event) => {
    if (event.storageArea !== localStorage) return;
    if (event.key === STORAGE_KEY || event.key === null) {
      const nextIndex = readSavedEngineIndex();
      if (nextIndex !== activeIndex) {
        activeIndex = nextIndex;
        updateToggleIcon(true);
        renderEngineDropdown();
        refreshAvailability();
      }
    }
  });

  permissionApi?.onAdded?.addListener(refreshAvailability);
  permissionApi?.onRemoved?.addListener(refreshAvailability);

  const api = {
    get suggestionsEnabled() { return suggestionsEnabled; },
    toggleSuggestions,
    subscribe(listener) { availabilityListeners.add(listener); },
    renderEngineDropdown,
    hasOpenPopup() {
      return engineDropdown.classList.contains('visible') || !suggestionsEl.hidden;
    },
    closePopups() {
      closeEngineDropdown();
      cancelSuggestions();
    },
  };
  window.__willowSearch = api;

  window.addEventListener('resize', () => {
    if (engineDropdown.classList.contains('visible')) {
      syncEngineDropdownBounds();
    }
    if (!suggestionsEl.hidden) {
      syncSuggestionBounds();
      syncSuggestionHeight();
      reconcileActiveSuggestionVisibility();
    }
  });
  new ResizeObserver(() => {
    syncSuggestionHeight();
    reconcileActiveSuggestionVisibility();
  }).observe(suggestionsEl, { box: 'border-box' });
  renderEngineDropdown();
  updateToggleIcon();
  syncMottoVisibility();
  refreshAvailability();
  return api;
}
