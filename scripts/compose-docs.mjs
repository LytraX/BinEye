#!/usr/bin/env node

// @ts-nocheck

/**
 * Documentation Composer
 *
 * Composes static HTML and TXT files from markdown partials
 * Supports Handlebars templates for HTML and custom formatting for TXT
 *
 * - docs/en/app/privacy-policy.md -> .html + .txt (linked from the app and the Store listings)
 * - CHANGELOG.md -> docs/en/app/whats-new.html (linked from the app's notice of a newer version)
 *
 * The two are pages on the server at stable absolute URLs, and a raw .md would be served as plain
 * text by Apache. The user install docs (docs/en/setup/*-install.md) are *not* composed - the
 * app imports the .md files and renders them on the /help/:page route (src-app/features/help).
 *
 * The generated files are committed; run `npm run compose:docs` after editing the privacy policy,
 * and after a release's changelog got its date.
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
    return '\n' + body + '\n';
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
    return token.tokens ? this.parser.parseInline(token.tokens) : token.text;
  },

  space() {
    return '';
  },

  blockquote(token) {
    const text = this.parser.parse(token.tokens);
    return text + '\n';
  },

  // A row is a block, each cell a line under its column's name
  table(token) {
    const inline = cell => this.parser.parseInline(cell.tokens);
    const names = token.header.map(inline);
    return (
      token.rows
        .map(row =>
          row.map((cell, i) => `${i ? '  ' : '• '}${names[i]}: ${inline(cell)}`).join('\n')
        )
        .join('\n\n') + '\n\n'
    );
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

  // Parse markdown
  const { mainContent, summaryContent } = parseMarkdown(mdContent);

  // Configure marked with class extension
  marked.use({ extensions: [classExtension] });

  // Convert markdown to HTML; a wide table scrolls in its own box
  const htmlContent = marked
    .parse(mainContent)
    .replaceAll('<table>', '<div class="table"><table>')
    .replaceAll('</table>', '</table></div>');
  const htmlSummary = summaryContent ? marked.parseInline(summaryContent) : null;

  await writePage(templatePath, outputPath, { title, content: htmlContent, summary: htmlSummary });
}

/**
 * Write a page's content into the template
 */
async function writePage(templatePath, outputPath, page) {
  const template = Handlebars.compile(await fs.readFile(templatePath, 'utf-8'));
  await fs.writeFile(outputPath, template(page), 'utf-8');
  console.log(`✅ HTML generated: ${outputPath}`);
}

/**
 * The released versions of a changelog as one Markdown text, newest first, each heading with its
 * anchor (`#4.2.0`). What is before the first released heading, the changelog's own notes and
 * *Unreleased*, stays out
 */
function releasedChanges(changelog) {
  const first = changelog.search(/^## \d/m);
  if (first === -1) throw new Error('CHANGELOG.md has no released version');
  return changelog
    .slice(first)
    .replace(
      /^## ((\d+\.\d+\.\d+).*)$/gm,
      (_, heading, version) => `<h2 id="${version}">${heading.trim()}</h2>`
    );
}

/**
 * Compose the What's new page from the changelog
 */
async function composeWhatsNew(changelogPath, templatePath, outputPath) {
  console.log(`📄 Composing HTML: ${path.basename(outputPath)}`);
  const changes = releasedChanges(
    (await fs.readFile(changelogPath, 'utf-8')).replaceAll('\r\n', '\n')
  );
  const content = `<h1>What’s new in BinEye</h1>\n${marked.parse(changes)}`;
  await writePage(templatePath, outputPath, { title: 'What’s new', content });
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
  const templatesDir = path.join(rootDir, 'templates');

  // Privacy Policy
  const privacyPolicyMd = path.join(docsDir, 'privacy-policy.md');
  const pageTemplate = path.join(templatesDir, 'page.hbs');
  const privacyPolicyHtml = path.join(docsDir, 'privacy-policy.html');
  const privacyPolicyTxt = path.join(docsDir, 'privacy-policy.txt');

  try {
    await composeHTML(privacyPolicyMd, pageTemplate, privacyPolicyHtml, 'Privacy Policy');
    await composeTXT(privacyPolicyMd, privacyPolicyTxt);
    await composeWhatsNew(
      path.join(rootDir, 'CHANGELOG.md'),
      pageTemplate,
      path.join(docsDir, 'whats-new.html')
    );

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

export { composeHTML, composeTXT, releasedChanges };
