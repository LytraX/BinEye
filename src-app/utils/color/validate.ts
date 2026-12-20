import { CssColorViewType, CssColorViewTypes } from '@shared/domain/css-colors';

// Color validation utilities
export function cleanWhitespace(input: string): string {
  // Replace multiple whitespace with single space and trim
  return input.replace(/\s+/g, ' ').trim();
}

function parseHue(hueStr: string): number | null {
  hueStr = hueStr.trim();
  if (hueStr.endsWith('deg')) {
    return parseFloat(hueStr.slice(0, -3));
  }
  const num = parseFloat(hueStr);
  return isNaN(num) ? null : num;
}

function parsePercentage(percentStr: string): number | null {
  percentStr = percentStr.trim();
  if (!percentStr.endsWith('%')) return null;
  const num = parseFloat(percentStr.slice(0, -1));
  return isNaN(num) ? null : num;
}

function parseAlpha(alphaStr: string): number | null {
  alphaStr = alphaStr.trim();
  if (alphaStr.endsWith('%')) {
    const percent = parseFloat(alphaStr.slice(0, -1));
    return isNaN(percent) ? null : percent / 100;
  }
  const num = parseFloat(alphaStr);
  return isNaN(num) ? null : num;
}

export type ColorValidationResult =
  | {
      isValid: true;
      values: number[];
      alpha: number | null;
    }
  | {
      isValid: false;
      error: string;
    };

export type ColorValidateResult = ColorValidationResult &
  (
    | {
        isValid: true;
        type: CssColorViewType;
      }
    | {
        isValid: false;
        type?: CssColorViewType;
      }
  );

export function validateCssColor(input: string, type?: CssColorViewType): ColorValidateResult {
  if (!input || typeof input !== 'string') {
    return { isValid: false, error: 'Input must be a non-empty string' };
  }

  const cleaned = cleanWhitespace(input.toLowerCase());
  let validationResult: ColorValidationResult | undefined;

  try {
    if (type) {
      // Strict validation
      switch (type) {
        case CssColorViewTypes.HEX:
        case CssColorViewTypes.HEXA:
          validationResult = validateHexColor(cleaned);
          break;
        case CssColorViewTypes.RGB:
        case CssColorViewTypes.RGBA:
          validationResult = validateRgbColor(cleaned);
          break;
        case CssColorViewTypes.HSL:
        case CssColorViewTypes.HSLA:
          validationResult = validateHslColor(cleaned);
          break;
        case CssColorViewTypes.HWB:
        case CssColorViewTypes.HWBA:
          validationResult = validateHwbColor(cleaned);
          break;
        case CssColorViewTypes.LAB:
        case CssColorViewTypes.LABA:
          validationResult = validateLabColor(cleaned);
          break;
        case CssColorViewTypes.LCH:
        case CssColorViewTypes.LCHA:
          validationResult = validateLchColor(cleaned);
          break;
        case CssColorViewTypes.OKLAB:
        case CssColorViewTypes.OKLABA:
          validationResult = validateOklabColor(cleaned);
          break;
        case CssColorViewTypes.OKLCH:
        case CssColorViewTypes.OKLCHA:
          validationResult = validateOklchColor(cleaned);
          break;
      }

      if (!validationResult) {
        return { isValid: false, error: 'Unsupported color type', type };
      }

      return validationResult.isValid
        ? { ...validationResult, type }
        : { isValid: false, error: validationResult.error, type };
    }

    // Auto-detect mode
    if (cleaned.startsWith('#')) {
      const result = validateHexColor(cleaned);

      return !result.isValid
        ? {
            isValid: false,
            error: result.error,
            type,
          }
        : {
            isValid: true,
            values: result.values,
            alpha: result.alpha,
            type: CssColorViewTypes.HEX,
          };
    }
    if (cleaned.startsWith('rgb')) {
      const result = validateRgbColor(cleaned);

      return !result.isValid
        ? {
            isValid: false,
            error: result.error,
            type,
          }
        : {
            isValid: true,
            values: result.values,
            alpha: result.alpha,
            type: CssColorViewTypes.RGB,
          };
    }
    if (cleaned.startsWith('hsl')) {
      const result = validateHslColor(cleaned);
      return !result.isValid
        ? {
            isValid: false,
            error: result.error,
            type,
          }
        : {
            isValid: true,
            values: result.values,
            alpha: result.alpha,
            type: CssColorViewTypes.HSL,
          };
    }
    if (cleaned.startsWith('hwb')) {
      const result = validateHwbColor(cleaned);
      return !result.isValid
        ? {
            isValid: false,
            error: result.error,
            type,
          }
        : {
            isValid: true,
            values: result.values,
            alpha: result.alpha,
            type: CssColorViewTypes.HWB,
          };
    }
    if (cleaned.startsWith('lab')) {
      const result = validateLabColor(cleaned);
      return !result.isValid
        ? {
            isValid: false,
            error: result.error,
            type,
          }
        : {
            isValid: true,
            values: result.values,
            alpha: result.alpha,
            type: CssColorViewTypes.LAB,
          };
    }
    if (cleaned.startsWith('lch')) {
      const result = validateLchColor(cleaned);
      return !result.isValid
        ? {
            isValid: false,
            error: result.error,
            type,
          }
        : {
            isValid: true,
            values: result.values,
            alpha: result.alpha,
            type: CssColorViewTypes.LCH,
          };
    }
    if (cleaned.startsWith('oklab')) {
      const result = validateOklabColor(cleaned);
      return !result.isValid
        ? {
            isValid: false,
            error: result.error,
            type,
          }
        : {
            isValid: true,
            values: result.values,
            alpha: result.alpha,
            type: CssColorViewTypes.OKLAB,
          };
    }
    if (cleaned.startsWith('oklch')) {
      const result = validateOklchColor(cleaned);
      return !result.isValid
        ? {
            isValid: false,
            error: result.error,
            type,
          }
        : {
            isValid: true,
            values: result.values,
            alpha: result.alpha,
            type: CssColorViewTypes.OKLCH,
          };
    }

    return { isValid: false, error: 'Unknown or invalid color format' };
  } catch (error) {
    return {
      isValid: false,
      error: error instanceof Error ? error.message : 'Validation error',
    };
  }
}

function validateHexColor(cleaned: string): ColorValidationResult {
  if (!cleaned.startsWith('#')) {
    return { isValid: false, error: 'HEX color must start with #' };
  }

  const hexPattern = /^#([0-9a-f]{3}|[0-9a-f]{4}|[0-9a-f]{6}|[0-9a-f]{8})$/;
  if (!hexPattern.test(cleaned)) {
    return {
      isValid: false,
      error: 'Invalid HEX format. Must be #RGB, #RGBA, #RRGGBB, or #RRGGBBAA',
    };
  }

  const hex = cleaned.slice(1);
  let r: number, g: number, b: number;
  let alpha: number | null = null;

  if (hex.length === 3) {
    r = parseInt(hex[0] + hex[0], 16);
    g = parseInt(hex[1] + hex[1], 16);
    b = parseInt(hex[2] + hex[2], 16);
  } else if (hex.length === 4) {
    r = parseInt(hex[0] + hex[0], 16);
    g = parseInt(hex[1] + hex[1], 16);
    b = parseInt(hex[2] + hex[2], 16);
    alpha = parseInt(hex[3] + hex[3], 16) / 255;
  } else if (hex.length === 6) {
    r = parseInt(hex.slice(0, 2), 16);
    g = parseInt(hex.slice(2, 4), 16);
    b = parseInt(hex.slice(4, 6), 16);
  } else {
    r = parseInt(hex.slice(0, 2), 16);
    g = parseInt(hex.slice(2, 4), 16);
    b = parseInt(hex.slice(4, 6), 16);
    alpha = parseInt(hex.slice(6, 8), 16) / 255;
  }

  return {
    isValid: true,
    values: [r, g, b],
    alpha,
  };
}

function validateRgbColor(cleaned: string): ColorValidationResult {
  const rgbMatch = cleaned.match(/^rgba?\(([^)]+)\)$/);

  if (!rgbMatch) {
    return {
      isValid: false,
      error: 'RGB color must be in format: rgb(...) or rgba(...) with 3 or 4 values',
    };
  }

  const content = rgbMatch[1];
  let parts: string[];
  let alpha: number | null = null;

  // Check for modern syntax with / separator for alpha
  if (content.includes('/')) {
    const splitBySlash = content.split('/');
    if (splitBySlash.length !== 2) {
      return { isValid: false, error: 'RGB with alpha must have exactly one / separator' };
    }

    // Parse alpha part
    const alphaPart = splitBySlash[1].trim();
    if (alphaPart.endsWith('%')) {
      alpha = parseFloat(alphaPart.slice(0, -1)) / 100;
    } else {
      alpha = parseFloat(alphaPart);
    }

    if (isNaN(alpha) || alpha < 0 || alpha > 1) {
      return { isValid: false, error: 'Alpha value must be 0-1 or 0%-100%' };
    }

    // Parse color parts (space-separated in modern syntax)
    parts = splitBySlash[0].trim().split(/\s+/);
  } else {
    // Legacy syntax - could be comma-separated (rgba) or space-separated (rgb)
    if (content.includes(',')) {
      // Comma-separated: rgb(255, 128, 0) or rgba(255, 128, 0, 0.5)
      parts = content.split(',').map(p => p.trim());

      if (parts.length === 4) {
        // rgba(255, 128, 0, 0.5)
        const alphaPart = parts[3];
        if (alphaPart.endsWith('%')) {
          alpha = parseFloat(alphaPart.slice(0, -1)) / 100;
        } else {
          alpha = parseFloat(alphaPart);
        }

        if (isNaN(alpha) || alpha < 0 || alpha > 1) {
          return { isValid: false, error: 'Alpha value must be 0-1 or 0%-100%' };
        }

        parts = parts.slice(0, 3); // Remove alpha from parts
      }
    } else {
      // Space-separated: rgb(255 128 0)
      parts = content.trim().split(/\s+/);
    }
  }

  if (parts.length !== 3) {
    return { isValid: false, error: 'RGB must have exactly 3 color values' };
  }

  // Parse RGB values
  const values = parts.map(part => {
    const trimmed = part.trim();
    if (trimmed.endsWith('%')) {
      const percent = parseFloat(trimmed.slice(0, -1));
      if (isNaN(percent) || percent < 0 || percent > 100) {
        throw new Error('RGB percentage values must be 0-100%');
      }
      return Math.round((percent / 100) * 255);
    } else {
      const num = parseInt(trimmed, 10);
      if (isNaN(num) || num < 0 || num > 255) {
        throw new Error('RGB values must be 0-255');
      }
      return num;
    }
  });

  return { isValid: true, values, alpha };
}

function validateHslColor(cleaned: string): ColorValidationResult {
  const match = cleaned.match(/^hsla?\((.+)\)$/);

  if (!match) return { isValid: false, error: 'Invalid HSL format' };

  const content = match[1];
  let alpha = 1;
  let colorParts: string[];

  // Handle alpha with /
  if (content.includes('/')) {
    const parts = content.split('/');
    if (parts.length !== 2) return { isValid: false, error: 'Invalid alpha syntax' };

    const alphaVal = parseAlpha(parts[1]);
    if (alphaVal === null || alphaVal < 0 || alphaVal > 1) {
      return { isValid: false, error: 'Alpha must be 0-1 or 0%-100%' };
    }
    alpha = alphaVal;
    colorParts = parts[0].split(/[\s,]+/).filter(p => p);
  } else {
    // Handle comma-separated (including legacy hsla)
    const parts = content.split(/[\s,]+/).filter(p => p);
    if (parts.length === 4) {
      const alphaVal = parseAlpha(parts[3]);
      if (alphaVal === null || alphaVal < 0 || alphaVal > 1) {
        return { isValid: false, error: 'Alpha must be 0-1 or 0%-100%' };
      }
      alpha = alphaVal;
      colorParts = parts.slice(0, 3);
    } else {
      colorParts = parts;
    }
  }

  if (colorParts.length !== 3) {
    return { isValid: false, error: 'HSL requires exactly 3 color values' };
  }

  // Parse hue
  const h = parseHue(colorParts[0]);
  if (h === null) return { isValid: false, error: 'Invalid hue value' };

  // Parse saturation
  const s = parsePercentage(colorParts[1]);
  if (s === null || s < 0 || s > 100) {
    return { isValid: false, error: 'Saturation must be 0-100%' };
  }

  // Parse lightness
  const l = parsePercentage(colorParts[2]);
  if (l === null || l < 0 || l > 100) {
    return { isValid: false, error: 'Lightness must be 0-100%' };
  }

  return { isValid: true, values: [h, s, l], alpha };
}

function validateHwbColor(cleaned: string): ColorValidationResult {
  const match = cleaned.match(/^hwb\((.+)\)$/);
  if (!match) return { isValid: false, error: 'Invalid HWB format' };

  const content = match[1];
  let alpha = 1;
  let colorParts: string[];

  if (content.includes('/')) {
    const parts = content.split('/');
    if (parts.length !== 2) return { isValid: false, error: 'Invalid alpha syntax' };

    const alphaVal = parseAlpha(parts[1]);
    if (alphaVal === null || alphaVal < 0 || alphaVal > 1) {
      return { isValid: false, error: 'Alpha must be 0-1 or 0%-100%' };
    }
    alpha = alphaVal;
    colorParts = parts[0].split(/\s+/).filter(p => p);
  } else {
    colorParts = content.split(/\s+/).filter(p => p);
  }

  if (colorParts.length !== 3) {
    return { isValid: false, error: 'HWB requires exactly 3 values' };
  }

  const h = parseHue(colorParts[0]);
  if (h === null) return { isValid: false, error: 'Invalid hue value' };

  const w = parsePercentage(colorParts[1]);
  if (w === null || w < 0 || w > 100) {
    return { isValid: false, error: 'Whiteness must be 0-100%' };
  }

  const b = parsePercentage(colorParts[2]);
  if (b === null || b < 0 || b > 100) {
    return { isValid: false, error: 'Blackness must be 0-100%' };
  }

  return { isValid: true, values: [h, w, b], alpha };
}

function validateLabColor(cleaned: string): ColorValidationResult {
  const match = cleaned.match(/^lab\((.+)\)$/);
  if (!match) return { isValid: false, error: 'Invalid LAB format' };

  const content = match[1];
  let alpha = 1;
  let colorParts: string[];

  if (content.includes('/')) {
    const parts = content.split('/');
    if (parts.length !== 2) return { isValid: false, error: 'Invalid alpha syntax' };

    const alphaVal = parseAlpha(parts[1]);
    if (alphaVal === null || alphaVal < 0 || alphaVal > 1) {
      return { isValid: false, error: 'Alpha must be 0-1 or 0%-100%' };
    }
    alpha = alphaVal;
    colorParts = parts[0].split(/\s+/).filter(p => p);
  } else {
    colorParts = content.split(/\s+/).filter(p => p);
  }

  if (colorParts.length !== 3) {
    return { isValid: false, error: 'LAB requires exactly 3 values' };
  }

  const l = parsePercentage(colorParts[0]);
  if (l === null || l < 0 || l > 100) {
    return { isValid: false, error: 'LAB lightness must be 0-100%' };
  }

  const a = parseFloat(colorParts[1]);
  if (isNaN(a)) return { isValid: false, error: 'Invalid LAB a value' };

  const b = parseFloat(colorParts[2]);
  if (isNaN(b)) return { isValid: false, error: 'Invalid LAB b value' };

  return { isValid: true, values: [l, a, b], alpha };
}

function validateLchColor(cleaned: string): ColorValidationResult {
  const match = cleaned.match(/^lch\((.+)\)$/);
  if (!match) return { isValid: false, error: 'Invalid LCH format' };

  const content = match[1];
  let alpha = 1;
  let colorParts: string[];

  if (content.includes('/')) {
    const parts = content.split('/');
    if (parts.length !== 2) return { isValid: false, error: 'Invalid alpha syntax' };

    const alphaVal = parseAlpha(parts[1]);
    if (alphaVal === null || alphaVal < 0 || alphaVal > 1) {
      return { isValid: false, error: 'Alpha must be 0-1 or 0%-100%' };
    }
    alpha = alphaVal;
    colorParts = parts[0].split(/\s+/).filter(p => p);
  } else {
    colorParts = content.split(/\s+/).filter(p => p);
  }

  if (colorParts.length !== 3) {
    return { isValid: false, error: 'LCH requires exactly 3 values' };
  }

  const l = parsePercentage(colorParts[0]);
  if (l === null || l < 0 || l > 100) {
    return { isValid: false, error: 'LCH lightness must be 0-100%' };
  }

  const c = parseFloat(colorParts[1]);
  if (isNaN(c) || c < 0) return { isValid: false, error: 'LCH chroma must be >= 0' };

  const h = parseHue(colorParts[2]);
  if (h === null) return { isValid: false, error: 'Invalid LCH hue value' };

  return { isValid: true, values: [l, c, h], alpha };
}

function validateOklabColor(cleaned: string): ColorValidationResult {
  const match = cleaned.match(/^oklab\((.+)\)$/);
  if (!match) return { isValid: false, error: 'Invalid OKLAB format' };

  const content = match[1];
  let alpha = 1;
  let colorParts: string[];

  if (content.includes('/')) {
    const parts = content.split('/');
    if (parts.length !== 2) return { isValid: false, error: 'Invalid alpha syntax' };

    const alphaVal = parseAlpha(parts[1]);
    if (alphaVal === null || alphaVal < 0 || alphaVal > 1) {
      return { isValid: false, error: 'Alpha must be 0-1 or 0%-100%' };
    }
    alpha = alphaVal;
    colorParts = parts[0].split(/\s+/).filter(p => p);
  } else {
    colorParts = content.split(/\s+/).filter(p => p);
  }

  if (colorParts.length !== 3) {
    return { isValid: false, error: 'OKLAB requires exactly 3 values' };
  }

  const l = parseFloat(colorParts[0]);
  if (isNaN(l) || l < 0 || l > 1) {
    return { isValid: false, error: 'OKLAB lightness must be 0-1' };
  }

  const a = parseFloat(colorParts[1]);
  if (isNaN(a)) return { isValid: false, error: 'Invalid OKLAB a value' };

  const b = parseFloat(colorParts[2]);
  if (isNaN(b)) return { isValid: false, error: 'Invalid OKLAB b value' };

  return { isValid: true, values: [l, a, b], alpha };
}

function validateOklchColor(cleaned: string): ColorValidationResult {
  const match = cleaned.match(/^oklch\((.+)\)$/);
  if (!match) return { isValid: false, error: 'Invalid OKLCH format' };

  const content = match[1];
  let alpha = 1;
  let colorParts: string[];

  if (content.includes('/')) {
    const parts = content.split('/');
    if (parts.length !== 2) return { isValid: false, error: 'Invalid alpha syntax' };

    const alphaVal = parseAlpha(parts[1]);
    if (alphaVal === null || alphaVal < 0 || alphaVal > 1) {
      return { isValid: false, error: 'Alpha must be 0-1 or 0%-100%' };
    }
    alpha = alphaVal;
    colorParts = parts[0].split(/\s+/).filter(p => p);
  } else {
    colorParts = content.split(/\s+/).filter(p => p);
  }

  if (colorParts.length !== 3) {
    return { isValid: false, error: 'OKLCH requires exactly 3 values' };
  }

  const l = parseFloat(colorParts[0]);
  if (isNaN(l) || l < 0 || l > 1) {
    return { isValid: false, error: 'OKLCH lightness must be 0-1' };
  }

  const c = parseFloat(colorParts[1]);
  if (isNaN(c) || c < 0) return { isValid: false, error: 'OKLCH chroma must be >= 0' };

  const h = parseHue(colorParts[2]);
  if (h === null) return { isValid: false, error: 'Invalid OKLCH hue value' };

  return { isValid: true, values: [l, c, h], alpha };
}
