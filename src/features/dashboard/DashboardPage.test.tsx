import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { describe, expect, it } from 'vitest';
import { DashboardPage } from './DashboardPage';
import { ModulePlaceholderPage } from './ModulePlaceholderPage';

describe('DashboardPage', () => {
  it('links to all ten modules, with only Settings marked available', () => {
    render(
      <MemoryRouter>
        <DashboardPage />
      </MemoryRouter>,
    );
    const links = screen.getAllByRole('link');
    expect(links).toHaveLength(10);
    expect(screen.getByRole('link', { name: /Settings/ })).toHaveAttribute('href', '/settings');
    expect(screen.getByRole('link', { name: /My Notes/ })).toHaveAttribute('href', '/notes');
    expect(screen.getAllByText('Planned – Phase 2')).toHaveLength(9);
  });
});

describe('ModulePlaceholderPage', () => {
  it('shows the Planned badge and a disabled control, with no sample content', () => {
    render(
      <MemoryRouter>
        <ModulePlaceholderPage moduleId="notes" />
      </MemoryRouter>,
    );
    expect(screen.getByRole('heading', { name: 'My Notes' })).toBeInTheDocument();
    expect(screen.getByText('Planned – Phase 2')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'New item' })).toBeDisabled();
  });
});
