import type { CSSProperties, ReactNode } from 'react';
import {
  ArrowUpRight, CalendarClock, CalendarPlus, CheckCircle2, Clock, ExternalLink, FileStack, Inbox, Layers, Pencil, Send, Sparkles,
} from 'lucide-react';
import { CountUp } from './motion';
import { OUTCOME, STATUS, deadlineLabel, relativeDeadline, type Application, type Outcome, type Status } from './data';

const DAY = 86400;
const order = (index: number) => ({ '--i': index }) as CSSProperties;
const shortDate = new Intl.DateTimeFormat('en', { day: 'numeric', month: 'short' });
const timeFormat = new Intl.DateTimeFormat('en', { hour: 'numeric', minute: '2-digit' });
const weekdayFormat = new Intl.DateTimeFormat('en', { weekday: 'short', day: 'numeric', month: 'short' });

export const dueLabel = (seconds: number) => shortDate.format(seconds * 1000);

const TONES = ['blue', 'green', 'orange', 'purple', 'pink', 'teal'] as const;
function toneOf(text: string) {
  let hash = 0;
  for (const char of text) hash = (hash * 31 + char.charCodeAt(0)) >>> 0;
  return TONES[hash % TONES.length];
}

/** A round initial badge for an organization, tinted by a stable hash of its name. */
export function OrgAvatar({ name, size = 'md' }: { name: string; size?: 'sm' | 'md' | 'lg' }) {
  const letter = (name.trim()[0] ?? '?').toUpperCase();
  return <span className={`org-avatar ${size} tone-${toneOf(name)}`} aria-hidden="true">{letter}</span>;
}

function Ring({ value, total, tone }: { value: number; total: number; tone: string }) {
  const radius = 14;
  const length = 2 * Math.PI * radius;
  const share = total ? value / total : 0;
  return <span className={'ring tone-' + tone} aria-hidden="true">
    <svg viewBox="0 0 36 36" width="36" height="36">
      <circle cx="18" cy="18" r={radius} className="ring-track" />
      <circle cx="18" cy="18" r={radius} className="ring-value" strokeDasharray={`${share * length} ${length}`} />
    </svg>
    <strong><CountUp value={value} /></strong>
  </span>;
}

type FilterId = 'unfinished' | 'week' | 'submitted' | 'overdue' | 'heard' | Status | Outcome | 'all';

export function StatCards({ applications, now, filter, onFilter }: {
  applications: Application[]; now: number; filter: string; onFilter: (id: FilterId) => void;
}) {
  const unfinished = applications.filter(item => item.status !== 'submitted');
  const week = unfinished.filter(item => item.deadlineAt !== null && item.deadlineAt >= now && item.deadlineAt <= now + 7 * DAY);
  const overdue = unfinished.filter(item => item.deadlineAt !== null && item.deadlineAt < now);
  const submitted = applications.filter(item => item.status === 'submitted');
  const added = applications.filter(item => item.createdAt >= now - 7 * DAY).length;
  const awaiting = submitted.filter(item => !item.outcome).length;
  const today = week.filter(item => item.deadlineAt! <= now + DAY).length;
  const cards: { id: FilterId; label: string; value: number; note: ReactNode; icon: ReactNode; tone: string }[] = [
    { id: 'unfinished', label: 'Unfinished', value: unfinished.length, tone: 'blue', icon: <Layers size={17} />,
      note: <><b className="up">+{added}</b> added this week</> },
    { id: 'week', label: 'Due within 7 days', value: week.length, tone: 'orange', icon: <CalendarClock size={17} />,
      note: overdue.length ? <><b className="down">{overdue.length}</b> overdue</> : <><b className="up">{today}</b> due today</> },
    { id: 'submitted', label: 'Submitted', value: submitted.length, tone: 'purple', icon: <Send size={16} />,
      note: <><b className="up">{awaiting}</b> awaiting reply</> },
  ];
  return <div className="stat-grid stagger">
    {cards.map((card, index) => <button type="button" key={card.id} style={order(index)} className={filter === card.id ? 'stat-card active' : 'stat-card'}
      aria-pressed={filter === card.id} onClick={() => onFilter(filter === card.id ? 'all' : card.id)}>
      <span className="stat-label">{card.label}</span>
      <span className={'stat-glyph tone-' + card.tone}>{card.icon}</span>
      <strong className="stat-value"><CountUp value={card.value} /></strong>
      <span className="stat-note"><ArrowUpRight size={12} />{card.note}</span>
    </button>)}
  </div>;
}

/** Four-step pipeline strip: counts with rings, the next due date, and who it is with. */
export function Pipeline({ applications, now, filter, onFilter }: {
  applications: Application[]; now: number; filter: string; onFilter: (id: FilterId) => void;
}) {
  const total = applications.length;
  const stages: { id: FilterId; label: string; tone: string; items: Application[] }[] = [
    { id: 'toApply', label: STATUS.toApply, tone: 'gray', items: applications.filter(item => item.status === 'toApply') },
    { id: 'inProgress', label: STATUS.inProgress, tone: 'orange', items: applications.filter(item => item.status === 'inProgress') },
    { id: 'submitted', label: 'Awaiting reply', tone: 'blue', items: applications.filter(item => item.status === 'submitted' && !item.outcome) },
    { id: 'heard', label: 'Heard back', tone: 'green', items: applications.filter(item => item.outcome) },
  ];
  return <div className="pipeline stagger" role="group" aria-label="Pipeline">
    {stages.map((stage, index) => {
      const next = stage.items.filter(item => item.deadlineAt !== null && item.deadlineAt >= now)
        .sort((a, b) => a.deadlineAt! - b.deadlineAt!)[0];
      const sub = stage.id === 'heard'
        ? `${stage.items.filter(item => item.outcome === 'accepted').length} accepted`
        : next ? 'Next due ' + dueLabel(next.deadlineAt!) : stage.items.length ? 'No upcoming date' : 'Nothing here';
      const orgs = [...new Set(stage.items.map(item => item.organization || item.title))].slice(0, 2);
      return <button type="button" key={stage.id} style={order(index)} className="pipeline-stage" aria-pressed={filter === stage.id}
        onClick={() => onFilter(filter === stage.id ? 'all' : stage.id)}>
        <Ring value={stage.items.length} total={total} tone={stage.tone} />
        <span className="pipeline-text"><strong>{stage.label}</strong><small>{sub}</small></span>
        <span className="avatar-stack">{orgs.map(name => <OrgAvatar key={name} name={name} size="sm" />)}</span>
      </button>;
    })}
  </div>;
}

/** Status split as three columns over a segmented bar. */
export function PipelineChart({ applications }: { applications: Application[] }) {
  const total = applications.length || 1;
  const parts = [
    { key: 'submitted', label: 'Submitted', count: applications.filter(item => item.status === 'submitted').length },
    { key: 'inProgress', label: 'In progress', count: applications.filter(item => item.status === 'inProgress').length },
    { key: 'toApply', label: 'To apply', count: applications.filter(item => item.status === 'toApply').length },
  ];
  const ready = applications.flatMap(item => item.checklist);
  const readyShare = ready.length ? Math.round(ready.filter(entry => entry.done).length / ready.length * 100) : null;
  return <section className="chart-card">
    <header className="chart-head">
      <span><h3>Application pipeline</h3><small>{readyShare === null ? 'Add checklists to track documents' : `${readyShare}% of documents ready`}</small></span>
      <span className="chip-button"><FileStack size={13} /> All time</span>
    </header>
    <p className="chart-hero"><strong><CountUp value={applications.length} /></strong> tracked</p>
    <div className="split-columns">
      {parts.map(part => <div key={part.key} style={{ flexGrow: Math.max(part.count, total * .18) }}>
        <span><b>{Math.round(part.count / total * 100)}%</b> {part.count}</span>
      </div>)}
    </div>
    <div className="split-bar" aria-hidden="true">
      {parts.map((part, index) => <span key={part.key} className={'seg ' + part.key} style={{ flexGrow: Math.max(part.count, total * .18), '--i': index } as CSSProperties} />)}
    </div>
    <ul className="legend">
      {parts.map(part => <li key={part.key}><i className={'dot ' + part.key} />{part.label}</li>)}
    </ul>
  </section>;
}

/** Results of submitted applications, as hatched bars. Clicking one filters the list. */
export function ResultsChart({ applications, filter, onFilter }: {
  applications: Application[]; filter: string; onFilter: (id: FilterId) => void;
}) {
  const submitted = applications.filter(item => item.status === 'submitted');
  const bars: { id: FilterId; label: string; count: number }[] = [
    { id: 'submitted', label: 'Waiting', count: submitted.filter(item => !item.outcome).length },
    ...(Object.entries(OUTCOME) as [Outcome, string][]).map(([id, label]) => ({
      id, label, count: submitted.filter(item => item.outcome === id).length,
    })),
  ];
  const total = submitted.length || 1;
  const top = Math.max(...bars.map(bar => bar.count));
  const topId = bars.find(bar => bar.count === top)?.id;
  return <section className="chart-card">
    <header className="chart-head">
      <span><h3>Results</h3><small>Replies to submitted applications</small></span>
      <span className="chip-button"><CheckCircle2 size={13} /> {submitted.length} submitted</span>
    </header>
    {submitted.length ? <div className="bars">
      {bars.map((bar, index) => {
        const share = Math.round(bar.count / total * 100);
        return <button type="button" key={bar.id} style={order(index)} className={'bar-col ' + bar.id} aria-pressed={filter === bar.id}
          aria-label={`${bar.label}: ${bar.count}`} onClick={() => onFilter(filter === bar.id ? 'all' : bar.id)}>
          <span className="bar-track">
            {bar.id === topId && top > 0 && <span className="bar-tip" style={{ bottom: `calc(${Math.max(share, 14)}% + 8px)` }}>{bar.count}</span>}
            <span className="bar-fill" style={{ height: `${Math.max(share, 14)}%` }}><b>{share}%</b></span>
          </span>
          <span className="bar-label">{bar.label}</span>
        </button>;
      })}
    </div> : <div className="chart-empty"><Send size={20} /><p>Results appear once you submit an application.</p></div>}
  </section>;
}

/** Right-hand panel: the most urgent application, the next few deadlines, and a weekly nudge. */
export function Inspector({ applications, now, pending, onOpen, onEdit, onLink, onCalendar, onReviewPending, onShowWeek }: {
  applications: Application[]; now: number; pending: number;
  onOpen: (id: string) => void; onEdit: (id: string) => void; onLink: (url: string) => void;
  onCalendar: (item: Application) => void; onReviewPending: () => void; onShowWeek: () => void;
}) {
  const open = applications.filter(item => item.status !== 'submitted');
  const upcoming = open.filter(item => item.deadlineAt !== null && item.deadlineAt >= now).sort((a, b) => a.deadlineAt! - b.deadlineAt!);
  const focus = upcoming[0] ?? open[0];
  const week = upcoming.filter(item => item.deadlineAt! <= now + 7 * DAY).length;
  const submittedWeek = applications.filter(item => item.submittedAt && item.submittedAt >= now - 7 * DAY).length;
  const done = focus?.checklist.filter(entry => entry.done).length ?? 0;
  const items = focus?.checklist.length ?? 0;
  const share = items ? Math.round(done / items * 100) : 0;
  const link = focus && (focus.applicationUrl || focus.sourceUrl);
  const relative = focus ? relativeDeadline(focus.deadlineAt, now) : null;
  const icons = [<Clock size={15} />, <CalendarClock size={15} />, <Layers size={15} />, <FileStack size={15} />];
  const tones = ['blue', 'orange', 'green', 'purple'];

  return <aside className="inspector" aria-label="Next up">
    {focus ? <section className="focus-card" key={focus.id}>
      <div className="focus-head">
        <span className="focus-kicker">Next up</span>
        <button type="button" className="icon-button" aria-label="Edit application" title="Edit" onClick={() => onEdit(focus.id)}><Pencil size={14} /></button>
      </div>
      <h2>{focus.title}</h2>
      <p className="focus-sub">{focus.organization ?? 'No organization'}
        {relative && <span className={'pill ' + (focus.deadlineAt! - now < 3 * DAY ? 'warn' : 'ok')}>{relative}</span>}</p>
      <div className="focus-actions">
        <button type="button" className="button outline small" onClick={() => onOpen(focus.id)}><Inbox size={14} /> Details</button>
        <button type="button" className="button outline small" disabled={!link} onClick={() => link && onLink(link)}><ExternalLink size={14} /> Open</button>
        <button type="button" className="button outline small" disabled={focus.deadlineAt === null} onClick={() => onCalendar(focus)}><CalendarPlus size={14} /> Calendar</button>
      </div>
      <div className="fact-grid">
        <div><small>Deadline</small><strong>{focus.deadlineAt ? weekdayFormat.format(focus.deadlineAt * 1000) : 'Not set'}</strong></div>
        <div><small>{focus.deadline?.time ? 'Closes at' : 'Category'}</small>
          <strong>{focus.deadline?.time && focus.deadlineAt ? timeFormat.format(focus.deadlineAt * 1000) : focus.category ?? '—'}</strong></div>
      </div>
      <div className="readiness" title={focus.deadline ? deadlineLabel(focus.deadline) : undefined}>
        <span className="readiness-head"><span>{items ? `${done} of ${items} documents ready` : 'No checklist yet'}</span><b>{share}%</b></span>
        <span className="readiness-track"><span className="readiness-fill" style={{ width: `${Math.max(share, 3)}%` }}><i /></span></span>
      </div>
    </section> : <section className="focus-card empty-focus">
      <span className="focus-empty-icon"><CheckCircle2 size={22} /></span>
      <h2>All caught up</h2>
      <p className="focus-sub">Nothing left to submit. New captures from Chrome show up here.</p>
    </section>}

    {upcoming.length > 1 && <section className="upcoming stagger">
      <h3>Upcoming</h3>
      <ul>
        {upcoming.slice(1, 5).map((item, index) => <li key={item.id} style={order(index)}>
          <button type="button" onClick={() => onOpen(item.id)}>
            <span className={'tile tone-' + tones[index % tones.length]}>{icons[index % icons.length]}</span>
            <span className="upcoming-text"><strong>{item.title}</strong>
              <small>{weekdayFormat.format(item.deadlineAt! * 1000)} · {relativeDeadline(item.deadlineAt, now)}</small></span>
          </button>
        </li>)}
      </ul>
    </section>}

    <section className="week-card">
      <span className="week-glyph"><Sparkles size={17} /></span>
      <h3>Your week, summarized</h3>
      <p>{week} {week === 1 ? 'deadline' : 'deadlines'} in the next 7 days, {submittedWeek} submitted this week
        {pending ? ` and ${pending} ${pending === 1 ? 'capture' : 'captures'} waiting for review.` : '.'}</p>
      <div className="actions">
        {pending ? <button type="button" className="button ink small" onClick={onReviewPending}><Inbox size={14} /> Review captures</button>
          : <button type="button" className="button ink small" disabled={!week} onClick={onShowWeek}><CalendarClock size={14} /> Show this week</button>}
        {pending > 0 && <button type="button" className="button outline small" disabled={!week} onClick={onShowWeek}>This week</button>}
      </div>
    </section>
  </aside>;
}
