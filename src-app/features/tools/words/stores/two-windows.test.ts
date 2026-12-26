/**
 * Two of the user's BinEye windows over one storage file: the session has one place, and unsaved work
 * of either window is there again at a later start, whichever wrote or closed last.
 */
import '@i18n';
import { parseSession, SESSION_KEY } from '@shared/format/session';
import { endWindows, Windows } from './windows-test-utils';

let windows: Windows;
const start = (id: string, fresh = false) => windows.start(id, fresh);
const stored = () => {
  const read = parseSession(windows.file[SESSION_KEY]);
  return read.success ? read.session.view.file?.name : null;
};

beforeEach(() => (windows = new Windows()));
afterEach(endWindows);

it('unsaved work comes back though another window opened a file after it', async () => {
  const one = await start('one');
  await one.open('work', true);
  const two = await start('two');
  await two.open('file', false);
  expect(stored()).toBe('file');
  await one.close();
  await two.close();
  expect((await start('later')).shown()).toBe('work');
});

it('unsaved work of both comes back, one after the other', async () => {
  const one = await start('one');
  await one.open('first', true);
  const two = await start('two');
  await two.open('second', true);
  await one.close();
  await two.close();
  const later = await start('later');
  expect(later.shown()).toBe('second');
  await later.open('file', false);
  await later.close();
  expect((await start('last')).shown()).toBe('first');
});

it('what a window only showed of another’s isn’t kept twice', async () => {
  const one = await start('one');
  await one.open('work', true);
  const two = await start('two');
  expect(two.shown()).toBe('work');
  await one.edit();
  await one.close();
  await two.close();
  expect(Object.keys(windows.file).filter(key => key.startsWith(SESSION_KEY))).toEqual([
    SESSION_KEY,
  ]);
});

it('a window alone closes with its session as it wrote it', async () => {
  const one = await start('one');
  await one.open('work', true);
  const before = { ...windows.file };
  await one.close();
  const again = await start('again');
  await again.close();
  expect(windows.file).toEqual(before);
});

it('an idle window doesn’t put back what another one finished and saved', async () => {
  const before = await start('before');
  await before.open('work', true);
  await before.edit();
  await before.close();
  const idle = await start('idle');
  const two = await start('two');
  expect(two.unsaved()).toBe(true);
  await two.edit();
  await two.save();
  await two.close();
  await idle.look();
  await idle.close();
  const later = await start('later');
  expect([later.content(), later.unsaved()]).toEqual([two.content(), false]);
});

describe('work on a file that a second window goes on with and saves', () => {
  it.each([
    ['doesn’t come back when the first one closes', false],
    ['is there again when the first one went another way', true],
  ])('%s', async (_, isChanged) => {
    const one = await start('one');
    await one.open('work', true);
    await one.save();
    await one.edit();
    const two = await start('two');
    expect(two.content()).toBe(one.content());
    if (isChanged) await one.edit();
    await two.edit();
    await two.save();
    await two.close();
    await one.close();
    const later = await start('later');
    const work = isChanged ? one : two;
    expect([later.content(), later.unsaved()]).toEqual([work.content(), isChanged]);
  });
});

it('an agent’s work that a file took the place of doesn’t come back once it’s saved', async () => {
  const agent = await start('agent', true);
  await agent.open('work', true);
  const two = await start('two');
  await two.openHanded('file');
  await agent.edit();
  await agent.save();
  await agent.close();
  await two.close();
  const later = await start('later');
  expect([later.content(), later.unsaved()]).toEqual([two.content(), false]);
});

it.each([
  ['a window that only shows it', false],
  ['an agent’s window', true],
])('a file opened from the desktop beside %s leaves the work for later', async (_, isAgent) => {
  const one = await start('one');
  await one.open('work', true);
  const two = isAgent ? null : await start('two');
  await one.close();
  if (isAgent) await start('agent', true);
  const three = await start('three');
  await three.openHanded('file');
  await two?.close();
  windows.running = ['three'];
  await three.close();
  expect((await start('later')).shown()).toBe('work');
});

it('work of an agent’s window that is saved while another window runs doesn’t come back', async () => {
  const agent = await start('agent', true);
  await agent.open('work', true);
  const two = await start('two');
  expect(two.shown()).toBe('work');
  await agent.edit();
  await agent.save();
  await agent.close();
  await two.close();
  const later = await start('later');
  expect([later.content(), later.unsaved()]).toEqual([agent.content(), false]);
});
