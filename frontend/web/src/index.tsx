import React from 'react';
import ReactDOM from 'react-dom/client';
import App from './App';

// Retire the previous offline worker and its cached app shell.
if ('serviceWorker' in navigator) {
  void navigator.serviceWorker.getRegistrations().then((registrations) =>
    Promise.all(registrations
      .filter((registration) => registration.scope === `${window.location.origin}/`)
      .map((registration) => registration.unregister()))
  ).catch(() => { /* The site remains usable without service worker access. */ });
}
if ('caches' in window) {
  void window.caches.delete('parkpal-v1').catch(() => { /* Storage may be unavailable. */ });
}

const root = ReactDOM.createRoot(
  document.getElementById('root') as HTMLElement
);

root.render(
  <React.StrictMode>
    <App />
  </React.StrictMode>
);
