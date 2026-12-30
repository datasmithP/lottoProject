import React from 'react';
import ReactDOM from 'react-dom/client';
import App from './App';
import './index.css';

if (import.meta.env.PROD && 'serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    const base = import.meta.env.BASE_URL || '/';
    const swUrl = `${base.endsWith('/') ? base : `${base}/`}sw.js`;
    navigator.serviceWorker.register(swUrl).catch(() => {
      // Service Worker registration is optional (e.g. private browsing / restricted origins)
    });
  });
}

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
