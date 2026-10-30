#!/usr/bin/env node

// @ts-nocheck

/**
 * Documentation Composer
 *
 * Composes static HTML and TXT files from markdown partials
 * Supports Handlebars templates for HTML and custom formatting for TXT
 *
 * - docs/en/app/privacy-policy.md -> .html + .txt (linked from the app and the Store listings)
 * - the user install docs in docs/en/setup/ -> .html (deploy.yml uploads docs/en/setup/*.html
 *   to the site; only the rendered HTML: the same folder holds developer docs - ci.md,
 *   release.md - and the .md sources, which never go to the server; a raw .md would be served
 *   as plain text by Apache, so the pages users open must be rendered here)
 *
 * The generated HTML is committed; run `npm run compose:docs` after editing a page.
 */

import { marked } from 'marked';
import Handlebars from 'handlebars';
import fs from 'fs/promises';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const rootDir = path.join(__dirname, '..');

/**
 * Custom marked renderer for plain text output
 */
const renderer = {
  heading(token) {
    const text = this.parser.parseInline(token.tokens);

    if (token.depth === 1) {
      return text.toUpperCase() + '\n\n';
    }
    if (token.depth === 2) {
      const upper = text.toUpperCase();
      return '\n' + upper + '\n' + '='.repeat(upper.length) + '\n\n';
    }
    return '\n' + text + '\n' + '-'.repeat(text.length) + '\n\n';
  },

  paragraph(token) {
    const text = this.parser.parseInline(token.tokens);
    return text + '\n\n';
  },

  list(token) {
    let body = '';
    for (const item of token.items) {
      body += this.listitem(item);
    }
    return '\n' + body;
  },

  listitem(token) {
    const text = this.parser.parseInline(token.tokens);
    return '• ' + text + '\n';
  },

  strong(token) {
    const text = this.parser.parseInline(token.tokens);
    return text.toUpperCase();
  },

  em(token) {
    const text = this.parser.parseInline(token.tokens);
    return text;
  },

  link(token) {
    const text = this.parser.parseInline(token.tokens);
    return `${text} (${token.href})`;
  },

  hr() {
    return '';
  },

  code(token) {
    return token.text + '\n\n';
  },

  codespan(token) {
    return token.text;
  },

  br() {
    return '\n';
  },

  del(token) {
    const text = this.parser.parseInline(token.tokens);
    return text;
  },

  html() {
    return '';
  },

  image(token) {
    return token.text || '';
  },

  text(token) {
    return token.text;
  },

  space() {
    return '';
  },

  blockquote(token) {
    const text = this.parser.parse(token.tokens);
    return text + '\n';
  },
};

/**
 * Marked extension to support {.className} syntax for HTML rendering
 */
const classExtension = {
  name: 'paragraphWithClass',
  level: 'block',
  tokenizer(src) {
    // Match paragraph with {.className} at the start
    const match = src.match(/^{\.([a-z-]+)}\s*(.+?)(?:\n\n|\n$|$)/s);
    if (match) {
      return {
        type: 'paragraphWithClass',
        raw: match[0],
        className: match[1],
        text: match[2],
        tokens: this.lexer.inlineTokens(match[2]),
      };
    }
  },
  renderer(token) {
    const text = this.parser.parseInline(token.tokens);
    // Check if we're using the text renderer
    if (this.parser.renderer.heading.toString().includes('toUpperCase')) {
      // Text output - ignore class
      return text + '\n\n';
    }
    // HTML output - add class
    return `<p class="${token.className}">${text}</p>\n`;
  },
};

/**
 * Parse markdown content and separate main content from summary
 */
function parseMarkdown(content) {
  // Find the position of the horizontal rule (---) used as separator
  // It must be on its own line with optional whitespace
  const separatorRegex = /\r?\n---\r?\n/;
  const match = content.match(separatorRegex);

  if (match) {
    const mainContent = content.substring(0, match.index).trim();
    const summaryContent = content.substring(match.index + match[0].length).trim();
    return { mainContent, summaryContent };
  }

  // No separator found, treat entire content as main
  return { mainContent: content.trim(), summaryContent: null };
}

/**
 * Compose HTML file from markdown using Handlebars template
 */
async function composeHTML(markdownPath, templatePath, outputPath, title) {
  console.log(`📄 Composing HTML: ${path.basename(outputPath)}`);

  // Read files
  const mdContent = await fs.readFile(markdownPath, 'utf-8');
  const templateContent = await fs.readFile(templatePath, 'utf-8');

  // Parse markdown
  const { mainContent, summaryContent } = parseMarkdown(mdContent);

  // Configure marked with class extension
  marked.use({ extensions: [classExtension] });

  // Convert markdown to HTML
  const htmlContent = marked.parse(mainContent);
  const htmlSummary = summaryContent ? marked.parseInline(summaryContent) : null;

  // Compile Handlebars template
  const template = Handlebars.compile(templateContent);

  // Generate final HTML
  const result = template({
    content: htmlContent,
    summary: htmlSummary,
    title: title || 'BinEye',
  });

  // Write output
  await fs.writeFile(outputPath, result, 'utf-8');
  console.log(`✅ HTML generated: ${outputPath}`);
}

/**
 * Compose TXT file from markdown with custom formatting
 */
async function composeTXT(markdownPath, outputPath) {
  console.log(`📄 Composing TXT: ${path.basename(outputPath)}`);

  // Read markdown
  const mdContent = await fs.readFile(markdownPath, 'utf-8');

  // Parse markdown
  const { mainContent, summaryContent } = parseMarkdown(mdContent);

  // Convert markdown to text using custom renderer
  let txtContent = marked.parse(mainContent, { renderer });

  // Add summary if exists
  if (summaryContent) {
    const separator = '='.repeat(60);
    txtContent += '\n' + separator + '\n\n';
    txtContent += marked.parseInline(summaryContent, { renderer });
  }

  // Clean up excessive newlines and trim
  txtContent = txtContent.replace(/\n{3,}/g, '\n\n').trim() + '\n';

  // Write output
  await fs.writeFile(outputPath, txtContent, 'utf-8');
  console.log(`✅ TXT generated: ${outputPath}`);
}

/**
 * Main execution
 */
async function main() {
  console.log('🚀 Starting documentation composition...\n');

  const docsDir = path.join(rootDir, 'docs', 'en', 'app');
  const setupDir = path.join(rootDir, 'docs', 'en', 'setup');
  const templatesDir = path.join(rootDir, 'templates');

  // Privacy Policy
  const privacyPolicyMd = path.join(docsDir, 'privacy-policy.md');
  const privacyPolicyTemplate = path.join(templatesDir, 'privacy-policy.hbs');
  const privacyPolicyHtml = path.join(docsDir, 'privacy-policy.html');
  const privacyPolicyTxt = path.join(docsDir, 'privacy-policy.txt');

  // The user install docs; the .html of these go to the site (deploy.yml), under
  // /docs/en/setup/. A new page here is also a new file on the server
  const setupTemplate = path.join(templatesDir, 'doc.hbs');
  const setupPages = [
    ['windows-install', 'Install BinEye on Windows'],
    ['macos-install', 'Install BinEye on macOS'],
    ['linux-install', 'Install BinEye on Linux'],
    ['pwa-install', 'BinEye in the Browser'],
    ['vscode-install', 'BinEye for VS Code'],
  ];

  try {
    await composeHTML(privacyPolicyMd, privacyPolicyTemplate, privacyPolicyHtml);
    await composeTXT(privacyPolicyMd, privacyPolicyTxt);

    for (const [name, title] of setupPages) {
      await composeHTML(
        path.join(setupDir, `${name}.md`),
        setupTemplate,
        path.join(setupDir, `${name}.html`),
        title
      );
    }

    console.log('\n✨ Documentation composition completed successfully!');
  } catch (error) {
    console.error('❌ Error during composition:', error);
    process.exit(1);
  }
}

// Run if called directly
const scriptPath = fileURLToPath(import.meta.url);
const isMainModule = process.argv[1] && scriptPath === path.resolve(process.argv[1]);

if (isMainModule || !process.argv[1]) {
  main();
}

export { composeHTML, composeTXT };
