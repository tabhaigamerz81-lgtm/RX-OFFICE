import { useEffect, useState, type FormEvent } from 'react';
import { liveQuery } from 'dexie';
import { Alert, Avatar, Button, Card, Field } from '@/components/ui';
import { logoutAccount, updateAuthDisplayName } from '@/features/auth/authService';
import { useAuthStore } from '@/features/auth/authStore';
import { useLocalRecord } from '@/lib/hooks/useLocalData';
import { fieldErrorsFrom } from '@/lib/forms';
import { logError } from '@/lib/logger';
import { currentSession, useSessionStore } from '@/lib/session';
import { useSyncStatus } from '@/lib/sync/syncStatusStore';
import { PreferencesSchema, ProfileSchema } from '@/types/schemas';
import {
  DEFAULT_PREFERENCES,
  PREFERENCES_ID,
  PROFILE_ID,
  type AnyRecord,
  type ConflictRecord,
  type ThemeMode,
} from '@/types/records';
import { savePreferences, saveDisplayName } from './settingsService';
import { applyTheme } from './useThemeSync';

const ACCENTS = [
  { label: 'Blue', value: '#2563eb' },
  { label: 'Violet', value: '#7c3aed' },
  { label: 'Emerald', value: '#059669' },
  { label: 'Rose', value: '#e11d48' },
  { label: 'Amber', value: '#d97706' },
  { label: 'Slate', value: '#475569' },
];

const THEMES: ThemeMode[] = ['system', 'light', 'dark'];

function formatDate(iso: string | null): string {
  if (!iso) return 'Not yet';
  return new Date(iso).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
}

export function SettingsPage() {
  return (
    <div className="mx-auto max-w-3xl space-y-6">
      <header>
        <h1 className="text-2xl font-semibold">Settings</h1>
        <p className="mt-1 text-sm text-muted">Appearance, profile and sync for your account.</p>
      </header>
      <AppearanceSection />
      <ProfileSection />
      <SyncSection />
      <AccountSection />
    </div>
  );
}

function AppearanceSection() {
  const preferences = useLocalRecord('settings', PREFERENCES_ID);
  const theme = preferences?.theme ?? DEFAULT_PREFERENCES.theme;
  const accent = preferences?.accentColor ?? DEFAULT_PREFERENCES.accentColor;
  const [error, setError] = useState<string | null>(null);
  const [customDraft, setCustomDraft] = useState<string | null>(null);

  async function update(patch: { theme?: ThemeMode; accentColor?: string }) {
    setError(null);
    const parsed = PreferencesSchema.partial().safeParse(patch);
    if (!parsed.success) {
      setError(Object.values(fieldErrorsFrom(parsed.error))[0] ?? 'Invalid choice');
      return;
    }
    // Apply immediately so the change is visible even before the write round-trips.
    applyTheme(patch.theme ?? theme, patch.accentColor ?? accent);
    try {
      await savePreferences(parsed.data);
    } catch (caught) {
      logError('Could not save appearance settings', caught);
      setError('Could not save this change. Try again.');
    }
  }

  return (
    <Card aria-labelledby="appearance-title" className="space-y-5">
      <h2 id="appearance-title" className="text-base font-semibold">
        Appearance
      </h2>

      <fieldset>
        <legend className="text-sm font-medium">Theme</legend>
        <div className="mt-2 flex flex-wrap gap-2">
          {THEMES.map((mode) => (
            <label
              key={mode}
              className="cursor-pointer rounded-lg border border-line px-3 py-2 text-sm capitalize transition-colors duration-200 has-[:checked]:border-accent has-[:checked]:bg-accent/10 has-[:checked]:text-accent has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-accent"
            >
              <input
                type="radio"
                name="theme"
                value={mode}
                checked={theme === mode}
                onChange={() => void update({ theme: mode })}
                className="sr-only"
              />
              {mode}
            </label>
          ))}
        </div>
      </fieldset>

      <fieldset>
        <legend className="text-sm font-medium">Accent colour</legend>
        <div className="mt-2 flex flex-wrap items-center gap-2">
          {ACCENTS.map((option) => (
            <button
              key={option.value}
              type="button"
              aria-label={option.label}
              aria-pressed={accent.toLowerCase() === option.value}
              onClick={() => void update({ accentColor: option.value })}
              style={{ backgroundColor: option.value }}
              className="size-8 rounded-full border-2 border-surface shadow ring-1 ring-line transition-transform duration-200 hover:scale-105 aria-pressed:ring-2 aria-pressed:ring-ink motion-reduce:transition-none focus-visible:outline-2 focus-visible:outline-accent"
            />
          ))}
          <label className="ml-2 flex items-center gap-2 text-sm text-muted">
            <span>Custom</span>
            <input
              type="color"
              aria-label="Custom accent colour"
              value={customDraft ?? accent}
              onChange={(event) => setCustomDraft(event.target.value)}
              onBlur={() => {
                if (customDraft && customDraft.toLowerCase() !== accent.toLowerCase()) {
                  void update({ accentColor: customDraft });
                }
                setCustomDraft(null);
              }}
              className="h-8 w-12 cursor-pointer rounded border border-line bg-surface p-0.5"
            />
            <span className="font-mono text-xs">{customDraft ?? accent}</span>
          </label>
        </div>
      </fieldset>

      {error ? <Alert>{error}</Alert> : null}
    </Card>
  );
}

function ProfileSection() {
  const user = useAuthStore((state) => state.user);
  const profile = useLocalRecord('user_profiles', PROFILE_ID);
  const savedName = profile?.displayName || user?.displayName || '';
  const [name, setName] = useState(savedName);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    setName(savedName);
  }, [savedName]);

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    setNotice(null);
    const parsed = ProfileSchema.safeParse({ displayName: name });
    if (!parsed.success) {
      setError(fieldErrorsFrom(parsed.error).displayName ?? 'Check the name and try again.');
      return;
    }
    setSaving(true);
    try {
      // Save locally first so the change works offline; the sign-in name follows when online.
      await saveDisplayName(parsed.data.displayName);
      try {
        await updateAuthDisplayName(parsed.data.displayName);
        useAuthStore.getState().refreshUser();
        setNotice('Profile saved.');
      } catch (caught) {
        logError('Sign-in display name not updated yet', caught);
        setNotice('Saved on this device. The account name will update when you are online.');
      }
    } catch (caught) {
      logError('Profile save failed', caught);
      setError('Could not save your profile. Try again.');
    } finally {
      setSaving(false);
    }
  }

  const displayName = savedName || user?.email || '';

  return (
    <Card aria-labelledby="profile-title" className="space-y-5">
      <h2 id="profile-title" className="text-base font-semibold">
        Profile
      </h2>
      <div className="flex items-center gap-4">
        <Avatar name={displayName || '?'} size="lg" />
        <div className="text-sm">
          <p className="font-medium">{savedName || 'No name set'}</p>
          <p className="text-muted">Member since {user?.createdAt ? formatDate(user.createdAt) : 'unknown'}</p>
        </div>
      </div>
      <form noValidate onSubmit={onSubmit} className="flex flex-col gap-4" aria-label="Profile details">
        <Field
          label="Display name"
          name="displayName"
          autoComplete="name"
          value={name}
          onChange={(event) => setName(event.target.value)}
          error={error ?? undefined}
        />
        <Field label="Email" name="email" value={user?.email ?? ''} readOnly hint="Email is set at sign-up and cannot be changed here." />
        {notice ? <Alert tone="success">{notice}</Alert> : null}
        <div>
          <Button type="submit" disabled={saving}>
            {saving ? 'Saving…' : 'Save profile'}
          </Button>
        </div>
      </form>
    </Card>
  );
}

function summaryOf(record: AnyRecord): string {
  if ('accentColor' in record) return `Theme ${record.theme}, accent ${record.accentColor}`;
  const fields = record as unknown as Record<string, unknown>;
  const label = fields.title ?? fields.name ?? fields.displayName ?? fields.metric ?? fields.body ?? record.id;
  return typeof label === 'string' && label.trim() ? label.slice(0, 80) : record.id;
}

function SyncSection() {
  const uid = useSessionStore((state) => state.uid);
  const online = useSyncStatus((state) => state.online);
  const syncing = useSyncStatus((state) => state.syncing);
  const pendingCount = useSyncStatus((state) => state.pendingCount);
  const lastSyncAt = useSyncStatus((state) => state.lastSyncAt);
  const lastError = useSyncStatus((state) => state.lastError);
  const [conflicts, setConflicts] = useState<ConflictRecord[]>([]);
  const [resolvingId, setResolvingId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    const session = currentSession();
    if (!uid || !session || session.uid !== uid) {
      setConflicts([]);
      return;
    }
    const subscription = liveQuery(() =>
      session.db.conflicts.filter((conflict) => conflict.resolvedAt === null).toArray(),
    ).subscribe({
      next: (rows) => setConflicts(rows),
      error: (caught) => logError('Could not read sync conflicts', caught),
    });
    return () => subscription.unsubscribe();
  }, [uid]);

  async function resolve(conflict: ConflictRecord, resolution: 'keep-server' | 'keep-local') {
    const session = currentSession();
    if (!session) return;
    setResolvingId(conflict.id);
    setError(null);
    setNotice(null);
    try {
      const outcome = await session.engine.resolveConflict(conflict.id, resolution);
      if (outcome === 'newer-edit-kept') {
        setNotice(
          'You made a newer change on this device after this conflict. That change was kept and will sync. It may show as a new conflict.',
        );
      }
    } catch (caught) {
      logError('Could not resolve sync conflict', caught);
      setError('Could not resolve this conflict. Try again.');
    } finally {
      setResolvingId(null);
    }
  }

  return (
    <Card id="sync" aria-labelledby="sync-title" className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 id="sync-title" className="text-base font-semibold">
          Sync
        </h2>
        <Button
          variant="secondary"
          disabled={!online || syncing || !uid}
          onClick={() => void currentSession()?.engine.syncNow()}
        >
          {syncing ? 'Syncing…' : 'Sync now'}
        </Button>
      </div>

      <dl className="grid grid-cols-2 gap-x-6 gap-y-2 text-sm sm:max-w-md">
        <dt className="text-muted">Connection</dt>
        <dd>{online ? 'Online' : 'Offline'}</dd>
        <dt className="text-muted">Waiting to sync</dt>
        <dd>{pendingCount}</dd>
        <dt className="text-muted">Last synced</dt>
        <dd>{formatDate(lastSyncAt)}</dd>
      </dl>

      {lastError ? <Alert tone="info">{lastError}</Alert> : null}

      <div className="space-y-3">
        <h3 className="text-sm font-medium">Conflicts</h3>
        {conflicts.length === 0 ? (
          <p className="text-sm text-muted">No conflicts. Changes from all your devices are in step.</p>
        ) : (
          <ul className="space-y-3">
            {conflicts.map((conflict) => (
              <li key={conflict.id} className="rounded-lg border border-line p-4">
                <p className="text-sm">
                  This {conflict.collection.replace('_', ' ')} item was changed on this device and on another device. The
                  server version is kept until you choose.
                </p>
                <dl className="mt-3 space-y-1 text-sm">
                  <div>
                    <dt className="inline text-muted">Your change: </dt>
                    <dd className="inline">{summaryOf(conflict.localSnapshot)}</dd>
                  </div>
                  <div>
                    <dt className="inline text-muted">Server version: </dt>
                    <dd className="inline">{summaryOf(conflict.serverSnapshot)}</dd>
                  </div>
                </dl>
                <div className="mt-3 flex flex-wrap gap-2">
                  <Button
                    variant="secondary"
                    disabled={resolvingId === conflict.id}
                    onClick={() => void resolve(conflict, 'keep-server')}
                  >
                    Keep server version
                  </Button>
                  <Button disabled={resolvingId === conflict.id} onClick={() => void resolve(conflict, 'keep-local')}>
                    Keep my version
                  </Button>
                </div>
              </li>
            ))}
          </ul>
        )}
        {notice ? <Alert tone="info">{notice}</Alert> : null}
        {error ? <Alert>{error}</Alert> : null}
      </div>
    </Card>
  );
}

function AccountSection() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  return (
    <Card aria-labelledby="account-title" className="space-y-4">
      <h2 id="account-title" className="text-base font-semibold">
        Account
      </h2>
      <p className="text-sm text-muted">
        Signing out keeps any unsynced changes on this device. They sync the next time you sign in to this account.
      </p>
      {error ? <Alert>{error}</Alert> : null}
      <div>
        <Button
          variant="secondary"
          disabled={busy}
          onClick={async () => {
            setBusy(true);
            setError(null);
            try {
              await logoutAccount();
            } catch (caught) {
              logError('Sign-out failed', caught);
              setError('Could not sign out. Check your connection and try again.');
              setBusy(false);
            }
          }}
        >
          {busy ? 'Signing out…' : 'Sign out'}
        </Button>
      </div>
    </Card>
  );
}
