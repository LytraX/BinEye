import { isTyping } from '@utils/typing-target';
import { inField, onControl } from './sheet-keys';

/** A document fragment, the element `[data-focus]` in it returned */
function focusIn(html: string): Element {
  document.body.innerHTML = html;
  return document.querySelector('[data-focus]') as Element;
}

describe('whose the sheet’s keys are', () => {
  it('leaves Escape and F2 to a sheet tab and to the picker’s list', () => {
    expect(
      inField(
        focusIn('<div data-bm-sheet-tabs><button role="tab" data-focus>Sheet 1</button></div>')
      )
    ).toBe(true);
    expect(
      inField(focusIn('<div data-picker-list-wrap><div role="option" data-focus>Input</div></div>'))
    ).toBe(true);
  });

  it('gives them to the sheet from a button, a node or a canvas', () => {
    expect(
      inField(focusIn('<div data-node-canvas-node="c1"><button data-focus>Fold</button></div>'))
    ).toBe(false);
    expect(inField(focusIn('<div data-node-canvas-node="c1" data-focus></div>'))).toBe(false);
    expect(inField(focusIn('<div data-focus></div>'))).toBe(false);
  });

  it('keeps them in a field: one typed into, or one left by Escape inside a node', () => {
    expect(inField(focusIn('<input data-focus />'))).toBe(true);
    expect(
      inField(focusIn('<div data-node-canvas-node="i1"><div tabindex="0" data-focus></div></div>'))
    ).toBe(true);
  });

  it('answers the same for an element of another window, whose classes aren’t the page’s', () => {
    document.body.innerHTML = '<iframe></iframe>';
    const other = document.querySelector('iframe')?.contentDocument as Document;
    other.body.innerHTML = '<input /><button role="tab">Tab</button><button>Fold</button><p>x</p>';
    const at = (selector: string) => other.querySelector(selector);
    expect(isTyping(at('input'))).toBe(true);
    expect(inField(at('input'))).toBe(true);
    expect(inField(at('[role="tab"]'))).toBe(true);
    expect(onControl(at('button'))).toBe(true);
    // (jsdom says nothing of contenteditable)
    expect(isTyping(at('p'))).toBeFalsy();
    expect(inField(at('p'))).toBe(false);
  });

  it('leaves Enter to any control', () => {
    expect(onControl(focusIn('<button data-focus>Reset Zoom</button>'))).toBe(true);
    expect(onControl(focusIn('<div data-focus></div>'))).toBe(false);
  });
});
