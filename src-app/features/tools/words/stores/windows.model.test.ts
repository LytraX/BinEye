/**
 * Words' unsaved work with several BinEye windows over one storage file (seeded): the user's, some
 * idle, and an agent's, started, closed and killed in any order. What nobody saved, discarded or
 * changed further is there again at a later start, and what somebody did isn't, unless a window that
 * had it as its own work closed with it. Work that another window went on with and saved to its file may
 * stay away then, too. `BINEYE_WINDOWS_SEEDS` sets how many.
 */
import '@i18n';
import { Rng } from '@/bitsmixer/stores/rng-test-utils';
import { endWindows, Windows, type WordsWindow } from './windows-test-utils';

const SEEDS = Number(process.env.BINEYE_WINDOWS_SEEDS ?? 40);
const FIRST = Number(process.env.BINEYE_WINDOWS_FIRST ?? 1);
const STEPS = 14;

afterEach(endWindows);

interface Open {
  it: WordsWindow;
  own: boolean;
  /** What its document has been since it was opened or taken from another window */
  was: Set<string>;
  /** Its work as another window went on with it and saved it */
  finished?: string;
}

async function run(seed: number): Promise<void> {
  const rng = new Rng(seed);
  const windows = new Windows();
  const open: Open[] = [];
  /** Unsaved work that has to come back, and what else may */
  const waits = new Set<string>();
  const may = new Set<string>();
  const log: string[] = [];
  let names = 0;

  const ends = ({ it }: Open) => {
    if (it.unsaved()) waits.delete(it.content());
  };
  const begins = (one: Open) => {
    one.own = true;
    one.was.add(one.it.content());
    if (one.it.unsaved()) waits.add(one.it.content());
    log.push(`${one.it.id} has ${one.it.content()} ${one.it.unsaved()}`);
  };
  const start = async (fresh: boolean) => {
    const it = await windows.start(`w${++names}`, fresh);
    const one: Open = { it, own: false, was: new Set([it.content()]) };
    open.push(one);
    log.push(`${it.id} starts${fresh ? ' for an agent' : ''} with ${it.content()} ${it.unsaved()}`);
    return one;
  };
  const leave = async (one: Open, isKilled: boolean) => {
    const { it, own } = one;
    log.push(`${it.id} ${isKilled ? 'is killed' : 'closes'}`);
    open.splice(open.indexOf(one), 1);
    const isGone = isKilled || one.finished === it.content();
    if (own && it.unsaved()) (isGone ? may : waits).add(it.content());
    return isKilled ? it.kill() : it.close();
  };

  for (let step = 0; step < STEPS; step++) {
    const one = open.length ? rng.pick(open) : null;
    const act = rng.pick(['start', 'file', 'agent', 'edit', 'edit', 'edit', 'look'] as const);
    const end = rng.pick(['save', 'discard', 'close', 'close', 'kill', null, null, null] as const);
    if (!one && act === 'agent') {
      const agent = await start(true);
      await agent.it.open(`a${step}`, true);
      begins(agent);
    } else if (!one || (open.length < 4 && act === 'start')) await start(false);
    else if (open.length < 4 && act === 'file') {
      const file = await start(false);
      // Alone, it asks about unsaved work: Discard
      if (open.length === 1) ends(file);
      file.was.clear();
      await file.it.openHanded(`f${step}`);
      begins(file);
    } else if (open.length < 4 && act === 'agent') {
      const agent = await start(true);
      await agent.it.open(`a${step}`, true);
      begins(agent);
    } else if (act === 'look') {
      log.push(`${one.it.id} looks around`);
      await one.it.look();
    } else if (end === 'close' || end === 'kill') await leave(one, end === 'kill');
    else {
      ends(one);
      log.push(`${one.it.id} ${end ?? 'edits'}`);
      if (end === 'save') {
        const path = one.it.path();
        for (const other of open)
          if (other !== one && path !== null && other.it.path() === path)
            if (one.was.has(other.it.content())) other.finished = other.it.content();
        await one.it.save();
      } else if (end === 'discard') {
        one.was.clear();
        await one.it.open(`n${step}`, false);
      } else if (one.it.shown() === null) await one.it.open(`u${step}`, true);
      else await one.it.edit();
      if (end !== 'save') begins(one);
    }
  }
  while (open.length) await leave(rng.pick(open), false);

  const back: string[] = [];
  for (let i = 0; i < 40; i++) {
    const { it } = await start(false);
    if (!it.unsaved()) break;
    back.push(it.content());
    await it.open(`end${i}`, false);
    await it.close();
  }
  const wrong = {
    lost: [...waits].filter(work => !back.includes(work)),
    old: back.filter(work => !waits.has(work) && !may.has(work)),
    twice: back.filter((work, i) => back.indexOf(work) < i),
  };
  if (Object.values(wrong).some(works => works.length))
    throw new Error([JSON.stringify(wrong), ...log].join('\n'));
}

it.each(Array.from({ length: SEEDS }, (_, i) => FIRST + i))('any order (seed %i)', seed =>
  run(seed)
);
