import type { Plugin } from 'vite';

/**
 * A Vite plugin that replaces .svg imports and CSS url() references
 * with .png equivalents when building for VS Code.
 */
export default function replaceSvgWithPng(): Plugin {
  const isVscodeBuild = process.env.VSCODE_BUILD === 'true';

  return {
    name: 'replace-svg-with-png',
    enforce: 'pre',
    apply: 'build', // only during vite build, not dev

    transform(code, id) {
      if (!isVscodeBuild) return null;

      // Only process common source file types
      if (!/\.(ts|tsx|js|jsx|vue|svelte|css|scss|sass|less)$/.test(id)) {
        return null;
      }

      let transformed = code;

      // Match import paths like: import icon from './icon.svg'
      transformed = transformed.replace(
        /(['"])((?:\.{1,2}\/)[^'"]+?)\.svg\1/g,
        (_match, quote: string, path: string) => {
          return `${quote}${path}.png${quote}`;
        }
      );

      // Match CSS-style url() references: url("./icon.svg")
      transformed = transformed.replace(
        /url\((['"]?)([^)]+?)\.svg\1\)/g,
        (_match, quote: string, path: string) => {
          const q = quote ?? '';
          return `url(${q}${path}.png${q})`;
        }
      );

      if (transformed !== code) {
        return { code: transformed, map: null };
      }

      return null;
    },
  };
}
