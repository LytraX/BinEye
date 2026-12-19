/** Requests that come before BitsMixer has started */
import { markLoad } from '@utils/load-marks';
import { placeFor } from '@features/agents/open-documents';
import { requestBitsMixerOpen, takeOpenRequests } from './open-request';

it('answers each, opens the last one, and lets no agent’s in between', async () => {
  markLoad('react-commit');
  expect(placeFor('bitsmixer')).toBe('free');
  const first = jest.fn();
  const second = jest.fn();
  await requestBitsMixerOpen({ new: true, told: first });
  expect(placeFor('bitsmixer')).toBe('opening');
  await requestBitsMixerOpen({ path: '/a', told: second });
  expect(first).toHaveBeenCalledWith({ replaced: true });
  await takeOpenRequests(request => {
    request.told?.(null);
    return Promise.resolve();
  });
  expect(first).toHaveBeenCalledTimes(1);
  expect(second).toHaveBeenCalledWith(null);
  expect(placeFor('bitsmixer')).toBe('free');
});
