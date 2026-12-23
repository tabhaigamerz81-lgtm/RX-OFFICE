import { useState, type FormEvent } from 'react';
import { Link } from 'react-router';
import { Alert, Button, Field } from '@/components/ui';
import { fieldErrorsFrom } from '@/lib/forms';
import { logError } from '@/lib/logger';
import { ForgotPasswordSchema } from '@/types/schemas';
import { authErrorCode, authErrorMessage } from './authErrors';
import { AuthLayout } from './AuthLayout';
import { requestPasswordReset } from './authService';

// Errors the user can act on. Anything else still gets the same generic confirmation,
// so the form does not reveal whether an address has an account.
const ACTIONABLE = new Set(['auth/invalid-email', 'auth/too-many-requests', 'auth/network-request-failed']);

export function ForgotPasswordPage() {
  const [email, setEmail] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [fieldError, setFieldError] = useState<string | undefined>(undefined);
  const [sent, setSent] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    const parsed = ForgotPasswordSchema.safeParse({ email });
    if (!parsed.success) {
      setFieldError(fieldErrorsFrom(parsed.error).email);
      return;
    }
    setFieldError(undefined);
    setSubmitting(true);
    try {
      await requestPasswordReset(parsed.data.email);
      setSent(true);
    } catch (caught) {
      logError('Password reset email failed', caught);
      if (ACTIONABLE.has(authErrorCode(caught))) {
        setError(authErrorMessage(caught));
      } else {
        setSent(true);
      }
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <AuthLayout
      title="Reset your password"
      subtitle="Enter the email for your account and we will send a reset link."
      footer={
        <Link to="/login" className="font-medium text-accent underline underline-offset-2">
          Back to sign in
        </Link>
      }
    >
      {sent ? (
        <Alert tone="success">
          If an account exists for that email, a reset link is on its way. Check your inbox and spam folder.
        </Alert>
      ) : (
        <form noValidate onSubmit={onSubmit} className="flex flex-col gap-4" aria-label="Request password reset">
          {error ? <Alert>{error}</Alert> : null}
          <Field
            label="Email"
            name="email"
            type="email"
            autoComplete="email"
            inputMode="email"
            value={email}
            error={fieldError}
            onChange={(event) => setEmail(event.target.value)}
          />
          <Button type="submit" disabled={submitting} className="w-full">
            {submitting ? 'Sending…' : 'Send reset link'}
          </Button>
        </form>
      )}
    </AuthLayout>
  );
}
