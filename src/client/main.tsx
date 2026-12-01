import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { createVibikClient } from './api.js';
import { VibikApp } from './VibikApp.js';
import './styles.css';

const rootEl = document.getElementById('root');
if (rootEl) {
  try {
    createRoot(rootEl).render(
      <StrictMode>
        <VibikApp client={createVibikClient()} />
      </StrictMode>,
    );
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    rootEl.textContent = `Vibik failed to start: ${message}`;
  }
}
