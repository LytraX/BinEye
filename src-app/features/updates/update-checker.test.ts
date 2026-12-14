/**
 * When the update check asks (update-checker.ts), on a fake clock: nothing before a yes, once a day
 * over every window of the app, and what each kind of answer does to the next check.
 */
import type { UpdateCheckResult } from '@shared/host/bindings';
import { CHECK_EVERY, FIRST_LOOK, LOOK_EVERY, RETRY_AFTER } from './update-checker';
import { availableVersion, isNewer, noticedVersion } from './update-state';
import { pass, SharedFile } from './update-test-utils';

const START = new Date(2026, 5, 1, 9, 0).getTime();
const HOUR = 3_600_000;
const found = (version: string): UpdateCheckResult => ({ success: true, version });
const offline: UpdateCheckResult = { success: false, error: 'offline' };

beforeEach(() => jest.useFakeTimers({ now: START }));
afterEach(() => jest.useRealTimers());

function app(answer: UpdateCheckResult = found('4.4.0')) {
  const file = new SharedFile();
  const request = jest.fn(() => Promise.resolve(answer));
  return { file, request, open: () => file.open(request) };
}

describe('an automatic check', () => {
  it('asks nothing before the answer, nor after a no', async () => {
    const { request, open } = app();
    const checker = open();
    checker.start();
    await pass(3 * CHECK_EVERY);
    checker.choose('no');
    await pass(3 * CHECK_EVERY);
    expect(request).not.toHaveBeenCalled();
  });

  it('asks at once after the yes, then once a day', async () => {
    const { request, open } = app();
    const checker = open();
    checker.start();
    await pass(HOUR);
    checker.choose('yes');
    await pass(1000);
    expect(request).toHaveBeenCalledTimes(1);
    expect(checker.state.getState()).toMatchObject({ latest: '4.4.0' });
    await pass(CHECK_EVERY - 2000);
    expect(request).toHaveBeenCalledTimes(1);
    await pass(LOOK_EVERY + 2000);
    expect(request).toHaveBeenCalledTimes(2);
  });

  it('waits a few seconds after a start, and asks nothing when the last check is of today', async () => {
    const { request, open } = app();
    const first = open();
    first.choose('yes');
    await pass(0);
    const stop = first.start();
    await pass(FIRST_LOOK - 1);
    expect(request).not.toHaveBeenCalled();
    await pass(1000);
    expect(request).toHaveBeenCalledTimes(1);
    stop();
    await pass(HOUR);
    open().start();
    await pass(HOUR);
    expect(request).toHaveBeenCalledTimes(1);
  });

  it('tries again after an hour when no server was reached', async () => {
    const { request, open } = app(offline);
    const checker = open();
    checker.start();
    checker.choose('yes');
    await pass(1000);
    expect(request).toHaveBeenCalledTimes(1);
    await pass(RETRY_AFTER - 2000);
    expect(request).toHaveBeenCalledTimes(1);
    await pass(LOOK_EVERY + 2000);
    expect(request).toHaveBeenCalledTimes(2);
    // Nothing of it shows
    expect(checker.asked.getState()).toEqual({ running: false, failure: null });
  });

  it.each<UpdateCheckResult>([
    { success: false, error: 'http', status: 500 },
    { success: false, error: 'timeout' },
    { success: false, error: 'invalid' },
    { success: true, version: '4.4.0-beta' },
  ])('takes %j as the day’s check', async answer => {
    const { request, open } = app(answer);
    const checker = open();
    checker.start();
    checker.choose('yes');
    await pass(CHECK_EVERY - HOUR);
    expect(request).toHaveBeenCalledTimes(1);
    expect(checker.state.getState().latest).toBe('');
    await pass(2 * HOUR);
    expect(request).toHaveBeenCalledTimes(2);
  });

  it('comes a day after the clock was set back, not when the old time is reached again', async () => {
    const { request, open } = app();
    const checker = open();
    checker.start();
    checker.choose('yes');
    await pass(1000);
    expect(request).toHaveBeenCalledTimes(1);
    jest.setSystemTime(START - 400 * CHECK_EVERY);
    await pass(CHECK_EVERY - HOUR);
    expect(request).toHaveBeenCalledTimes(1);
    await pass(2 * HOUR);
    expect(request).toHaveBeenCalledTimes(2);
  });

  it('is one for two windows that start at the same moment', async () => {
    const { file, request, open } = app();
    open().choose('yes');
    await pass(0);
    const windows = [file.open(request, 40), file.open(request, 60), file.open(request)];
    for (const w of windows) w.start();
    await pass(FIRST_LOOK + 1000);
    expect(request).toHaveBeenCalledTimes(1);
    await pass(CHECK_EVERY - HOUR);
    expect(request).toHaveBeenCalledTimes(1);
  });

  it('is not sent when another window says no while it waits', async () => {
    const { request, open } = app();
    const [a, b] = [open(), open()];
    a.choose('yes');
    await pass(0);
    const look = a.look();
    await pass(100);
    b.choose('no');
    await pass(1000);
    await look;
    expect(request).not.toHaveBeenCalled();
  });
});

describe('the user’s own check', () => {
  it('asks once, whatever the choice, and shows why it failed', async () => {
    const { request, open } = app({ success: false, error: 'http', status: 503 });
    const checker = open();
    checker.start();
    checker.choose('no');
    const done = checker.check();
    expect(checker.asked.getState().running).toBe(true);
    void checker.check();
    await pass(0);
    await done;
    expect(request).toHaveBeenCalledTimes(1);
    expect(checker.asked.getState()).toEqual({
      running: false,
      failure: { success: false, error: 'http', status: 503 },
    });
    await pass(3 * CHECK_EVERY);
    expect(request).toHaveBeenCalledTimes(1);
  });

  it('is the day’s check, but not when it reached no server', async () => {
    const { request, open } = app();
    const checker = open();
    checker.choose('yes');
    await checker.check();
    const { checkedAt } = checker.state.getState();
    expect(checkedAt).toBe(START);
    await pass(HOUR);
    request.mockResolvedValueOnce(offline);
    await checker.check();
    expect(checker.state.getState()).toMatchObject({ checkedAt, failedAt: START + HOUR });
    checker.start();
    await pass(22 * HOUR);
    expect(request).toHaveBeenCalledTimes(2);
  });

  it('joins a request that is out', async () => {
    const { request, open } = app();
    let answer: (result: UpdateCheckResult) => void = () => undefined;
    request.mockImplementationOnce(() => new Promise(resolve => (answer = resolve)));
    const checker = open();
    checker.start();
    checker.choose('yes');
    await pass(1000);
    const done = checker.check();
    answer(offline);
    await done;
    expect(request).toHaveBeenCalledTimes(1);
    expect(checker.asked.getState().failure).toEqual(offline);
  });

  it('forgets why it failed once a later check, or another window’s, read a version', async () => {
    const { request, open } = app();
    request.mockResolvedValueOnce(offline);
    const [checker, other] = [open(), open()];
    await checker.check();
    expect(checker.asked.getState().failure).toEqual(offline);
    checker.start();
    checker.choose('yes');
    await pass(RETRY_AFTER + LOOK_EVERY + 1000);
    expect(request).toHaveBeenCalledTimes(2);
    expect(checker.asked.getState().failure).toBeNull();

    request.mockResolvedValueOnce(offline);
    await checker.check();
    expect(checker.asked.getState().failure).toEqual(offline);
    await other.check();
    await pass(LOOK_EVERY);
    expect(checker.asked.getState().failure).toBeNull();
  });

  it('counts a binding that rejects as an answer it can’t read', async () => {
    const { request, open } = app();
    request.mockRejectedValueOnce(new Error('gone'));
    const checker = open();
    await checker.check();
    expect(checker.asked.getState().failure).toEqual({ success: false, error: 'invalid' });
  });
});

describe('versions', () => {
  it.each([
    ['4.4.0', '4.3.0', true],
    ['4.3.0', '4.3.0-rc.1', true],
    ['4.3.0-rc.2', '4.3.0-rc.1', true],
    ['4.10.0', '4.9.9', true],
    ['4.3.0', '4.3.0', false],
    ['4.3.0-rc.1', '4.3.0', false],
    ['4.2.9', '4.3.0', false],
    ['', '4.3.0', false],
    ['junk', '', false],
  ])('%s after %s: %s', (a, b, newer) => expect(isNewer(a, b)).toBe(newer));

  it('are offered until this copy has them, and named until they are skipped', () => {
    const state = { latest: '4.4.0', skipped: '' };
    expect(noticedVersion(state, '4.3.0')).toBe('4.4.0');
    expect(noticedVersion(state, '4.4.0')).toBeNull();
    expect(noticedVersion(state, '4.5.0')).toBeNull();
    const skipped = { latest: '4.4.0', skipped: '4.4.0' };
    expect(noticedVersion(skipped, '4.3.0')).toBeNull();
    expect(availableVersion(skipped, '4.3.0')).toBe('4.4.0');
    expect(noticedVersion({ ...skipped, latest: '4.4.1' }, '4.3.0')).toBe('4.4.1');
  });
});

describe('what is stored', () => {
  it('is kept beside the other windows’ changes, and read again after a restart', async () => {
    const { file, open } = app();
    const [a, b] = [open(), open()];
    a.choose('yes');
    await pass(0);
    b.skip('4.4.0');
    await pass(0);
    await a.check();
    expect(file.value('app-settings')).toEqual({ version: 1, updates: { check: 'yes' } });
    expect(file.value('bineye.updates')).toMatchObject({ latest: '4.4.0', skipped: '4.4.0' });
    expect(open().state.getState().skipped).toBe('4.4.0');
  });

  it('asks again after a choice it doesn’t know', () => {
    const { file, open } = app();
    file.content = { 'app-settings': '{"version":1,"updates":{"check":"weekly"}}' };
    expect(open().choice.getState().updates.check).toBe('ask');
  });
});
