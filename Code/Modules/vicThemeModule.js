const VicTheme = {
  async load() {
    try {
      const response = await fetch('/api/vic-theme', { cache: 'no-store' });
      if (!response.ok) throw new Error(`Request failed (${response.status}).`);
      this.apply(await response.json());
    } catch (error) {
      this.apply({});
      console.warn('VIC theme could not be loaded:', error.message);
    }
  },

  apply(theme) {
    const root = document.documentElement;
    Object.entries(theme || {}).forEach(([key, value]) => {
      if (typeof value === 'string' && value.trim()) {
        root.style.setProperty(`--vic-${key}`, value);
      }
    });

    if (typeof ColorUtils === 'undefined') return;
    const computed = getComputedStyle(root);
    const color = (property, fallback) => computed.getPropertyValue(property).trim() || fallback;
    const background = color('--vic-background', '#f4f1f1');
    const surface = color('--vic-surface', '#ffffff');
    const preferredText = color('--vic-text', '#26364a');
    const textOnBackground = ColorUtils.getReadableTextColor(preferredText, [background]);
    const textOnSurface = ColorUtils.getReadableTextColor(preferredText, [surface]);
    root.style.setProperty('--vic-text', textOnSurface);
    root.style.setProperty('--vic-text-on-background', textOnBackground);
    root.style.setProperty('--vic-muted-text', textOnBackground);

    ['primary', 'secondary', 'accent'].forEach((key) => {
      const value = color(`--vic-${key}`, '#26364a');
      root.style.setProperty(`--vic-on-${key}`, ColorUtils.getReadableTextColor('#ffffff', [value]));
      root.style.setProperty(`--vic-${key}-ink`, ColorUtils.getReadableTextColor(value, [surface]));
      root.style.setProperty(`--vic-${key}-on-background`, ColorUtils.getReadableTextColor(value, [background]));
    });
  }
};

if (typeof document !== 'undefined') {
  document.addEventListener('DOMContentLoaded', () => VicTheme.load());
}
