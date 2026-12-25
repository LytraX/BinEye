/** Frames, held to the same on every tool's own sheet, through its page */
import { act, fireEvent } from '@testing-library/react';
import { useEditPopperStore } from '@ui/edit-popper/edit-popper-store';
import {
  barButton,
  click,
  gripOf,
  menuItem,
  moveMouse,
  nodeElement,
  press,
  pressBar,
  pressKey,
  release,
  rightClick,
  type SheetOfThree,
} from '../canvas/several-nodes-test-utils';
import { drawnFrames, type CanvasFrames } from './canvas-frames';

export interface FramedSheet extends SheetOfThree {
  /** What was done until now is a step of its own */
  settle(): void;
}

const frameOf = (id: string) =>
  document.querySelector<HTMLElement>(`[data-node-canvas-frame="${id}"]`);
const titleOf = (id: string) =>
  frameOf(id)?.querySelector('[data-node-canvas-frame-title]') as HTMLElement;
const edgeOf = (id: string, edge: string) =>
  frameOf(id)?.querySelector(`[data-edge="${edge}"]`) as HTMLElement;
const editor = () => useEditPopperStore.getState();
const typeTitle = (title: string) =>
  act(() => {
    editor().onConfirm?.(title);
    editor().closePopper();
  });

export function framesOnSheet(canvasFrames: CanvasFrames, tool: () => FramedSheet) {
  const sheet = () => ({ ...tool(), frames: canvasFrames.list, actions: canvasFrames.actions });
  const places = () =>
    sheet()
      .nodes()
      .map(({ x, y }) => [x, y]);
  const place = (id: string) => {
    const frame = sheet()
      .frames()
      .find(f => f.id === id);
    return frame && [frame.x, frame.y, frame.width, frame.height];
  };
  const chosen = () => ({ frame: sheet().actions().selectedFrame, nodes: sheet().selected() });
  const drop = () => {
    release();
    sheet().settle();
  };
  /** Around `a` and `b`, by the bar */
  const frameTwo = (title = '') => {
    click(gripOf(sheet().a));
    click(gripOf(sheet().b), { shiftKey: true });
    pressBar('frame');
    sheet().settle();
    typeTitle(title);
    sheet().settle();
  };
  const secondX = () => sheet().nodes()[1].x;

  describe('a frame', () => {
    afterEach(() => act(() => editor().closePopper()));

    it('is made around the selected nodes, selected, with its title open for typing', () => {
      const before = places();
      click(gripOf(sheet().a));
      click(gripOf(sheet().b), { shiftKey: true });
      pressBar('frame');
      expect(place('f1')).toEqual([-24, 48, secondX() + 148, 116]);
      expect(chosen()).toEqual({ frame: 'f1', nodes: [] });
      expect(editor()).toMatchObject({ open: true, value: '' });
      expect(editor().anchorEl === titleOf('f1')).toBe(true);
      sheet().settle();
      typeTitle('Decode');
      expect(titleOf('f1')).toHaveTextContent('Decode');
      expect(places()).toEqual(before);
      // Under the wires, which are under the nodes
      expect(document.querySelector('[data-node-canvas-world]')?.firstElementChild).toBe(
        frameOf('f1')
      );

      sheet().history('undo');
      expect(sheet().frames()[0].title).toBeUndefined();
      sheet().history('undo');
      expect(sheet().frames()).toEqual([]);
      expect(frameOf('f1')).toBeNull();
      sheet().history('redo');
      expect(place('f1')).toBeDefined();
    });

    it('is moved into view with its title, when the title is above what shows', () => {
      const { engine } = canvasFrames.canvas;
      const above = jest
        .spyOn(HTMLElement.prototype, 'getBoundingClientRect')
        .mockImplementation(function (this: HTMLElement) {
          const top = this.matches('[data-node-canvas-frame-title]') ? -40 : 0;
          return { left: 0, right: 0, width: 0, height: 0, top, bottom: top } as DOMRect;
        });
      const { x, y } = engine?.getViewport() ?? {};
      frameTwo();
      expect(engine?.getViewport()).toMatchObject({ x, y: Number(y) + 56 });
      above.mockRestore();
    });

    it('keeps a title over 200 characters in the editor, and one typed for a sheet left', () => {
      frameTwo('Two');
      pressKey('F2');
      expect(editor().takesOnLeave).toBe(true);
      expect(editor().onConfirm?.('x'.repeat(201))).toEqual({
        valid: false,
        error: 'A title has at most 200 characters.',
      });
      const { onConfirm } = editor();
      act(() => void onConfirm?.(` ${'é'.repeat(200)} `));
      expect(sheet().frames()[0].title).toBe('é'.repeat(200));
      // The frame of this id is another sheet's by now
      titleOf('f1').remove();
      act(() => void onConfirm?.('Other'));
      expect(sheet().frames()[0].title).toBe('é'.repeat(200));
    });

    it('goes around one node from its menu, and takes the next colour', () => {
      frameTwo();
      rightClick(gripOf(sheet().c));
      fireEvent.click(menuItem('Frame') as HTMLElement);
      const { x } = sheet().nodes()[2];
      expect(place('f2')).toEqual([x - 24, 48, 148, 116]);
      expect(
        sheet()
          .frames()
          .map(f => f.colour)
      ).toEqual(['c1', 'c2']);
    });

    it('around some of a frame’s nodes leaves that one’s title free, in one step', () => {
      for (const node of [sheet().a, sheet().b, sheet().c])
        click(gripOf(node), { shiftKey: node !== sheet().a });
      pressBar('frame');
      sheet().settle();
      const [x = 0, y = 0, width = 0, height = 0] = place('f1') ?? [];
      frameTwo();
      expect(place('f2')?.slice(0, 2)).toEqual([x, y]);
      const grown = [x - 24, y - 52, width + 24, height + 76];
      expect(place('f1')).toEqual(grown);
      expect(frameOf('f1')?.style.transform).toBe(`translate(${x - 24}px, ${y - 52}px)`);
      sheet().history('undo');
      expect(sheet().frames()).toHaveLength(1);
      expect(place('f1')).toEqual([x, y, width, height]);
      sheet().history('redo');
      expect(place('f1')).toEqual(grown);

      // The same when it is fitted: the outer one is back over it, by its edge
      press(edgeOf('f1', 'nw'));
      moveMouse(24, 52);
      drop();
      rightClick(titleOf('f2'));
      fireEvent.click(menuItem('Fit to its nodes') as HTMLElement);
      expect(place('f1')).toEqual([x - 24, y - 52, width + 24, height + 76]);
    });

    it('dragged by its title takes the nodes in it along, in one step', () => {
      frameTwo('Two');
      const before = [places(), place('f1')] as const;
      const [, was] = before;
      press(titleOf('f1'));
      expect(chosen()).toEqual({ frame: 'f1', nodes: [] });
      moveMouse(2, 2);
      moveMouse(30, 20);
      expect(barButton('frame')).toBeNull();
      expect(frameOf('f1')?.style.transform).toBe('translate(6px, 68px)');
      expect(place('f1')).toEqual(was);
      drop();
      expect(place('f1')).toEqual([6, 68, was?.[2], was?.[3]]);
      const moved = before[0].map(([x, y], i) => (i < 2 ? [x + 30, y + 20] : [x, y]));
      expect(places()).toEqual(moved);
      sheet().history('undo');
      expect([places(), place('f1')]).toEqual(before);
      sheet().history('redo');
      expect(places()).toEqual(moved);
    });

    it('takes a frame wholly in it along, and one in part stays', () => {
      const { width } = { width: secondX() + 148 };
      act(() => void sheet().actions().addFrame({ x: -24, y: 48, width, height: 116 }));
      act(() => void sheet().actions().addFrame({ x: -10, y: 80, width: 130, height: 80 }));
      act(() => void sheet().actions().addFrame({ x: -100, y: 60, width: 130, height: 90 }));
      press(titleOf('f1'));
      moveMouse(50, 0);
      drop();
      expect([place('f1')?.[0], place('f2')?.[0], place('f3')?.[0]]).toEqual([26, 40, -100]);
    });

    it('with Alt moves alone, and what was in it goes back', () => {
      frameTwo();
      const before = places();
      const drawn = nodeElement(sheet().a).style.transform;
      press(titleOf('f1'));
      moveMouse(30, 0);
      expect(nodeElement(sheet().a).style.transform).not.toBe(drawn);
      fireEvent.mouseMove(window, { clientX: 60, clientY: 0, buttons: 1, altKey: true });
      expect(nodeElement(sheet().a).style.transform).toBe(drawn);
      drop();
      expect(place('f1')?.[0]).toBe(36);
      expect(places()).toEqual(before);
    });

    it('Escape in a drag or a resize puts all back, and it is no step', () => {
      frameTwo('Two');
      const before = [places(), sheet().frames()];
      const node = nodeElement(sheet().b).style.transform;
      const drawn = frameOf('f1')?.style.cssText;
      for (const grip of [titleOf('f1'), edgeOf('f1', 'se')]) {
        press(grip);
        moveMouse(40, 40);
        expect(frameOf('f1')?.style.cssText).not.toBe(drawn);
        pressKey('Escape');
        expect(frameOf('f1')?.style.cssText).toBe(drawn);
        expect(nodeElement(sheet().b).style.transform).toBe(node);
        moveMouse(60, 60);
        drop();
        expect([places(), sheet().frames()]).toEqual(before);
        expect(chosen().frame).toBe('f1');
      }
      sheet().history('undo');
      expect(sheet().frames()[0].title).toBeUndefined();
    });

    it('undone while it is held, is gone, and its nodes are drawn where they are', () => {
      const drawn = () =>
        sheet()
          .nodes()
          .map(({ id }) => nodeElement(id).style.transform);
      const before = [places(), drawn()];
      frameTwo();
      press(titleOf('f1'));
      moveMouse(40, 40);
      expect(drawn()).not.toEqual(before[1]);
      sheet().history('undo');
      expect(sheet().frames()).toEqual([]);
      moveMouse(60, 60);
      drop();
      expect([places(), drawn()]).toEqual(before);
      // Nothing came after the undo
      sheet().history('redo');
      expect(sheet().frames()).toHaveLength(1);
      expect([places(), drawn()]).toEqual(before);
    });

    it('is drawn where it is after a drag that ends where it began', () => {
      frameTwo();
      const [, node] = [press(titleOf('f1')), nodeElement(sheet().a)];
      const before = [frameOf('f1')?.style.transform, node.style.transform];
      moveMouse(40, 40);
      moveMouse(0, 0);
      drop();
      expect([frameOf('f1')?.style.transform, node.style.transform]).toEqual(before);
    });

    it('keeps its new colour on the minimap after a drag given up', () => {
      frameTwo();
      press(titleOf('f1'));
      moveMouse(40, 40);
      pressKey('Escape');
      act(() => sheet().actions().changeFrame('f1', 'colourFrame', { colour: 'c6' }));
      const { engine } = canvasFrames.canvas;
      if (!engine) throw new Error('No canvas');
      expect(drawnFrames(engine, canvasFrames)).toEqual(sheet().frames());
    });

    it('is resized by its edges and corners, never under 120 × 80, and moves no node', () => {
      frameTwo();
      const before = places();
      const [x, y, w, h] = place('f1') ?? [];
      const drag = (edge: string, dx: number, dy: number) => {
        press(edgeOf('f1', edge));
        moveMouse(dx, dy);
        drop();
        const now = place('f1');
        sheet().history('undo');
        expect(place('f1')).toEqual([x, y, w, h]);
        return now;
      };
      expect(drag('se', 30, 20)).toEqual([x, y, w + 30, h + 20]);
      expect(drag('nw', -30, -20)).toEqual([x - 30, y - 20, w + 30, h + 20]);
      expect(drag('n', 7, 10)).toEqual([x, y + 10, w, h - 10]);
      expect(drag('w', 5000, 0)).toEqual([x + w - 120, y, 120, h]);
      expect(drag('s', 0, -5000)).toEqual([x, y, w, 80]);
      expect(places()).toEqual(before);
    });

    it('is selected alone: a node or the empty canvas ends it, and Escape does', () => {
      frameTwo();
      click(gripOf(sheet().c));
      expect(chosen()).toEqual({ frame: null, nodes: [sheet().c] });
      click(titleOf('f1'));
      expect(chosen()).toEqual({ frame: 'f1', nodes: [] });
      pressKey('Escape');
      expect(chosen().frame).toBeNull();
      click(titleOf('f1'));
      const canvas = document.querySelector('[data-node-canvas-container]') as HTMLElement;
      click(canvas);
      expect(chosen().frame).toBeNull();
    });

    it('Delete takes the frame away and leaves its nodes; F2 and a double click rename it', () => {
      frameTwo('Two');
      pressKey('F2');
      expect(editor()).toMatchObject({ open: true, value: 'Two' });
      typeTitle('');
      expect(titleOf('f1')).toHaveTextContent('');
      expect(sheet().frames()[0]).not.toHaveProperty('title');
      fireEvent.doubleClick(titleOf('f1'));
      expect(editor().open).toBe(true);
      act(() => editor().closePopper());
      click(titleOf('f1'));
      sheet().settle();
      pressKey('Delete');
      expect(sheet().frames()).toEqual([]);
      expect(sheet().nodes()).toHaveLength(3);
      pressKey('Delete');
      expect(sheet().nodes()).toHaveLength(3);
      sheet().history('undo');
      expect(sheet().frames()).toHaveLength(1);
    });

    it('has a menu: its colour, a fit, its nodes, and the way out', () => {
      frameTwo('Two');
      const fitted = place('f1');
      press(edgeOf('f1', 's'));
      moveMouse(0, 200);
      drop();
      const choose = (item: string) => {
        rightClick(titleOf('f1'));
        fireEvent.click(menuItem(item) as HTMLElement);
      };
      choose('Fit to its nodes');
      expect(place('f1')).toEqual(fitted);
      rightClick(titleOf('f1'));
      for (const name of ['ArrowDown', 'ArrowDown', 'ArrowRight', 'ArrowRight', 'Enter'])
        pressKey(name);
      expect(sheet().frames()[0].colour).toBe('c3');
      rightClick(titleOf('f1'));
      fireEvent.click(document.querySelector('[data-colour="c5"]') as HTMLElement);
      expect(sheet().frames()[0].colour).toBe('c5');
      expect(menuItem('Remove frame')).toBeUndefined();
      choose('Select its nodes');
      expect([...chosen().nodes].sort()).toEqual([sheet().a, sheet().b].sort());
      expect(chosen().frame).toBeNull();
      choose('Remove frame');
      expect(sheet().frames()).toEqual([]);
      expect(sheet().nodes()).toHaveLength(3);
    });

    it('without nodes in it can’t be fitted, and says so', () => {
      act(() => void sheet().actions().addFrame({ x: 0, y: 500, width: 200, height: 100 }));
      rightClick(titleOf('f1'));
      for (const item of ['Fit to its nodes', 'Select its nodes']) {
        expect(menuItem(item)).toHaveAttribute('aria-disabled', 'true');
        expect(menuItem(item)).toHaveTextContent('No nodes in it');
      }
      pressKey('Escape');
    });

    it('smaller lies over larger, and the pointer goes through the inside of all', () => {
      act(() => void sheet().actions().addFrame({ x: 0, y: 300, width: 130, height: 90 }));
      act(() => void sheet().actions().addFrame({ x: 0, y: 280, width: 600, height: 300 }));
      const drawn = [...document.querySelectorAll('[data-node-canvas-frame]')].map(e =>
        e.getAttribute('data-node-canvas-frame')
      );
      expect(drawn).toEqual(['f2', 'f1']);
    });
  });
}
