import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { registerSW } from 'virtual:pwa-register';
import './index.css';
import App from './app/App';
import { ConfigMissingPage } from './app/ConfigMissingPage';
import { ErrorBoundary } from './app/ErrorBoundary';
import { readFirebaseEnv } from './lib/firebase/config';

if (import.meta.env.PROD) {
  registerSW({ immediate: true });
}

const env = readFirebaseEnv();
const container = document.getElementById('root');
if (!container) throw new Error('Missing #root element in index.html');

createRoot(container).render(
  <StrictMode>
    <ErrorBoundary>{env.ok ? <App /> : <ConfigMissingPage missing={env.missing} />}</ErrorBoundary>
  </StrictMode>,
);
