import {
  PARSE_JSON,
  PARSE_TOML,
  PARSE_HTML,
  PARSE_XML,
  PARSE_YAML,
  dialectForName,
  parserForName,
  parserForText,
} from './insert-parse';

const enc = (s: string) => new TextEncoder().encode(s);

describe('the parser a wire dropped on a Tree view gets (task 124)', () => {
  it('goes by the file name first', () => {
    expect(parserForName('docker-compose.yml')).toBe(PARSE_YAML);
    expect(parserForName('ci.YAML')).toBe(PARSE_YAML);
    expect(parserForName('pyproject.toml')).toBe(PARSE_TOML);
    expect(parserForName('data.json')).toBe(PARSE_JSON);
    expect(parserForName('notes.txt')).toBeNull();
    expect(parserForName(null)).toBeNull();
  });

  it('else by the first line that says something', () => {
    expect(parserForText(enc('{"a": 1}'))).toBe(PARSE_JSON);
    expect(parserForText(enc('[1, 2, 3]'))).toBe(PARSE_JSON);
    expect(parserForText(enc('"just a string"'))).toBe(PARSE_JSON);
    expect(parserForText(enc('---\na: 1\n'))).toBe(PARSE_YAML);
    expect(parserForText(enc('# compose\nservices:\n  web:\n    image: nginx\n'))).toBe(PARSE_YAML);
    expect(parserForText(enc('- one\n- two\n'))).toBe(PARSE_YAML);
    expect(parserForText(enc('%YAML 1.2\n---\nx\n'))).toBe(PARSE_YAML);
    expect(parserForText(enc('name = "x"\n'))).toBe(PARSE_TOML);
    expect(parserForText(enc('# Cargo\n[package]\nname = "x"\n'))).toBe(PARSE_TOML);
    expect(parserForText(enc('[[tool.targets]]\nname = "web"\n'))).toBe(PARSE_TOML);
    expect(parserForText(enc('﻿[project]\nversion = "1"\n'))).toBe(PARSE_TOML);
    // A JSON array that looks like a table header: JSON
    expect(parserForText(enc('[1]'))).toBe(PARSE_JSON);
    expect(parserForText(enc('[a]\n[b]\n'))).toBe(PARSE_TOML);
    // Nothing that says: JSON
    expect(parserForText(enc(''))).toBe(PARSE_JSON);
    expect(parserForText(enc('hello'))).toBe(PARSE_JSON);
  });
});

describe('Parse HTML for a dropped wire (task 129)', () => {
  it('goes by .html and .htm; .xhtml stays XML', () => {
    for (const n of ['index.html', 'PAGE.HTM', 'site/a.html'])
      expect(parserForName(n)).toBe(PARSE_HTML);
    expect(parserForName('page.xhtml')).toBe(PARSE_XML);
  });

  it('else by the first bytes: <!doctype html or <html, after white space and a BOM, any case', () => {
    expect(parserForText(enc('<!doctype html><title>x</title>'))).toBe(PARSE_HTML);
    expect(parserForText(enc('\n  <!DOCTYPE HTML PUBLIC "-//W3C//DTD HTML 4.01//EN">'))).toBe(
      PARSE_HTML
    );
    expect(parserForText(enc('﻿<HTML lang=en>'))).toBe(PARSE_HTML);
    expect(parserForText(enc('<html>'))).toBe(PARSE_HTML);
    // Not a page: an html-ish name that isn't the element, and XML's own
    expect(parserForText(enc('<htmlx/>'))).toBe(PARSE_XML);
    expect(parserForText(enc('<p>x</p>'))).toBe(PARSE_XML);
  });
});

describe('Parse XML for a dropped wire (task 125)', () => {
  it('goes by the names XML files have', () => {
    for (const n of ['pom.xml', 'logo.SVG', 'schema.xsd', 'style.xslt', 'lib.pom', 'App.csproj'])
      expect(parserForName(n)).toBe(PARSE_XML);
    expect(parserForName('notes.xmlx')).toBeNull();
  });

  it('else by the first bytes: a declaration, a tag, a comment, the doctype, UTF-16', () => {
    expect(parserForText(enc('<?xml version="1.0"?><a/>'))).toBe(PARSE_XML);
    expect(parserForText(enc('\n  <project xmlns="urn:x">'))).toBe(PARSE_XML);
    expect(parserForText(enc('<!-- c --><a/>'))).toBe(PARSE_XML);
    // An HTML page's doctype is Parse HTML's (task 129); another doctype stays XML's
    expect(parserForText(enc('<!DOCTYPE html><html/>'))).toBe(PARSE_HTML);
    expect(parserForText(enc('<!DOCTYPE svg><svg/>'))).toBe(PARSE_XML);
    expect(parserForText(Uint8Array.from([0xff, 0xfe, 0x3c, 0, 0x61, 0]))).toBe(PARSE_XML);
    // Not a tag: JSON stays
    expect(parserForText(enc('< 3'))).toBe(PARSE_JSON);
  });
});

describe("Parse JSON's dialect a dropped wire gets, by the file's name (task 127)", () => {
  it('JSON5 for .json5; JSONC for .jsonc, tsconfig, jsconfig, settings and .vscode files', () => {
    expect(dialectForName('config.json5')).toBe('json5');
    expect(dialectForName('a.JSONC')).toBe('jsonc');
    expect(dialectForName('tsconfig.json')).toBe('jsonc');
    expect(dialectForName('tsconfig.app.json')).toBe('jsonc');
    expect(dialectForName('jsconfig.json')).toBe('jsonc');
    expect(dialectForName('settings.json')).toBe('jsonc');
    expect(dialectForName('.vscode/launch.json')).toBe('jsonc');
    expect(dialectForName('C:\\work\\.vscode\\tasks.json')).toBe('jsonc');
    expect(dialectForName('package.json')).toBeNull();
    expect(dialectForName('data.yaml')).toBeNull();
    expect(dialectForName(null)).toBeNull();
    expect(parserForName('a.json5')).toBe(PARSE_JSON);
    expect(parserForName('a.jsonc')).toBe(PARSE_JSON);
  });
});
