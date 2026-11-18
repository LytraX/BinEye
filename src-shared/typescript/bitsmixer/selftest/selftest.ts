/**
 * BitsMixer's self-test on the desktop (BinEye --bm-selftest <out.json>; docs/en/architecture/
 * bitsmixer/HOST.md, "The self-test"). The host serves this page hidden; the shared script
 * (script.ts) runs through the real client and route, and this file gives it the desktop's host:
 * the generated file, and its own failures:
 *
 * - the engine killed mid-run, a crash, a limit breach, and the next request each time;
 * - hostile frames, and a host of another protocol version.
 *
 * Built for the page by scripts/bitsmixer/build-selftest-page.mjs (Node's type stripping), so it
 * uses only erasable TypeScript.
 */
import { BmClient } from '../client/client';
import { BmError } from '../client/errors';
import { createDesktopTransport } from '../client/desktop';
import type { BmFileRef } from '../client/types';
import {
  equal,
  iv,
  KB64,
  round,
  runSelftest,
  sleep,
  timed,
  type Json,
  type Selftest,
  type SelftestHost,
} from './script';

interface TestWindow {
  __bmInfo(): Promise<Json>;
  __bmTest(op: Json): Promise<Json>;
}

const win = globalThis as unknown as TestWindow;

async function openInput(t: Selftest): Promise<BmFileRef> {
  // The file, written by the host and approved for the engine as a pick would be
  const f = await win.__bmTest({ op: 'file' });
  t.measures.generateMs = f.generateMs;
  const ref = await t.client.openFile(String(f.path));
  const refused = await t.client.openFile('/not/approved/anywhere').catch((e: BmError) => e);
  t.check(
    'a file the user did not pick is refused',
    refused instanceof BmError && refused.code === 'refused',
    refused instanceof BmError ? refused.message : JSON.stringify(refused)
  );
  return ref;
}

async function failures(t: Selftest): Promise<void> {
  const client = t.client;
  const m = t.measures;

  t.step('kill');
  // The engine killed mid-run: the pending request ends, the next one starts a new engine
  {
    await client.edit({ setParam: { node: 'aes', param: 'iv', value: { hex: iv(30) } } });
    const pid0 = Number((await win.__bmInfo()).pid);
    const r = client.request('rev', undefined, 0, KB64, { priority: 5 });
    await sleep(300);
    const t0 = performance.now();
    const killed = await win.__bmTest({ op: 'kill' });
    const e = await r.result.catch((x: unknown) => x);
    const endMs = performance.now() - t0;
    t.check(
      'a kill mid-run ends the pending request with engine-gone (killed)',
      killed.ok === true &&
        e instanceof BmError &&
        e.code === 'engine-gone' &&
        e.reason === 'killed',
      String(e)
    );
    await client
      .edit({ setParam: { node: 'aes', param: 'iv', value: { hex: iv(0) } } })
      .catch(() => 0);
    const next = await timed(() => t.window('aes', 0));
    const pid1 = Number((await win.__bmInfo()).pid);
    t.check(
      'the next request starts a new engine, with the graph again, and the same bytes',
      pid1 !== pid0 && equal(next.value.bytes, t.firstPreview),
      { pid0, pid1 }
    );
    m.kill = { pendingEndedMs: round(endMs), killMs: killed.ms, nextRequestMs: round(next.ms) };
  }

  t.step('crash');
  // A crash
  {
    const t0 = performance.now();
    const gones = t.events('engine-gone').length;
    const r = await win.__bmTest({ op: 'test', frame: { test: 'crash' } });
    // The engine answers, then crashes: the next request goes after it's gone
    while (t.events('engine-gone').length === gones) {
      if (performance.now() - t0 > 10000) break;
      await sleep(5);
    }
    m.crashSeenMs = round(performance.now() - t0);
    const after = await timed(() => t.window('aes', 0));
    const gone = t.events('engine-gone').pop();
    t.check(
      'a crash: the engine goes (crash) and the next request works',
      gone?.reason === 'crash' && equal(after.value.bytes, t.firstPreview),
      { r, gone }
    );
    m.crash = { totalMs: round(performance.now() - t0), nextRequestMs: round(after.ms) };
  }

  t.step('overflow');
  // A stack overflow on one of the engine's pool threads (task 109): the engine ends by its own
  // crash handler (exit 5 on macOS and Linux, no OS crash report), and the next request works
  {
    const t0 = performance.now();
    const gones = t.events('engine-gone').length;
    await client.edit({ setParam: { node: 'aes', param: 'iv', value: { hex: iv(40) } } });
    const set = await win.__bmTest({ op: 'test', frame: { test: 'overflow' } });
    // The next slice overflows: a window that needs one
    const e = await client
      .request('aes', undefined, 0, KB64, { priority: 10 })
      .result.catch((x: unknown) => x);
    while (t.events('engine-gone').length === gones && performance.now() - t0 < 10000)
      await sleep(5);
    const gone = t.events('engine-gone').pop();
    await client
      .edit({ setParam: { node: 'aes', param: 'iv', value: { hex: iv(0) } } })
      .catch(() => 0);
    const after = await timed(() => t.window('aes', 0));
    t.check(
      'a stack overflow on a pool thread: the engine goes (crash) and the next request works',
      set.ok === true &&
        e instanceof BmError &&
        e.code === 'engine-gone' &&
        gone?.reason === 'crash' &&
        equal(after.value.bytes, t.firstPreview),
      { set, error: String(e), gone }
    );
    m.overflow = { totalMs: round(performance.now() - t0), nextRequestMs: round(after.ms) };
  }

  t.step('limit');
  // A limit breach: memory outside the budget, past the OS limit (the host's watchdog on macOS)
  {
    const info = await win.__bmInfo();
    const budget = Number(info.budget);
    const t0 = performance.now();
    const r = await win.__bmTest({
      op: 'test',
      frame: { test: 'alloc', bytes: budget + 256 * 1024 * 1024 },
    });
    const ms = performance.now() - t0;
    const err = (r.error ?? {}) as Json;
    const after = await timed(() => t.window('aes', 0));
    t.check(
      'a limit breach ends the engine (limit), and the next request works',
      r.ok === false && err.reason === 'limit' && equal(after.value.bytes, t.firstPreview),
      r
    );
    m.limit = {
      breachMs: round(ms),
      nextRequestMs: round(after.ms),
      osLimit: info.osLimit,
      limit: info.limit,
    };
  }

  t.step('hostile frames');
  // Hostile frames: each gets an error, and the engine stays
  {
    const before = await win.__bmInfo();
    const req = (o: Json): string =>
      JSON.stringify({
        cmd: 'request',
        node: 'aes',
        offset: 0,
        length: 10,
        region: 1,
        dst: 0,
        cap: 10,
        ...o,
      });
    const frames: Json[] = [
      { kind: 2, payload: 'not json' },
      { kind: 2, payload: '[1,2]' },
      { kind: 2, payload: '{"cmd":7}' },
      { kind: 2, payload: '{"cmd":"nope"}' },
      { kind: 2, payload: req({ dst: 1 << 30 }) },
      { kind: 2, payload: req({ cap: 1 << 30 }) },
      { kind: 2, payload: req({ length: 11 }) },
      { kind: 2, payload: req({ length: 0 }) },
      { kind: 2, payload: req({ region: 9 }) },
      {
        kind: 2,
        payload:
          '{"cmd":"request","node":"aes","offset":18446744073709551610,"length":10,"region":1,"dst":0,"cap":10}',
      },
      { kind: 2, payload: req({ offset: -5 }) },
      { kind: 2, payload: req({ node: 5 }) },
      {
        kind: 2,
        payload: '{"cmd":"load","graph":{"nodes":{"a":{"type":"op","op":"x","params":{"k":[1]}}}}}',
      },
      { kind: 2, payload: '{"cmd":"edit","edit":{"connect":{"from":"rev.out","to":"b64.in"}}}' },
      { kind: 6, payload: '{"region":5,"size":1000}' },
      { kind: 6, payload: '{"region":5,"size":99999999999999}' },
      { kind: 5, payload: '{"file":"x","stamp":"s","handle":2147418113}' },
      { kind: 99, payload: '{}' },
      { kind: 2, magic: 0x12345678, payload: '{}' },
      { kind: 2, size: 17 * 1024 * 1024 },
      { kind: 7, payload: '{"test":"nope"}' },
    ];
    const replies = (await win.__bmTest({ op: 'raw', frames })) as unknown as Json[];
    const allRefused =
      Array.isArray(replies) &&
      replies.length === frames.length &&
      replies.every(r => r && r.ok === false);
    const after = await t.window('aes', 0);
    const now = await win.__bmInfo();
    t.check(
      `${frames.length} hostile frames each refused, the same engine answers after them`,
      allRefused && now.pid === before.pid && equal(after.bytes, t.firstPreview),
      replies
    );
  }

  t.step('protocol');
  // A host of another protocol version: the engine refuses it and exits
  {
    const r = await win.__bmTest({ op: 'mismatch' });
    const reply = (r.reply ?? {}) as Json;
    const err = (reply.error ?? {}) as Json;
    t.check(
      'an engine refuses a host of another protocol version',
      reply.ok === false && err.code === 'protocol' && r.exitCode === 2,
      r
    );
  }
}

const desktop: SelftestHost = {
  name: 'desktop',
  info: () => win.__bmInfo(),
  log: line => void win.__bmTest({ op: 'log', line }),
  makeClient: async () => new BmClient(await createDesktopTransport(globalThis)),
  openInput,
  failures,
  partial: async results => void (await win.__bmTest({ op: 'partial', results })),
  done: async results => void (await win.__bmTest({ op: 'done', results })),
  stallFrames: new URLSearchParams(location.search).get('stall') === 'frames',
  windowState: () => win.__bmTest({ op: 'window' }),
};

void runSelftest(desktop);
