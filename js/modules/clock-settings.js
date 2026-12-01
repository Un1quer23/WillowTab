import { enableRadioKeyboard, syncRadioOptions } from './modal.js';

const CLOCK_STYLES = ['mono', 'serif', 'sans', 'stacked', 'analog', 'flip'];
const SUBTITLE_MODES = ['none', 'greeting', 'date', 'custom'];
const MOTTO_MODES = ['default', 'custom', 'none'];
const MAX_SUBTITLE_LENGTH = 80;
const MAX_MOTTO_LENGTH = 60;

export function initClockSettings({
  settings,
  saveSetting,
  writeImmediatePreference,
  onClockChange,
  t,
}) {
  const summaryEl = document.getElementById('clock-summary');
  const styleOptions = document.getElementById('clock-style-options');
  const formatOptions = document.getElementById('clock-format-options');
  const secondsToggle = document.getElementById('clock-seconds-toggle');
  const subtitleModeOptions = document.getElementById('clock-subtitle-mode-options');
  const subtitleCustomRow = document.getElementById('clock-subtitle-custom-row');
  const subtitleInput = document.getElementById('clock-subtitle-input');
  const mottoModeOptions = document.getElementById('search-motto-mode-options');
  const mottoCustomRow = document.getElementById('search-motto-custom-row');
  const mottoInput = document.getElementById('search-motto-input');

  function syncClockSettingsUI() {
    if (summaryEl) {
      const styleLabel = t(`clock.style.${settings.clockStyle}`);
      const formatLabel = settings.clockFormat === '12h'
        ? t('settings.clockFormat12h')
        : t('settings.clockFormat24h');
      summaryEl.textContent = `${styleLabel} · ${formatLabel}`;
    }

    if (styleOptions) {
      syncRadioOptions(styleOptions, '.clock-style-card', 'clockStyle', settings.clockStyle);
    }
    if (formatOptions) {
      syncRadioOptions(formatOptions, '.theme-option', 'clockFormat', settings.clockFormat);
    }
    if (secondsToggle) {
      secondsToggle.checked = settings.showSeconds === true;
    }
    if (subtitleModeOptions) {
      syncRadioOptions(subtitleModeOptions, '.theme-option', 'subtitleMode', settings.clockSubtitleMode);
    }
    if (subtitleCustomRow) {
      subtitleCustomRow.hidden = settings.clockSubtitleMode !== 'custom';
    }
    if (subtitleInput && document.activeElement !== subtitleInput) {
      subtitleInput.value = settings.clockSubtitleText || '';
    }
    if (mottoModeOptions) {
      syncRadioOptions(mottoModeOptions, '.theme-option', 'mottoMode', settings.searchMottoMode);
    }
    if (mottoCustomRow) {
      mottoCustomRow.hidden = settings.searchMottoMode !== 'custom';
    }
    if (mottoInput && document.activeElement !== mottoInput) {
      mottoInput.value = settings.searchMottoText || '';
    }
  }

  if (styleOptions) {
    styleOptions.addEventListener('click', (event) => {
      const card = event.target.closest('.clock-style-card');
      const nextStyle = card?.dataset.clockStyle;
      if (!card || !CLOCK_STYLES.includes(nextStyle) || settings.clockStyle === nextStyle) return;
      settings.clockStyle = nextStyle;
      writeImmediatePreference('clockStyle');
      syncClockSettingsUI();
      onClockChange?.();
    });
  }

  if (formatOptions) {
    formatOptions.addEventListener('click', (event) => {
      const option = event.target.closest('.theme-option');
      const nextFormat = option?.dataset.clockFormat;
      if (!option || (nextFormat !== '24h' && nextFormat !== '12h') || settings.clockFormat === nextFormat) {
        return;
      }
      settings.clockFormat = nextFormat;
      writeImmediatePreference('clockFormat');
      syncClockSettingsUI();
      onClockChange?.();
    });
  }

  if (secondsToggle) {
    secondsToggle.addEventListener('change', () => {
      settings.showSeconds = secondsToggle.checked;
      writeImmediatePreference('showSeconds');
      syncClockSettingsUI();
      onClockChange?.();
    });
  }

  if (subtitleModeOptions) {
    subtitleModeOptions.addEventListener('click', (event) => {
      const option = event.target.closest('.theme-option');
      const nextMode = option?.dataset.subtitleMode;
      if (!option || !SUBTITLE_MODES.includes(nextMode)) return;
      const changed = settings.clockSubtitleMode !== nextMode;
      if (changed) {
        settings.clockSubtitleMode = nextMode;
        writeImmediatePreference('clockSubtitleMode');
        syncClockSettingsUI();
        onClockChange?.();
      }
      if (nextMode === 'custom' && subtitleInput) subtitleInput.focus();
    });
  }

  if (subtitleInput) {
    subtitleInput.addEventListener('input', () => {
      settings.clockSubtitleText = subtitleInput.value.trim().slice(0, MAX_SUBTITLE_LENGTH);
      saveSetting('clockSubtitleText');
    });
    subtitleInput.addEventListener('blur', () => {
      settings.clockSubtitleText = subtitleInput.value.trim().slice(0, MAX_SUBTITLE_LENGTH);
      subtitleInput.value = settings.clockSubtitleText;
      writeImmediatePreference('clockSubtitleText');
    });
  }

  if (mottoModeOptions) {
    mottoModeOptions.addEventListener('click', (event) => {
      const option = event.target.closest('.theme-option');
      const nextMode = option?.dataset.mottoMode;
      if (!option || !MOTTO_MODES.includes(nextMode)) return;
      const changed = settings.searchMottoMode !== nextMode;
      if (changed) {
        settings.searchMottoMode = nextMode;
        writeImmediatePreference('searchMottoMode');
        syncClockSettingsUI();
      }
      if (nextMode === 'custom' && mottoInput) mottoInput.focus();
    });
  }

  if (mottoInput) {
    mottoInput.addEventListener('input', () => {
      settings.searchMottoText = mottoInput.value.trim().slice(0, MAX_MOTTO_LENGTH);
      saveSetting('searchMottoText');
    });
    mottoInput.addEventListener('blur', () => {
      settings.searchMottoText = mottoInput.value.trim().slice(0, MAX_MOTTO_LENGTH);
      mottoInput.value = settings.searchMottoText;
      writeImmediatePreference('searchMottoText');
    });
  }

  [
    [styleOptions, '.clock-style-card'],
    [formatOptions, '.theme-option'],
    [subtitleModeOptions, '.theme-option'],
    [mottoModeOptions, '.theme-option'],
  ].forEach(([container, selector]) => enableRadioKeyboard(container, selector));

  return { syncClockSettingsUI };
}
