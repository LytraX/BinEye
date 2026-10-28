/**
 * The error codes in bindings.ts are the strings the C++ host returns: every
 * `constexpr const char* *_ERROR_* = "...";` in the host's headers is in `HostErrorCodes`, and the
 * other way round.
 */
import fs from 'node:fs';
import path from 'node:path';
import { HostErrorCodes } from './bindings';

const HOST_SOURCES = path.resolve(__dirname, '../../../src-bin/infrastructure');

function hostErrorCodes(): Map<string, string> {
  const codes = new Map<string, string>();
  for (const file of fs.readdirSync(HOST_SOURCES).filter(name => name.endsWith('.h'))) {
    const source = fs.readFileSync(path.join(HOST_SOURCES, file), 'utf8');
    for (const [, name, value] of source.matchAll(
      /constexpr\s+const\s+char\s*\*\s*(\w*_ERROR_\w+)\s*=\s*"([^"]*)"/g
    )) {
      codes.set(name, value);
    }
  }
  return codes;
}

describe('host error codes', () => {
  it('the C++ headers and the shared list have the same codes', () => {
    const host = hostErrorCodes();

    // The pattern still finds the constants
    expect(host.get('FSB_ERROR_FILE_WRITE_FAILED')).toBe('file-write-failed');
    expect([...new Set(host.values())].sort()).toEqual(Object.values(HostErrorCodes).sort());
  });
});
