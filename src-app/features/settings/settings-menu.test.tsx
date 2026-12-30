import '@testing-library/jest-dom';
import { act, render, screen } from '@testing-library/react';
import { MemoryRouter, useLocation } from 'react-router';
import { SettingsMenu } from './settings-menu';

function Shown() {
  const { pathname, state } = useLocation();
  return <p>{`${pathname} ${JSON.stringify(state)}`}</p>;
}
const press = () =>
  act(() => void window.dispatchEvent(new CustomEvent('bineye-menu', { detail: 'settings' })));

it('opens the settings from the page shown, and nothing over them', () => {
  render(
    <MemoryRouter initialEntries={['/tools/words']}>
      <SettingsMenu />
      <Shown />
    </MemoryRouter>
  );
  press();
  expect(screen.getByText('/settings {"from":"/tools/words"}')).toBeInTheDocument();
  press();
  expect(screen.getByText('/settings {"from":"/tools/words"}')).toBeInTheDocument();
});
