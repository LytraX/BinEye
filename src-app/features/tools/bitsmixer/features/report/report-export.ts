import i18n from 'i18next';
import type { ExportSignature } from '@utils/export-signature';
import { loadReportHighlighter } from './report-highlight';
import {
  plainText,
  reportAwaitsHighlight,
  type ReportElement,
  type ReportPart,
} from './report-render';
import { REPORT_CODE_CLASSES, reportPalette, type ReportCodeColour } from './report-palette';

const noClose = new Set(['br', 'hr', 'img', 'input']);
const escape = (text: string) =>
  text.replace(
    /[&<>"']/g,
    c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c] ?? c
  );

// A coloured block's spans are written once: the highlighter hands the same ones to every drawing
// of the same code, and a page is written again after each edit around it
const colouredHtml = new WeakMap<ReportPart[], string>();

function htmlPart(part: ReportPart, inMarkdown = false): string {
  const escaped = (text: string) => {
    const result = escape(text);
    return inMarkdown ? result.replace(/\r\n|\r|\n/g, '&#10;') : result;
  };
  if (typeof part === 'string') return escaped(part);
  const { tag, attrs, children } = part;
  const layout = part.layout;
  const image = layout
    ? inMarkdown
      ? [
          ['width', layout.width],
          ['height', layout.height],
          [
            'align',
            layout.marginInline === 'auto'
              ? 'center'
              : layout.marginInline === '0 auto'
                ? 'left'
                : layout.marginInline
                  ? 'right'
                  : undefined,
          ],
        ]
          .flatMap(([key, value]) => (value ? [` ${key}="${value}"`] : []))
          .join('')
      : ' style="' +
        [
          ['width', layout.width],
          ['height', layout.height],
          ['display', layout.display],
          ['margin-inline', layout.marginInline],
        ]
          .flatMap(([key, value]) => (value ? [key + ':' + value] : []))
          .join(';') +
        '"'
    : '';
  const props = Object.entries(attrs)
    .map(([key, value]) =>
      typeof value === 'string' ? ` ${key}="${escaped(value)}"` : value ? ' ' + key : ''
    )
    .join('');
  const link =
    tag === 'a' && typeof attrs.href === 'string' && !attrs.href.startsWith('#')
      ? ' target="_blank" rel="noopener noreferrer"'
      : '';
  const body = () => {
    // Markdown keeps a code block's text: the colours belong to the page
    if (inMarkdown && part.highlighted) return escaped(plainText(children));
    const written = part.highlighted ? colouredHtml.get(children) : undefined;
    if (written !== undefined) return written;
    const html = children.map(child => htmlPart(child, inMarkdown)).join('');
    if (part.highlighted) colouredHtml.set(children, html);
    return html;
  };
  const resolvedTable = inMarkdown && tag === 'table' ? ' data-bm-report-table' : '';
  const size =
    part.height !== undefined
      ? `height:${part.height}px`
      : part.maxHeight !== undefined
        ? `max-height:${part.maxHeight}px`
        : '';
  const limit = !inMarkdown && size ? ` data-report-scroll tabindex="0" style="${size}"` : '';
  return (
    `<${tag}${props}${image}${limit}${link}${resolvedTable}>` +
    (noClose.has(tag) ? '' : body() + `</${tag}>`)
  );
}

function htmlParts(parts: ReportPart[]): string {
  return parts.map(part => htmlPart(part)).join('');
}

const codeStyles = (Object.keys(REPORT_CODE_CLASSES) as ReportCodeColour[])
  .map(colour => {
    const classes = REPORT_CODE_CLASSES[colour].map(name => '.hljs-' + name).join(', ');
    return `  .report-reading :is(${classes}) { color: var(--report-code-${colour}, ${reportPalette.code[colour]}); }\n`;
  })
  .join('');

export const reportReadingStyles = `
  .report-reading { color: var(--report-fg, ${reportPalette.fg}); background: var(--report-bg, ${reportPalette.bg});
    font: 15px/1.6 system-ui, sans-serif; overflow-wrap: anywhere; }
  .report-reading :is(p, .report-flow, pre, blockquote, table, ul, ol, details) { margin: 0 0 .85em; }
  .report-reading :is(h1, h2, h3, h4, h5, h6) { line-height: 1.25; margin: .85em 0 .45em; }
  .report-reading :first-child { margin-block-start: 0; }
  .report-reading :is(h1, h2) { border-bottom: 1px solid var(--report-rule, ${reportPalette.rule}); padding-bottom: .3em; }
  .report-reading blockquote { border-inline-start: 3px solid var(--report-rule, ${reportPalette.rule});
    padding-inline-start: 1em; }
  .report-reading :is(pre, code, kbd) { font-family: var(--report-mono, ui-monospace), monospace; }
  .report-reading :is(pre, code, kbd) { background: var(--report-soft, ${reportPalette.soft}); border-radius: 4px; }
  .report-reading code, .report-reading kbd { padding: .12em .3em; }
  .report-reading pre { padding: .7em .9em; overflow: auto; }
  .report-reading pre code { padding: 0; }
  .report-reading [data-report-scroll] { overflow: auto; box-sizing: border-box;
    scrollbar-gutter: stable; scrollbar-color: #5a607a transparent;
    padding-right: max(.9em, 12px); }
  .report-reading :is(ul, ol) { padding-inline-start: 1.5em; }
  .report-reading table { border-collapse: collapse; display: block; overflow: auto; }
  .report-reading :is(td, th) { border: 1px solid var(--report-rule, ${reportPalette.rule}); padding: .25em .6em; }
  .report-reading th { background: var(--report-soft, ${reportPalette.soft}); }
  .report-reading img { max-inline-size: 100%; max-block-size: 80vh; object-fit: contain; vertical-align: middle; }
  .report-reading a { color: var(--report-link, ${reportPalette.link}); }
  .report-reading .report-slot-text { white-space: pre-wrap; }
  .report-reading .report-slot-note, .report-reading .report-slot-unwired,
  .report-reading .report-slot-waiting { opacity: .7; }
  .report-reading .report-slot-error { color: var(--report-error, ${reportPalette.error}); }
  .report-reading .report-image-placeholder { padding: .25em .5em; border: 1px dashed var(--report-rule, ${reportPalette.rule}); }
  .report-reading .hljs-subst { color: var(--report-fg, ${reportPalette.fg}); }
  .report-reading .hljs-emphasis { font-style: italic; }
  .report-reading .hljs-strong { font-weight: bold; }
${codeStyles}`;

const signatureStyles =
  '.bineye-signature{margin-top:3rem;font-size:12px;text-align:end;opacity:.65}' +
  '.bineye-signature a{color:inherit}';

/** The Report's page. Only a saved file is signed: the `html` output is a value other nodes read */
export function reportHtml(parts: ReportPart[], signature?: ExportSignature): string {
  return (
    '<!doctype html>\n<html lang="en"><head><meta charset="utf-8">' +
    '<meta name="viewport" content="width=device-width, initial-scale=1">' +
    (signature ? `<meta name="generator" content="${escape(signature.generator)}">` : '') +
    "<meta http-equiv=\"Content-Security-Policy\" content=\"default-src 'none'; img-src data:; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'\">" +
    `<title>${escape(i18n.t('tools.bitsmixer.nodes.report.title'))}</title><style>` +
    reportReadingStyles +
    'body{max-width:70rem;margin:2rem auto;padding:0 1.25rem}' +
    (signature ? signatureStyles : '') +
    '</style></head>' +
    '<body class="report-reading">' +
    htmlParts(parts) +
    (signature
      ? `<footer class="bineye-signature">${escape(signature.madeWith)} ` +
        `<a href="${escape(signature.url)}" target="_blank" rel="noopener noreferrer">` +
        `${escape(signature.name)}</a></footer>`
      : '') +
    '</body></html>\n'
  );
}

/** The parts of a page: drawn again once the highlighter is in, so a page is never half coloured */
export async function colouredReportParts(render: () => ReportPart[]): Promise<ReportPart[]> {
  const parts = render();
  if (!reportAwaitsHighlight(parts)) return parts;
  await loadReportHighlighter();
  return render();
}

const mdText = (text: string) =>
  text
    .replace(/[\\`*_{}[\]<>#!|~&=+$%-]/g, '\\$&')
    .replace(/^( {4,}|\t+)/gm, indent => indent.replace(/ /g, '&#32;').replace(/\t/g, '&#9;'))
    .replace(
      /^( {0,3}\d+)([.)])(?=[ \t]|$)|(?<=\w):(?=\/\/)|\.(?=\w)|@(?=\w)/gm,
      (match, number?: string, marker?: string) => (number ? `${number}\\${marker}` : '\\' + match)
    );
const mdLabel = (text: string) => mdText(text).replace(/\r?\n/g, ' ');

function codeFence(text: string, minimum: number): string {
  let longest = 0;
  for (const match of text.matchAll(/`+/g)) longest = Math.max(longest, match[0].length);
  return '`'.repeat(Math.max(minimum, longest + 1));
}

function markdownParts(parts: ReportPart[]): string {
  return parts.map(part => (typeof part === 'string' ? mdText(part) : markdownPart(part))).join('');
}

function markdownPart(el: ReportElement): string {
  const { tag, attrs, children } = el;
  const body = () => markdownParts(children);
  if (el.rawBlock && ['blockquote', 'details', 'p', 'summary'].includes(tag))
    return '\n' + htmlPart(el, true) + '\n\n';
  if (/^h[1-6]$/.test(tag)) return '#'.repeat(Number(tag[1])) + ' ' + body() + '\n\n';
  switch (tag) {
    case 'p':
      return (attrs.class === 'report-slot-text' ? body().replace(/\n/g, '  \n') : body()) + '\n\n';
    case 'div':
      return body() + '\n\n';
    case 'br':
      return '  \n';
    case 'hr':
      return '\n---\n\n';
    case 'b':
    case 'strong':
      return '**' + body() + '**';
    case 'i':
    case 'em':
      return '_' + body() + '_';
    case 's':
    case 'del':
      return '~~' + body() + '~~';
    case 'code': {
      const text = plainText(children).replace(/\r\n|\r|\n/g, ' ');
      const fence = codeFence(text, 1);
      const pad = /[`]/.test(text) || (/^ .* $/.test(text) && /\S/.test(text)) ? ' ' : '';
      return fence + pad + text + pad + fence;
    }
    case 'pre': {
      const code = children[0];
      const text = plainText(children);
      const fence = codeFence(text, 3);
      const lang =
        code && typeof code !== 'string'
          ? String(code.attrs.class ?? '').replace('language-', '')
          : '';
      return '\n' + fence + lang + '\n' + text + '\n' + fence + '\n\n';
    }
    case 'blockquote':
      return (
        (attrs.class === 'report-slot-text'
          ? body().replace(/([^\n])\n(?=[^\n])/g, '$1  \n')
          : body()
        )
          .trimEnd()
          .split('\n')
          .map(line => '> ' + line)
          .join('\n') + '\n\n'
      );
    case 'ul':
    case 'ol':
      return (
        children
          .map((item, index) => {
            const prefix = tag === 'ul' ? '- ' : `${Number(attrs.start ?? 1) + index}. `;
            const line = typeof item === 'string' ? mdText(item) : markdownParts(item.children);
            return prefix + line.trimEnd().replace(/\n/g, '\n' + ' '.repeat(prefix.length));
          })
          .join('\n') + '\n\n'
      );
    case 'input':
      return attrs.checked ? '[x]' : '[ ]';
    case 'a':
      if (typeof attrs.href !== 'string') return body();
      return '[' + body() + '](<' + attrs.href.replace(/[<>\s]/g, encodeURIComponent) + '>)';
    case 'img':
      if (el.layout) return htmlPart(el, true);
      return '![' + mdLabel(String(attrs.alt ?? '')) + '](' + String(attrs.src) + ')';
    case 'table':
      // HTML here preserves alignments and block values in cells.
      return '\n' + htmlPart(el, true) + '\n\n';
    case 'details':
    case 'summary':
    case 'kbd':
    case 'mark':
    case 'sub':
    case 'sup':
    case 'u':
      return `<${tag}${attrs.open ? ' open' : ''}${typeof attrs.title === 'string' ? ` title="${escape(attrs.title).replace(/\r\n|\r|\n/g, '&#10;')}"` : ''}>${body()}</${tag}>`;
    case 'small':
      return '\n\n' + body() + '\n\n';
    default:
      return body();
  }
}

export function reportMarkdownExport(parts: ReportPart[], signature?: ExportSignature): string {
  const text = markdownParts(parts).trimEnd() + '\n';
  if (!signature) return text;
  const { madeWith, name, url, generator } = signature;
  // The blank line before the rule keeps it from making a heading of the text above it
  return `${text}\n---\n\n<sub>${madeWith} [${name}](${url})</sub>\n\n<!-- ${generator} -->\n`;
}
