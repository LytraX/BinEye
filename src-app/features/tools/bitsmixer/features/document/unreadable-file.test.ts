/** Opening a file whose manifest can't be read: what is wrong with it is said, not only logged */
import '@i18n';
import { createManifest, MANIFEST_VERSION, serializeManifest } from '@shared/format/bitsmixer';
import type * as DesktopClient from '@shared/tools/bitsmixer/client/desktop';
import { hostStorage } from '@utils/store/host-storage';
import type * as DesktopHost from './desktop-host-test-utils';
import { approve, contentWith, disk, resetDesktopHost } from './desktop-host-test-utils';
import { Documents } from './document';
import { docErrorText } from './document-errors';
import { BM_SESSION_KEY } from './session-record';

jest.mock('@shared/tools/bitsmixer/client/desktop', () => ({
  ...jest.requireActual<typeof DesktopClient>('@shared/tools/bitsmixer/client/desktop'),
  hasDesktopHost: () => true,
  hostMatch: () => Promise.resolve('same'),
}));
jest.mock('@/bitsmixer/engine/runtime', () => ({
  runtime: jest.requireActual<typeof DesktopHost>('./desktop-host-test-utils').runtime,
}));

const FILE = 'C:\\Cases\\A.bitsmixer.bineye';
let doc: Documents;

beforeEach(async () => {
  resetDesktopHost();
  hostStorage.removeItem(BM_SESSION_KEY);
  approve(FILE);
  doc = new Documents();
  doc.start();
  await doc.flush();
});
afterEach(() => doc.retire());

async function saidOf(change: object): Promise<string> {
  const manifest = JSON.parse(serializeManifest(createManifest())) as object;
  disk.files.set(FILE, contentWith(JSON.stringify({ ...manifest, ...change }), new Map()));
  const error: unknown = await doc.openPath(FILE).catch((e: unknown) => e);
  return docErrorText(error);
}

it('names the source that lacks a field', async () => {
  const embedded = { kind: 'data', kindVersion: 1, mode: 'embedded', form: 'hex' };
  // An embedded source has `masking`, null when its bytes aren't masked
  const source = { id: 'src-1', ...embedded, size: 9, entry: 'sources/src-1/1.bin' };
  expect(await saidOf({ sources: [source] })).toBe(
    'This sheet can’t be read: source src-1 is damaged'
  );
});

it('says that a newer BinEye made it', async () => {
  expect(await saidOf({ version: MANIFEST_VERSION + 1 })).toBe(
    `This sheet was made with a newer version of BinEye (format ${MANIFEST_VERSION + 1}): update BinEye to open it`
  );
});
