import fs from 'node:fs';
import path from 'node:path';
import {
  tomlJsonNumber,
  tomlStringText,
  yamlJsonNumber,
  yamlResolve,
  yamlScalarText,
} from './scalar-text';

interface Case {
  raw: string;
  style: number;
  indent?: number;
  text: string;
}

// The cases the engine's reader runs too (tests/suite_tests.cpp)
const vectors = JSON.parse(
  fs.readFileSync(path.join(__dirname, 'scalar-text-vectors.json'), 'utf8')
) as { yaml: Case[]; toml: Case[] };

describe('YAML and TOML scalars, as the engine reads them', () => {
  it.each(vectors.yaml.map(c => [JSON.stringify(c.raw).slice(0, 50), c] as const))(
    'YAML %s',
    (_, c) => {
      expect(yamlScalarText(c.raw, c.style, c.indent ?? 0)).toBe(c.text);
    }
  );

  it.each(vectors.toml.map(c => [JSON.stringify(c.raw).slice(0, 50), c] as const))(
    'TOML %s',
    (_, c) => {
      expect(tomlStringText(c.raw, c.style)).toBe(c.text);
    }
  );

  it('resolves plain YAML scalars by the core schema (YAML 1.2.2 10.3.2)', () => {
    expect(['~', 'null', 'Null', ''].map(yamlResolve)).toEqual(['null', 'null', 'null', 'null']);
    expect(['true', 'False', 'yes', 'on'].map(yamlResolve)).toEqual([
      'true',
      'false',
      'string',
      'string',
    ]);
    expect(['12', '-0', '0o17', '0x1F', '+3'].map(yamlResolve)).toEqual([
      'int',
      'int',
      'int',
      'int',
      'int',
    ]);
    expect(
      ['1.5', '.5', '1.', '1e3', '.inf', '-.Inf', '.NaN', '0x', '1_000'].map(yamlResolve)
    ).toEqual(['float', 'float', 'float', 'float', 'inf', 'inf', 'nan', 'string', 'string']);
  });

  it('writes numbers as JSON does', () => {
    expect(
      ['0x1F', '0o17', '+12', '007', '-0', '.5', '1.', '-1.5e3', '.inf'].map(yamlJsonNumber)
    ).toEqual(['31', '15', '12', '7', '0', '0.5', '1.0', '-1.5e3', null]);
    expect(
      ['1_000', '0xDEAD_BEEF', '0o755', '0b1101', '+1.5', '-0', 'inf', '-nan'].map(tomlJsonNumber)
    ).toEqual(['1000', '3735928559', '493', '13', '1.5', '0', null, null]);
  });

  it('reads a preview cut short as far as it goes', () => {
    expect(yamlScalarText('"cut \\u00', 2, 0, false)).toBe('cut �');
    expect(yamlScalarText("'it''s cu", 1, 0, false)).toBe("it's cu");
    expect(tomlStringText('"""\nmulti\\n cu', 4, false)).toBe('multi\n cu');
  });
});
