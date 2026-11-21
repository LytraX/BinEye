import { PARSE_JSON, PARSE_TOML, PARSE_YAML, parserForName, parserForText } from './insert-parse';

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
