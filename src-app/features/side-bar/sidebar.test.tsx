import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import '@i18n';
import { SideBar } from './sidebar';

jest.mock('@assets/appicon.svg?react', () => () => <svg />, { virtual: true });
jest.mock('@assets/wordsicon.svg?react', () => () => <svg />, { virtual: true });
jest.mock('@assets/bitsmixericon.svg?react', () => () => <svg />, { virtual: true });

describe('the side bar', () => {
  it.each([
    ['Start screen', '/'],
    ['Words', '/tools/words'],
    ['BitsMixer', '/tools/bitsmixer'],
  ])('names its link %s, to a screen reader and on hover', async (name, address) => {
    render(
      <MemoryRouter>
        <SideBar />
      </MemoryRouter>
    );
    const link = screen.getByRole('link', { name });
    expect(link).toHaveAttribute('href', address);
    fireEvent.mouseEnter(link);
    expect(await screen.findByRole('tooltip')).toHaveTextContent(name);
  });
});
