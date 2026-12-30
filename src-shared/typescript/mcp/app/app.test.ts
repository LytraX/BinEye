/**
 * @jest-environment node
 */
import { createHash } from 'node:crypto';
import { serveApp } from '../../headless/main';
import {
  installHost,
  type StandIn,
  type StandInLog,
  type StandInWindow,
} from '../../headless/test-host';
import { VERSION } from '../../headless/version';
import { createEmptyDocument, serializeDocument } from '../../format/words';
import type { OpenDocument } from './messages';

const document = (id: string, more: Partial<OpenDocument> = {}): OpenDocument => ({
  id,
  name: `${id}.bineye`,
  tool: 'bitsmixer',
  onScreen: true,
  sheets: [{ id: 's1', name: 'Sheet' }],
  shown: 's1',
  unsaved: false,
  ...more,
});

interface Shown {
  used?: number;
  documents?: OpenDocument[];
  /** What the user answers, each time they are asked; null for nothing within the time */
  answers?: ('once' | 'always' | 'no' | null)[];
  front?: boolean;
  /** The page never answers */
  busy?: boolean;
  /** Its start isn't over */
  opening?: boolean;
}

/** A window as the host and its page answer for it */
const shown =
  (its: Shown): StandInWindow =>
  ({ type }) => {
    const answered = (result: unknown) => ({ outcome: 'answered' as const, app: VERSION, result });
    if (type === 'about') return answered({ used: its.used ?? 1 });
    if (type === 'front') return answered({ front: its.front ?? true });
    if (its.busy) return null;
    if (type === 'list')
      return answered({
        documents: its.documents ?? [],
        ...(its.opening ? { opening: true } : {}),
      });
    const answer = its.answers?.shift() ?? null;
    return answer === null ? null : answered({ answer });
  };

interface Reply {
  key?: string;
  text?: string;
  windows?: { id: string; text?: string; documents?: Record<string, unknown>[] }[];
  [field: string]: unknown;
}

/** Calls the app's server's tools one after the other; `before` runs as a call is read */
async function calls(
  given: StandIn,
  steps: { tool: string; args?: object; before?: (log: StandInLog) => void }[],
  client: object | undefined = { name: 'test-client', version: '1' }
) {
  const messages = [
    JSON.stringify({
      ...{ jsonrpc: '2.0', id: 'init', method: 'initialize' },
      params: { protocolVersion: '2025-11-25', capabilities: {}, clientInfo: client },
    }),
    ...steps.map(({ tool, args = {} }, i) =>
      JSON.stringify({
        ...{ jsonrpc: '2.0', id: i, method: 'tools/call' },
        params: { name: tool, arguments: args },
      })
    ),
  ];
  const log = installHost({
    agents: { on: true, allowed: [] },
    ...given,
    messages,
    onMessage: message => {
      const { id } = JSON.parse(message) as { id: unknown };
      if (typeof id === 'number') steps[id].before?.(log);
    },
  });
  await serveApp();
  const replies = log.stdout
    .split('\n')
    .filter(Boolean)
    .map(
      line =>
        JSON.parse(line) as {
          id: unknown;
          result: { structuredContent: { error?: Reply } & Reply };
        }
    )
    .filter(({ id }) => id !== 'init')
    .map(({ result: { structuredContent } }) => structuredContent.error ?? structuredContent);
  return { replies, log };
}

const permits = (log: StandInLog) => log.asked.filter(({ type }) => type === 'permit');

describe('the switch', () => {
  it('answers the catalog and the guides while it is off, and says where to turn it on', async () => {
    const agents = { on: false, allowed: [] as string[] };
    const windows = { w1: shown({ answers: ['once'] }) };
    const { replies, log } = await calls({ agents, windows, resources: { 'guides.json': '[]' } }, [
      { tool: 'read_guide' },
      { tool: 'list_open' },
      { tool: 'describe_document', args: { document: '/work/a.bineye' } },
      // Read at each call: nothing is restarted
      { tool: 'list_open', before: () => (agents.on = true) },
    ]);
    expect(replies[0].key).toBeUndefined();
    expect(replies[1].key).toBe('mcp.app.off');
    expect(replies[1].text).toContain('Settings, Agents');
    expect(replies[2].key).toBe('mcp.app.off');
    expect(replies[3].windows).toHaveLength(1);
    expect(log.opened).toEqual([]);
  });
});

describe('the question', () => {
  const windows = (answers: Shown['answers']) => ({
    old: shown({ used: 10 }),
    recent: shown({ used: 20, answers }),
  });

  it('asks in the window used last, once for the whole session', async () => {
    const all: Record<string, StandInWindow> = windows(['once']);
    const { replies, log } = await calls({ windows: all }, [
      { tool: 'list_open' },
      { tool: 'list_open' },
      // A window opened later isn't asked either
      {
        tool: 'list_open',
        before: () => (all.later = shown({ used: 30 })),
      },
    ]);
    expect(permits(log).map(({ window }) => window)).toEqual(['recent']);
    expect(log.agent).toEqual({ name: 'test-client', shown: true });
    expect(replies.map(({ windows: listed }) => listed?.length)).toEqual([2, 2, 3]);
  });

  it('takes no for this session, and shows no agent', async () => {
    const { replies, log } = await calls({ windows: windows(['no', 'once']) }, [
      { tool: 'list_open' },
      { tool: 'show', args: { window: 'old' } },
    ]);
    expect(replies.map(({ key }) => key)).toEqual(['mcp.app.refused', 'mcp.app.refused']);
    expect(permits(log)).toHaveLength(1);
    expect(log.agent.shown).toBe(false);
  });

  it('says that it waits when nobody answers, and asks on in the same window', async () => {
    const recent = { used: 20, answers: [null, 'once'] as Shown['answers'] };
    const old = { used: 10 };
    const { replies, log } = await calls({ windows: { old: shown(old), recent: shown(recent) } }, [
      { tool: 'list_open' },
      // The user went on in the other window: the question stays where it is
      { tool: 'list_open', before: () => (old.used = 99) },
    ]);
    expect(replies[0].key).toBe('mcp.app.waiting');
    expect(replies[1].windows).toHaveLength(2);
    expect(permits(log).map(({ window }) => window)).toEqual(['recent', 'recent']);
    // Before a client that gives a call a minute has given up
    expect(permits(log)[0].seconds).toBeLessThan(60);
  });

  it('isn’t asked for a name on the list, until the user takes it off', async () => {
    const agents = { on: true, allowed: ['test-client'] };
    const { replies, log } = await calls({ agents, windows: windows(['no']) }, [
      { tool: 'list_open' },
      { tool: 'list_open', before: () => (agents.allowed = []) },
    ]);
    expect(replies[0].windows).toHaveLength(2);
    expect(replies[1].key).toBe('mcp.app.refused');
    expect(permits(log)).toHaveLength(1);
  });

  it('is given the client’s name on one line, at its length’s bound', async () => {
    const name = `evil\u202e\nname ${'x'.repeat(500)}`;
    const { log } = await calls({ windows: windows(['once']) }, [{ tool: 'list_open' }], { name });
    expect(log.agent.name).toBe(`evil name ${'x'.repeat(110)}`);
    const { log: nameless } = await calls(
      { windows: windows(['once']) },
      [{ tool: 'list_open' }],
      {}
    );
    expect(nameless.agent.name).toBe('An agent');
    // The name it is asked for is the one *Always allow* kept
    const { log: known } = await calls(
      { windows: windows([]), agents: { on: true, allowed: ['An agent'] } },
      [{ tool: 'list_open' }],
      {}
    );
    expect(permits(known)).toEqual([]);
  });

  it('isn’t asked for work on files', async () => {
    const { log } = await calls({ windows: windows([]) }, [
      { tool: 'describe_document', args: { document: '/work/a.bineye' } },
      { tool: 'find_ops', args: { words: 'hash' } },
    ]);
    expect(log.asked).toEqual([]);
  });
});

describe('Stop', () => {
  it('ends the call under way and every later one, in words', async () => {
    const stops: StandInWindow = (request, log) => {
      if (request.type === 'list') {
        log.agentStopped = true;
        return { outcome: 'gone' };
      }
      return shown({ answers: ['once'] })(request, log);
    };
    const { replies } = await calls({ windows: { w1: stops } }, [
      { tool: 'list_open' },
      { tool: 'find_ops', args: { words: 'hash' } },
    ]);
    expect(replies.map(({ key }) => key)).toEqual(['mcp.app.stopped', 'mcp.app.stopped']);
    expect(replies[0].text).toContain('connect again from the agent');
  });

  describe('during work on a file', () => {
    const words = serializeDocument(createEmptyDocument());
    const revision = createHash('sha256').update(words).digest('hex');
    const digest = (command: Record<string, unknown>) =>
      (command.edit as { addNode?: { op?: string } } | undefined)?.addNode?.op ===
      'hash.sha2.digest';
    const files = (
      tool: string,
      args: object,
      beforeCommand: NonNullable<StandIn['beforeCommand']>
    ) =>
      calls(
        {
          allowed: { write: ['/work'] },
          files: { '/work/a.bineye': words },
          beforeCommand,
        },
        [{ tool, args }]
      );
    const create = (end: (log: StandInLog) => void) =>
      files('create_document', { document: '/work/new.words.bineye' }, (command, log) => {
        if (digest(command) && log.written['/work/new.words.bineye']) end(log);
      });
    const made = ({ written }: StandInLog) =>
      createHash('sha256').update(written['/work/new.words.bineye']).digest('hex');

    it('isn’t told as a time that ran out, and nothing is written after it', async () => {
      const { replies, log } = await files(
        'edit_document',
        {
          document: '/work/a.bineye',
          revision,
          edits: [{ do: 'add_sheet', type: 'number', as: 's' }],
        },
        (command, its) => {
          if (digest(command)) its.agentStopped = true;
        }
      );
      expect(replies[0].key).toBe('mcp.app.stopped');
      expect(log.written).toEqual({});
    });

    it('is said too when the call still ended by itself', async () => {
      const { replies } = await files(
        'describe_document',
        { document: '/work/a.bineye' },
        (command, log) => {
          if ((command.edit as { removeNode?: string } | undefined)?.removeNode)
            log.agentStopped = true;
        }
      );
      expect(replies[0].key).toBe('mcp.app.stopped');
    });

    it('says that a file was written before it, with its revision', async () => {
      const { replies, log } = await create(its => (its.agentStopped = true));
      expect(replies[0].key).toBe('mcp.app.stopped');
      expect(replies[0].text).toContain('new.words.bineye was written');
      expect(replies[0].text).toContain(made(log));
    });

    it('a time that runs out in the digest is told as any other', async () => {
      const { replies } = await files(
        'describe_document',
        { document: '/work/a.bineye' },
        (command, log) => {
          if (digest(command)) log.outOfTime = true;
        }
      );
      expect(replies[0].key).toBe('mcp.errors.outOfTime');
      const { replies: late, log } = await create(its => (its.outOfTime = true));
      expect(late[0].key).toBe('mcp.errors.outOfTime');
      expect(late[0].text).toContain(made(log));
    });
  });
});

describe('list_open', () => {
  const allowed = { on: true, allowed: ['test-client'] };

  it('gives each window’s documents, the one used last first', async () => {
    const { replies } = await calls(
      {
        agents: allowed,
        windows: {
          a: shown({ used: 1000, documents: [document('d1', { unsaved: true })] }),
          b: shown({ used: 2000, documents: [document('d2'), document('d3', { tool: 'words' })] }),
        },
      },
      [{ tool: 'list_open' }]
    );
    expect(replies[0].windows).toEqual([
      expect.objectContaining({ id: 'b', last: true, used: '1970-01-01T00:00:02.000Z' }),
      expect.objectContaining({ id: 'a', used: '1970-01-01T00:00:01.000Z' }),
    ]);
    expect(replies[0].windows?.[1].documents).toEqual([
      {
        ...{ id: 'd1', name: 'd1.bineye', tool: 'bitsmixer', onScreen: true, unsaved: true },
        ...{ shown: { id: 's1', name: 'Sheet' }, sheetCount: 1 },
        sheets: [{ id: 's1', name: 'Sheet' }],
      },
    ]);
  });

  it('puts the document on screen before the one its other tool keeps', async () => {
    const kept = document('d1', { tool: 'words', onScreen: false });
    const { replies } = await calls(
      { agents: allowed, windows: { a: shown({ documents: [kept, document('d2')] }) } },
      [{ tool: 'list_open' }]
    );
    expect(replies[0].windows?.[0].documents).toEqual([
      expect.objectContaining({ id: 'd2', onScreen: true }),
      expect.objectContaining({ id: 'd1', onScreen: false }),
    ]);
  });

  it('says it when no BinEye runs, without asking', async () => {
    const { replies } = await calls({}, [{ tool: 'list_open' }]);
    expect(replies[0]).toEqual({
      version: 1,
      windows: [],
      text: expect.stringContaining('open_app') as string,
    });
  });

  it('gives the others when one doesn’t answer, closes, or is of another version', async () => {
    const other =
      (protocol: number): StandInWindow =>
      () => ({ outcome: 'version', app: '9.9.9', protocol });
    const { replies } = await calls(
      {
        agents: allowed,
        windows: {
          good: shown({ documents: [document('d1')] }),
          busy: shown({ busy: true }),
          closing: ({ type }) =>
            type === 'about' ? { outcome: 'answered', result: { used: 5 } } : { outcome: 'gone' },
          newer: other(2),
          older: other(0),
        },
      },
      [{ tool: 'list_open' }]
    );
    const by = Object.fromEntries((replies[0].windows ?? []).map(one => [one.id, one]));
    expect(Object.keys(by).sort()).toEqual(['busy', 'good', 'newer', 'older']);
    expect(by.good.documents).toHaveLength(1);
    expect(by.busy.text).toContain('didn’t answer');
    expect(by.newer.text).toContain('restart the agent');
    expect(by.older.text).toContain('open BinEye again');
  });

  it('says it of a window that is still opening, beside what it has', async () => {
    const { replies } = await calls(
      {
        agents: allowed,
        windows: { a: shown({ opening: true, documents: [document('d1', { tool: 'words' })] }) },
      },
      [{ tool: 'list_open' }]
    );
    expect(replies[0].windows?.[0].documents).toHaveLength(1);
    expect(replies[0].windows?.[0].text).toContain('still opening');
  });

  it('keeps a reply within its budget, every document before the sheets’ names', async () => {
    const sheets = Array.from({ length: 2000 }, (_, i) => ({ id: `s${i}`, name: `Sheet ${i}` }));
    const { replies } = await calls(
      {
        agents: allowed,
        windows: {
          a: shown({ used: 2, documents: [document('d1', { sheets })] }),
          b: shown({ used: 1, documents: [document('d2', { name: 'n'.repeat(5000) })] }),
        },
      },
      [{ tool: 'list_open' }]
    );
    expect(JSON.stringify(replies[0]).length).toBeLessThanOrEqual(30_000);
    const [a, b] = replies[0].windows ?? [];
    expect(a.documents?.[0].sheetCount).toBe(2000);
    expect(b.documents?.[0].name).toBe('n'.repeat(200));
    expect(replies[0].text).toContain('sheet names');
  });

  it('takes a page’s odd answer for no documents', async () => {
    const odd: StandInWindow = ({ type }) => ({
      outcome: 'answered',
      result: type === 'about' ? null : { documents: [7, { id: 5, sheets: 'x' }] },
    });
    const { replies } = await calls({ agents: allowed, windows: { a: odd } }, [
      { tool: 'list_open' },
    ]);
    expect(replies[0].windows?.[0].documents).toEqual([
      expect.objectContaining({ id: '', name: '', sheetCount: 0 }),
    ]);
  });

  it('gives the sheets of what is on screen, and of any document asked for', async () => {
    const sheets = [1, 2, 3].map(n => ({ id: `s${n}`, name: `Sheet ${n}` }));
    const kept = document('words-0123456789', { tool: 'words', onScreen: false, sheets });
    const windows = {
      a: shown({ documents: [kept, document('d2', { sheets })] }),
      b: shown({ documents: [document('d3')] }),
    };
    const { replies } = await calls({ agents: allowed, windows }, [
      { tool: 'list_open' },
      { tool: 'list_open', args: { document: kept.id } },
      { tool: 'list_open', args: { document: 'words-9876543210' } },
    ]);
    const [front, back] = replies[0].windows?.[0].documents ?? [];
    expect(front).toMatchObject({ id: 'd2', sheetCount: 3, sheets });
    expect(back).toMatchObject({ id: kept.id, sheetCount: 3, shown: sheets[0], unsaved: false });
    expect(back).not.toHaveProperty('sheets');
    expect(replies[1].windows).toHaveLength(1);
    expect(replies[1].windows?.[0].documents).toEqual([
      expect.objectContaining({ id: kept.id, sheets }),
    ]);
    expect(replies[2].key).toBe('mcp.app.documentGone');
  });

  it.each([
    ['busy', { busy: true }],
    ['still opening', { opening: true }],
  ])("doesn't call a document closed while its window is %s", async (_, state) => {
    const windows = { a: shown(state), b: shown({ documents: [document('d3')] }) };
    const { replies } = await calls({ agents: allowed, windows }, [
      { tool: 'list_open', args: { document: 'words-0123456789' } },
    ]);
    expect(replies[0].key).toBe('mcp.app.documentUnsure');
  });
});

describe('a window of another version', () => {
  const only = (protocol: number): StandIn => ({
    windows: { other: () => ({ outcome: 'version', app: '9.9.9', protocol }) },
  });
  const sides = [
    { side: 'older', protocol: 0, key: 'mcp.app.windowOlder', says: 'open BinEye again' },
    { side: 'newer', protocol: 2, key: 'mcp.app.serverOlder', says: 'restart the agent' },
  ];

  it.each(sides)('that is $side is never called busy', async ({ protocol, key, says }) => {
    for (const allowed of [[], ['test-client']]) {
      const { replies } = await calls({ ...only(protocol), agents: { on: true, allowed } }, [
        { tool: 'list_open' },
        { tool: 'open_app' },
        { tool: 'show', args: { window: 'other' } },
      ]);
      for (const reply of replies) {
        const text = reply.text ?? reply.windows?.[0].text;
        expect(text).toContain('9.9.9');
        expect(text).toContain(says);
      }
      expect(replies[1].key).toBe(key);
    }
  });

  it('is told of the BinEye that was started too: an update took the place of the program', async () => {
    const windows: Record<string, StandInWindow> = {};
    const { replies } = await calls(
      { windows, startsApp: () => Boolean(Object.assign(windows, only(2).windows)) },
      [{ tool: 'open_app' }]
    );
    expect(replies[0].key).toBe('mcp.app.serverOlder');
  });

  it('leaves the question to one of this version', async () => {
    const { replies, log } = await calls(
      { windows: { ...only(0).windows, good: shown({ answers: ['once'] }) } },
      [{ tool: 'list_open' }]
    );
    expect(permits(log).map(({ window }) => window)).toEqual(['good']);
    expect(replies[0].windows).toHaveLength(2);
  });
});

describe('show and open_app', () => {
  const agents = { on: true, allowed: ['test-client'] };

  it('brings a window forward by its id or a document’s, and says what came of it', async () => {
    const { replies, log } = await calls(
      {
        agents,
        platform: 'windows',
        windows: {
          a: shown({ documents: [document('d1')] }),
          b: shown({ documents: [document('d2')], front: false }),
        },
      },
      [
        { tool: 'show', args: { window: 'a' } },
        { tool: 'show', args: { document: 'd2' } },
        { tool: 'show' },
        { tool: 'show', args: { window: 'a', document: 'd1' } },
      ]
    );
    expect(replies[0]).toEqual({ version: 1, window: 'a', front: true });
    expect(replies[1]).toMatchObject({ window: 'b', front: false });
    expect(replies[1].text).toContain('taskbar button flashes');
    expect(replies[2].key).toBe('mcp.app.oneOf');
    expect(replies[3].key).toBe('mcp.app.oneOf');
    expect(log.asked.filter(({ front }) => front).map(({ window }) => window)).toEqual(['a', 'b']);
  });

  it('refuses an id that stopped working', async () => {
    const its = { documents: [document('d1')], busy: false };
    const given: StandIn = { agents, windows: { a: shown(its), b: shown({}) } };
    const { replies } = await calls(given, [
      { tool: 'show', args: { document: 'd1' } },
      { tool: 'show', args: { document: 'd1' }, before: () => (its.documents = [document('d2')]) },
      { tool: 'show', args: { document: 'd1' }, before: () => (its.busy = true) },
      { tool: 'show', args: { window: 'zz' } },
    ]);
    expect(replies.map(({ key }) => key)).toEqual([
      undefined,
      'mcp.app.documentGone',
      'mcp.app.documentUnsure',
      'mcp.app.windowGone',
    ]);
    expect(replies[1].text).toContain('list_open');
  });

  it('starts BinEye when none runs, and asks there', async () => {
    const windows: Record<string, StandInWindow> = {};
    const given: StandIn = {
      agents: { on: true, allowed: [] },
      windows,
      startsApp: () => {
        windows.fresh = shown({ answers: ['once'] });
        return true;
      },
    };
    const { replies, log } = await calls(given, [{ tool: 'open_app' }, { tool: 'open_app' }]);
    expect(replies[0]).toEqual({ version: 1, window: 'fresh', front: true, started: true });
    expect(replies[1]).toEqual({ version: 1, window: 'fresh', front: true });
    expect(permits(log)).toHaveLength(1);
  });

  it('starts nothing for an agent the user said no to', async () => {
    const windows: Record<string, StandInWindow> = { w: shown({ answers: ['no'] }) };
    const startsApp = jest.fn(() => true);
    const { replies } = await calls({ windows, startsApp }, [
      { tool: 'list_open' },
      { tool: 'open_app', before: () => delete windows.w },
    ]);
    expect(replies[1].key).toBe('mcp.app.refused');
    expect(startsApp).not.toHaveBeenCalled();
  });

  it('waits no longer than the call may take, whatever each step takes', async () => {
    const windows: Record<string, StandInWindow> = {};
    let now = 0;
    const clock = jest.spyOn(Date, 'now').mockImplementation(() => now);
    try {
      const { log } = await calls(
        {
          windows,
          startsApp: () => {
            // Its window is found only as the time for that ends
            now += 29_000;
            windows.fresh = shown({ answers: ['once'] });
            return true;
          },
        },
        [{ tool: 'open_app' }]
      );
      const waits = log.asked.reduce((sum, { seconds }) => sum + seconds, 29);
      expect(waits).toBeLessThanOrEqual(log.limits[0]);
    } finally {
      clock.mockRestore();
    }
  });

  it('says that BinEye couldn’t be started, or didn’t answer', async () => {
    const { replies } = await calls({ agents, startsApp: () => false }, [{ tool: 'open_app' }]);
    expect(replies[0].key).toBe('mcp.app.notStarted');
    const { replies: silent } = await calls({ agents, startsApp: () => true }, [
      { tool: 'open_app' },
    ]);
    expect(silent[0].key).toBe('mcp.app.notOpened');
  });
});

describe('a document open in BinEye', () => {
  it('is never written over: the app’s server says to close it there', async () => {
    const { replies } = await calls(
      {
        agents: { on: true, allowed: [] },
        allowed: { write: ['/work'] },
        files: { '/work/a.bineye': 'x' },
        inApp: ['/work/a.bineye', '/work/b.words.bineye'],
      },
      [{ tool: 'create_document', args: { document: '/work/b.words.bineye' } }]
    );
    expect(replies[0].key).toBe('cli.write.openInApp');
    expect(replies[0].text).toContain('close it there');
  });
});
