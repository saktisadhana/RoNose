import { lazy, StrictMode, Suspense } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App.jsx';
import './material-theme.css';
import '@fontsource-variable/bitcount-single';
import './console.css';
import './rn.css';
import './motion.css';

const CloudApp = lazy(() => import('./CloudApp.jsx'));
const emulator = import.meta.env.DEV && import.meta.env.VITE_FIREBASE_EMULATOR === '1';
const hosted = ['ronose-iot.web.app', 'ronose-iot.firebaseapp.com'].includes(location.hostname);
createRoot(document.getElementById('root')).render(
  <StrictMode>
    {hosted || emulator ? <Suspense fallback={<main className="wrap"><p role="status">Memuat RoNose…</p></main>}>
      <CloudApp emulator={emulator} />
    </Suspense> : <App />}
  </StrictMode>,
);
