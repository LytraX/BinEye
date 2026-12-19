/**
 * @jest-environment node
 */
import { CONTAINER, installHost } from '../test-host';
import { CopyEmbedded } from './embedded';

const PLACES = {
  'sources/a/1.bin': { container: 'shared:/app/saved' },
  'sources/b/1.bin': { file: 'shared:/app/picked' },
};
const given = () => ({
  files: { '/app/saved': CONTAINER, '/app/picked': new Uint8Array(4) },
  containers: true,
  entries: ['sources/a/1.bin'],
});
const ref = (entry: string) => ({ entry }) as Parameters<CopyEmbedded['value']>[0];

describe('the entries of an open document', () => {
  it('are read from the container and the file the window has them in', () => {
    const log = installHost(given());
    const copy = new CopyEmbedded(PLACES, '', 'd');
    expect(copy.value(ref('sources/a/1.bin'))).not.toBeNull();
    expect(copy.value(ref('sources/b/1.bin'))).toEqual({ file: '/app/picked' });
    expect(copy.value(ref('sources/c/1.bin'))).toBeNull();
    copy.close();
    expect([...log.held]).toEqual([]);
  });
});
