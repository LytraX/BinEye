import { SaveNodeModel, type SaveNodeHost } from './save-node-model';
import { createManifest, parseManifest, serializeManifest } from '@shared/format/bitsmixer';
import { nodeFromDoc } from '@shared/tools/bitsmixer/projection/document-sheet';
import { nodeToDoc } from '@/bitsmixer/features/document/manifest-glue';

it('writes only on a press across a seeded sequence of host and input changes', async () => {
  let bound = false;
  let alternate = true;
  let size = 0;
  const file = { name: 'data.bin' };
  const write = jest.fn(() => Promise.resolve(size));
  const host: SaveNodeHost = {
    status: () =>
      Promise.resolve(
        bound ? { kind: 'ready', file } : alternate ? { kind: 'offer', file } : { kind: 'empty' }
      ),
    choose: () => {
      bound = true;
      return Promise.resolve();
    },
    adopt: () => {
      bound = alternate;
      return Promise.resolve();
    },
    forget: () => {
      bound = alternate = false;
      return Promise.resolve();
    },
    write,
  };
  let seed = 0x6b20;
  let expectedWrites = 0;
  const model = new SaveNodeModel(host);
  await model.refresh();
  expect(model.state.kind).toBe('offer');
  for (let i = 0; i < 80; i++) {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    const noValue = (seed & 16) !== 0;
    switch ((seed >>> 24) % 6) {
      case 0:
        await model.choose();
        break;
      case 1:
        await model.adopt();
        break;
      case 2:
        await model.forget();
        break;
      case 3:
        await model.refresh();
        break;
      case 4:
        size++;
        break;
      case 5:
        if (bound && !noValue) expectedWrites++;
        await model.write(noValue ? 'No value' : null);
        if (bound && !noValue) expect(model.state.written?.size).toBe(size);
        break;
    }
    expect(write).toHaveBeenCalledTimes(expectedWrites);
    expect(model.state.kind).toBe(bound ? 'ready' : alternate ? 'offer' : 'empty');
  }
});

it('reports guarded, running, completed and failed writes', async () => {
  let end: (size: number) => void = () => undefined;
  const write = jest.fn(
    () =>
      new Promise<number>(resolve => {
        end = resolve;
      })
  );
  const choose = jest.fn();
  const model = new SaveNodeModel({
    status: jest
      .fn()
      .mockResolvedValueOnce({ kind: 'restricted' })
      .mockResolvedValue({ kind: 'download' }),
    write,
    choose,
    adopt: jest.fn(),
    forget: jest.fn(),
    failure: () => 'Partial file removed.',
  });
  await model.refresh();
  await model.choose();
  await model.write(null);
  expect(write).not.toHaveBeenCalled();
  expect(choose).not.toHaveBeenCalled();
  await model.refresh();
  expect(model.state.kind).toBe('download');
  await model.write('No value');
  expect(write).not.toHaveBeenCalled();
  const writing = model.write(null);
  expect(model.state.busy).toBe('writing');
  await model.write(null);
  expect(write).toHaveBeenCalledTimes(1);
  end(3);
  await writing;
  expect(model.state.written).toEqual({ size: 3, time: expect.any(Date) });
  write.mockRejectedValueOnce(new Error('disk full'));
  await model.write(null);
  expect(model.state.failure).toBe('Partial file removed.');
  expect(model.state.written).toBeUndefined();
});

it('serializes only the node and its suggested name into the document bytes', () => {
  const manifest = createManifest('doc-save');
  const node = {
    kind: 'monitor.save' as const,
    id: 'save',
    x: 10,
    y: 20,
    title: 'Result',
    path: 'C:/private/never-saved.txt',
    handle: 'private-handle',
    fileId: 'private-file-id',
  };
  manifest.sheets[0].nodes.push(nodeToDoc(node));
  const bytes = new TextEncoder().encode(serializeManifest(manifest));
  const saved = new TextDecoder().decode(bytes);
  expect(saved).toContain('Result');
  expect(saved).not.toMatch(/never-saved|private-handle|private-file-id/);
  const read = parseManifest(saved);
  expect(read.success).toBe(true);
  expect(nodeFromDoc(JSON.parse(saved).sheets[0].nodes[0])).toEqual({
    kind: 'monitor.save',
    id: 'save',
    x: 10,
    y: 20,
    title: 'Result',
  });
});
