/** What ends a press, as the page hears it */
import { followUser, userIsBusy } from './user-busy';

const send = (type: string) => document.dispatchEvent(new Event(type));

beforeAll(followUser);

it('a touch that scrolls ends without a lift', () => {
  send('pointerdown');
  expect(userIsBusy()).toBe(true);
  send('pointercancel');
  expect(userIsBusy()).toBe(false);
});

it('a drag and drop goes on after it, until it is let go', () => {
  send('pointerdown');
  send('dragstart');
  send('pointercancel');
  expect(userIsBusy()).toBe(true);
  send('drop');
  expect(userIsBusy()).toBe(false);
});
