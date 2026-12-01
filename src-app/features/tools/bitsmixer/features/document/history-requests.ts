/**
 * Requests for the history from a host that keeps a list of its own (VS Code). The host moves its
 * place in the list before it asks, so a request the page turns away leaves the two lists apart:
 * a request that arrives while the page is busy waits for it and runs in the order it came; only
 * a request the page can never honour is refused.
 */
export type RequestState = 'free' | 'busy' | 'never';

export interface RequestGate<Request, Reply> {
  state(): RequestState;
  run(request: Request): Reply;
  refuse(request: Request): Reply;
  /** How often a waiting request looks at the state again */
  pollMs?: number;
  /** How long a request waits for a page that stays busy before it is refused */
  waitMs?: number;
}

export function createRequestQueue<Request, Reply>(
  gate: RequestGate<Request, Reply>
): (request: Request) => Promise<Reply> {
  const pollMs = gate.pollMs ?? 25;
  const waitMs = gate.waitMs ?? 120_000;
  let tail: Promise<unknown> = Promise.resolve();

  async function handle(request: Request): Promise<Reply> {
    const until = Date.now() + waitMs;
    for (;;) {
      const state = gate.state();
      if (state === 'never') return gate.refuse(request);
      if (state === 'free') return gate.run(request);
      if (Date.now() >= until) return gate.refuse(request);
      await new Promise(resolve => setTimeout(resolve, pollMs));
    }
  }

  return request => {
    const answer = tail.then(() => handle(request));
    tail = answer.catch(() => undefined);
    return answer;
  };
}
