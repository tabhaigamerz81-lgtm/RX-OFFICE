import { useEffect, useState } from 'react';
import { liveQuery } from 'dexie';
import { getActiveRecord, listRecords } from '@/lib/db/repository';
import { logError } from '@/lib/logger';
import { currentSession, useSessionStore } from '@/lib/session';
import type { CollectionName, RecordByCollection } from '@/types/records';

/** Live view of one record in the local database. Undefined while absent or deleted. */
export function useLocalRecord<C extends CollectionName>(collection: C, id: string): RecordByCollection[C] | undefined {
  const uid = useSessionStore((state) => state.uid);
  const [value, setValue] = useState<RecordByCollection[C] | undefined>(undefined);

  useEffect(() => {
    setValue(undefined);
    const session = currentSession();
    if (!uid || !session || session.uid !== uid) return;
    const subscription = liveQuery(() => getActiveRecord(session.db, collection, id)).subscribe({
      next: (row) => setValue(row),
      error: (error) => logError(`Could not read ${collection}/${id}`, error),
    });
    return () => subscription.unsubscribe();
  }, [uid, collection, id]);

  return value;
}

/** Live list of non-deleted records, newest first. */
export function useLocalList<C extends CollectionName>(collection: C): RecordByCollection[C][] {
  const uid = useSessionStore((state) => state.uid);
  const [rows, setRows] = useState<RecordByCollection[C][]>([]);

  useEffect(() => {
    const session = currentSession();
    if (!uid || !session || session.uid !== uid) {
      setRows([]);
      return;
    }
    const subscription = liveQuery(() => listRecords(session.db, collection)).subscribe({
      next: (list) => setRows(list),
      error: (error) => logError(`Could not list ${collection}`, error),
    });
    return () => subscription.unsubscribe();
  }, [uid, collection]);

  return rows;
}
