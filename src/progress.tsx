import { useEffect, useState } from 'react';
import { BadgeCheck, Check, ListChecks, PenLine } from 'lucide-react';
import { RefineBox } from './components';
import {
  RECOMMENDER_STATUS, errorText, tracker,
  type Application, type ProgressUpdate,
} from './data';

/**
 * Reads a screenshot (portal page, email, listing) against one saved application and proposes
 * checklist ticks, missing documents and letter updates. Nothing changes until the user applies it.
 */
export function UpdatePanel({ captureId, application, onDone, onCancel }: {
  captureId: string;
  application: Application;
  onDone: (message: string) => void;
  onCancel: () => void;
}) {
  const [update, setUpdate] = useState<ProgressUpdate | null>(null);
  const [history, setHistory] = useState<ProgressUpdate[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState('');
  const [skip, setSkip] = useState<Set<string>>(() => new Set());

  useEffect(() => {
    let live = true;
    void tracker.progressFromCapture(captureId, application.id)
      .then(result => { if (live) setUpdate(result); })
      .catch(error => { if (live) setProblem(errorText(error)); })
      .finally(() => { if (live) setLoading(false); });
    return () => { live = false; };
  }, [captureId, application.id]);

  async function refine(instruction: string) {
    setProblem('');
    try {
      const next = await tracker.progressFromCapture(captureId, application.id, { instruction, previous: update });
      if (update) setHistory(current => [...current, update]);
      setUpdate(next);
      setSkip(new Set());
    } catch (error) {
      setProblem(errorText(error));
    }
  }

  function toggle(key: string) {
    setSkip(current => {
      const next = new Set(current);
      if (next.has(key)) next.delete(key); else next.add(key);
      return next;
    });
  }

  const completed = update?.completed.filter(label => !skip.has('done:' + label)) ?? [];
  const added = update?.newItems.filter(label => !skip.has('new:' + label)) ?? [];
  const letters = update?.letters.filter(letter => !skip.has('letter:' + letter.name)) ?? [];
  const nothing = !!update && !update.completed.length && !update.newItems.length && !update.letters.length;

  async function apply() {
    setBusy(true);
    setProblem('');
    try {
      if (completed.length || added.length) {
        await tracker.setChecklist(application.id, [
          ...application.checklist.map(item => completed.includes(item.label) ? { ...item, done: true } : item),
          ...added.map(label => ({ label, done: false })),
        ]);
      }
      if (letters.length) {
        await tracker.setRecommenders(application.id, application.recommenders.map(person => {
          const change = letters.find(letter => letter.name === person.name);
          return change ? { ...person, status: change.status } : person;
        }));
      }
      await tracker.attach(captureId, application.id);
      const parts = [completed.length && `${completed.length} ticked`, added.length && `${added.length} added`,
        letters.length && `${letters.length} letter${letters.length === 1 ? '' : 's'} updated`].filter(Boolean);
      onDone(parts.length ? `Updated “${application.title}”: ${parts.join(', ')}.` : `Screenshot added to “${application.title}”.`);
    } catch (error) {
      setProblem(errorText(error));
      setBusy(false);
    }
  }

  return <section className="update-panel" aria-label="Update from screenshot" aria-busy={loading}>
    <header className="receipt-banner">
      <span className="receipt-icon"><ListChecks size={17} /></span>
      <span><strong>Update “{application.title}”</strong>
        <span className="item-secondary">Checking this screenshot against its checklist and letters</span></span>
      <button type="button" className="text-button" disabled={busy} onClick={onCancel}>Back</button>
    </header>
    {problem && <p className="note error" role="alert">{problem}</p>}
    {loading && <div className="receipt-match searching" role="status">
      <span className="muted">Reading the screenshot…</span><div className="ai-shimmer" /><div className="ai-shimmer short" />
    </div>}
    {update && <>
      {update.reason && <p className="muted update-reason">{update.method === 'ai' ? 'AI: ' : ''}“{update.reason}”</p>}
      {update.aiError && <p className="muted">AI was unavailable ({update.aiError}), so this only matched words on the page.</p>}
      {nothing && <p className="note">Nothing on this screenshot changes the checklist or letters. You can still attach it as a record,
        or tell the AI what it missed below.</p>}
      {update.completed.length > 0 && <div className="update-group">
        <h4><Check size={13} /> Mark as ready</h4>
        {update.completed.map(label => <label key={label} className="checkbox-label">
          <input type="checkbox" checked={!skip.has('done:' + label)} onChange={() => toggle('done:' + label)} />{label}</label>)}
      </div>}
      {update.newItems.length > 0 && <div className="update-group">
        <h4><PenLine size={13} /> Add to the checklist</h4>
        {update.newItems.map(label => <label key={label} className="checkbox-label">
          <input type="checkbox" checked={!skip.has('new:' + label)} onChange={() => toggle('new:' + label)} />{label}</label>)}
      </div>}
      {update.letters.length > 0 && <div className="update-group">
        <h4><BadgeCheck size={13} /> Recommendation letters</h4>
        {update.letters.map(letter => <label key={letter.name} className="checkbox-label">
          <input type="checkbox" checked={!skip.has('letter:' + letter.name)} onChange={() => toggle('letter:' + letter.name)} />
          {letter.name} → {RECOMMENDER_STATUS[letter.status]}</label>)}
      </div>}
      <RefineBox label="Something wrong? Tell the AI" placeholder="e.g. “the transcript is uploaded too” or “ignore the passport line”"
        busy={busy} onRefine={refine} canUndo={history.length > 0}
        onUndo={() => { setUpdate(history[history.length - 1]); setHistory(current => current.slice(0, -1)); setSkip(new Set()); }} />
    </>}
    <footer className="modal-actions">
      <button type="button" className="button" disabled={busy} onClick={onCancel}>Cancel</button>
      <button type="button" className="button primary" disabled={busy || loading} onClick={() => void apply()}>
        <Check size={15} /> {completed.length || added.length || letters.length ? 'Apply & attach screenshot' : 'Attach screenshot'}</button>
    </footer>
  </section>;
}
