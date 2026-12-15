/** About: the license line, and the links to the license, the source code and the notices */
import '@testing-library/jest-dom';
import '@i18n';
import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { GeneralSection } from './general-section';

it('says under which license BinEye is, and links the license, the source and the notices', () => {
  render(
    <MemoryRouter>
      <GeneralSection />
    </MemoryRouter>
  );
  expect(
    screen.getByText(
      'BinEye is free software under the GNU AGPL, version 3. What you make with it is yours.'
    )
  ).toBeInTheDocument();
  expect(screen.getByRole('link', { name: 'License' })).toHaveAttribute('href', '/help/license');
  expect(screen.getByRole('link', { name: 'Source code' })).toHaveAttribute(
    'href',
    'https://github.com/LytraX/BinEye'
  );
  expect(screen.getByRole('link', { name: 'Third-party notices' })).toHaveAttribute(
    'href',
    '/help/third-party'
  );
});
