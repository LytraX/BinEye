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

  it('refuses a request the page can never honour, and keeps waiting for one that is only busy', async () => {
    const never = setup('never');
    expect(await never.queue('undo 5')).toBe('refused undo 5');
    const stuck = setup('busy');
    const answer = stuck.queue('undo 6');
    let settled = false;
    void answer.then(() => (settled = true));
    await later(40);
    expect(settled).toBe(false);
    stuck.gate.state = 'free';
    expect(await answer).toBe('done undo 6');
  });

  it('answers a request asked before a revert as done, without applying it', async () => {
    const done: string[] = [];
    let epoch = 0;
    const queue = createRequestQueue<{ name: string; epoch: number }, string>({
      state: () => 'free',
      run: ({ name }) => {
        done.push(name);
        return 'done ' + name;
      },
      superseded: ({ epoch: asked }) => asked < epoch,
      supersede: ({ name }) => 'superseded ' + name,
      refuse: ({ name }) => 'refused ' + name,
      pollMs: 2,
    });
    const first = queue({ name: 'undo 1', epoch });
    epoch += 1;
    expect(await first).toBe('superseded undo 1');
    expect(await queue({ name: 'undo 2', epoch })).toBe('done undo 2');
    expect(done).toEqual(['undo 2']);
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
