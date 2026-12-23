import { upsertRecord } from '@/lib/db/repository';
import { requireSession } from '@/lib/session';
import {
  DEFAULT_PREFERENCES,
  PREFERENCES_ID,
  PROFILE_ID,
  type SettingsRecord,
} from '@/types/records';

/** Saves theme and accent colour to the synced settings/preferences document. */
export function savePreferences(patch: Partial<Pick<SettingsRecord, 'theme' | 'accentColor'>>) {
  const { db } = requireSession();
  return upsertRecord(db, 'settings', PREFERENCES_ID, patch, DEFAULT_PREFERENCES);
}

/** Saves the display name to the synced user_profiles/profile document. */
export function saveDisplayName(displayName: string) {
  const { db } = requireSession();
  return upsertRecord(db, 'user_profiles', PROFILE_ID, { displayName }, { displayName: '' });
}
