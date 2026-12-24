import { useState } from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { useUncommitted } from '@ui/controls/uncommitted';
import { letSaveKeyThrough } from './save-key';

function Field({ onCommit }: { onCommit: (text: string) => void }) {
  const [text, setText] = useState('');
  useUncommitted(text !== '');
  return (
    <input
      value={text}
      onChange={e => setText(e.target.value)}
      onBlur={() => onCommit(text)}
      onKeyDown={e => e.stopPropagation()}
    />
  );
}

it('goes on to VS Code from a field that keeps its keys, with what is typed there', async () => {
  const stop = letSaveKeyThrough();
  const heard: string[] = [];
  const hear = (e: KeyboardEvent) => void heard.push(e.key);
  window.addEventListener('keydown', hear);
  render(<Field onCommit={text => heard.push(`typed ${text}`)} />);
  const field = screen.getByRole('textbox');
  const save = { key: 's', code: 'KeyS', ctrlKey: true };
  field.focus();
  fireEvent.change(field, { target: { value: 'ab' } });
  fireEvent.keyDown(field, { key: 'Delete', code: 'Delete' });
  fireEvent.keyDown(field, save);
  expect(heard).toEqual(['typed ab', 's']);
  await new Promise(done => setTimeout(done));
  expect(document.activeElement).toBe(field);

  stop();
  fireEvent.keyDown(field, save);
  window.removeEventListener('keydown', hear);
  expect(heard).toEqual(['typed ab', 's']);
});
