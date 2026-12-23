import { useEffect, useState, type FormEvent } from 'react';
import { Link, useSearchParams } from 'react-router';
import { Alert, Button, Field } from '@/components/ui';
import { fieldErrorsFrom } from '@/lib/forms';
import { logError } from '@/lib/logger';
import { ResetPasswordSchema } from '@/types/schemas';
import { authErrorMessage } from './authErrors';
import { AuthLayout } from './AuthLayout';
import { completePasswordReset, inspectResetCode } from './authService';

type Phase = 'checking' | 'ready' | 'invalid' | 'done';

export function ResetPasswordPage() {
  const [params] = useSearchParams();
  const oobCode = params.get('oobCode') ?? '';
  const [phase, setPhase] = useState<Phase>(oobCode ? 'checking' : 'invalid');
  const [invalidMessage, setInvalidMessage] = useState('This reset link is missing its code. Request a new one.');
  const [email, setEmail] = useState('');
  const [values, setValues] = useState({ password: '', confirmPassword: '' });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    if (!oobCode) return;
    let cancelled = false;
    inspectResetCode(oobCode)
      .then((address) => {
        if (cancelled) return;
        setEmail(address);
        setPhase('ready');
      })
      .catch((error: unknown) => {
        if (cancelled) return;
        logError('Reset code was rejected', error);
        setInvalidMessage(authErrorMessage(error));
        setPhase('invalid');
      });
    return () => {
      cancelled = true;
    };
  }, [oobCode]);

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setFormError(null);
    const parsed = ResetPasswordSchema.safeParse(values);
    if (!parsed.success) {
      setErrors(fieldErrorsFrom(parsed.error));
      return;
    }
    setErrors({});
    setSubmitting(true);
    try {
      await completePasswordReset(oobCode, parsed.data.password);
      setPhase('done');
    } catch (error) {
      logError('Password reset failed', error);
      setFormError(authErrorMessage(error));
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <AuthLayout title="Choose a new password" subtitle={phase === 'ready' ? `For ${email}` : undefined}>
      {phase === 'checking' ? <p className="text-sm text-muted" role="status">Checking your reset link…</p> : null}

      {phase === 'invalid' ? (
        <div className="flex flex-col gap-4">
          <Alert>{invalidMessage}</Alert>
          <Link to="/forgot-password" className="text-center text-sm font-medium text-accent underline underline-offset-2">
            Request a new reset link
          </Link>
        </div>
      ) : null}

      {phase === 'ready' ? (
        <form noValidate onSubmit={onSubmit} className="flex flex-col gap-4" aria-label="Set new password">
          {formError ? <Alert>{formError}</Alert> : null}
          <Field
            label="New password"
            name="password"
            type="password"
            autoComplete="new-password"
            hint="At least 8 characters, with a letter and a number."
            value={values.password}
            error={errors.password}
            onChange={(event) => setValues({ ...values, password: event.target.value })}
          />
          <Field
            label="Confirm new password"
            name="confirmPassword"
            type="password"
            autoComplete="new-password"
            value={values.confirmPassword}
            error={errors.confirmPassword}
            onChange={(event) => setValues({ ...values, confirmPassword: event.target.value })}
          />
          <Button type="submit" disabled={submitting} className="w-full">
            {submitting ? 'Saving…' : 'Save new password'}
          </Button>
        </form>
      ) : null}

      {phase === 'done' ? (
        <div className="flex flex-col gap-4">
          <Alert tone="success">Your password has been reset.</Alert>
          <Link to="/login" className="text-center text-sm font-medium text-accent underline underline-offset-2">
            Sign in with your new password
          </Link>
        </div>
      ) : null}
    </AuthLayout>
  );
}
