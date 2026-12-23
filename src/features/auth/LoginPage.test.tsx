import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { loginAccount } from '@/features/auth/authService';
import { LoginPage } from './LoginPage';

vi.mock('@/features/auth/authService', () => ({
  loginAccount: vi.fn(),
  logoutAccount: vi.fn(),
  registerAccount: vi.fn(),
  requestPasswordReset: vi.fn(),
  inspectResetCode: vi.fn(),
  completePasswordReset: vi.fn(),
  updateAuthDisplayName: vi.fn(),
  ensureAccountDoc: vi.fn(),
  toSessionUser: vi.fn(),
}));

const renderPage = () =>
  render(
    <MemoryRouter>
      <LoginPage />
    </MemoryRouter>,
  );

describe('LoginPage', () => {
  beforeEach(() => {
    vi.mocked(loginAccount).mockReset();
  });

  it('shows a field error and does not submit an invalid email', async () => {
    const user = userEvent.setup();
    renderPage();
    await user.type(screen.getByLabelText('Email'), 'not-an-email');
    await user.type(screen.getByLabelText('Password'), 'secret-pass-1');
    await user.click(screen.getByRole('button', { name: 'Sign in' }));

    expect(await screen.findByText('Enter a valid email address')).toBeInTheDocument();
    expect(loginAccount).not.toHaveBeenCalled();
  });

  it('submits a trimmed, lower-cased email with the password', async () => {
    const user = userEvent.setup();
    vi.mocked(loginAccount).mockResolvedValue(undefined);
    renderPage();
    await user.type(screen.getByLabelText('Email'), '  Ada@Example.com ');
    await user.type(screen.getByLabelText('Password'), 'secret-pass-1');
    await user.click(screen.getByRole('button', { name: 'Sign in' }));

    expect(loginAccount).toHaveBeenCalledWith('ada@example.com', 'secret-pass-1');
  });

  it('shows a friendly alert when the credentials are wrong', async () => {
    const user = userEvent.setup();
    vi.mocked(loginAccount).mockRejectedValue(Object.assign(new Error('denied'), { code: 'auth/invalid-credential' }));
    renderPage();
    await user.type(screen.getByLabelText('Email'), 'ada@example.com');
    await user.type(screen.getByLabelText('Password'), 'wrong-pass-1');
    await user.click(screen.getByRole('button', { name: 'Sign in' }));

    expect(await screen.findByRole('alert')).toHaveTextContent('Incorrect email or password.');
  });
});
