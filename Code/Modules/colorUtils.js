const ColorUtils = {
  isColorValue(value) {
    const color = String(value || '').trim();
    if (!color) return false;
    if (typeof CSS !== 'undefined' && typeof CSS.supports === 'function') {
      return CSS.supports('color', color);
    }
    return /^#(?:[0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/i.test(color)
      || /^(?:rgb|hsl|hwb|lab|lch|oklab|oklch|color)\(/i.test(color)
      || /^(?:transparent|currentcolor)$/i.test(color);
  },

  toPickerColor(value) {
    const color = String(value || '').trim();
    if (!this.isColorValue(color)) return null;
    const hex = color.match(/^#([0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/i);
    if (hex) {
      if (hex[1].length === 3 || hex[1].length === 4) {
        return `#${hex[1].slice(0, 3).split('').map((channel) => channel + channel).join('')}`;
      }
      return `#${hex[1].slice(0, 6)}`;
    }

    const rgb = color.match(/^rgba?\(\s*([\d.]+%?)[,\s]+([\d.]+%?)[,\s]+([\d.]+%?)/i);
    if (rgb) {
      const toHex = (channel) => {
        const numeric = Number.parseFloat(channel);
        const value8Bit = channel.endsWith('%') ? numeric * 2.55 : numeric;
        return Math.max(0, Math.min(255, Math.round(value8Bit))).toString(16).padStart(2, '0');
      };
      return `#${toHex(rgb[1])}${toHex(rgb[2])}${toHex(rgb[3])}`;
    }
    if (typeof document === 'undefined') return null;

    const canvas = document.createElement('canvas');
    canvas.width = 1;
    canvas.height = 1;
    const context = canvas.getContext('2d', { willReadFrequently: true });
    if (!context) return null;
    try {
      context.fillStyle = color;
    } catch (error) {
      return null;
    }
    context.fillRect(0, 0, 1, 1);
    const [red, green, blue] = context.getImageData(0, 0, 1, 1).data;
    const toHex = (channel) => channel.toString(16).padStart(2, '0');
    return `#${toHex(red)}${toHex(green)}${toHex(blue)}`;
  },

  colorChannels(value) {
    const color = String(value || '').trim();
    const hex = color.match(/^#([0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/i);
    if (hex) {
      let channels = hex[1];
      if (channels.length <= 4) channels = channels.split('').map((channel) => channel + channel).join('');
      return [
        Number.parseInt(channels.slice(0, 2), 16),
        Number.parseInt(channels.slice(2, 4), 16),
        Number.parseInt(channels.slice(4, 6), 16),
        channels.length === 8 ? Number.parseInt(channels.slice(6, 8), 16) / 255 : 1
      ];
    }

    const rgb = color.match(/^rgba?\(\s*([\d.]+%?)[,\s]+([\d.]+%?)[,\s]+([\d.]+%?)(?:\s*[,/]\s*([\d.]+%?))?\s*\)$/i);
    if (rgb) {
      const channelValue = (channel) => {
        const numeric = Number.parseFloat(channel);
        return Math.max(0, Math.min(255, channel.endsWith('%') ? numeric * 2.55 : numeric));
      };
      const alpha = rgb[4] ? Number.parseFloat(rgb[4]) / (rgb[4].endsWith('%') ? 100 : 1) : 1;
      return [channelValue(rgb[1]), channelValue(rgb[2]), channelValue(rgb[3]), Math.max(0, Math.min(1, alpha))];
    }

    if (!this.isColorValue(color) || typeof document === 'undefined') return null;
    const canvas = document.createElement('canvas');
    canvas.width = 1;
    canvas.height = 1;
    const context = canvas.getContext('2d', { willReadFrequently: true });
    if (!context) return null;
    context.fillStyle = color;
    context.fillRect(0, 0, 1, 1);
    return Array.from(context.getImageData(0, 0, 1, 1).data).map((channel, index) => (
      index === 3 ? channel / 255 : channel
    ));
  },

  contrastRatio(foreground, background) {
    const foregroundChannels = this.colorChannels(foreground);
    const backgroundChannels = this.colorChannels(background);
    if (!foregroundChannels || !backgroundChannels) return 1;

    const composite = (color, behind) => color.slice(0, 3).map((channel, index) => (
      channel * color[3] + behind[index] * (1 - color[3])
    ));
    const backgroundRgb = composite(backgroundChannels, [255, 255, 255]);
    const foregroundRgb = composite(foregroundChannels, backgroundRgb);
    const luminance = (channels) => channels
      .map((channel) => {
        const linear = channel / 255;
        return linear <= 0.04045 ? linear / 12.92 : ((linear + 0.055) / 1.055) ** 2.4;
      })
      .reduce((sum, channel, index) => sum + channel * [0.2126, 0.7152, 0.0722][index], 0);
    const light = luminance(foregroundRgb);
    const dark = luminance(backgroundRgb);
    return (Math.max(light, dark) + 0.05) / (Math.min(light, dark) + 0.05);
  },

  getReadableTextColor(preferred, backgrounds, minimumRatio = 4.5) {
    const surfaces = (Array.isArray(backgrounds) ? backgrounds : [backgrounds])
      .filter((background) => this.colorChannels(background));
    if (!surfaces.length || surfaces.every((background) => this.contrastRatio(preferred, background) >= minimumRatio)) {
      return preferred;
    }

    const candidates = ['#000000', '#ffffff'];
    return candidates.reduce((best, candidate) => {
      const score = Math.min(...surfaces.map((background) => this.contrastRatio(candidate, background)));
      return score > best.score ? { color: candidate, score } : best;
    }, { color: candidates[0], score: -1 }).color;
  }
};

if (typeof module !== 'undefined' && module.exports) {
  module.exports = ColorUtils;
}
