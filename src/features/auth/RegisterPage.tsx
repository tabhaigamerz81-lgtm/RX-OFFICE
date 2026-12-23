import { useState, type FormEvent } from 'react';
import { Link } from 'react-router';
import { Alert, Button, Field } from '@/components/ui';
import { fieldErrorsFrom } from '@/lib/forms';
import { logError } from '@/lib/logger';
import { RegisterSchema } from '@/types/schemas';
import { authErrorMessage } from './authErrors';
import { AuthLayout } from './AuthLayout';
import { registerAccount } from './authService';
import { useAuthStore } from './authStore';

export function RegisterPage() {
  const [values, setValues] = useState({ name: '', email: '', password: '', confirmPassword: '' });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const update = (field: keyof typeof values) => (event: { target: { value: string } }) =>
    setValues((current) => ({ ...current, [field]: event.target.value }));

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setFormError(null);
    const parsed = RegisterSchema.safeParse(values);
    if (!parsed.success) {
      setErrors(fieldErrorsFrom(parsed.error));
      return;
    }
    setErrors({});
    setSubmitting(true);
    try {
      await registerAccount({ name: parsed.data.name, email: parsed.data.email, password: parsed.data.password });
      // The auth state listener fired before the display name was set, so refresh the stored user.
      useAuthStore.getState().refreshUser();
    } catch (error) {
      logError('Account creation failed', error);
      setFormError(authErrorMessage(error));
      setSubmitting(false);
    }
  }

  return (
    <AuthLayout
      title="Create your account"
      subtitle="One account works on the web and on Android."
      footer={
        <>
          Already have an account?{' '}
          <Link to="/login" className="font-medium text-accent underline underline-offset-2">
            Sign in
          </Link>
        </>
      }
    >
      <form noValidate onSubmit={onSubmit} className="flex flex-col gap-4" aria-label="Create account">
        {formError ? <Alert>{formError}</Alert> : null}
        <Field label="Full name" name="name" autoComplete="name" value={values.name} error={errors.name} onChange={update('name')} />
        <Field
          label="Email"
          name="email"
          type="email"
          autoComplete="email"
          inputMode="email"
          value={values.email}
          error={errors.email}
          onChange={update('email')}
        />
        <Field
          label="Password"
          name="password"
          type="password"
          autoComplete="new-password"
          hint="At least 8 characters, with a letter and a number."
          value={values.password}
          error={errors.password}
          onChange={update('password')}
        />
        <Field
          label="Confirm password"
          name="confirmPassword"
          type="password"
          autoComplete="new-password"
          value={values.confirmPassword}
          error={errors.confirmPassword}
          onChange={update('confirmPassword')}
        />
        <Button type="submit" disabled={submitting} className="w-full">
          {submitting ? 'Creating account…' : 'Create account'}
        </Button>
      </form>
    </AuthLayout>
  );
}
