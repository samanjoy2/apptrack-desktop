import { useState, type FormEvent } from 'react';
import { Plus, X } from 'lucide-react';
import {
  OUTCOME, RECOMMENDER_STATUS, STATUS, errorText, tracker,
  type Application, type ChecklistItem, type Outcome, type Recommender, type RecommenderStatus, type Status,
} from './data';

/** Status and result controls: To apply → In progress → Submitted, then Interview / Accepted / Waitlisted / Rejected. */
export function ProgressPicker({ item, onChanged, onError }: {
  item: Application; onChanged: () => Promise<void>; onError: (message: string) => void;
}) {
  async function run(task: Promise<unknown>) {
    try {
      onError('');
      await task;
      await onChanged();
    } catch (error) {
      onError(errorText(error));
    }
  }
  return <div className="progress-picker">
    <div className="segmented" role="group" aria-label="Status">
      {(Object.keys(STATUS) as Status[]).map(value => <button type="button" key={value} aria-pressed={item.status === value}
        onClick={() => void run(value === 'submitted' ? tracker.status(item.id, value) : tracker.status(item.id, value))}>
        {STATUS[value]}</button>)}
    </div>
    {item.status === 'submitted' && <div className="segmented outcome" role="group" aria-label="Result">
      <button type="button" aria-pressed={!item.outcome} onClick={() => void run(tracker.setOutcome(item.id, null))}>Waiting</button>
      {(Object.keys(OUTCOME) as Outcome[]).map(value => <button type="button" key={value} data-outcome={value}
        aria-pressed={item.outcome === value} onClick={() => void run(tracker.setOutcome(item.id, value))}>{OUTCOME[value]}</button>)}
    </div>}
  </div>;
}

export function Checklist({ item, onChanged, onError }: {
  item: Application; onChanged: () => Promise<void>; onError: (message: string) => void;
}) {
  const [draft, setDraft] = useState('');
  const [busy, setBusy] = useState(false);
  const items = item.checklist;
  const done = items.filter(entry => entry.done).length;
  async function save(next: ChecklistItem[]) {
    setBusy(true);
    try {
      onError('');
      await tracker.setChecklist(item.id, next);
      await onChanged();
    } catch (error) {
      onError(errorText(error));
    } finally {
      setBusy(false);
    }
  }
  function add(event: FormEvent) {
    event.preventDefault();
    const label = draft.trim();
    if (!label) return;
    setDraft('');
    void save([...items, { label, done: false }]);
  }
  return <section className="detail-section" aria-label="Document checklist">
    <header><h4>Documents to prepare</h4>{items.length > 0 && <span className="muted">{done} of {items.length} ready</span>}</header>
    {items.length > 0 && <div className="progress-bar" aria-hidden="true"><span style={{ width: `${(done / items.length) * 100}%` }} /></div>}
    <ul className="checklist">
      {items.map((entry, index) => <li key={entry.label} className={entry.done ? 'done' : undefined}>
        <label><input type="checkbox" checked={entry.done} disabled={busy}
          onChange={() => void save(items.map((other, at) => at === index ? { ...other, done: !other.done } : other))} />
          <span>{entry.label}</span></label>
        <button type="button" className="icon-button" aria-label={'Remove ' + entry.label} disabled={busy}
          onClick={() => void save(items.filter((_, at) => at !== index))}><X size={14} /></button>
      </li>)}
    </ul>
    <form className="inline-add" onSubmit={add}>
      <input value={draft} maxLength={200} placeholder={items.length ? 'Add another item' : 'e.g. CV, transcript, personal statement'}
        onChange={event => setDraft(event.target.value)} aria-label="New checklist item" />
      <button type="submit" className="button small" disabled={busy || !draft.trim()}><Plus size={13} /> Add</button>
    </form>
  </section>;
}

export function Letters({ item, onChanged, onError }: {
  item: Application; onChanged: () => Promise<void>; onError: (message: string) => void;
}) {
  const [name, setName] = useState('');
  const [contact, setContact] = useState('');
  const [busy, setBusy] = useState(false);
  const people = item.recommenders;
  async function save(next: Recommender[]) {
    setBusy(true);
    try {
      onError('');
      await tracker.setRecommenders(item.id, next);
      await onChanged();
    } catch (error) {
      onError(errorText(error));
    } finally {
      setBusy(false);
    }
  }
  function add(event: FormEvent) {
    event.preventDefault();
    if (!name.trim()) return;
    const person: Recommender = { name: name.trim(), contact: contact.trim() || null, status: 'asked', askedAt: Math.floor(Date.now() / 1000) };
    setName('');
    setContact('');
    void save([...people, person]);
  }
  const waiting = people.filter(person => person.status === 'asked' || person.status === 'agreed').length;
  return <section className="detail-section" aria-label="Recommendation letters">
    <header><h4>Recommendation letters</h4>
      {people.length > 0 && <span className="muted">{waiting ? `${waiting} still to submit` : 'All letters in'}</span>}</header>
    {people.length > 0 && <ul className="letters">
      {people.map((person, index) => <li key={person.name + index}>
        <span className="letter-who"><strong>{person.name}</strong>
          {person.contact && <span className="item-secondary">{person.contact}</span>}</span>
        <select className={'letter-status ' + person.status} value={person.status} disabled={busy} aria-label={person.name + ' letter status'}
          onChange={event => void save(people.map((other, at) => at === index
            ? { ...other, status: event.target.value as RecommenderStatus } : other))}>
          {(Object.keys(RECOMMENDER_STATUS) as RecommenderStatus[]).map(value =>
            <option key={value} value={value}>{RECOMMENDER_STATUS[value]}</option>)}
        </select>
        <button type="button" className="icon-button" aria-label={'Remove ' + person.name} disabled={busy}
          onClick={() => void save(people.filter((_, at) => at !== index))}><X size={14} /></button>
      </li>)}
    </ul>}
    <form className="inline-add" onSubmit={add}>
      <input value={name} maxLength={120} placeholder="Recommender's name" onChange={event => setName(event.target.value)} aria-label="Recommender name" />
      <input value={contact} maxLength={200} placeholder="Email (optional)" onChange={event => setContact(event.target.value)} aria-label="Recommender email" />
      <button type="submit" className="button small" disabled={busy || !name.trim()}><Plus size={13} /> Add</button>
    </form>
    {people.length > 0 && waiting > 0 && <p className="muted small-note">You’ll get a nudge a week and two days before the deadline while letters are outstanding.</p>}
  </section>;
}
