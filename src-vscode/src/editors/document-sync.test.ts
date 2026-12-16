/**
 * DocumentSync (document-sync.ts), without VS Code: a fake text document whose writes fire the
 * change event before they resolve, as VS Code's `applyEdit` does. Covers the echo suppression by
 * content, split editors, the protocol check, and edits made elsewhere during a gesture.
 */
import {
  ExtensionToWebviewMessage,
  LoadDocumentMessage,
  VSCODE_PROTOCOL_VERSION,
} from '@shared/tools/words/vscode/protocol';
import { DocumentSync, fileNameOfPath, normalizeEol } from './document-sync';

const READY = { type: 'ready', protocol: VSCODE_PROTOCOL_VERSION, role: 'editor' } as const;

/** A text document with one or more BinEye editors */
function setup(initial = 'A', editorIds = ['left']) {
  let text = initial;
  const sync = new DocumentSync('Example.words.bineye', false);
  const posted: Record<string, ExtensionToWebviewMessage[]> = {};
  const writes: string[] = [];

  for (const id of editorIds) {
    posted[id] = [];
    sync.addEditor(id, message => posted[id].push(message));
  }

  /** A change of the text document from anywhere (undo, a text editor, the disk) */
  const change = (next: string) => {
    text = next;
    sync.textChanged(next);
  };

  /** What applyEdit does: the change event, then the result */
  const write = (next: string) => {
    writes.push(next);
    change(next);
    return Promise.resolve(true);
  };

  const ready = (id: string) => sync.ready(id, READY, text);
  const loads = (id: string) =>
    posted[id].filter((m): m is LoadDocumentMessage => m.type === 'loadDocument');
  const lastLoad = (id: string) => loads(id).at(-1);
  const edit = (id: string, next: string, revision = lastLoad(id)?.revision ?? 0) =>
    sync.documentChanged(id, { type: 'documentChanged', text: next, revision }, () => text, write);

  return { sync, posted, writes, change, ready, loads, lastLoad, edit, text: () => text };
}

describe('DocumentSync', () => {
  it('sends the document after ready', () => {
    const t = setup('A');
    expect(t.posted.left).toEqual([]);
    expect(t.ready('left')).toBe(true);
    expect(t.posted.left).toEqual([
      {
        type: 'loadDocument',
        text: 'A',
        fileName: 'Example.words.bineye',
        isUntitled: false,
        revision: 1,
      },
    ]);
  });

  it('says with the first load, and no other, that the document opens as an example', () => {
    const sync = new DocumentSync('Untitled-1', true, true);
    const posted: ExtensionToWebviewMessage[] = [];
    sync.addEditor('left', message => posted.push(message));
    sync.ready('left', READY, 'A');
    sync.textChanged('B');
    expect(posted).toMatchObject([{ text: 'A', example: true }, { text: 'B' }]);
    expect(posted[1]).not.toHaveProperty('example');
  });

  it('answers a ready of another protocol with protocolMismatch and ignores the editor', async () => {
    const t = setup('A');
    expect(t.sync.ready('left', { type: 'ready', protocol: 0, role: 'editor' }, 'A')).toBe(false);
    expect(t.posted.left).toEqual([
      { type: 'protocolMismatch', protocol: VSCODE_PROTOCOL_VERSION },
    ]);

    t.change('B');
    await t.edit('left', 'C', 0);
    expect(t.posted.left).toHaveLength(1);
    expect(t.writes).toEqual([]);
  });

  it('writes an edit and does not send it back to its editor', async () => {
    const t = setup('A');
    t.ready('left');
    await t.edit('left', 'B');
    expect(t.writes).toEqual(['B']);
    expect(t.loads('left')).toHaveLength(1);
  });

  it('undo, redo, revert and other changes go to the editor', async () => {
    const t = setup('A');
    t.ready('left');
    await t.edit('left', 'B');
    t.change('A'); // undo
    t.change('B'); // redo
    expect(t.loads('left').map(m => m.text)).toEqual(['A', 'A', 'B']);

    // The next edit is based on what the editor was sent
    await t.edit('left', 'C');
    expect(t.writes).toEqual(['B', 'C']);
  });

  it('a change to the text the editor already shows is not sent', () => {
    const t = setup('A');
    t.ready('left');
    t.change('A');
    expect(t.loads('left')).toHaveLength(1);
  });

  it('an edit that does not change the text is not written', async () => {
    const t = setup('A');
    t.ready('left');
    await t.edit('left', 'A');
    expect(t.writes).toEqual([]);
  });

  it('line endings: a CRLF document is the same text', async () => {
    const t = setup('{\r\n  "a": 1\r\n}');
    t.ready('left');
    // VS Code writes the document's line endings
    await t.sync.documentChanged(
      'left',
      { type: 'documentChanged', text: '{\n  "a": 2\n}', revision: 1 },
      () => t.text(),
      next => {
        t.change(next.replace(/\n/g, '\r\n'));
        return Promise.resolve(true);
      }
    );
    expect(t.text()).toBe('{\r\n  "a": 2\r\n}');
    expect(t.loads('left')).toHaveLength(1);
  });

  describe('split editors', () => {
    it("each editor's edit goes to the other one", async () => {
      const t = setup('A', ['left', 'right']);
      t.ready('left');
      t.ready('right');

      await t.edit('right', 'R');
      expect(t.lastLoad('left')?.text).toBe('R');
      expect(t.loads('right')).toHaveLength(1);

      await t.edit('left', 'R+L');
      expect(t.lastLoad('right')?.text).toBe('R+L');
      expect(t.writes).toEqual(['R', 'R+L']);
    });

    it('an edit based on a text the editor had not been sent yet is dropped', async () => {
      const t = setup('A', ['left', 'right']);
      t.ready('left');
      t.ready('right');
      const rightRevision = t.lastLoad('right')?.revision;

      await t.edit('left', 'L');
      // The right editor edited its copy of "A" before it got "L"
      await t.edit('right', 'A+R', rightRevision);

      expect(t.writes).toEqual(['L']);
      expect(t.text()).toBe('L');
      expect(t.lastLoad('right')?.text).toBe('L');
    });

    it('writes run one at a time: the second is checked against the first', async () => {
      const t = setup('A', ['left', 'right']);
      t.ready('left');
      t.ready('right');

      // Both arrive before either write is applied
      const done = Promise.all([t.edit('left', 'L'), t.edit('right', 'A+R')]);
      await done;

      expect(t.writes).toEqual(['L']);
      expect(t.text()).toBe('L');
      expect(t.lastLoad('right')?.text).toBe('L');
    });

    it('a closed editor gets nothing', () => {
      const t = setup('A', ['left', 'right']);
      t.ready('left');
      t.ready('right');
      t.sync.removeEditor('right');
      t.change('B');
      expect(t.loads('right')).toHaveLength(1);
      expect(t.sync.editorCount).toBe(1);
    });
  });

  describe('an edit elsewhere during a gesture in the app', () => {
    it('the text edit wins; the app write based on the older text is dropped', async () => {
      const t = setup('A');
      t.ready('left');
      const revision = t.lastLoad('left')?.revision;

      // The app edits (its write waits for the gesture's end); meanwhile the text editor changes the document
      t.change('A+text');
      expect(t.lastLoad('left')?.text).toBe('A+text');

      // The app's write was already on its way, based on revision 1
      await t.edit('left', 'A+app', revision);
      expect(t.writes).toEqual([]);
      expect(t.text()).toBe('A+text');

      // Its next edit, based on the text it was sent, is written
      await t.edit('left', 'A+text+app');
      expect(t.writes).toEqual(['A+text+app']);
    });

    it('steps made while a write is on its way are written in their order, each one', async () => {
      const t = setup('A');
      t.ready('left');
      await Promise.all(['B', 'C', 'D'].map(text => t.edit('left', text)));
      expect(t.writes).toEqual(['B', 'C', 'D']);
      expect(t.loads('left')).toHaveLength(1);
    });

    it('a write the document refuses sends the editor the text that is there', async () => {
      const t = setup('A');
      t.ready('left');
      await t.sync.documentChanged(
        'left',
        { type: 'documentChanged', text: 'B', revision: 1 },
        () => t.text(),
        () => Promise.resolve(false)
      );
      expect(t.lastLoad('left')).toMatchObject({ text: 'A', revision: 2 });
    });
  });
});

describe('helpers', () => {
  it('normalizeEol', () => {
    expect(normalizeEol('a\r\nb\nc\r\n')).toBe('a\nb\nc\n');
  });

  it('fileNameOfPath', () => {
    expect(fileNameOfPath('/c:/docs/Example.words.bineye')).toBe('Example.words.bineye');
    expect(fileNameOfPath('/Untitled-1.words.bineye')).toBe('Untitled-1.words.bineye');
    expect(fileNameOfPath('Untitled-1')).toBe('Untitled-1');
  });
});
