import { createRequestQueue, type RequestState } from './history-requests';

function setup(initial: RequestState = 'free') {
  const done: string[] = [];
  const gate = { state: initial };
  const queue = createRequestQueue<string, string>({
    state: () => gate.state,
    run: request => {
      done.push(request);
      return 'done ' + request;
    },
    refuse: request => 'refused ' + request,
    pollMs: 2,
    waitMs: 400,
  });
  return { queue, gate, done };
}

const later = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));

describe('requests for the history', () => {
  it('runs at once when the page is free', async () => {
    const { queue, done } = setup();
    expect(await queue('undo 1')).toBe('done undo 1');
    expect(done).toEqual(['undo 1']);
  });

  it('waits for a save and runs when it ends', async () => {
    const { queue, gate, done } = setup('busy');
    const answer = queue('undo 2');
    await later(30);
    expect(done).toEqual([]);
    gate.state = 'free';
    expect(await answer).toBe('done undo 2');
  });

  it('runs two requests queued behind a save in the order they came', async () => {
    const { queue, gate, done } = setup('busy');
    const first = queue('undo 3');
    const second = queue('undo 2');
    await later(20);
    gate.state = 'free';
    expect(await Promise.all([first, second])).toEqual(['done undo 3', 'done undo 2']);
    expect(done).toEqual(['undo 3', 'undo 2']);
  });

  it('waits through a reopen and runs when the page reads the document', async () => {
    const { queue, gate, done } = setup('busy');
    const answer = queue('redo 4');
    await later(15);
    gate.state = 'busy';
    await later(15);
    gate.state = 'free';
    expect(await answer).toBe('done redo 4');
    expect(done).toEqual(['redo 4']);
  });

  it('refuses a request the page can never honour, and one that waited too long', async () => {
    const never = setup('never');
    expect(await never.queue('undo 5')).toBe('refused undo 5');
    const stuck = setup('busy');
    expect(await stuck.queue('undo 6')).toBe('refused undo 6');
    expect(stuck.done).toEqual([]);
  });

  it('keeps the order when an earlier request is refused', async () => {
    const { queue, gate, done } = setup('never');
    const first = queue('undo 7');
    const second = queue('undo 8');
    expect(await first).toBe('refused undo 7');
    gate.state = 'free';
    expect(await second).toBe('done undo 8');
    expect(done).toEqual(['undo 8']);
  });
});
