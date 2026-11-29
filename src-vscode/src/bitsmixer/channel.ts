/**
 * One BitsMixer webview's messages (`@shared/tools/bitsmixer/vscode/protocol`): the page's requests,
 * answered by the handler; the extension's asks, answered by the page; events. No `vscode` import:
 * the webview is a `post` function, so this is tested alone.
 */
import {
  BM_PIECE,
  BM_PIECES_IN_FLIGHT,
  BM_VSCODE_PROTOCOL,
  isBmAnswer,
  malformedBmId,
  parseBmRequest,
  type BmAsk,
  type BmEventMessage,
  type BmRequestMessage,
} from '@shared/tools/bitsmixer/vscode/protocol';

/** A refusal with a code the page understands (`bad-request`, `not-approved`, `refused`, ...) */
export class BmHostError extends Error {
  constructor(
    readonly code: string,
    message?: string
  ) {
    super(message ?? code);
  }
}

/** An event as the extension gives it: one of the events, without the message's type */
export type BmEventBody = BmEventMessage extends infer M
  ? M extends BmEventMessage
    ? Omit<M, 'type'>
    : never
  : never;

export type BmHandler = (req: BmRequestMessage) => Promise<Record<string, unknown>>;

export class BmChannel {
  private nextAsk = 1;
  private readonly asks = new Map<
    number,
    { resolve: (v: Record<string, unknown>) => void; reject: (e: Error) => void }
  >();
  private ready = false;
  private closed = false;

  constructor(
    private readonly post: (message: unknown) => void,
    private readonly handle: BmHandler,
    /** A line about each ask but `pull` (its op and time) and each failed request */
    private readonly log: (line: string, error?: boolean) => void = () => undefined
  ) {}

  /** The page said `ready` with our protocol */
  get isReady(): boolean {
    return this.ready;
  }

  /** A message from the page */
  receive(message: unknown): void {
    if (this.closed) return;
    if (isBmAnswer(message)) {
      const a = this.asks.get(message.id);
      if (!a) return;
      this.asks.delete(message.id);
      if (message.ok) a.resolve(message as Record<string, unknown>);
      else a.reject(new BmHostError(message.error.code, message.error.message));
      return;
    }
    const req = parseBmRequest(message);
    if (!req) {
      const id = malformedBmId(message);
      if (id !== null) this.fail(id, new BmHostError('bad-request', 'a malformed request'));
      return;
    }
    if (req.op === 'ready') {
      if (req.protocol !== BM_VSCODE_PROTOCOL) {
        this.fail(
          req.id,
          new BmHostError(
            'protocol',
            `the page speaks BitsMixer protocol ${req.protocol}, the extension ${BM_VSCODE_PROTOCOL}`
          )
        );
        return;
      }
      this.ready = true;
    } else if (!this.ready) {
      this.fail(req.id, new BmHostError('not-ready', 'the page has not said ready'));
      return;
    }
    this.handle(req).then(
      r => this.post({ ...r, type: 'bmReply', id: req.id, ok: true }),
      (e: unknown) => {
        this.log(`${req.op} refused: ${e instanceof Error ? e.message : String(e)}`, true);
        this.fail(req.id, e);
      }
    );
  }

  private fail(id: number, e: unknown): void {
    const code = e instanceof BmHostError ? e.code : 'failed';
    const message = e instanceof Error ? e.message : String(e);
    this.post({ type: 'bmReply', id, ok: false, error: { code, message } });
  }

  /** An ask to the page; its answer, or its refusal as a BmHostError */
  ask(a: BmAsk): Promise<Record<string, unknown>> {
    if (this.closed) return Promise.reject(new BmHostError('closed', 'the editor is closed'));
    const id = this.nextAsk++;
    const t0 = performance.now();
    const p = new Promise<Record<string, unknown>>((resolve, reject) => {
      this.asks.set(id, { resolve, reject });
      this.post({ ...a, type: 'bmAsk', id });
    });
    if (a.op !== 'pull') {
      p.then(
        () => this.log(`${a.op}: answered in ${(performance.now() - t0).toFixed(1)} ms`),
        (e: unknown) => this.log(`${a.op}: ${e instanceof Error ? e.message : String(e)}`, true)
      );
    }
    return p;
  }

  event(e: BmEventBody): void {
    if (!this.closed && this.ready) this.post({ ...e, type: 'bmEvent' });
  }

  /**
   * Bytes `[from, size)` of a file the page serves (`src`), a piece at a time with a few in
   * flight, each given to `write` in order. `cancelled` stops it between pieces.
   */
  async pull(
    src: string,
    from: number,
    size: number,
    write: (offset: number, bytes: Uint8Array) => Promise<void>,
    cancelled: () => boolean = () => false
  ): Promise<void> {
    const inFlight = new Map<number, Promise<Record<string, unknown>>>();
    let asked = from;
    const fill = (): void => {
      while (inFlight.size < BM_PIECES_IN_FLIGHT && asked < size) {
        const length = Math.min(BM_PIECE, size - asked);
        const p = this.ask({ op: 'pull', src, offset: asked, length });
        p.catch(() => undefined); // awaited in order below; a later one may fail unawaited
        inFlight.set(asked, p);
        asked += length;
      }
    };
    fill();
    for (let at = from; at < size; ) {
      if (cancelled()) throw new BmHostError('cancelled', 'cancelled');
      const r = await (inFlight.get(at) as Promise<Record<string, unknown>>);
      inFlight.delete(at);
      fill();
      const bytes = r.bytes;
      if (!(bytes instanceof Uint8Array) || bytes.byteLength !== Math.min(BM_PIECE, size - at)) {
        throw new BmHostError('short', `a piece of ${src} at ${at} came short`);
      }
      await write(at, bytes);
      at += bytes.byteLength;
    }
  }

  dispose(): void {
    this.closed = true;
    for (const a of this.asks.values()) a.reject(new BmHostError('closed', 'the editor is closed'));
    this.asks.clear();
  }
}
