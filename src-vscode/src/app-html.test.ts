/**
 * The webview HTML (app-html.ts), without VS Code: the policy of each source, the nonce, the Vite
 * manifest's entry and the dev server URL.
 */
import {
  bundledAppHtml,
  contentSecurityPolicy,
  devServerAppHtml,
  devServerOf,
  errorHtml,
  manifestEntry,
  newNonce,
} from './app-html';

const CSP_SOURCE = 'https://*.vscode-cdn.net';

/** The policy in a page's meta tag, by directive */
function policyOf(html: string): Map<string, string> {
  const content = /http-equiv="Content-Security-Policy" content="([^"]*)"/.exec(html)?.[1];
  if (content === undefined) throw new Error('no policy');
  return new Map(
    content
      .split(';')
      .map(directive => directive.trim().split(/\s+/))
      .map(([name, ...values]) => [name, values.join(' ')])
  );
}

describe('the bundled app', () => {
  const html = bundledAppHtml(CSP_SOURCE, 'n0nce', 'https://x/dist/assets/index-A.js', [
    'https://x/dist/assets/index-B.css',
  ]);

  it("loads the entry's script by nonce and its CSS", () => {
    expect(html).toContain(
      '<script type="module" nonce="n0nce" src="https://x/dist/assets/index-A.js"></script>'
    );
    expect(html).toContain('<link rel="stylesheet" href="https://x/dist/assets/index-B.css">');
  });

  it('allows only the nonce for scripts, and nothing by default', () => {
    const policy = policyOf(html);
    expect(policy.get('default-src')).toBe("'none'");
    expect(policy.get('script-src')).toBe("'nonce-n0nce'");
    expect(policy.get('style-src')).toBe(`${CSP_SOURCE} 'unsafe-inline'`);
    expect(policy.get('font-src')).toBe(CSP_SOURCE);
    expect(policy.get('img-src')).toBe('data:');
    expect(policy.get('connect-src')).toBe(CSP_SOURCE);
    expect(policy.get('base-uri')).toBe("'none'");
    expect(policy.get('form-action')).toBe("'none'");
  });

  it('has no script without the nonce', () => {
    const scripts = html.match(/<script[^>]*>/g) ?? [];
    expect(scripts).toHaveLength(1);
    expect(scripts.every(tag => tag.includes('nonce="n0nce"'))).toBe(true);
  });
});

describe("BitsMixer's editor (VSCODE.md)", () => {
  const html = bundledAppHtml(
    CSP_SOURCE,
    'n0nce',
    'https://x/dist/assets/index-A.js',
    [],
    'bitsmixer'
  );

  it('allows the tool chunk, the blob: worker and glue, the .wasm and blob: images; nothing else more', () => {
    const policy = policyOf(html);
    expect(policy.get('default-src')).toBe("'none'");
    expect(policy.get('script-src')).toBe(`'nonce-n0nce' ${CSP_SOURCE} blob: 'wasm-unsafe-eval'`);
    expect(policy.get('worker-src')).toBe('blob:');
    expect(policy.get('connect-src')).toBe(CSP_SOURCE);
    expect(policy.get('img-src')).toBe('data: blob:');
  });

  it('says which tool it is, and Words says nothing new', () => {
    expect(html).toContain('<meta name="bineye-tool" content="bitsmixer">');
    const words = bundledAppHtml(CSP_SOURCE, 'n0nce', 'https://x/a.js', []);
    expect(words).not.toContain('bineye-tool');
    expect(policyOf(words).get('worker-src')).toBeUndefined();
  });

  it('the dev server: the same additions, from its origin', () => {
    const devServer = { origin: 'http://localhost:5173', socketOrigin: 'ws://localhost:5173' };
    const policy = policyOf(devServerAppHtml(devServer, 'n0nce', 'bitsmixer'));
    expect(policy.get('script-src')).toBe(
      "'nonce-n0nce' http://localhost:5173 blob: 'wasm-unsafe-eval'"
    );
    expect(policy.get('worker-src')).toBe('blob:');
    expect(policy.get('img-src')).toBe('http://localhost:5173 data: blob:');
  });
});

describe("the documentation's panel (HOST.md)", () => {
  const address = '/help/en/reference/bitsmixer/ops/cipher/aes-decrypt';
  const html = bundledAppHtml(
    CSP_SOURCE,
    'n0nce',
    'https://x/dist/assets/index-A.js',
    [],
    'documentation',
    undefined,
    address
  );

  it('allows its chunks and its pictures from the extension, and nothing of the engine', () => {
    const policy = policyOf(html);
    expect(policy.get('default-src')).toBe("'none'");
    expect(policy.get('script-src')).toBe(`'nonce-n0nce' ${CSP_SOURCE}`);
    expect(policy.get('img-src')).toBe(`${CSP_SOURCE} data:`);
    expect(policy.get('connect-src')).toBe(CSP_SOURCE);
    expect(policy.get('worker-src')).toBeUndefined();
  });

  it('says what it is and the page it opens at; an editor says no page', () => {
    expect(html).toContain('<meta name="bineye-tool" content="documentation">');
    expect(html).toContain(`<meta name="bineye-docs-address" content="${address}">`);
    expect(bundledAppHtml(CSP_SOURCE, 'n0nce', 'https://x/a.js', [])).not.toContain('docs-address');
  });
});

describe('the dev server', () => {
  it('reads an http(s) URL as its origin and its HMR socket', () => {
    expect(devServerOf('http://localhost:5173')).toEqual({
      origin: 'http://localhost:5173',
      socketOrigin: 'ws://localhost:5173',
    });
    expect(devServerOf('https://127.0.0.1:5174/some/path')).toEqual({
      origin: 'https://127.0.0.1:5174',
      socketOrigin: 'wss://127.0.0.1:5174',
    });
  });

  it('refuses anything else', () => {
    expect(devServerOf('')).toBeNull();
    expect(devServerOf('localhost:5173')).toBeNull();
    expect(devServerOf('file:///D:/Projects/BinEye')).toBeNull();
    expect(devServerOf('javascript:alert(1)')).toBeNull();
  });

  it('loads the app from the dev server, with only its origin and socket in the policy', () => {
    const devServer = { origin: 'http://localhost:5173', socketOrigin: 'ws://localhost:5173' };
    const html = devServerAppHtml(devServer, 'n0nce');
    const policy = policyOf(html);
    expect(policy.get('default-src')).toBe("'none'");
    expect(policy.get('script-src')).toBe("'nonce-n0nce' http://localhost:5173");
    expect(policy.get('connect-src')).toBe('http://localhost:5173 ws://localhost:5173');
    expect(policy.get('style-src')).toBe("http://localhost:5173 'unsafe-inline'");

    const scripts = html.match(/<script[^>]*>/g) ?? [];
    expect(scripts).toHaveLength(3);
    expect(scripts.every(tag => tag.includes('nonce="n0nce"'))).toBe(true);
    expect(html).toContain('src="http://localhost:5173/@vite/client"');
    expect(html).toContain('src="http://localhost:5173/main.tsx"');
  });
});

describe('the Vite manifest', () => {
  it("gives the index.html entry's script and CSS", () => {
    expect(
      manifestEntry({
        'index.html': { file: 'assets/index-A.js', css: ['assets/index-B.css'], isEntry: true },
        'font.woff2': { file: 'assets/font.woff2' },
      })
    ).toEqual({ file: 'assets/index-A.js', css: ['assets/index-B.css'] });
    expect(manifestEntry({ 'index.html': { file: 'assets/index-A.js' } })).toEqual({
      file: 'assets/index-A.js',
      css: [],
    });
  });

  it('is null without a usable entry', () => {
    expect(manifestEntry(null)).toBeNull();
    expect(manifestEntry([])).toBeNull();
    expect(manifestEntry({ 'main.tsx': { file: 'a.js' } })).toBeNull();
    expect(manifestEntry({ 'index.html': { css: [] } })).toBeNull();
    expect(manifestEntry({ 'index.html': { file: 'a.js', css: [1] } })).toBeNull();
  });
});

it('makes a new 128-bit nonce each time', () => {
  const nonces = new Set(Array.from({ length: 100 }, newNonce));
  expect(nonces.size).toBe(100);
  for (const nonce of nonces) expect(nonce).toMatch(/^[0-9a-f]{32}$/);
});

it('shows an error without scripts, the message escaped', () => {
  const html = errorHtml('<b>no</b> "dist"');
  expect(html).not.toContain('<script');
  expect(html).toContain('&lt;b&gt;no&lt;/b&gt; &quot;dist&quot;');
  expect(policyOf(html).get('default-src')).toBe("'none'");
});

it('is the same policy as the bundled page gives', () => {
  const html = bundledAppHtml(CSP_SOURCE, 'n', 'a.js', []);
  expect([...policyOf(html)].map(pair => pair.join(' ')).join('; ')).toBe(
    contentSecurityPolicy('n', { cspSource: CSP_SOURCE })
  );
});
