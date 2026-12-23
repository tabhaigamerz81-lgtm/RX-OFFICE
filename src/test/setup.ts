import '@testing-library/jest-dom/vitest';
import 'fake-indexeddb/auto';
import { cleanup } from '@testing-library/react';
import { afterEach } from 'vitest';

// Globals are off, so React Testing Library does not unmount between tests on its own.
afterEach(() => {
  cleanup();
});
