/**
 * The VS Code protocol's guards (vscode-protocol.ts): each accepts its message and refuses
 * anything else, so neither side acts on a malformed or foreign message.
 */
import {
  isDocumentChangedMessage,
  isLegacyExtensionMessage,
  isLoadDocumentMessage,
  isProtocolMismatchMessage,
  isReadyMessage,
  readyProtocol,
  ReadyMessage,
  VSCODE_PROTOCOL_VERSION,
} from './vscode-protocol';

const load = {
  type: 'loadDocument',
  text: '{}',
  fileName: 'Example.words.bineye',
  isUntitled: false,
  revision: 1,
};
const changed = { type: 'documentChanged', text: '{}', revision: 3 };

const NOT_MESSAGES = [null, undefined, 'loadDocument', 42, [], {}];

describe('vscode protocol guards', () => {
  it('loadDocument', () => {
    expect(isLoadDocumentMessage(load)).toBe(true);
    expect(isLoadDocumentMessage({ ...load, isUntitled: true, revision: 0 })).toBe(true);
    for (const broken of [
      { ...load, type: 'loadSession' },
      { ...load, text: { sheets: [] } },
      { ...load, fileName: undefined },
      { ...load, isUntitled: 'no' },
      { ...load, revision: '1' },
      { ...load, revision: -1 },
      { ...load, revision: 1.5 },
    ]) {
      expect(isLoadDocumentMessage(broken)).toBe(false);
    }
    NOT_MESSAGES.forEach(value => expect(isLoadDocumentMessage(value)).toBe(false));
  });

  it('documentChanged', () => {
    expect(isDocumentChangedMessage(changed)).toBe(true);
    for (const broken of [
      { ...changed, type: 'updateDocument' },
      { ...changed, text: undefined },
      { type: 'updateDocument', data: {} },
      { ...changed, revision: undefined },
    ]) {
      expect(isDocumentChangedMessage(broken)).toBe(false);
    }
    NOT_MESSAGES.forEach(value => expect(isDocumentChangedMessage(value)).toBe(false));
  });

  it('ready, of any protocol version', () => {
    const ready = { type: 'ready', protocol: VSCODE_PROTOCOL_VERSION, role: 'editor' };
    expect(isReadyMessage(ready)).toBe(true);
    expect(readyProtocol(ready as ReadyMessage)).toBe(VSCODE_PROTOCOL_VERSION);
    // 1.x sent { type: 'ready' }: protocol 0
    expect(isReadyMessage({ type: 'ready' })).toBe(true);
    expect(readyProtocol({ type: 'ready' } as ReadyMessage)).toBe(0);
    NOT_MESSAGES.forEach(value => expect(isReadyMessage(value)).toBe(false));
  });

  it('protocolMismatch', () => {
    expect(isProtocolMismatchMessage({ type: 'protocolMismatch', protocol: 2 })).toBe(true);
    expect(isProtocolMismatchMessage({ type: 'protocolMismatch' })).toBe(false);
    NOT_MESSAGES.forEach(value => expect(isProtocolMismatchMessage(value)).toBe(false));
  });

  it('the messages of a 1.x extension are recognised as such', () => {
    expect(isLegacyExtensionMessage({ type: 'loadSession', data: {}, filePath: '' })).toBe(true);
    expect(isLegacyExtensionMessage({ type: 'reloadSession' })).toBe(true);
    expect(isLegacyExtensionMessage(load)).toBe(false);
    NOT_MESSAGES.forEach(value => expect(isLegacyExtensionMessage(value)).toBe(false));
  });
});
