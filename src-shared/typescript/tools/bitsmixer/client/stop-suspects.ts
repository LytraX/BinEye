/**
 * Finds what ends the engines, so that only that waits (HOST.md, "What stops each engine").
 *
 * An engine that ends says nothing of why, and everything it had been asked is without an answer. All of
 * that is suspected, and asked again one at a time, each in an engine that has nothing else to do: an answer
 * clears it, and what ends that engine too is a culprit. A culprit isn't asked again, nor what is worked out
 * from it, until something changes or the user asks.
 */
import type { ValueEnd, ValueNeeds } from './value-needs';

/** What a request asks for */
export interface Asked extends ValueEnd {
  offset: number;
  /** One item's or pass's run of it */
  isStep: boolean;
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
  /** A view asked for it: the user reads of it there */
  isViewed: boolean;
  /** While nobody asks for it */
  forgotten?: ReturnType<typeof setTimeout>;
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
/** A culprit that is worked on for longer is no culprit to whoever looks: it may be right this time */
const WORKS_MS = 300;
/** Nobody asks for it any more: views ask again 100 ms after a stop */
const FORGOTTEN_MS = 250;

export class StopSuspects {
  private readonly open = new Set<OpenCall>();
  private readonly suspects = new Map<string, Suspect>();
  /** Engines in a row that ended at each graph call */
  private readonly graphStops = new Map<string, number>();
  /** The suspect that an engine has, or is about to have */
  private tried: OpenCall | null = null;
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
    const call: OpenCall = { key, asked, byHand, sent: !asked, go: null, isSettled: false };
    this.open.add(call);
    const suspect = this.suspects.get(key);
    if (suspect) clearTimeout(suspect.forgotten);
    if (suspect && !byHand && !suspect.isViewed) {
      suspect.isViewed = true;
      this.changed();
    }
    return call;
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
    return this.tried?.key === call.key;
  }

  /** The engine has it from now on */
  sent(call: OpenCall): void {
    call.sent = true;
    const suspect = this.suspects.get(call.key);
    if (suspect?.doubt !== 'again') return;
    setTimeout(() => {
      if (!this.open.has(call) || !call.sent || suspect.doubt !== 'again') return;
      suspect.doubt = 'suspect';
      this.update();
    }, WORKS_MS);
  }

  /** `answered`: by the engine's own word */
  end(call: OpenCall, answered: boolean, isCancelled = false): void {
    this.open.delete(call);
    // A view that asks for the same again while it's worked on goes on with it
    if (this.tried === call)
      this.tried = [...this.open].find(other => other.key === call.key && !other.go) ?? null;
    if (answered && call.asked) this.suspects.delete(call.key);
    if (answered && GRAPH_CALLS.has(call.key)) this.graphTaken(call.key);
    const suspect = this.suspects.get(call.key);
    if (suspect && !this.isAsked(call.key)) {
      if (isCancelled) suspect.doubt = 'suspect';
      clearTimeout(suspect.forgotten);
      suspect.forgotten = setTimeout(() => {
        if (this.suspects.get(call.key) !== suspect) return;
        this.suspects.delete(call.key);
        this.update();
      }, FORGOTTEN_MS);
    }
    this.update();
  }

  private graphTaken(key: string): void {
    this.graphStops.delete(key);
    this.graphNamed.delete(key);
    if (key !== 'load' && key !== 'edit') return;
    this.graphNamed.clear();
    this.graphFirst = false;
    if (key === 'load') this.needsLoad = false;
    // What the change brings is asked for next, and goes before what may work for long
    this.settle([...this.open].filter(call => call.go));
    this.release();
  }

  /** The engine has the graph that is wanted: no other one comes first */
  graphSettled(): void {
    if (!this.graphFirst) return;
    this.graphFirst = false;
    this.next();
  }

  /** An engine ended, and none of what it had has an answer. `counts`: by itself, not by the page */
  stopped(counts: boolean): void {
    const lost = [...this.open].filter(call => call.sent);
    for (const call of lost) call.sent = false;
    this.tried = null;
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
    const isViewed = [...this.open].some(call => call.key === key && !call.byHand);
    const known = this.suspects.get(key);
    const suspect = known ?? { asked, stops: 0, since: this.count++, doubt: 'suspect', isViewed };
    if (!known) this.suspects.set(key, suspect);
    suspect.isViewed ||= isViewed;
    if (++suspect.stops < MOST_STOPS || !isAlone) return;
    suspect.doubt = 'culprit';
    // One that was alone before what it's worked out from had its turn: that is why
    for (const other of this.suspects.values())
      if (this.isBehind(other, suspect)) other.doubt = 'suspect';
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

  /** Something changed, or the user asked: the culprits are tried once more, each in its turn */
  release(): void {
    this.graphHeld = false;
    this.replayHeld = false;
    for (const suspect of this.suspects.values())
      if (suspect.doubt === 'culprit') suspect.doubt = 'again';
    this.update();
  }

  /** The graph that would be sent again goes: what is asked waits for the next one */
  dropGraph(): void {
    this.replayHeld = false;
    this.graphStops.delete('replay');
    this.needsLoad = true;
  }

  /** The nodes that the user is told of */
  get named(): readonly string[] {
    const said = [...this.suspects.values()].filter(s => s.isViewed && s.doubt !== 'suspect');
    return [...new Set(said.map(s => s.asked.node))].sort();
  }

  get isGraphAtFault(): boolean {
    return this.graphNamed.size > 0;
  }

  /** The culprit that a value waits for: itself, or what it's worked out from */
  culpritOf(end: ValueEnd, isAll: boolean): string | null {
    const said = [...this.suspects.values()].filter(s => s.doubt !== 'suspect' && s.isViewed);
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
    if (this.tried || this.graphFirst || this.needsLoad || this.replayHeld) return;
    let best: { call: OpenCall; suspect: Suspect } | null = null;
    for (const call of this.open) {
      if (!call.go) {
        // Whatever the engine has beside it would be suspected with it
        if (!LIGHT_CALLS.has(call.key)) return;
        continue;
      }
      const suspect = this.suspects.get(call.key);
      if (!suspect || !call.isSettled || this.isHeldBack(call, () => true)) continue;
      // The last thing asked for is the likeliest, and what works for long was asked for before it
      const isBefore =
        !best ||
        suspect.stops < best.suspect.stops ||
        (suspect.stops === best.suspect.stops && suspect.since > best.suspect.since);
      if (isBefore) best = { call, suspect };
    }
    if (!best) return;
    this.tried = best.call;
    best.call.go?.(true);
  }
}
