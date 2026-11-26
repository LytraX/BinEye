/**
 * The start's first stage, drawn by the HTML itself before any script (task 148; UI.md, "The
 * start's loader"): index.html (vite.config.ts) and VS Code's webview page (src-vscode
 * app-html.ts) put it in `#root`, and React replaces it at its first commit with the same markup
 * (src-app/ui/start-loader/start-loader.tsx). Its look is start-loader.css, in the entry's CSS: the
 * page's render-blocking stylesheet, so the HTML draws it styled from the first frame.
 */

/** The first stage's words (the app's `ui.start.loading` too) */
export const START_LOADING_TEXT = 'Loading BinEye';

/** The loader's markup, indeterminate, with `text` (plain text: no markup in it) */
export function startLoaderHtml(text: string = START_LOADING_TEXT): string {
  const safe = text.replace(/[&<>"]/g, c => `&#${c.charCodeAt(0)};`);
  return (
    '<div class="bineye-loader" role="status" aria-live="polite" aria-busy="true">' +
    '<div class="bineye-loader__track" data-indeterminate="" role="progressbar" ' +
    'aria-valuemin="0" aria-valuemax="100"><div class="bineye-loader__fill"></div></div>' +
    `<div class="bineye-loader__text">${safe}</div></div>`
  );
}
