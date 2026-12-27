import '@i18n';
import { waitFor } from '@testing-library/react';
import { createManifest, serializeManifest } from '@shared/format/bitsmixer';
import type { BmRequest } from '@shared/tools/bitsmixer/vscode/protocol';
import { applyHistory, historyStepIds } from '@/bitsmixer/stores/history';
import { useDocStore } from '@/bitsmixer/stores/doc-store';
import { useSheetStore } from '@/bitsmixer/stores/sheet-store';
import { Documents } from './document';
import * as host from './vscode-host';
import { runtime } from '@/bitsmixer/engine/runtime';

jest.mock('@utils/system', () => ({
  ...jest.requireActual<object>('@utils/system'),
  isVSCode: true,
}));
jest.mock('@/bitsmixer/engine/runtime', () => ({ runtime: { ensureClient: jest.fn() } }));
jest.mock('./links', () => ({
  focusCheck: jest.fn(),
  installFocusChecks: jest.fn(),
  parentDir: jest.fn(() => '/sheets'),
  resolveAll: jest.fn(),
  setTrusted: jest.fn(),
}));
jest.mock('./vscode-host', () => ({
  connect: jest.fn(),
  request: jest.fn(),
  onAsk: jest.fn(),
  onEvent: jest.fn(),
  serve: jest.fn(),
  copyIn: jest.fn(),
}));
jest.mock('./web-storage', () => ({
  editorHandle: jest.fn(),
  sweepEditors: () => Promise.resolve(),
}));

it('keeps the restored node’s binding and uses the saved sheet for Undo', async () => {
  const file = createManifest('sheet');
  const backup = {
    ...createManifest(file.id),
    vscodeBase: { size: 15, mtime: '2026-01-01T00:00:00Z' },
  };
  backup.sheets[0].nodes.push({
    id: 'output',
    type: 'monitor',
    monitorType: 'save',
    kindVersion: 1,
    x: 0,
    y: 0,
  });
  jest.mocked(host.connect).mockResolvedValue({
    name: 'sheet.bitsmixer.bineye',
    path: '/sheets/sheet.bitsmixer.bineye',
    untitled: false,
    trusted: true,
    platform: 'posix',
    file: backup.vscodeBase,
    backup: { gen: 'abc', size: 42 },
  });
  jest.spyOn(runtime, 'ensureClient').mockResolvedValue({
    openFile: jest.fn().mockResolvedValue({ file: 'container' }),
    docOpen: jest.fn((_doc, _file, writable) =>
      Promise.resolve({
        manifest: serializeManifest(writable ? backup : file),
        entries: [],
        fileSize: 42,
      })
    ),
  } as unknown as Awaited<ReturnType<typeof runtime.ensureClient>>);
  const binding = new Set(['output']);
  const pruned: string[][] = [];
  jest.mocked(host.request).mockImplementation((request: BmRequest) => {
    if (request.op === 'saveNodePrune') {
      pruned.push(request.nodes);
      for (const id of binding) if (!request.nodes.includes(id)) binding.delete(id);
    }
    return Promise.resolve(
      request.op === 'open'
        ? {
            token: request.what,
            ...(request.what === 'document' ? backup.vscodeBase : { size: 42 }),
          }
        : {}
    );
  });
  const docs = new Documents();
  try {
    docs.start();
    await waitFor(() => expect(historyStepIds().undo).toHaveLength(1));
    expect(useSheetStore.getState().nodes.map(n => n.id)).toEqual(['output']);
    expect(pruned).toEqual([['output']]);
    expect(binding.has('output')).toBe(true);
    expect(applyHistory('undo')).toBe(true);
    expect(useSheetStore.getState().nodes).toEqual([]);
    expect(binding.has('output')).toBe(true);
  } finally {
    docs.retire();
  }
});

it('starts an untitled sheet as the example it was opened with, as a changed one', async () => {
  const example = createManifest('example');
  example.sheets[0].nodes.push({
    id: 'output',
    type: 'monitor',
    monitorType: 'save',
    kindVersion: 1,
    x: 0,
    y: 0,
  });
  jest.mocked(host.connect).mockResolvedValue({
    name: 'Untitled-1.bitsmixer.bineye',
    path: '/sheets/Untitled-1.bitsmixer.bineye',
    untitled: true,
    trusted: true,
    platform: 'posix',
    file: null,
    backup: null,
    start: serializeManifest(example),
  });
  jest.spyOn(runtime, 'ensureClient').mockResolvedValue({} as never);
  const asked: string[] = [];
  jest.mocked(host.request).mockImplementation((request: BmRequest) => {
    asked.push(request.op);
    return Promise.resolve({});
  });
  const docs = new Documents();
  try {
    docs.start();
    await waitFor(() => expect(asked).toContain('unsaved'));
    expect(useSheetStore.getState().nodes.map(n => n.id)).toEqual(['output']);
    expect(useDocStore.getState().dirty).toBe(true);
    expect(useDocStore.getState().name).toBe('Untitled-1.bitsmixer.bineye');
    expect(historyStepIds().undo).toHaveLength(0);
  } finally {
    docs.retire();
  }
});
