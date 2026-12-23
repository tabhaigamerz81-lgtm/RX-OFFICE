import type { CollectionName } from '@/types/records';

/** Account-level document: users/{uid} */
export const accountPath = (uid: string): string => `users/${uid}`;

/** User-owned record collection: users/{uid}/{collection} */
export const collectionPath = (uid: string, collection: CollectionName): string =>
  `users/${uid}/${collection}`;
