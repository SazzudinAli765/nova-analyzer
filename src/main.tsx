import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App';
import './styles.css';

// Enable cross-origin isolation (multi-threaded Stockfish) on static hosting.
// First visit registers the worker and reloads once; after that the page is
// isolated and the engine can use every CPU core.
if (!window.crossOriginIsolated && 'serviceWorker' in navigator) {
  navigator.serviceWorker
    .register(`${import.meta.env.BASE_URL}coi-serviceworker.js`)
    .then((reg) => {
      if (reg.active && !navigator.serviceWorker.controller) window.location.reload();
      reg.addEventListener('updatefound', () => {
        const sw = reg.installing;
        sw?.addEventListener('statechange', () => {
          if (sw.state === 'activated' && !window.crossOriginIsolated) window.location.reload();
        });
      });
    })
    .catch(() => undefined);
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
