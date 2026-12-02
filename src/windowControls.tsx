import { useEffect, useState } from 'react';
import { getCurrentWindow } from '@tauri-apps/api/window';
import { Copy, Minus, Square, X } from 'lucide-react';

/**
 * Minimize / maximize / close for the frameless main window. Closing still hides the tracker to the tray,
 * because the Rust side turns the close request into a hide.
 */
export function WindowControls() {
  const [maximized, setMaximized] = useState(false);
  useEffect(() => {
    const window = getCurrentWindow();
    let live = true;
    const sync = () => void window.isMaximized().then(value => { if (live) setMaximized(!!value); }).catch(() => undefined);
    sync();
    const unlisten = window.onResized(sync).catch(() => () => undefined);
    return () => { live = false; void unlisten.then(stop => stop()); };
  }, []);
  const act = (task: (window: ReturnType<typeof getCurrentWindow>) => Promise<void>) => () => void task(getCurrentWindow()).catch(() => undefined);
  return <div className="window-controls" role="group" aria-label="Window">
    <button type="button" aria-label="Minimize" title="Minimize" onClick={act(window => window.minimize())}><Minus size={15} /></button>
    <button type="button" aria-label={maximized ? 'Restore' : 'Maximize'} title={maximized ? 'Restore' : 'Maximize'}
      onClick={act(window => window.toggleMaximize())}>{maximized ? <Copy size={12} /> : <Square size={12} />}</button>
    <button type="button" className="close" aria-label="Close to tray" title="Close (keeps running in the tray)"
      onClick={act(window => window.close())}><X size={16} /></button>
  </div>;
}
