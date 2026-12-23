/** Logs the technical detail behind a user-facing message. Keep user messages separate from this. */
export function logError(message: string, details?: unknown): void {
  console.error(`[rx-office] ${message}`, details ?? '');
}
