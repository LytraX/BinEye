import { useSheetStore } from '@/bitsmixer/stores/sheet-store';
import { TEXT_AUTO } from '@shared/tools/bitsmixer/projection/sheet';
import { autoEncodingId, autoFrom } from './use-auto-encoding';

describe("a Text view's Auto", () => {
  it("takes the detector's encoding", () => {
    expect(autoFrom(true, 'windows-1253')).toEqual({ state: 'detected', id: 'windows-1253' });
    expect(autoFrom(true, 'shift_jis')).toEqual({ state: 'detected', id: 'shift_jis' });
    expect(autoEncodingId(autoFrom(true, 'utf-16le'))).toBe('utf-16le');
  });

  it('falls back to UTF-8 when the detector named no encoding (a binary)', () => {
    // The detector's Encoding is utf-8 then, and Found false: never another guess
    const a = autoFrom(false, 'utf-8');
    expect(a).toEqual({ state: 'nothing' });
    expect(autoEncodingId(a)).toBe('utf-8');
  });

  it("falls back to UTF-8, by name, for an encoding this view can't decode", () => {
    const a = autoFrom(true, 'x-newer-page');
    expect(a).toEqual({ state: 'unreadable', id: 'x-newer-page' });
    expect(autoEncodingId(a)).toBe('utf-8');
  });

  it('is where a new view starts; choosing an encoding sets it, choosing Auto again detects', () => {
    useSheetStore.getState().reset();
    const id = useSheetStore.getState().addNode({ kind: 'monitor.text' }, { x: 0, y: 0 });
    const view = () => useSheetStore.getState().nodes.find(n => n.id === id);
    expect(view()).toMatchObject({ kind: 'monitor.text', encoding: TEXT_AUTO });
    useSheetStore.getState().setMonitorEncoding(id, 'windows-1253');
    expect(view()).toMatchObject({ encoding: 'windows-1253' });
    useSheetStore.getState().setMonitorEncoding(id, TEXT_AUTO);
    expect(view()).toMatchObject({ encoding: 'auto' });
  });
});
