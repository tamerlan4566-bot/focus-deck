import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import '@fontsource-variable/manrope';
import '@fontsource-variable/source-serif-4';
import '@fontsource-variable/jetbrains-mono';
import './styles.css';
import App from './App';
import { LanguageProvider } from './state/language';

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <LanguageProvider><App /></LanguageProvider>
  </StrictMode>,
);

// PWA service worker: web only, production build only.
if (import.meta.env.PROD && !window.focusDeck && 'serviceWorker' in navigator && window.location.protocol.startsWith('http')) {
  window.addEventListener('load', () => {
    const swUrl = new URL('./sw.js', window.location.href).toString();
    navigator.serviceWorker.register(swUrl, { scope: './' }).catch((err) => {
      console.warn('Focus Deck: service worker не зарегистрирован', err);
    });
  });
}
