/** Fields that are open while another changes their value: what they write, and what they hold back */
import '@i18n';
import { act, fireEvent, render } from '@testing-library/react';
import { AmountStepper } from './amount-stepper/amount-stepper';
import { CompactNumberInput } from './compact-number/compact-number-input';
import { InlineField } from './inline-field/inline-field';
import { NumberField } from './number-field/number-field';
import { TextField } from './text-field/text-field';
import { holdsUncommitted } from './uncommitted';

interface Field {
  /** The field with a value, and what it writes told */
  draw: (value: number, wrote: (value: unknown) => void) => React.ReactElement;
  /** Its editor, opened with a click or the focus */
  begin: (root: HTMLElement) => HTMLInputElement | HTMLTextAreaElement;
  /** Commits a text when typing pauses */
  pauses?: true;
}

/** What the history does: a pause in the typing confirms it */
let pause: (() => void) | null = null;
const onTyping = (_field: HTMLElement, confirm: () => void) => void (pause = confirm);
const editor = (root: HTMLElement) =>
  root.querySelector('textarea, input') as HTMLInputElement | HTMLTextAreaElement;

const opened = (root: HTMLElement) => {
  fireEvent.click(root.querySelector('[role="button"]') as Element);
  return editor(root);
};
const focused = (root: HTMLElement) => {
  act(() => editor(root).focus());
  return editor(root);
};

const FIELDS: Record<string, Field> = {
  TextField: {
    draw: (value, wrote) => (
      <TextField
        value={String(value)}
        label="f"
        check={text => (text === 'no' ? 'refused' : null)}
        onTyping={onTyping}
        onChange={wrote}
      />
    ),
    begin: opened,
    pauses: true,
  },
  NumberField: {
    draw: (value, wrote) => (
      <NumberField value={value} min={0} max={99} label="f" onChange={wrote} />
    ),
    begin: opened,
  },
  InlineField: {
    draw: (value, wrote) => (
      <InlineField
        value={String(value)}
        label="f"
        check={text => (text === 'no' ? 'refused' : null)}
        onTyping={onTyping}
        onChange={wrote}
      />
    ),
    begin: focused,
    pauses: true,
  },
  AmountStepper: {
    draw: (value, wrote) => (
      <AmountStepper
        control={{ max: 99, disabled: false, shown: value, clampedFrom: null }}
        typeable
        label="f"
        onAmount={wrote}
      />
    ),
    begin: focused,
  },
  CompactNumberInput: {
    draw: (value, wrote) => (
      <CompactNumberInput
        type="integer"
        intValue={BigInt(value)}
        base={10}
        onTyping={onTyping}
        onChange={wrote}
      />
    ),
    begin: root => {
      fireEvent.click(root.firstElementChild?.firstElementChild as Element);
      return editor(root);
    },
    pauses: true,
  },
};

beforeAll(() => {
  window.matchMedia ??= (() => ({
    matches: false,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
  })) as never;
});

describe.each(Object.entries(FIELDS))('%s', (_name, { draw, begin, pauses }) => {
  const wrote = jest.fn();
  beforeEach(() => {
    wrote.mockClear();
    pause = null;
  });

  it('writes nothing over a change where its user typed nothing', () => {
    const view = render(draw(5, wrote));
    const field = begin(view.container);
    expect(holdsUncommitted()).toBe(false);
    view.rerender(draw(7, wrote));
    fireEvent.blur(field);
    expect(wrote).not.toHaveBeenCalled();
    view.unmount();
  });

  it('holds back an agent from the first key until its text is written', () => {
    const view = render(draw(5, wrote));
    const field = begin(view.container);
    fireEvent.change(field, { target: { value: '6' } });
    expect(holdsUncommitted()).toBe(true);
    fireEvent.blur(field);
    expect(wrote).toHaveBeenCalledTimes(1);
    expect(holdsUncommitted()).toBe(false);
    view.unmount();
  });

  if (pauses)
    it('writes nothing again after a pause wrote it', () => {
      const view = render(draw(5, wrote));
      const field = begin(view.container);
      act(() => field.focus());
      fireEvent.change(field, { target: { value: '6' } });
      act(() => pause?.());
      expect(wrote).toHaveBeenCalledTimes(1);
      view.rerender(draw(6, wrote));
      expect(holdsUncommitted()).toBe(false);
      view.rerender(draw(7, wrote));
      fireEvent.blur(field);
      expect(wrote).toHaveBeenCalledTimes(1);
      view.unmount();
    });
});

it('a refused text holds an agent back while it is typed, not after', () => {
  const view = render(FIELDS.TextField.draw(5, () => undefined));
  const field = FIELDS.TextField.begin(view.container);
  fireEvent.change(field, { target: { value: 'no' } });
  act(() => pause?.());
  expect(holdsUncommitted()).toBe(true);
  fireEvent.blur(field);
  expect(holdsUncommitted()).toBe(false);
  expect(view.container.textContent).toContain('no');
  view.unmount();
});
