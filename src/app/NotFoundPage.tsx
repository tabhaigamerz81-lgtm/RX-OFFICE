import { Link } from 'react-router';

export function NotFoundPage() {
  return (
    <main id="main" className="flex min-h-dvh flex-col items-center justify-center gap-4 bg-canvas px-6 text-center">
      <p className="text-sm font-medium text-accent">404</p>
      <h1 className="text-2xl font-semibold">Page not found</h1>
      <p className="max-w-sm text-sm text-muted">The page you were looking for does not exist or has moved.</p>
      <Link to="/" className="rounded-lg bg-accent px-4 py-2 text-sm font-medium text-accent-fg focus-visible:outline-2 focus-visible:outline-accent">
        Go to dashboard
      </Link>
    </main>
  );
}
