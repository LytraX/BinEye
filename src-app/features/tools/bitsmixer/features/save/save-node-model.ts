import type { ListWritten } from './save-list';

export interface SaveDestination {
  name: string;
  path?: string;
}

export type DestinationState = (
  | { kind: 'loading' | 'empty' | 'download' | 'restricted' | 'unsupported' }
  | { kind: 'ready' | 'offer'; file: SaveDestination }
) & { corrupt?: boolean };

export interface SaveNodeHost {
  status(): Promise<DestinationState>;
  choose(): Promise<void>;
  adopt(): Promise<void>;
  forget(): Promise<void>;
  write(): Promise<number | ListWritten | null>;
  failure?(error: unknown): string;
}

type State = DestinationState & {
  busy?: 'choosing' | 'writing';
  /** `count` and `remaining`: of a list, its files and those left from a longer one */
  written?: { size: number; time: Date; count?: number; remaining?: number };
  failure?: string;
};

export class SaveNodeModel {
  private current: State = { kind: 'loading' };
  private readonly listeners = new Set<() => void>();
  private revision = 0;

  constructor(private readonly host: SaveNodeHost) {}

  get state(): State {
    return this.current;
  }

  snapshot = () => this.current;

  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  private set(state: State) {
    this.current = state;
    for (const listener of this.listeners) listener();
  }

  private error(error: unknown) {
    return this.host.failure?.(error) ?? String(error);
  }

  async refresh(): Promise<void> {
    if (this.current.busy) return;
    const revision = ++this.revision;
    try {
      const status = await this.host.status();
      if (revision === this.revision) this.set({ ...status, written: this.current.written });
    } catch (error) {
      if (revision === this.revision) this.set({ kind: 'empty', failure: this.error(error) });
    }
  }

  private async change(next: () => Promise<void>): Promise<void> {
    if (this.current.busy || this.current.kind === 'restricted') return;
    this.revision++;
    this.set({ ...this.current, busy: 'choosing', written: undefined, failure: undefined });
    try {
      await next();
      this.set(await this.host.status());
    } catch (error) {
      this.set({ ...this.current, busy: undefined, failure: this.error(error) });
    }
  }

  choose() {
    return this.change(() => this.host.choose());
  }
  adopt() {
    return this.change(() => this.host.adopt());
  }
  forget() {
    return this.change(() => this.host.forget());
  }

  async write(blocked: string | null): Promise<void> {
    if (blocked || this.current.busy || !['ready', 'download'].includes(this.current.kind)) return;
    this.revision++;
    const destination = this.current;
    this.set({ ...destination, busy: 'writing', written: undefined, failure: undefined });
    try {
      const saved = await this.host.write();
      const summary = typeof saved === 'number' ? { size: saved } : saved;
      this.set({
        ...destination,
        written: summary ? { ...summary, time: new Date() } : undefined,
        failure: undefined,
      });
    } catch (error) {
      this.set({ ...destination, written: undefined, failure: this.error(error) });
    }
  }
}
