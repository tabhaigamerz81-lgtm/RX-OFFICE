import { render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router';
import { afterEach, describe, expect, it } from 'vitest';
import { useAuthStore } from '@/features/auth/authStore';
import { GuestOnly, RequireAuth } from './guards';

const user = { uid: 'user-1', email: 'ada@example.com', displayName: 'Ada', createdAt: '2026-12-23T00:00:00.000Z' };

function renderAt(path: string) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route path="/notes" element={<RequireAuth><p>Private notes</p></RequireAuth>} />
        <Route path="/login" element={<GuestOnly><p>Login form</p></GuestOnly>} />
        <Route path="/register" element={<GuestOnly><p>Register form</p></GuestOnly>} />
        <Route path="/" element={<p>Dashboard home</p>} />
      </Routes>
    </MemoryRouter>,
  );
}

describe('route guards', () => {
  afterEach(() => {
    useAuthStore.setState({ status: 'loading', user: null });
  });

  it('redirects signed-out visitors from protected pages to login', () => {
    useAuthStore.setState({ status: 'unauthenticated', user: null });
    renderAt('/notes');
    expect(screen.getByText('Login form')).toBeInTheDocument();
    expect(screen.queryByText('Private notes')).not.toBeInTheDocument();
  });

  it('shows a loader, never the protected page, while the session is unknown', () => {
    useAuthStore.setState({ status: 'loading', user: null });
    renderAt('/notes');
    expect(screen.getByRole('status')).toHaveTextContent('Checking your session');
    expect(screen.queryByText('Private notes')).not.toBeInTheDocument();
    expect(screen.queryByText('Login form')).not.toBeInTheDocument();
  });

  it('sends signed-in users away from auth pages', () => {
    useAuthStore.setState({ status: 'authenticated', user });
    renderAt('/register');
    expect(screen.getByText('Dashboard home')).toBeInTheDocument();
  });

  it('lets signed-in users through protected pages', () => {
    useAuthStore.setState({ status: 'authenticated', user });
    renderAt('/notes');
    expect(screen.getByText('Private notes')).toBeInTheDocument();
  });
});
