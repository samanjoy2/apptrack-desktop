import { useEffect, useRef, useState, type PropsWithChildren } from 'react';
import { ArrowUpRight, Download, Mic, Send, Undo2, X } from 'lucide-react';
import { STATUS, tracker, errorText, type ApplicationInput, type Capture, type Deadline } from './data';
import type { DuplicateMatch } from './duplicates';

export function Modal({ title, onClose, children, wide = false }: PropsWithChildren<{
  title: string;
  onClose: () => void;
  wide?: boolean;
}>) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [closing, setClosing] = useState(false);
  const timer = useRef(0);
  useEffect(() => {
    const element = dialog.current;
    element?.showModal();
    return () => { window.clearTimeout(timer.current); element?.close(); };
  }, []);
  // Play the closing animation, then let the parent decide. If it keeps the dialog open (busy), it slides back in.
  function requestClose() {
    if (closing) return;
    setClosing(true);
    timer.current = window.setTimeout(() => { onClose(); setClosing(false); }, 170);
  }

  return (
    <dialog className={(wide ? 'modal modal-wide' : 'modal') + (closing ? ' closing' : '')} ref={dialog}
      aria-label={title} onCancel={event => { event.preventDefault(); requestClose(); }}
      onMouseDown={event => {
        // Only a press on the dimmed backdrop closes, not one on the dialog's own scrollbar or padding.
        const box = dialog.current?.getBoundingClientRect();
        if (event.target === dialog.current && box && (event.clientX < box.left || event.clientX > box.right
          || event.clientY < box.top || event.clientY > box.bottom)) requestClose();
      }}>
      <header className="modal-header">
        <h2>{title}</h2>
        <button className="icon-button" type="button" aria-label="Close" onClick={requestClose}><X size={19} /></button>
      </header>
      {children}
    </dialog>
  );
}

/**
 * Follow-up box for correcting an AI answer. Works with typing or any dictation app that types into the
 * focused field (such as Handy): it keeps focus after each answer, and Ctrl+Shift+R jumps to it.
 */
export function RefineBox({ onRefine, onUndo, canUndo, busy, placeholder, label = 'Tell the AI what to change' }: {
  onRefine: (instruction: string) => Promise<void>;
  onUndo?: () => void;
  canUndo?: boolean;
  busy?: boolean;
  placeholder?: string;
  label?: string;
}) {
  const [text, setText] = useState('');
  const [working, setWorking] = useState(false);
  const box = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    const jump = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && event.shiftKey && event.key.toLowerCase() === 'r' && box.current) {
        event.preventDefault();
        box.current.focus();
      }
    };
    window.addEventListener('keydown', jump);
    return () => window.removeEventListener('keydown', jump);
  }, []);
  async function send() {
    const instruction = text.trim();
    if (!instruction || working || busy) return;
    setWorking(true);
    try {
      await onRefine(instruction);
      setText('');
    } finally {
      setWorking(false);
      window.setTimeout(() => box.current?.focus(), 0);
    }
  }
  return <div className="refine-box">
    <span className="refine-label">{label}</span>
    <div className="refine-field">
      <textarea ref={box} rows={2} value={text} maxLength={1500} disabled={working}
        placeholder={placeholder ?? 'e.g. “the deadline is the January round” · type or dictate (Handy works too)'}
        onChange={event => setText(event.target.value)}
        onKeyDown={event => {
          if (event.key === 'Enter' && !event.shiftKey) { event.preventDefault(); void send(); }
        }} aria-label={label} />
      <button type="button" className="button small primary refine-send" disabled={working || busy || !text.trim()}
        onClick={() => void send()}>{working ? 'Working…' : <><Send size={13} /> Send</>}</button>
    </div>
    <div className="refine-meta">
      <span><Mic size={11} /> Enter to send · Shift+Enter for a new line · Ctrl+Shift+R to jump here</span>
      {onUndo && <button type="button" className="text-button" disabled={!canUndo || working} onClick={onUndo}>
        <Undo2 size={12} /> Undo last change</button>}
    </div>
  </div>;
}

export function ApplicationFields({ value, onChange, categories }: {
  value: ApplicationInput;
  onChange: (value: ApplicationInput) => void;
  categories?: string[];
}) {
  const deadline = value.deadline;
  function updateDeadline(patch: Partial<Deadline>) {
    const next = { date: '', time: null, offset: null, ...deadline, ...patch };
    onChange({ ...value, deadline: next.date ? next : null });
  }

  return (
    <div className="form-fields">
      <label>Title<input value={value.title} required maxLength={240} placeholder="e.g. Graduate research internship"
        onChange={event => onChange({ ...value, title: event.target.value })} /></label>
      <label>Organization<input value={value.organization ?? ''} maxLength={240} placeholder="Optional"
        onChange={event => onChange({ ...value, organization: event.target.value })} /></label>
      <label>Application link<input type="url" value={value.applicationUrl ?? ''} placeholder="https://"
        onChange={event => onChange({ ...value, applicationUrl: event.target.value })} /></label>
      <div className="date-fields">
        <label>Deadline<input type="date" value={deadline?.date ?? ''} min="1900-01-01" max="9999-12-31"
          onChange={event => updateDeadline({ date: event.target.value })} /></label>
        <label>Time<input type="time" value={deadline?.time ?? ''} disabled={!deadline}
          onChange={event => updateDeadline({ time: event.target.value || null })} /></label>
        <label>Time zone<input value={deadline?.offset ?? ''} maxLength={64} disabled={!deadline}
          placeholder="Local" title="Enter AoE, UTC, an offset such as +06:00, or a named zone such as Europe/Lisbon"
          list="time-zone-options" onChange={event => updateDeadline({ offset: event.target.value || null })} /></label>
        <datalist id="time-zone-options">
          {[['AoE', 'Anywhere on Earth'], ['UTC', 'UTC / GMT'], ['Asia/Dubai', 'Gulf (GST, UTC+4)'], ['Asia/Kolkata', 'India (IST, UTC+5:30)'],
            ['Asia/Dhaka', 'Bangladesh (UTC+6)'], ['Asia/Singapore', 'Singapore (UTC+8)'], ['Asia/Tokyo', 'Japan (UTC+9)'],
            ['Europe/London', 'UK'], ['Europe/Berlin', 'Central Europe (CET/CEST)'], ['Europe/Lisbon', 'Portugal (WET/WEST)'],
            ['America/New_York', 'US Eastern'], ['America/Chicago', 'US Central'], ['America/Los_Angeles', 'US Pacific'],
            ['Australia/Sydney', 'Sydney (AEST/AEDT)']].map(([zone, label]) => <option key={zone} value={zone}>{label}</option>)}
        </datalist>
      </div>
      {categories && <label>Category<input value={value.category ?? ''} maxLength={40} list="category-options"
        placeholder="Leave empty and the AI will choose" onChange={event => onChange({ ...value, category: event.target.value || null })} />
        <datalist id="category-options">{categories.map(name => <option key={name} value={name} />)}</datalist></label>}
      <label>Notes<textarea value={value.notes ?? ''} maxLength={8000} rows={4}
        placeholder="Requirements, documents to prepare, contacts…"
        onChange={event => onChange({ ...value, notes: event.target.value })} /></label>
    </div>
  );
}

export function ExternalLink({ url, label, onError }: { url: string; label: string; onError: (text: string) => void }) {
  return (
    <button className="text-button" type="button" title={url}
      onClick={() => void tracker.openLink(url).catch(error => onError(errorText(error)))}>
      {label}<ArrowUpRight size={14} />
    </button>
  );
}

export function CaptureExports({ capture, onError }: { capture: Capture; onError: (text: string) => void }) {
  const [saving, setSaving] = useState(false);
  const [feedback, setFeedback] = useState('');
  async function save(kind: 'screenshot' | 'pageArchive') {
    setSaving(true);
    setFeedback('');
    onError('');
    try {
      if (await tracker.exportCapture(capture.id, kind)) {
        setFeedback(kind === 'screenshot' ? 'Screenshot saved.' : 'Page archive saved.');
      }
    } catch (error) {
      onError(errorText(error));
    } finally {
      setSaving(false);
    }
  }
  return <div className="actions capture-exports">
    <button className="button small" type="button" disabled={saving} onClick={() => void save('screenshot')}>
      <Download size={14} /> Save screenshot
    </button>
    {capture.archiveFormat && <button className="button small" type="button" disabled={saving}
      onClick={() => void save('pageArchive')}><Download size={14} /> Save page archive</button>}
    <span className="muted" role="status">{feedback}</span>
  </div>;
}

export function DuplicateWarning({ matches, action, onSelect, disabled }: {
  matches: DuplicateMatch[];
  action: string;
  onSelect: (id: string) => void;
  disabled?: boolean;
}) {
  if (!matches.length) return null;
  const tracked = matches.some(match => match.reason === 'Matching link' || match.reason === 'Matching title');
  return <section className="evidence duplicate-warning" aria-label="Possible duplicates" role="status">
    <h3>{tracked ? 'Already in your tracker' : 'Possible duplicate' + (matches.length > 1 ? 's' : '')}</h3>
    <p>{tracked ? 'You already saved this opportunity. Add this capture to it instead of creating a second copy.'
      : 'This looks similar to something you saved. Check before saving a separate application.'}</p>
    {matches.map(({ application, reason }) => <div className="duplicate-row" key={application.id}>
      <div><strong>{application.title}</strong><span className="item-secondary">{reason}
        {application.organization ? ' · ' + application.organization : ''} · {STATUS[application.status]}</span></div>
      <button type="button" className="button small" disabled={disabled} onClick={() => onSelect(application.id)}>{action}</button>
    </div>)}
  </section>;
}
