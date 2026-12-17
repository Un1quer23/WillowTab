import { CLOCK_SIZES, CLOCK_STYLES } from './clock-renderers.js';
import * as modal from './modal.js';

const { enableRadioKeyboard, syncRadioOptions } = modal;
const DEFAULT_CLOCK_SIZE = 'normal';
const MOTTO_MODES = ['default', 'custom', 'none'];
const MAX_MOTTO_LENGTH = 60;

export function initClockSettings({
  settings,
  saveSetting,
  writeImmediatePreference,
  onClockChange,
  onClockSizeChange,
  t,
}) {
  const summaryEl = document.getElementById('clock-summary');
  const styleOptions = document.getElementById('clock-style-options');
  const sizeOptions = document.getElementById('clock-size-options');
  const formatOptions = document.getElementById('clock-format-options');
  const secondsToggle = document.getElementById('clock-seconds-toggle');
  const mottoModeOptions = document.getElementById('search-motto-mode-options');
  const mottoCustomRow = document.getElementById('search-motto-custom-row');
  const mottoInput = document.getElementById('search-motto-input');

  function syncSegment(container) {
    if (container && typeof modal.syncSegmentedIndicator === 'function') {
      modal.syncSegmentedIndicator(container);
    }
  }

  function syncClockSize() {
    if (!sizeOptions) return;
    const resolvedSize = CLOCK_SIZES.includes(settings.clockSize)
      ? settings.clockSize
      : DEFAULT_CLOCK_SIZE;
    syncRadioOptions(sizeOptions, '[data-clock-size]', 'clockSize', resolvedSize);
    syncSegment(sizeOptions);
  }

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
    syncClockSize();
    if (formatOptions) {
      syncRadioOptions(formatOptions, '.theme-option', 'clockFormat', settings.clockFormat);
      syncSegment(formatOptions);
    }
    if (secondsToggle) {
      secondsToggle.checked = settings.showSeconds === true;
    }
    if (mottoModeOptions) {
      syncRadioOptions(mottoModeOptions, '.theme-option', 'mottoMode', settings.searchMottoMode);
      syncSegment(mottoModeOptions);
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

  if (sizeOptions) {
    sizeOptions.addEventListener('click', (event) => {
      const option = event.target.closest('[data-clock-size]');
      const nextSize = option?.dataset.clockSize;
      if (!option || !CLOCK_SIZES.includes(nextSize) || settings.clockSize === nextSize) return;
      settings.clockSize = nextSize;
      window.__theme?.setClockSize?.(nextSize);
      writeImmediatePreference('clockSize');
      syncClockSettingsUI();
      if (typeof onClockSizeChange === 'function') {
        onClockSizeChange(nextSize);
      } else {
        onClockChange?.();
      }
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
    [sizeOptions, '[data-clock-size]'],
    [formatOptions, '.theme-option'],
    [mottoModeOptions, '.theme-option'],
  ].forEach(([container, selector]) => enableRadioKeyboard(container, selector));

  return { syncClockSettingsUI, syncClockSize };
}
