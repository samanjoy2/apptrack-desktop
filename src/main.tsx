import { createRoot } from 'react-dom/client';
import { App } from './App';
import { applyTheme, loadTheme } from './data';
import './styles.css';

function start() {
  applyTheme(loadTheme());
  createRoot(document.getElementById('root')!).render(<App />);
}

// In a plain browser during `npm run dev`, load sample data so the UI can be previewed without Tauri.
if (import.meta.env.DEV && !('__TAURI_INTERNALS__' in window)) void import('./devMock').then(start);
else start();
