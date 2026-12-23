import { describe, expect, it } from 'vitest';
import { authErrorMessage } from './authErrors';

describe('authErrorMessage', () => {
  it('maps known Firebase codes to user-facing text', () => {
    expect(authErrorMessage({ code: 'auth/invalid-credential' })).toBe('Incorrect email or password.');
    expect(authErrorMessage({ code: 'auth/email-already-in-use' })).toMatch(/already exists/);
    expect(authErrorMessage({ code: 'auth/too-many-requests' })).toMatch(/Too many attempts/);
  });

  it('falls back to a generic message for unknown errors', () => {
    expect(authErrorMessage({ code: 'auth/something-new' })).toBe('Something went wrong. Please try again.');
    expect(authErrorMessage(new Error('boom'))).toBe('Something went wrong. Please try again.');
  });
});
