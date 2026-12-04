import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { registerSW } from 'virtual:pwa-register';
import { App } from './ui/App';
import { DialogHost } from './ui/DialogHost';
import { ToastHost } from './ui/ToastHost';
import { Version } from './ui/Version';
import './ui/styles.css';

registerSW({ immediate: true });

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
    <DialogHost />
    <ToastHost />
    <Version />
  </StrictMode>,
);
