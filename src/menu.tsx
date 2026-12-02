import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { readText, writeText } from '@tauri-apps/plugin-clipboard-manager';
import { Check, ClipboardPaste, Copy, Scissors, TextSelect, Undo2 } from 'lucide-react';

export type MenuItem = {
  label: string;
  icon?: ReactNode;
  shortcut?: string;
  danger?: boolean;
  disabled?: boolean;
  checked?: boolean;
  onSelect: () => void;
} | 'separator' | { heading: string };

export interface MenuState { x: number; y: number; items: MenuItem[] }

export function useContextMenu() {
  const [menu, setMenu] = useState<MenuState | null>(null);
  const open = useCallback((x: number, y: number, items: MenuItem[]) => setMenu({ x, y, items }), []);
  const close = useCallback(() => setMenu(null), []);
  return { menu, open, close };
}

/** Rendered as a top-layer popover so it also appears above open sheets (dialogs). */
export function ContextMenu({ menu, onClose }: { menu: MenuState; onClose: () => void }) {
  const ref = useRef<HTMLDivElement>(null);
  const [position, setPosition] = useState({ left: menu.x, top: menu.y });
  const [active, setActive] = useState(-1);
  const actionable = menu.items.map((item, index) => typeof item === 'object' && 'onSelect' in item && !item.disabled ? index : -1)
    .filter(index => index >= 0);

  useLayoutEffect(() => {
    const element = ref.current;
    if (!element) return;
    try { element.showPopover(); } catch { /* already shown */ }
    const { width, height } = element.getBoundingClientRect();
    setPosition({
      left: Math.max(6, Math.min(menu.x, window.innerWidth - width - 6)),
      top: menu.y + height > window.innerHeight - 6 ? Math.max(6, menu.y - height) : menu.y,
    });
    element.focus();
    setActive(-1);
  }, [menu]);

  useEffect(() => {
    const openedAt = performance.now();
    const dismiss = (event: Event) => {
      if (event.type === 'pointerdown' && ref.current?.contains(event.target as Node)) return;
      if (event.type === 'blur' && performance.now() - openedAt < 400) return;
      onClose();
    };
    window.addEventListener('pointerdown', dismiss, true);
    window.addEventListener('blur', dismiss);
    window.addEventListener('resize', dismiss);
    window.addEventListener('wheel', dismiss, { passive: true });
    return () => {
      window.removeEventListener('pointerdown', dismiss, true);
      window.removeEventListener('blur', dismiss);
      window.removeEventListener('resize', dismiss);
      window.removeEventListener('wheel', dismiss);
    };
  }, [onClose]);

  function run(item: MenuItem) {
    if (typeof item !== 'object' || !('onSelect' in item) || item.disabled) return;
    onClose();
    item.onSelect();
  }

  function onKeyDown(event: React.KeyboardEvent) {
    if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); onClose(); return; }
    if (!actionable.length) return;
    const at = actionable.indexOf(active);
    if (event.key === 'ArrowDown') { event.preventDefault(); setActive(actionable[(at + 1) % actionable.length]); }
    if (event.key === 'ArrowUp') { event.preventDefault(); setActive(actionable[(at - 1 + actionable.length) % actionable.length]); }
    if ((event.key === 'Enter' || event.key === ' ') && active >= 0) { event.preventDefault(); run(menu.items[active]); }
  }

  return <div ref={ref} popover="manual" className="context-menu" role="menu" tabIndex={-1}
    style={{ left: position.left, top: position.top }} onKeyDown={onKeyDown}
    onContextMenu={event => event.preventDefault()}>
    {menu.items.map((item, index) => {
      if (item === 'separator') return <div key={index} className="menu-separator" role="separator" />;
      if ('heading' in item) return <div key={index} className="menu-heading">{item.heading}</div>;
      return <button key={index} type="button" role="menuitem" disabled={item.disabled}
        className={'menu-item' + (item.danger ? ' danger' : '') + (index === active ? ' active' : '')}
        onPointerEnter={() => setActive(item.disabled ? -1 : index)} onClick={() => run(item)}>
        <span className="menu-icon">{item.checked ? <Check size={14} /> : item.icon}</span>
        <span className="menu-label">{item.label}</span>
        {item.shortcut && <kbd>{item.shortcut}</kbd>}
      </button>;
    })}
  </div>;
}

type Editable = HTMLInputElement | HTMLTextAreaElement;

export function editableTarget(target: EventTarget | null): Editable | null {
  const element = target instanceof Element ? target.closest('input, textarea') : null;
  if (element instanceof HTMLTextAreaElement) return element;
  if (element instanceof HTMLInputElement && ['text', 'search', 'url', 'password', 'email', ''].includes(element.type)) return element;
  return null;
}

/** Cut / Copy / Paste menu for text fields, using the app clipboard so it works inside the desktop webview. */
export function textMenu(field: Editable, onError: (message: string) => void): MenuItem[] {
  const start = field.selectionStart ?? 0;
  const end = field.selectionEnd ?? 0;
  const selected = field.value.slice(start, end);
  const secret = field instanceof HTMLInputElement && field.type === 'password';
  const editable = !field.readOnly && !field.disabled;
  const refocus = () => { field.focus(); field.setSelectionRange(start, end); };
  return [
    { label: 'Undo', icon: <Undo2 size={14} />, shortcut: 'Ctrl+Z', disabled: !editable,
      onSelect: () => { field.focus(); document.execCommand('undo'); } },
    'separator',
    { label: 'Cut', icon: <Scissors size={14} />, shortcut: 'Ctrl+X', disabled: !selected || secret || !editable,
      onSelect: () => void writeText(selected).then(() => { refocus(); document.execCommand('delete'); }).catch(error => onError(String(error))) },
    { label: 'Copy', icon: <Copy size={14} />, shortcut: 'Ctrl+C', disabled: !selected || secret,
      onSelect: () => void writeText(selected).catch(error => onError(String(error))) },
    { label: 'Paste', icon: <ClipboardPaste size={14} />, shortcut: 'Ctrl+V', disabled: !editable,
      onSelect: () => void readText().then(text => { refocus(); document.execCommand('insertText', false, text); })
        .catch(() => onError('The clipboard has no text to paste.')) },
    'separator',
    { label: 'Select all', icon: <TextSelect size={14} />, shortcut: 'Ctrl+A', disabled: !field.value,
      onSelect: () => { field.focus(); field.select(); } },
  ];
}
