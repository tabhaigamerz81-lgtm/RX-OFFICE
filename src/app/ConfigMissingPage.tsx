/** Shown instead of the app when the VITE_FIREBASE_* values are missing from the build. */
export function ConfigMissingPage({ missing }: { missing: string[] }) {
  return (
    <main id="main" className="mx-auto flex min-h-dvh max-w-xl flex-col justify-center gap-4 bg-canvas p-6">
      <h1 className="text-2xl font-semibold">Firebase is not configured</h1>
      <p className="text-sm text-muted">
        This build is missing: <span className="font-mono">{missing.join(', ')}</span>.
      </p>
      <p className="text-sm">
        For a live project, copy <span className="font-mono">.env.example</span> to{' '}
        <span className="font-mono">.env.local</span> and fill in the values from the Firebase console. To run against the
        local emulators, use <span className="font-mono">npm run dev:emulator</span>.
      </p>
    </main>
  );
}
