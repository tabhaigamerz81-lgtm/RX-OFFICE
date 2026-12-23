import { useState, type FormEvent } from 'react';
import { Link } from 'react-router';
import { Alert, Button, Field } from '@/components/ui';
import { fieldErrorsFrom } from '@/lib/forms';
import { logError } from '@/lib/logger';
import { LoginSchema } from '@/types/schemas';
import { authErrorMessage } from './authErrors';
import { AuthLayout } from './AuthLayout';
import { loginAccount } from './authService';

export function LoginPage() {
  const [values, setValues] = useState({ email: '', password: '' });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setFormError(null);
    const parsed = LoginSchema.safeParse(values);
    if (!parsed.success) {
      setErrors(fieldErrorsFrom(parsed.error));
      return;
    }
    setErrors({});
    setSubmitting(true);
    try {
      // On success the auth listener updates the store and GuestOnly redirects to the requested page.
      await loginAccount(parsed.data.email, parsed.data.password);
    } catch (error) {
      logError('Sign-in failed', error);
      setFormError(authErrorMessage(error));
      setSubmitting(false);
    }
  }

  return (
    <AuthLayout
      title="Sign in"
      subtitle="Use the email and password for your RX OFFICE account."
      footer={
        <>
          New here?{' '}
          <Link to="/register" className="font-medium text-accent underline underline-offset-2">
            Create an account
          </Link>
        </>
      }
    >
      <form noValidate onSubmit={onSubmit} className="flex flex-col gap-4" aria-label="Sign in">
        {formError ? <Alert>{formError}</Alert> : null}
        <Field
          label="Email"
          name="email"
          type="email"
          autoComplete="email"
          inputMode="email"
          value={values.email}
          error={errors.email}
          onChange={(event) => setValues({ ...values, email: event.target.value })}
        />
        <Field
          label="Password"
          name="password"
          type="password"
          autoComplete="current-password"
          value={values.password}
          error={errors.password}
          onChange={(event) => setValues({ ...values, password: event.target.value })}
        />
        <div className="flex items-center justify-between gap-3">
          <Link to="/forgot-password" className="text-sm text-accent underline underline-offset-2">
            Forgot password?
          </Link>
        </div>
        <Button type="submit" disabled={submitting} className="w-full">
          {submitting ? 'Signing in…' : 'Sign in'}
        </Button>
      </form>
    </AuthLayout>
  );
}
