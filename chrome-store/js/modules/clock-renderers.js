const shared = window.__willowClockRenderers;
if (!shared) {
  throw new Error('Shared clock renderers (js/clock-renderers.js) must load before ES modules.');
}

export const {
  CLOCK_STYLES,
  CLOCK_SIZES,
  CLOCK_RENDER_SCHEMA_VERSION,
  formatClockParts,
  renderClockInto,
} = shared;
