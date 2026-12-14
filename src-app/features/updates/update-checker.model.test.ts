/**
 * The update check over a seeded life: copies of BinEye opening and quitting over one storage file,
 * hours and days passing, the choice changing in any of them, checks by hand, a server that
 * answers, refuses, hangs or isn't reached, releases, skips, updates and a clock set back. A plain
 * model beside it keeps every request with its real time and checks:
 *
 * - no request without a yes, except by hand;
 * - never two automatic requests within a day when the first reached the server;
 * - with a yes, a network and an open copy, a check comes within a day;
 * - the notice is there exactly when the last answer is newer than the copy and the skipped one.
 */
import type { UpdateCheckResult } from '@shared/host/bindings';
import { CHECK_EVERY, LOOK_EVERY, RETRY_AFTER, type UpdateChecker } from './update-checker';
import { noticedVersion, type UpdateChoice } from './update-state';
import { pass, SharedFile } from './update-test-utils';

const SEEDS = 40;
const STEPS = 60;
const HOUR = 3_600_000;

/** mulberry32: the same steps for a seed on every run */
function random(seed: number) {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

type Network = 'ok' | 'offline' | 'http' | 'timeout' | 'invalid';
interface Sent {
  at: number;
  byHand: boolean;
  reached: boolean;
}
interface Copy {
  checker: UpdateChecker;
  stop: () => void;
}

beforeEach(() => jest.useFakeTimers({ now: new Date(2026, 0, 1).getTime() }));
afterEach(() => jest.useRealTimers());

async function life(seed: number): Promise<{ automatic: number; byHand: number }> {
  const next = random(seed);
  const below = (n: number) => Math.floor(next() * n);
  const pick = <T>(from: readonly T[]): T => from[below(from.length)];
  const log: string[] = [];
  const fail = (what: string): never => {
    throw new Error(`seed ${seed}: ${what}\n${log.join('\n')}`);
  };
  // The machine's own time, which no clock change moves
  const time = () => performance.now();

  const file = new SharedFile();
  const copies: Copy[] = [];
  const sent: Sent[] = [];
  let network: Network = 'ok';
  let released = 1;
  let installed = 1;
  let choice: UpdateChoice = 'ask';
  let answered = 0;
  let skipped = 0;
  let handPresses = 0;
  // Since when a check could have been made all the time
  let ableSince = Infinity;
  const version = (n: number) => `4.${n}.0`;

  const request = async (): Promise<UpdateCheckResult> => {
    const byHand = handPresses > 0;
    if (byHand) handPresses--;
    const was = network;
    const reached = was !== 'offline';
    log.push(`  request ${byHand ? 'by hand' : 'automatic'}, ${was}`);
    if (!byHand) {
      if (choice !== 'yes') fail(`an automatic request with the choice ${choice}`);
      const near = sent.find(s => !s.byHand && s.reached && time() - s.at < CHECK_EVERY);
      if (near) fail(`a second request ${(time() - near.at) / HOUR} h after the last`);
    }
    sent.push({ at: time(), byHand, reached });
    const answer = released;
    await new Promise(resolve => setTimeout(resolve, was === 'timeout' ? 15_000 : below(900)));
    if (was === 'ok') {
      answered = answer;
      return { success: true, version: version(answer) };
    }
    return { success: false, error: was, ...(was === 'http' ? { status: 500 } : {}) };
  };

  const open = () => {
    const checker = file.open(request, below(60));
    copies.push({ checker, stop: checker.start() });
  };
  const quit = (copy: Copy) => {
    copy.stop();
    copies.splice(copies.indexOf(copy), 1);
  };
  const ableNow = () => choice === 'yes' && network !== 'offline' && copies.length > 0;

  for (let step = 0; step < STEPS; step++) {
    const copy = copies.length > 0 ? pick(copies) : null;
    const act = below(14);
    if (act <= 2 || !copy) {
      const together = 1 + below(3);
      log.push(`open ${together}`);
      for (let i = 0; i < together && copies.length < 4; i++) open();
    } else if (act === 3) {
      log.push('quit one');
      quit(copy);
    } else if (act === 4) {
      log.push('quit all');
      for (const c of [...copies]) quit(c);
    } else if (act <= 6) {
      choice = pick(['yes', 'yes', 'yes', 'no']);
      log.push(`choose ${choice}`);
      copy.checker.choose(choice);
    } else if (act === 7) {
      log.push('check by hand');
      handPresses = 1;
      await Promise.all([copy.checker.check(), pass(20_000)]);
      if (handPresses > 0) fail('a check by hand that sent nothing');
      const { running, failure } = copy.checker.asked.getState();
      if (running) fail('a check by hand that never ended');
      if ((failure?.error ?? 'ok') !== network) fail(`${network} shown as ${failure?.error}`);
    } else if (act === 8) {
      network = pick(['ok', 'ok', 'offline', 'http', 'timeout', 'invalid']);
      log.push(`network ${network}`);
    } else if (act === 9) {
      released++;
      log.push(`released ${version(released)}`);
    } else if (act === 10 && released > installed) {
      installed = released;
      log.push(`updated to ${version(installed)}`);
      for (const c of [...copies]) quit(c);
      open();
    } else if (act === 11 && answered > installed) {
      skipped = answered;
      log.push(`skip ${version(skipped)}`);
      copy.checker.skip(version(skipped));
    } else if (act === 12) {
      const back = (1 + below(60)) * HOUR;
      log.push(`clock back ${back / HOUR} h`);
      jest.setSystemTime(Date.now() - back);
      // The day is counted again from here
      ableSince = Infinity;
    }
    // What was just done reaches the file before anything else is done
    await pass(1500);

    if (!ableNow()) ableSince = Infinity;
    else ableSince = Math.min(ableSince, time());
    const hours = pick([0, 0, 1, 5, 12, 25, 50]);
    log.push(`${hours} h pass`);
    await pass(hours * HOUR);

    const slack = RETRY_AFTER + 2 * LOOK_EVERY;
    if (time() - ableSince > CHECK_EVERY + slack) {
      const last = Math.max(...sent.filter(s => s.reached).map(s => s.at));
      if (!(time() - last <= CHECK_EVERY + slack)) fail('a day with no check');
    }

    // A copy opened now reads what is stored, as the next start would
    const state = file.open(request).state.getState();
    const expected = answered > installed && answered > skipped ? version(answered) : null;
    const shown = noticedVersion(state, version(installed));
    if (shown !== expected) fail(`the notice says ${shown}, not ${expected}`);
  }
  for (const c of [...copies]) quit(c);
  return {
    automatic: sent.filter(s => !s.byHand).length,
    byHand: sent.filter(s => s.byHand).length,
  };
}

it(`asks once a day and never without a yes in ${SEEDS} seeded lives of ${STEPS} steps`, async () => {
  const total = { automatic: 0, byHand: 0 };
  for (let seed = 1; seed <= SEEDS; seed++) {
    const { automatic, byHand } = await life(seed);
    total.automatic += automatic;
    total.byHand += byHand;
    jest.clearAllTimers();
  }
  // The lives do ask
  expect(total.automatic).toBeGreaterThan(SEEDS * 5);
  expect(total.byHand).toBeGreaterThan(SEEDS);
}, 120_000);
