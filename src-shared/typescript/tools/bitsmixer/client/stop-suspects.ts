/**
 * Finds what ends the engines, so that only that waits (HOST.md, "What stops each engine").
 *
 * An engine that ends says nothing of why, and everything it had been asked is without an answer. All of
 * that is suspected, and asked again one at a time, each in an engine that has nothing else to do: an answer
 * clears it, and what ends that engine too is a culprit. A culprit isn't asked again, nor what is worked out
 * from it, until something changes or the user asks.
 *
 * What works for long would keep the others waiting: it's given up when one of them has waited for a moment,
 * and has its next turn after them. Those that have all worked for long go on together. When their engine ends
 * too, they take turns that get longer, until one ends an engine alone or is done.
 */
import type { ValueEnd, ValueNeeds } from './value-needs';

/** What a request asks for */
export interface Asked extends ValueEnd {
  offset: number;
  /** One item's or pass's run of it */
  isStep: boolean;
  /** The key of the value, when its asker knows it */
  value?: string;
}

/** A call that waits for its answer */
export interface OpenCall {
  readonly key: string;
  /** Null for a command */
  readonly asked: Asked | null;
  /** The user asked for it: it's refused where a view's waits */
  readonly byHand: boolean;
  /** An engine has it now: one that ends leaves it without an answer */
  sent: boolean;
  /** Lets it go to the engine, or refuses it; null once it did */
  go: ((isGiven: boolean) => void) | null;
  /** What was asked together with it has come (`TOGETHER_MS`) */
  isSettled: boolean;
  /** Takes it from the engine that works on it; null while none does */
  giveUp: (() => void) | null;
  /** It was, for another one: it's asked again once it's its turn */
  isGivenUp: boolean;
}

/**
 * - `suspect`: asked again when it's its turn
 * - `culprit`: waits
 * - `again`: a culprit that is asked once more; a culprit still for whoever looks
 */
type Doubt = 'suspect' | 'culprit' | 'again';

interface Suspect {
  readonly asked: Asked;
  /** Engines in a row that ended without an answer to it */
  stops: number;
  /** The later one of two was asked for later */
  readonly since: number;
  doubt: Doubt;
  /** The user wants a culprit tried now, whatever else works */
  isUrgent: boolean;
  /** The user asked for it to be tried, and is told of it only once it has ended another engine */
  isUnsaid: boolean;
  /** How often it was given up */
  turns: number;
  /** An engine ended while it worked together with others: it's tried alone */
  isApart: boolean;
  /** A view asked for it: the user reads of it there */
  isViewed: boolean;
  /** Nobody asked for it when it was last looked at (`forget`) */
  isForgotten: boolean;
}

/** The commands that give the engine a graph: one that ends two engines alone is held */
const GRAPH_CALLS: ReadonlySet<string> = new Set(['load', 'edit', 'replay', 'docs']);
/** Those that are no work: they are without an answer because of what the engine works on */
const LIGHT_CALLS: ReadonlySet<string> = new Set([
  'status',
  'stats',
  'cancelNode',
  'releaseInput',
  'closeFile',
  'docInfo',
]);

/** As many engines as end at one call before it's a culprit */
const MOST_STOPS = 2;
/** What the views ask again after a stop comes within this time */
const TOGETHER_MS = 50;
/**
 * A culprit that is worked on for longer is no culprit to whoever looks: it may be right this time. As long is
 * a turn while others wait, and this many times as long each time that the one who waits was given up
 */
const WORKS_MS = 300;
const LONGER = 4;
/** How often it's looked whether anyone asks: views ask again 100 ms after a stop */
const FORGOTTEN_MS = 150;

export class StopSuspects {
  private readonly open = new Set<OpenCall>();
  private readonly suspects = new Map<string, Suspect>();
  /** Those that nobody asked for in time: as they were, for a view that asks later */
  private readonly left = new Map<string, Suspect>();
  /** Engines in a row that ended at each graph call */
  private readonly graphStops = new Map<string, number>();
  /** The suspects that an engine has, or is about to have */
  private readonly tried = new Set<string>();
  /** Runs while one waits for others that work */
  private room: { timer: ReturnType<typeof setTimeout>; ms: number } | null = null;
  private forgetting: ReturnType<typeof setTimeout> | null = null;
  private count = 0;
  /** The graph ends each engine: the sync waits for another one */
  graphHeld = false;
  /** The one that would be sent again to a new engine is such a graph */
  replayHeld = false;
  /** No engine has a graph until the next load is taken */
  needsLoad = false;
  /** An engine ended as it took a graph: the next one takes it with nothing else to do */
  private graphFirst = false;
  /** The graph calls that the user is told of */
  private readonly graphNamed = new Set<string>();
  private readonly values: () => ValueNeeds;
  private readonly changed: () => void;

  /** `values`: the engine's graph; `changed`: the user is told of other culprits, or may be */
  constructor(values: () => ValueNeeds, changed: () => void) {
    this.values = values;
    this.changed = changed;
  }

  begin(key: string, asked: Asked | null = null, byHand = false): OpenCall {
    const call: OpenCall = {
      key,
      asked,
      byHand,
      sent: !asked,
      go: null,
      isSettled: false,
      giveUp: null,
      isGivenUp: false,
    };
    this.open.add(call);
    this.dropOlder(call);
    if (this.left.size && asked) this.takeBack(key, asked);
    const suspect = this.suspects.get(key);
    if (suspect) suspect.isForgotten = false;
    if (suspect && !byHand && !suspect.isViewed) {
      suspect.isViewed = true;
      this.changed();
    }
    return call;
  }

  /** What was left, for a call that asks for it, or for what is worked out from a culprit */
  private takeBack(key: string, asked: Asked): void {
    for (const [other, suspect] of this.left) {
      if (other !== key && !this.isWaitedFor(suspect, [{ asked }])) continue;
      this.left.delete(other);
      suspect.isForgotten = false;
      this.suspects.set(other, suspect);
    }
    this.forget();
    this.changed();
  }

  /**
   * What is asked for now is another value of what a suspect is of, and nobody asks for that one: an engine can
   * have ended at it after it had the change, and the new value would wait for the old one
   */
  private dropOlder({ key: changed, asked: now }: OpenCall): void {
    for (const all of [this.suspects, this.left])
      for (const [key, { asked }] of all) {
        if (asked.value === undefined) continue;
        if (key !== changed && (now?.node !== asked.node || now.port !== asked.port)) continue;
        const isOlder = [...this.open].some(
          ({ asked: a }) =>
            a?.value !== undefined &&
            a.node === asked.node &&
            a.port === asked.port &&
            a.value !== asked.value
        );
        if (isOlder && !this.isAsked(key)) all.delete(key);
      }
  }

  /** A culprit's own strip can be asked for late, or not at all */
  private isWaitedFor(suspect: Suspect, by: readonly { asked: Asked }[]): boolean {
    return suspect.doubt === 'culprit' && by.some(call => this.isBehind(call, suspect));
  }

  /** The suspects that nobody asks for any more are left, but for a culprit that others wait for */
  private forget(): void {
    if (this.forgetting !== null || !this.suspects.size) return;
    this.forgetting = setTimeout(() => {
      this.forgetting = null;
      const calls = [...this.open].flatMap(({ key, asked }) => (asked ? [{ key, asked }] : []));
      const keys = new Set(calls.map(call => call.key));
      let isAny = false;
      for (const [key, suspect] of this.suspects) {
        const isAsked = keys.has(key) || this.isWaitedFor(suspect, calls);
        if (!isAsked && suspect.isForgotten) {
          this.suspects.delete(key);
          this.left.set(key, suspect);
        }
        suspect.isForgotten = !isAsked;
        isAny ||= !isAsked;
      }
      if (isAny) this.forget();
      this.update();
    }, FORGOTTEN_MS);
  }

  /** Resolves once the engine can be asked for it: false for one that isn't given, as it ends each engine */
  turn(call: OpenCall): Promise<boolean> {
    if (this.canGo(call)) return Promise.resolve(true);
    return new Promise(resolve => {
      call.go = isGiven => {
        call.go = null;
        resolve(isGiven);
      };
      if (!call.isSettled) this.settle([call]);
      this.next();
    });
  }

  private settle(calls: readonly OpenCall[]): void {
    // Nothing waits in the command line program, which has no timers
    if (!calls.length) return;
    for (const call of calls) call.isSettled = false;
    setTimeout(() => {
      for (const call of calls) call.isSettled = true;
      this.next();
    }, TOGETHER_MS);
  }

  isTried(call: OpenCall): boolean {
    return this.tried.has(call.key);
  }

  /** The engine has it from now on */
  sent(call: OpenCall): void {
    call.sent = true;
    call.isGivenUp = false;
    const suspect = this.suspects.get(call.key);
    if (suspect?.doubt !== 'again') return;
    setTimeout(() => {
      if (!this.open.has(call) || !call.sent || suspect.doubt !== 'again') return;
      suspect.doubt = 'suspect';
      this.update();
    }, WORKS_MS);
  }

  /** Whether the call that ended as cancelled was only given up: it goes on once it's its turn again */
  wasGivenUp(call: OpenCall): boolean {
    if (!call.isGivenUp) return false;
    call.isGivenUp = false;
    call.sent = false;
    this.leaves(call);
    return true;
  }

  /** A view that asks for the same again while it's worked on goes on with it */
  private leaves(call: OpenCall): void {
    const goesOn = [...this.open].some(
      other => other !== call && other.key === call.key && !other.go && !other.isGivenUp
    );
    if (!goesOn) this.tried.delete(call.key);
  }

  /** `answered`: by the engine's own word */
  end(call: OpenCall, answered: boolean, isCancelled = false): void {
    this.open.delete(call);
    if (!call.go) this.leaves(call);
    if (answered && call.asked) this.suspects.delete(call.key);
    if (answered && GRAPH_CALLS.has(call.key)) this.graphTaken(call.key);
    const suspect = this.suspects.get(call.key);
    if (isCancelled && suspect && !this.isAsked(call.key)) suspect.doubt = 'suspect';
    this.dropOlder(call);
    this.forget();
    this.update();
  }

  private graphTaken(key: string): void {
    this.graphStops.delete(key);
    this.graphNamed.delete(key);
    if (key !== 'load' && key !== 'edit') return;
    this.graphNamed.clear();
    this.graphFirst = false;
    if (key === 'load') this.needsLoad = false;
    for (const suspect of this.suspects.values()) suspect.isApart = false;
    // What the change brings is asked for next, and goes before what may work for long
    this.settle([...this.open].filter(call => call.go));
    this.release(false);
  }

  /** The engine has the graph that is wanted: no other one comes first */
  graphSettled(): void {
    if (!this.graphFirst && !this.graphNamed.size) return;
    this.graphFirst = false;
    // One that ended the engines was taken back: the last one goes to a new engine as it was, and no edit follows
    this.graphStops.clear();
    this.graphNamed.clear();
    this.update();
  }

  /** An engine ended, and none of what it had has an answer. `counts`: by itself, not by the page */
  stopped(counts: boolean): void {
    const lost = [...this.open].filter(call => call.sent);
    for (const call of lost) call.sent = false;
    this.tried.clear();
    if (!counts) return;
    const works = new Map(lost.map(call => [call.key, call]));
    for (const key of LIGHT_CALLS) works.delete(key);
    const isAlone = works.size === 1;
    for (const { key, asked } of works.values()) {
      if (asked) this.suspect(key, asked, isAlone);
      else if (GRAPH_CALLS.has(key)) this.graphStopped(key, isAlone);
    }
    this.update();
  }

  private suspect(key: string, asked: Asked, isAlone: boolean): void {
    const suspect = this.suspectOf(key, asked);
    suspect.isApart ||= !isAlone && suspect.turns > 0;
    if (++suspect.stops < MOST_STOPS || !isAlone) return;
    suspect.doubt = 'culprit';
    suspect.isUrgent = false;
    suspect.isUnsaid = false;
    // One that was alone before what it's worked out from had its turn: that is why
    for (const other of [...this.suspects.values(), ...this.left.values()])
      if (this.isBehind(other, suspect)) other.doubt = 'suspect';
  }

  private suspectOf(key: string, asked: Asked): Suspect {
    let suspect = this.suspects.get(key);
    if (!suspect) {
      const since = this.count++;
      const doubt = 'suspect';
      const no = {
        isUrgent: false,
        isUnsaid: false,
        isApart: false,
        isViewed: false,
        isForgotten: false,
      };
      this.suspects.set(key, (suspect = { asked, since, doubt, stops: 0, turns: 0, ...no }));
    }
    suspect.isViewed ||= [...this.open].some(call => call.key === key && !call.byHand);
    return suspect;
  }

  private graphStopped(key: string, isAlone: boolean): void {
    const stops = (this.graphStops.get(key) ?? 0) + 1;
    this.graphStops.set(key, stops);
    const isHeld = stops >= MOST_STOPS && isAlone;
    if (key === 'load' || key === 'edit') this.graphFirst = !isHeld;
    if (!isHeld) return;
    this.graphHeld = true;
    this.graphNamed.add(key);
    if (key === 'replay' || key === 'docs') this.replayHeld = true;
  }

  /**
   * Something changed, or the user asked (`isUrgent`): the culprits are tried once more, each in its turn. After
   * a change elsewhere they don't take it from what works for long, which each letter typed would begin anew.
   * For the user the turns are short ones again, so that each is tried soon. `isUnsaid`: nobody is told of one
   * until it has ended another engine
   */
  release(isUrgent: boolean, isUnsaid = false): void {
    this.left.clear();
    if (isUnsaid) this.graphNamed.clear();
    this.graphHeld = false;
    this.replayHeld = false;
    for (const suspect of this.suspects.values()) {
      if (isUrgent || suspect.doubt !== 'suspect') suspect.turns = 0;
      if (suspect.doubt === 'suspect') continue;
      suspect.doubt = 'again';
      suspect.isUrgent ||= isUrgent;
      suspect.isUnsaid ||= isUnsaid;
    }
    this.update();
  }

  /** The graph that would be sent again goes: what is asked waits for the next one */
  dropGraph(): void {
    this.replayHeld = false;
    this.graphStops.delete('replay');
    this.needsLoad = true;
  }

  private said(): Suspect[] {
    return [...this.suspects.values()].filter(
      s => s.isViewed && !s.isUnsaid && s.doubt !== 'suspect'
    );
  }

  /** The nodes that the user is told of */
  get named(): readonly string[] {
    const said = this.said();
    return [...new Set(said.map(s => s.asked.node))].sort();
  }

  get isGraphAtFault(): boolean {
    return this.graphNamed.size > 0;
  }

  /** The culprit that a value waits for: itself, or what it's worked out from */
  culpritOf(end: ValueEnd, isAll: boolean): string | null {
    const said = this.said();
    const values = this.values();
    const isWhole = ({ offset, isStep }: Asked) => offset === 0 && !isStep;
    const own = said.find(s => (isAll || isWhole(s.asked)) && values.isSameRun(end, s.asked));
    const found = own ?? said.find(s => isWhole(s.asked) && values.has(end, s.asked));
    return found?.asked.node ?? null;
  }

  private isAsked(key: string): boolean {
    return [...this.open].some(call => call.key === key);
  }

  private update(): void {
    this.next();
    this.changed();
  }

  /**
   * Whether the engine works out `other` for `it`, or as a part of it: `other`'s first bytes. A later
   * window may ask for more than `it` needs
   */
  private isBehind(it: { asked: Asked; since?: number }, other: Suspect): boolean {
    if (it === other || other.asked.offset > 0 || other.asked.isStep) return false;
    if (!this.values().isSameRun(it.asked, other.asked))
      return this.values().has(it.asked, other.asked);
    return it.asked.offset > 0 || it.asked.isStep || (it.since ?? Infinity) > other.since;
  }

  private isHeldBack({ key, asked }: OpenCall, by: (doubt: Doubt) => boolean): boolean {
    const own = this.suspects.get(key);
    if (own?.doubt === 'culprit') return by('culprit');
    const it = own ?? (asked && { asked });
    return (
      it !== null && [...this.suspects.values()].some(s => by(s.doubt) && this.isBehind(it, s))
    );
  }

  /** Whether it may be asked now, beside whatever else the engine does */
  canGo(call: OpenCall): boolean {
    if (this.isTried(call)) return true;
    return (
      !this.graphFirst &&
      !this.needsLoad &&
      !this.replayHeld &&
      !this.suspects.has(call.key) &&
      !this.isHeldBack(call, doubt => doubt !== 'suspect')
    );
  }

  private isRefused(call: OpenCall): boolean {
    if (!call.byHand) return false;
    if (this.replayHeld || (this.needsLoad && this.graphHeld)) return true;
    return this.isHeldBack(call, doubt => doubt === 'culprit');
  }

  /** Who of those that wait can go */
  private next(): void {
    for (const call of this.open) {
      if (!call.go) continue;
      if (this.isRefused(call)) call.go(false);
      else if (this.canGo(call)) call.go(true);
    }
    const canTry = !this.graphFirst && !this.needsLoad && !this.replayHeld;
    this.makeRoom(canTry ? this.trySuspects() : null);
  }

  /** Those whose turn it is go; the first one that others keep waiting */
  private trySuspects(): Suspect | null {
    if (!this.suspects.size) return null;
    // Whatever the engine has beside one would be suspected with it
    const works = [...this.open].filter(call => !call.go && !LIGHT_CALLS.has(call.key));
    const waits = [...this.open].flatMap(call => {
      const suspect = call.go && call.isSettled && this.suspects.get(call.key);
      return suspect ? [{ call, suspect }] : [];
    });
    // The last thing asked for is the likeliest, and what works for long was asked for before it
    waits.sort(
      ({ suspect: a }, { suspect: b }) =>
        a.turns - b.turns || a.stops - b.stops || b.since - a.since
    );
    const holdsBack = (suspect: Suspect) =>
      waits.some(({ suspect: other }) => !other.turns && this.isBehind(other, suspect));
    // One that holds another back goes alone: a quick one can be behind a long one in the engine
    const goesTogether = (suspect: Suspect | undefined) =>
      suspect !== undefined && suspect.turns > 0 && !suspect.isApart && !holdsBack(suspect);
    for (const { call, suspect } of waits) {
      if (this.isHeldBack(call, () => true)) {
        const isBehindOne = works.some(({ key }) => {
          const other = this.suspects.get(key);
          return other !== undefined && this.isBehind(suspect, other);
        });
        if (isBehindOne && works.length > 1 && !suspect.turns) return suspect;
        continue;
      }
      const fits =
        goesTogether(suspect) && works.every(other => goesTogether(this.suspects.get(other.key)));
      if (works.length && !fits) {
        if (suspect.doubt === 'again' && !suspect.isUrgent) continue;
        return suspect;
      }
      this.tried.add(call.key);
      works.push(call);
      this.makeRoom(null);
      call.go?.(true);
    }
    return null;
  }

  private makeRoom(suspect: Suspect | null): void {
    const ms = suspect ? WORKS_MS * LONGER ** suspect.turns : Infinity;
    if (this.room && suspect && this.room.ms <= ms) return;
    if (this.room) clearTimeout(this.room.timer);
    this.room = suspect && { ms, timer: setTimeout(() => this.giveUp(), ms) };
  }

  /** What works is asked again after what waits for it */
  private giveUp(): void {
    this.room = null;
    const given = new Set<Suspect>();
    for (const call of this.open) {
      if (!call.giveUp || !call.asked || call.isGivenUp) continue;
      given.add(this.suspectOf(call.key, call.asked));
      call.isGivenUp = true;
      call.isSettled = true;
      call.giveUp();
    }
    for (const suspect of given) {
      suspect.turns++;
      suspect.doubt = 'suspect';
      suspect.isUrgent = false;
    }
    this.update();
  }
}
