/** What is sent waits for the engine, and is of the sheet as it is once the engine has it */
import '@i18n';
import { requestTextId } from '@shared/tools/bitsmixer/projection/hidden-ids';
import { templatePortId } from '@shared/tools/bitsmixer/projection/template';
import { fakeRequests } from '@shared/tools/bitsmixer/requests-test-utils';
import { runtime } from '@/bitsmixer/engine/runtime';
import { openInStores, sheetWith } from '@/bitsmixer/features/document/newer-parts-test-utils';
import { useSheetStore } from '@/bitsmixer/stores/sheet-store';
import { engineHas } from './engine-test-utils';
import { prepare } from './prepare';
import { request, wire } from './request-sheet-test-utils';

const TOKEN = requestTextId('Orders', templatePortId('token'));
const soon = () => new Promise(done => setTimeout(done));
const noCheck = () => undefined;

beforeEach(() => {
  Object.assign(globalThis, fakeRequests());
  openInStores(
    sheetWith([request('Login'), request('Orders', { isAfter: true })], [wire('Login', 'Orders')])
  );
});
afterEach(() => {
  Reflect.deleteProperty(globalThis, 'bmRequests');
  jest.restoreAllMocks();
});

it('is ready once the value that goes into it is computed', async () => {
  let compute: (value: string) => void = () => undefined;
  const value = new Promise<string>(done => (compute = done));
  engineHas(node => (node === TOKEN ? value : ''));
  const ready = jest.fn();
  const over = prepare('Orders', new AbortController().signal, noCheck).then(ready);
  await soon();
  expect(ready).not.toHaveBeenCalled();
  compute('T-2');
  await over;
  expect(ready).toHaveBeenCalledTimes(1);
});

it('is made again when the sheet changed while a value was computed', async () => {
  let graph = 1;
  jest.spyOn(runtime, 'settledAs', 'get').mockImplementation(() => graph);
  let reads = 0;
  engineHas(() => {
    if (++reads === 1) {
      graph = 2;
      useSheetStore.getState().editRequest('Orders', { method: 'DELETE' });
    }
    return 'T-1';
  });
  const { request: made } = await prepare('Orders', new AbortController().signal, noCheck);
  expect(reads).toBe(2);
  expect(made.method).toBe('DELETE');
});

it('isn’t sent with a value that the engine has none of, and says for which', async () => {
  engineHas(() => undefined);
  await expect(prepare('Orders', new AbortController().signal, noCheck)).rejects.toMatchObject({
    lack: { kind: 'slot', name: 'token' },
  });
});
