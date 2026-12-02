import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { flushSync } from 'react-dom';
import { listen } from '@tauri-apps/api/event';
import { getCurrentWebview } from '@tauri-apps/api/webview';
import { open } from '@tauri-apps/plugin-dialog';
import { writeText } from '@tauri-apps/plugin-clipboard-manager';
import {
  ArrowRight, CalendarClock, Check, CheckCircle2, ChevronDown, Circle, CircleDot, Clipboard, ClipboardPaste, Copy,
  Combine, CopyCheck, ExternalLink as ExternalIcon, Eye, FileImage, FolderCheck, FolderOpen, Globe, Inbox, Layers, Monitor, Moon, MoreHorizontal,
  Award, Briefcase, Folder, FolderInput, FlaskConical, GraduationCap, HandCoins, Medal, Presentation, Rocket, School, Trophy,
  CalendarPlus, Clock, PanelLeft, PanelLeftClose, PanelRight, DatabaseBackup, LayoutGrid, ListChecks, Pencil, Plus, RefreshCw, Search, Settings2, Sun, SquareCheck, Trash2, Upload, X,
} from 'lucide-react';
import { ContextMenu, editableTarget, textMenu, useContextMenu, type MenuItem } from './menu';
import { ApplicationFields, CaptureExports, DuplicateWarning, ExternalLink, Modal, RefineBox } from './components';
import {
  duplicateGroups, findDuplicates, loadIgnoredPairs, pairKey, saveIgnoredPairs, type DuplicateGroup,
} from './duplicates';
import {
  ACCENTS, EMPTY_FORM, OUTCOME, REMINDER_STAGES, calendarFile, googleCalendarUrl, SOURCE, STATUS, applyTheme, dateLabel, deadlineLabel, errorText, loadTheme, relativeDeadline, tracker,
  type Accent, type Appearance, type Application, type ApplicationInput, type Capture, type CaptureKind, type Dashboard,
  type Outcome, type ReminderSettings, type Settings, type Status, type Theme,
} from './data';
import { Review } from './Review';
import { Checklist, Letters, ProgressPicker } from './details';
import { receiptEvidence } from './receipts';
import { WindowControls } from './windowControls';
import { Logo } from './logo';
import { useMedia, useSlidingIndicator, useStoredFlag } from './motion';
import { Inspector, OrgAvatar, Pipeline, PipelineChart, ResultsChart, StatCards } from './overview';

type View = 'applications' | 'pending' | 'settings';
type Filter = 'all' | 'unfinished' | 'upcoming' | 'week' | 'overdue' | 'undated' | 'submitted' | 'heard' | Status | Outcome;
type Dialog = { type: 'import' } | { type: 'form'; id?: string } | { type: 'review'; id: string; attachTo?: string }
  | { type: 'detail'; id: string } | { type: 'attachment'; capture: Capture; applicationId: string };
const EMPTY_DASHBOARD: Dashboard = { applications: [], pending: [] };
type Confirm = { title: string; message: string; action: string; run: () => Promise<void> };
const FILTERS: { id: Filter; label: string }[] = [
  { id: 'all', label: 'All' }, { id: 'unfinished', label: 'Unfinished' }, { id: 'upcoming', label: 'Upcoming' }, { id: 'week', label: 'Next 7 days' },
  { id: 'overdue', label: 'Overdue' }, { id: 'undated', label: 'No deadline' }, { id: 'submitted', label: 'Submitted' },
];

function hasFilter(application: Application, filter: Filter, now: number) {
  const deadline = application.deadlineAt;
  switch (filter) {
    case 'unfinished': return application.status !== 'submitted';
    case 'submitted': return application.status === 'submitted';
    case 'toApply': case 'inProgress': return application.status === filter;
    case 'heard': return application.outcome !== null;
    case 'upcoming': return application.status !== 'submitted' && deadline !== null && deadline >= now;
    case 'week': return application.status !== 'submitted' && deadline !== null && deadline >= now && deadline <= now + 7 * 86400;
    case 'overdue': return application.status !== 'submitted' && deadline !== null && deadline < now;
    case 'undated': return deadline === null;
    case 'interview': case 'accepted': case 'waitlisted': case 'rejected': return application.outcome === filter;
    default: return true;
  }
}

export function App() {
  const [dashboard, setDashboard] = useState<Dashboard>(EMPTY_DASHBOARD);
  const [loaded, setLoaded] = useState(false);
  const [view, setView] = useState<View>('applications');
  const [filter, setFilter] = useState<Filter>('all');
  const [search, setSearch] = useState('');
  const [dialog, setDialog] = useState<Dialog | null>(null);
  const [importKind, setImportKind] = useState<CaptureKind>('opportunity');
  const [importTarget, setImportTarget] = useState<string | null>(null);
  const importTargetRef = useRef<string | null>(null);
  importTargetRef.current = importTarget;
  const [importing, setImporting] = useState(false);
  const [problem, setProblem] = useState('');
  const [feedback, setFeedback] = useState('');
  const [dragging, setDragging] = useState(false);
  const [now, setNow] = useState(() => Date.now() / 1000);
  const [selected, setSelected] = useState<Set<string>>(() => new Set());
  const [contextMenuTarget, setContextMenuTarget] = useState<string | null>(null);
  const [anchor, setAnchor] = useState<string | null>(null);
  const [confirm, setConfirm] = useState<Confirm | null>(null);
  const [ignoredPairs, setIgnoredPairs] = useState(loadIgnoredPairs);
  const [mergeGroups, setMergeGroups] = useState<DuplicateGroup[] | null>(null);
  const [category, setCategory] = useState<string | null>(null);
  const [textHits, setTextHits] = useState<Set<string>>(() => new Set());
  const [categorySheet, setCategorySheet] = useState<CategorySheetState | null>(null);
  const [organizing, setOrganizing] = useState(false);
  const categorizeAttempt = useRef('');
  const [appearance, setAppearance] = useState(() => loadTheme().appearance);
  // Side panels: docked columns on wide windows (remembered), slide-in drawers on narrow ones (closed by default).
  const compactLeft = useMedia('(max-width: 900px)');
  const compactRight = useMedia('(max-width: 1180px)');
  const [leftDocked, setLeftDocked] = useStoredFlag('tracker-left-panel', true);
  const [rightDocked, setRightDocked] = useStoredFlag('tracker-right-panel', true);
  const [leftDrawer, setLeftDrawer] = useState(false);
  const [rightDrawer, setRightDrawer] = useState(false);
  const filtersRef = useRef<HTMLDivElement>(null);
  const workspaceNavRef = useRef<HTMLElement>(null);
  const categoryNavRef = useRef<HTMLElement>(null);
  const contextMenu = useContextMenu();
  const searchRef = useRef<HTMLInputElement>(null);
  const backgroundMenu = useRef<() => MenuItem[]>(() => []);
  const shortcuts = useRef<(event: KeyboardEvent) => void>(() => undefined);
  const dialogRef = useRef(dialog);
  const kindRef = useRef(importKind);
  const importingRef = useRef(false);
  const requestNumber = useRef(0);
  dialogRef.current = dialog;
  kindRef.current = importKind;

  const refresh = useCallback(async () => {
    const request = ++requestNumber.current;
    try {
      const next = await tracker.dashboard();
      if (request === requestNumber.current) setDashboard(next);
    } catch (error) {
      setProblem(errorText(error));
    } finally {
      setLoaded(true);
      setNow(Date.now() / 1000);
    }
  }, []);

  const receiveCapture = useCallback(async () => {
    try {
      const [, id] = await Promise.all([refresh(), tracker.focusedCapture()]);
      if (!id) return;
      if (dialogRef.current) {
        setFeedback('Chrome capture saved in Pending review.');
      } else {
        setDialog(current => current ?? { type: 'review', id });
      }
    } catch (error) {
      setProblem(errorText(error));
    }
  }, [refresh]);

  const importCapture = useCallback(async (source: 'clipboard' | string[], kind: CaptureKind) => {
    if (importingRef.current) return;
    importingRef.current = true;
    setImporting(true);
    setProblem('');
    const saved: string[] = [];
    try {
      if (source === 'clipboard') {
        saved.push(await tracker.importClipboard(kind));
      } else {
        for (const path of source) {
          try {
            saved.push(await tracker.importImage(path, kind));
          } catch (error) {
            setProblem(errorText(error));
          }
        }
      }
      if (saved.length) {
        await refresh();
        const attachTo = importTargetRef.current ?? undefined;
        setImportTarget(null);
        setDialog(current => !current || current.type === 'import' ? { type: 'review', id: saved[0], attachTo } : current);
        if (saved.length > 1) setFeedback('Additional images are saved in Pending review.');
      }
    } catch (error) {
      setProblem(errorText(error));
    } finally {
      setImporting(false);
      importingRef.current = false;
    }
  }, [refresh]);

  useEffect(() => {
    let cancelled = false;
    const captureSubscription = listen('capture-ready', () => void receiveCapture());
    const notificationSubscription = listen<{ applicationId: string | null; view: string | null }>('notification-open', ({ payload }) => {
      void refresh();
      setView('applications');
      if (payload.applicationId) {
        if (!dialogRef.current) setDialog({ type: 'detail', id: payload.applicationId });
      } else if (payload.view === 'week') {
        setFilter('week');
      }
    });
    void captureSubscription.then(() => { if (!cancelled) void receiveCapture(); })
      .catch(error => { if (!cancelled) setProblem(errorText(error)); });
    const dragSubscription = getCurrentWebview().onDragDropEvent(({ payload }) => {
      if (payload.type === 'enter') {
        if (!dialogRef.current || dialogRef.current.type === 'import') setDragging(true);
      } else if (payload.type === 'leave' || payload.type === 'drop') {
        setDragging(false);
        if (payload.type === 'drop' && (!dialogRef.current || dialogRef.current.type === 'import')) {
          void importCapture(payload.paths, dialogRef.current?.type === 'import' ? kindRef.current : 'opportunity');
        }
      }
    });
    void dragSubscription.catch(error => { if (!cancelled) setProblem(errorText(error)); });
    const focus = () => void refresh();
    const paste = (event: ClipboardEvent) => {
      if (!Array.from(event.clipboardData?.items ?? []).some(item => item.type.startsWith('image/'))) return;
      if (!dialogRef.current || dialogRef.current.type === 'import') {
        event.preventDefault();
        void importCapture('clipboard', dialogRef.current?.type === 'import' ? kindRef.current : 'opportunity');
      }
    };
    const onContextMenu = (event: MouseEvent) => {
      if (event.defaultPrevented) return;
      event.preventDefault();
      const field = editableTarget(event.target);
      if (field) {
        contextMenu.open(event.clientX, event.clientY, textMenu(field, setProblem));
      } else if (!dialogRef.current && !document.querySelector('dialog[open]')) {
        contextMenu.open(event.clientX, event.clientY, backgroundMenu.current());
      }
    };
    const onKey = (event: KeyboardEvent) => shortcuts.current(event);
    window.addEventListener('contextmenu', onContextMenu);
    window.addEventListener('keydown', onKey);
    window.addEventListener('focus', focus);
    window.addEventListener('paste', paste);
    const timer = window.setInterval(() => setNow(Date.now() / 1000), 30_000);
    return () => {
      cancelled = true;
      void captureSubscription.then(unlisten => unlisten(), () => undefined);
      void notificationSubscription.then(unlisten => unlisten(), () => undefined);
      void dragSubscription.then(unlisten => unlisten(), () => undefined);
      window.removeEventListener('contextmenu', onContextMenu);
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('focus', focus);
      window.removeEventListener('paste', paste);
      window.clearInterval(timer);
    };
  }, [importCapture, receiveCapture, refresh, contextMenu.open]);

  // Searches saved page text in the background as you type.
  useEffect(() => {
    const value = search.trim();
    if (value.length < 3) { setTextHits(new Set()); return; }
    let live = true;
    const timer = window.setTimeout(() => {
      void tracker.searchSavedText(value).then(ids => { if (live) setTextHits(new Set(ids)); }).catch(() => undefined);
    }, 250);
    return () => { live = false; window.clearTimeout(timer); };
  }, [search]);

  useEffect(() => {
    if (!feedback) return;
    const timer = window.setTimeout(() => setFeedback(''), 3800);
    return () => window.clearTimeout(timer);
  }, [feedback]);

  const applications = dashboard.applications;
  const query = search.trim().toLowerCase();
  const localMatch = (item: Application) => [item.title, item.organization, item.sourceUrl, item.applicationUrl, item.notes,
    item.category, ...item.checklist.map(entry => entry.label), ...item.recommenders.map(person => person.name)]
    .some(value => value?.toLowerCase().includes(query));
  const visible = applications
    .filter(item => hasFilter(item, filter, now) && (!category || item.category === category)
      && (!query || localMatch(item) || textHits.has(item.id)))
    .sort((a, b) => {
      if ((a.status === 'submitted') !== (b.status === 'submitted')) return a.status === 'submitted' ? 1 : -1;
      return (a.deadlineAt ?? Number.MAX_SAFE_INTEGER) - (b.deadlineAt ?? Number.MAX_SAFE_INTEGER)
        || b.updatedAt - a.updatedAt;
    });
  const dueSoon = applications.filter(item => hasFilter(item, 'week', now)).length;
  const categories = [...applications.reduce((counts, item) => item.category
    ? counts.set(item.category, (counts.get(item.category) ?? 0) + 1) : counts, new Map<string, number>())]
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
  const categoryNames = categories.map(([name]) => name);
  const missingCategory = applications.filter(item => !item.category).map(item => item.id).sort().join(',');
  const groups = duplicateGroups(applications, ignoredPairs);

  // Startup backfill and new saves: any application without a category gets one (once per set of ids).
  useEffect(() => {
    if (!loaded || !missingCategory || categorizeAttempt.current === missingCategory) return;
    categorizeAttempt.current = missingCategory;
    setOrganizing(true);
    void tracker.categorizeMissing()
      .then(count => count ? refresh() : undefined)
      .catch(() => undefined)
      .finally(() => setOrganizing(false));
  }, [loaded, missingCategory, refresh]);

  useEffect(() => {
    if (category && !categories.some(([name]) => name === category)) setCategory(null);
  }, [category, categories]);

  const groupOf = new Map(groups.flatMap(group => group.members.map(item => [item.id, group] as const)));
  const trackedMatch = (capture: Capture) => capture.kind === 'opportunity' ? findDuplicates({
    title: capture.analysis?.title ?? capture.sourceTitle ?? '', organization: capture.analysis?.organization ?? null,
    applicationUrl: null, deadline: null,
  }, capture.sourceUrl, applications)[0] : undefined;
  const todayLabel = new Intl.DateTimeFormat('en', { weekday: 'long', month: 'long', day: 'numeric' }).format(now * 1000);
  const currentApplication = dialog && 'id' in dialog ? applications.find(item => item.id === dialog.id) : undefined;

  async function pickImage() {
    try {
      const path = await open({ multiple: false, filters: [{ name: 'Images', extensions: ['png', 'jpg', 'jpeg', 'webp'] }] });
      if (typeof path === 'string') await importCapture([path], importKind);
    } catch (error) {
      setProblem(errorText(error));
    }
  }

  async function changeStatus(item: Application, status: Status) {
    try {
      setProblem('');
      await tracker.status(item.id, status);
      await refresh();
    } catch (error) {
      setProblem(errorText(error));
    }
  }

  async function toggleSubmitted(item: Application, checked: boolean) {
    setProblem('');
    await tracker.submitted(item.id, checked);
    await refresh();
  }

  async function deleteApplication(id: string) {
    await tracker.deleteApplication(id);
    setDashboard(current => ({
      ...current, applications: current.applications.filter(item => item.id !== id),
    }));
    setSelected(current => { const next = new Set(current); next.delete(id); return next; });
    setDialog(null);
    setProblem('');
    setFeedback('Application deleted.');
    await refresh();
  }

  function guarded(task: () => Promise<unknown>) {
    setProblem('');
    void task().catch(error => setProblem(errorText(error)));
  }

  function askDelete(items: Application[]) {
    if (!items.length) return;
    const single = items.length === 1;
    setConfirm({
      title: single ? `Delete “${items[0].title}”?` : `Delete ${items.length} applications?`,
      message: (single ? 'This application' : 'These applications') + ', ' + (single ? 'its' : 'their')
        + ' saved screenshots, page archives, and reminders will be removed from this device. This can’t be undone.',
      action: single ? 'Delete application' : `Delete ${items.length} applications`,
      run: async () => {
        for (const item of items) await tracker.deleteApplication(item.id);
        setSelected(new Set());
        setFeedback(single ? 'Application deleted.' : `${items.length} applications deleted.`);
        await refresh();
      },
    });
  }

  function askDiscard(items: Capture[]) {
    if (!items.length) return;
    const single = items.length === 1;
    setConfirm({
      title: single ? 'Discard this capture?' : `Discard ${items.length} captures?`,
      message: 'The screenshot and page details will be removed from Pending review. This can’t be undone.',
      action: single ? 'Discard capture' : 'Discard all',
      run: async () => {
        for (const item of items) await tracker.discard(item.id);
        setFeedback(single ? 'Capture discarded.' : `${items.length} captures discarded.`);
        await refresh();
      },
    });
  }

  async function setStatusFor(items: Application[], status: Status) {
    for (const item of items) await tracker.status(item.id, status);
    if (items.length > 1) setFeedback(`${items.length} applications marked ${STATUS[status].toLowerCase()}.`);
    await refresh();
  }

  function ignoreGroup(group: DuplicateGroup) {
    const next = new Set(ignoredPairs);
    for (const a of group.members) for (const b of group.members) if (a.id !== b.id) next.add(pairKey(a.id, b.id));
    saveIgnoredPairs(next);
    setIgnoredPairs(next);
  }

  async function mergeInto(keep: Application, others: Application[]) {
    await tracker.merge(keep.id, others.map(item => item.id));
    setSelected(new Set());
    setFeedback(`Merged ${others.length + 1} into “${keep.title}”.`);
    await refresh();
  }

  function manualGroup(items: Application[]): DuplicateGroup {
    const members = [...items].sort((a, b) => a.createdAt - b.createdAt);
    return { key: members.map(item => item.id).join(','), members, reason: 'Selected by you' };
  }

  function addToGoogleCalendar(item: Application) {
    const url = googleCalendarUrl(item);
    if (!url) { setProblem('Add a deadline first.'); return; }
    guarded(async () => {
      await tracker.openLink(url);
      setFeedback('Google Calendar opened in your browser. Check the event and press Save.');
    });
  }

  function addToCalendar(items: Application[]) {
    const dated = items.filter(item => item.deadlineAt !== null);
    if (!dated.length) { setProblem('Add a deadline first.'); return; }
    guarded(async () => {
      const name = dated.length === 1 ? 'Deadline - ' + dated[0].title : 'Application deadlines';
      if (await tracker.saveCalendar(name, calendarFile(dated))) {
        setFeedback(dated.length === 1 ? 'Calendar event saved. Your calendar app will open it.' : `${dated.length} deadlines saved to a calendar file.`);
      }
    });
  }

  async function chooseStatus(item: Application, value: Status | Outcome) {
    if (value in OUTCOME) await tracker.setOutcome(item.id, value as Outcome);
    else if (value === 'submitted' && item.outcome) await tracker.setOutcome(item.id, null);
    else await tracker.status(item.id, value as Status);
    await refresh();
  }

  function changeAppearance(next: Appearance, origin?: { x: number; y: number }) {
    const apply = () => flushSync(() => {
      applyTheme({ ...loadTheme(), appearance: next });
      setAppearance(next);
    });
    if (!origin || !document.startViewTransition || matchMedia('(prefers-reduced-motion: reduce)').matches) { apply(); return; }
    // Reveal the new theme as a circle growing from the button that was pressed.
    const transition = document.startViewTransition(apply);
    void transition.ready.then(() => {
      const radius = Math.hypot(Math.max(origin.x, innerWidth - origin.x), Math.max(origin.y, innerHeight - origin.y));
      document.documentElement.animate(
        { clipPath: [`circle(0px at ${origin.x}px ${origin.y}px)`, `circle(${radius}px at ${origin.x}px ${origin.y}px)`] },
        { duration: 620, easing: 'cubic-bezier(.22, 1, .36, 1)', pseudoElement: '::view-transition-new(root)' },
      );
    }).catch(() => undefined);
  }

  function selectRow(item: Application, event: React.MouseEvent) {
    if (event.shiftKey && anchor) {
      const ids = visible.map(entry => entry.id);
      const [from, to] = [ids.indexOf(anchor), ids.indexOf(item.id)].sort((a, b) => a - b);
      if (from >= 0) {
        setSelected(new Set([...selected, ...ids.slice(from, to + 1)]));
        return;
      }
    }
    const next = new Set(selected);
    if (next.has(item.id)) next.delete(item.id); else next.add(item.id);
    setSelected(next);
    setAnchor(item.id);
  }

  function rowMenu(item: Application): MenuItem[] {
    const group = selected.has(item.id) && selected.size > 1
      ? applications.filter(entry => selected.has(entry.id)) : null;
    if (group) {
      return [
        { heading: `${group.length} applications selected` },
        ...(Object.entries(STATUS) as [Status, string][]).map(([value, label]) => ({
          label: 'Mark as ' + label.toLowerCase(), icon: value === 'submitted' ? <CheckCircle2 size={14} /> : <CircleDot size={14} />,
          onSelect: () => guarded(() => setStatusFor(group, value)),
        })),
        'separator',
        { label: `Merge ${group.length} applications…`, icon: <Combine size={14} />, onSelect: () => setMergeGroups([manualGroup(group)]) },
        { label: 'Move to category…', icon: <FolderInput size={14} />, onSelect: () => setCategorySheet({ mode: 'move', ids: group.map(entry => entry.id), current: null }) },
        { label: 'Deselect all', icon: <X size={14} />, shortcut: 'Esc', onSelect: () => setSelected(new Set()) },
        'separator',
        { label: `Delete ${group.length} applications…`, icon: <Trash2 size={14} />, danger: true, shortcut: 'Del', onSelect: () => askDelete(group) },
      ];
    }
    const link = item.applicationUrl || item.sourceUrl;
    return [
      { label: 'Open details', icon: <Eye size={14} />, shortcut: 'Enter', onSelect: () => setDialog({ type: 'detail', id: item.id }) },
      { label: 'Edit…', icon: <Pencil size={14} />, onSelect: () => setDialog({ type: 'form', id: item.id }) },
      'separator',
      { label: 'Open application page', icon: <ExternalIcon size={14} />, disabled: !item.applicationUrl,
        onSelect: () => guarded(() => tracker.openLink(item.applicationUrl!)) },
      { label: 'Open original listing', icon: <Globe size={14} />, disabled: !item.sourceUrl,
        onSelect: () => guarded(() => tracker.openLink(item.sourceUrl!)) },
      { label: 'Copy link', icon: <Copy size={14} />, disabled: !link,
        onSelect: () => guarded(async () => { await writeText(link!); setFeedback('Link copied.'); }) },
      'separator',
      { heading: 'Status' },
      ...(Object.entries(STATUS) as [Status, string][]).map(([value, label]) => ({
        label, checked: item.status === value && (value !== 'submitted' || !item.outcome), icon: <Circle size={14} />,
        onSelect: () => guarded(() => chooseStatus(item, value)),
      })),
      { heading: 'Result' },
      ...(Object.entries(OUTCOME) as [Outcome, string][]).map(([value, label]) => ({
        label, checked: item.outcome === value, icon: <Circle size={14} />,
        onSelect: () => guarded(() => chooseStatus(item, value)),
      })),
      'separator',
      { label: 'Add to Google Calendar', icon: <CalendarPlus size={14} />, disabled: item.deadlineAt === null, onSelect: () => addToGoogleCalendar(item) },
      { label: 'Download calendar file (.ics)…', icon: <CalendarPlus size={14} />, disabled: item.deadlineAt === null, onSelect: () => addToCalendar([item]) },
      ...(groupOf.has(item.id) ? [{ label: 'Review possible duplicates…', icon: <CopyCheck size={14} />,
        onSelect: () => setMergeGroups([groupOf.get(item.id)!]) }] : []),
      { label: 'Move to category…', icon: <FolderInput size={14} />, onSelect: () => setCategorySheet({ mode: 'move', ids: [item.id], current: item.category }) },
      { label: 'Update from screenshot…', icon: <ListChecks size={14} />, onSelect: () => openImport('opportunity', item.id) },
      { label: 'Add submission receipt…', icon: <Upload size={14} />, onSelect: () => openImport('submission') },
      { label: selected.has(item.id) ? 'Deselect' : 'Select', icon: <SquareCheck size={14} />, shortcut: 'Ctrl+Click',
        onSelect: () => { const next = new Set(selected); if (next.has(item.id)) next.delete(item.id); else next.add(item.id); setSelected(next); setAnchor(item.id); } },
      'separator',
      { label: 'Delete application…', icon: <Trash2 size={14} />, danger: true, shortcut: 'Del', onSelect: () => askDelete([item]) },
    ];
  }

  function captureMenu(item: Capture): MenuItem[] {
    return [
      { label: 'Review capture', icon: <Eye size={14} />, shortcut: 'Enter', onSelect: () => setDialog({ type: 'review', id: item.id }) },
      ...(trackedMatch(item) ? [{ label: 'Open tracked application', icon: <CopyCheck size={14} />,
        onSelect: () => setDialog({ type: 'detail', id: trackedMatch(item)!.application.id }) }] : []),
      { label: 'Open source page', icon: <Globe size={14} />, disabled: !item.sourceUrl,
        onSelect: () => guarded(() => tracker.openLink(item.sourceUrl!)) },
      { label: 'Copy source link', icon: <Copy size={14} />, disabled: !item.sourceUrl,
        onSelect: () => guarded(async () => { await writeText(item.sourceUrl!); setFeedback('Link copied.'); }) },
      'separator',
      { label: 'Discard capture…', icon: <Trash2 size={14} />, danger: true, onSelect: () => askDiscard([item]) },
      { label: 'Discard all pending…', icon: <Trash2 size={14} />, danger: true, disabled: dashboard.pending.length < 2,
        onSelect: () => askDiscard(dashboard.pending) },
    ];
  }

  backgroundMenu.current = () => [
    { label: 'Add application…', icon: <Plus size={14} />, shortcut: 'Ctrl+N', onSelect: () => setDialog({ type: 'form' }) },
    { label: 'Import image…', icon: <Upload size={14} />, shortcut: 'Ctrl+I', onSelect: () => openImport() },
    { label: 'Paste screenshot', icon: <ClipboardPaste size={14} />, shortcut: 'Ctrl+V', onSelect: () => void importCapture('clipboard', 'opportunity') },
    'separator',
    ...(view === 'applications' && visible.length ? [
      { label: 'Select all', icon: <SquareCheck size={14} />, shortcut: 'Ctrl+A', onSelect: () => setSelected(new Set(visible.map(item => item.id))) },
    ] : []),
    { label: 'Search', icon: <Search size={14} />, shortcut: 'Ctrl+F', onSelect: focusSearch },
    { label: 'Refresh', icon: <RefreshCw size={14} />, shortcut: 'Ctrl+R', onSelect: () => void refresh() },
    { label: 'Export deadlines to calendar…', icon: <CalendarPlus size={14} />,
      disabled: !applications.some(item => item.deadlineAt !== null && item.status !== 'submitted'),
      onSelect: () => addToCalendar(applications.filter(item => item.status !== 'submitted')) },
    { label: 'Back up data…', icon: <DatabaseBackup size={14} />, onSelect: () => guarded(async () => {
      const folder = await tracker.exportBackup();
      if (folder) setFeedback('Backup saved to ' + folder);
    }) },
    'separator',
    { heading: 'Appearance' },
    { label: 'Automatic', icon: <Monitor size={14} />, checked: appearance === 'system', onSelect: () => changeAppearance('system') },
    { label: 'Light', icon: <Sun size={14} />, checked: appearance === 'light', onSelect: () => changeAppearance('light') },
    { label: 'Dark', icon: <Moon size={14} />, checked: appearance === 'dark', onSelect: () => changeAppearance('dark') },
    'separator',
    { label: 'Settings', icon: <Settings2 size={14} />, shortcut: 'Ctrl+,', onSelect: () => navigate('settings') },
  ];

  function focusSearch() {
    if (view !== 'applications') navigate('applications');
    window.setTimeout(() => { searchRef.current?.focus(); searchRef.current?.select(); }, 0);
  }

  shortcuts.current = event => {
    if (dialogRef.current || confirm || document.querySelector('dialog[open]')) return;
    if (event.key === 'Escape' && (leftDrawer || rightDrawer)) { setLeftDrawer(false); setRightDrawer(false); return; }
    const typing = !!editableTarget(event.target) || event.target instanceof HTMLSelectElement;
    const ctrl = event.ctrlKey || event.metaKey;
    const key = event.key.toLowerCase();
    if (ctrl && key === 'f') { event.preventDefault(); focusSearch(); return; }
    if (typing) { if (event.key === 'Escape' && event.target === searchRef.current) { setSearch(''); searchRef.current?.blur(); } return; }
    if (ctrl && key === 'n') { event.preventDefault(); setDialog({ type: 'form' }); }
    else if (ctrl && key === 'i') { event.preventDefault(); openImport(); }
    else if (ctrl && key === ',') { event.preventDefault(); navigate('settings'); }
    else if (ctrl && key === 'r') { event.preventDefault(); void refresh(); }
    else if (ctrl && key === 'a' && view === 'applications') { event.preventDefault(); setSelected(new Set(visible.map(item => item.id))); }
    else if ((event.key === 'Delete' || event.key === 'Backspace') && selected.size && view === 'applications') {
      event.preventDefault();
      askDelete(applications.filter(item => selected.has(item.id)));
    } else if (event.key === 'Escape' && selected.size) setSelected(new Set());
  };

  function openImport(kind: CaptureKind = 'opportunity', target: string | null = null) {
    setProblem('');
    setImportKind(kind);
    setImportTarget(target);
    setDialog({ type: 'import' });
  }

  function afterSave(id?: string, message?: string) {
    setDialog(null);
    setProblem('');
    setFeedback(message ?? (id ? 'Application saved.' : 'Capture discarded.'));
    void refresh();
  }

  function navigate(next: View) {
    setView(next);
    setLeftDrawer(false);
    setRightDrawer(false);
    setCategory(null);
    setProblem('');
    setSelected(new Set());
  }

  const hasRight = view === 'applications';
  const leftShown = compactLeft ? leftDrawer : leftDocked;
  const rightShown = hasRight && (compactRight ? rightDrawer : rightDocked);
  useSlidingIndicator(filtersRef, 'button[aria-pressed="true"]', `${filter}|${view}|${applications.length > 0}`);
  useSlidingIndicator(workspaceNavRef, '.nav-link.selected', `${view}|${category}|${leftShown}`);
  useSlidingIndicator(categoryNavRef, '.nav-link.selected', `${view}|${category}|${categories.length}|${leftShown}`);
  const toggleLeft = () => { if (compactLeft) { setRightDrawer(false); setLeftDrawer(open => !open); } else setLeftDocked(open => !open); };
  const toggleRight = () => { if (compactRight) { setLeftDrawer(false); setRightDrawer(open => !open); } else setRightDocked(open => !open); };
  const title = view === 'applications' ? category ?? 'Applications' : view === 'pending' ? 'Pending review' : 'Settings';
  const unfinishedCount = applications.filter(item => item.status !== 'submitted').length;
  const showWeek = () => {
    navigate('applications');
    setFilter('week');
    window.setTimeout(() => document.querySelector('.list-panel')?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 50);
  };

  return (
    <div className="app-frame" data-tauri-drag-region>
      <nav className="rail" aria-label="Quick navigation" data-tauri-drag-region>
        <span className="rail-logo" title="Application Tracker" data-tauri-drag-region><Logo size={38} /></span>
        <button type="button" className={view === 'applications' && !category ? 'rail-button active' : 'rail-button'} title="Applications"
          aria-label="Applications" onClick={() => navigate('applications')}><LayoutGrid size={18} /></button>
        <button type="button" className={view === 'pending' ? 'rail-button active' : 'rail-button'} title="Pending review"
          aria-label="Pending review" onClick={() => navigate('pending')}><Inbox size={18} />
          {!!dashboard.pending.length && <i className="rail-dot" />}</button>
        <span className="rail-rule" />
        <button type="button" className="rail-button" title="Import image (Ctrl+I)" aria-label="Import image" onClick={() => openImport()}><Upload size={18} /></button>
        <button type="button" className={view === 'applications' && filter === 'week' ? 'rail-button active' : 'rail-button'}
          title="Due this week" aria-label="Due this week" onClick={showWeek}><CalendarClock size={18} /></button>
        <button type="button" className="rail-button" title="Search (Ctrl+F)" aria-label="Search" onClick={focusSearch}><Search size={18} /></button>
        <span className="rail-spacer" data-tauri-drag-region />
        <button type="button" className="rail-button" aria-label="Toggle dark mode"
          title={appearance === 'dark' ? 'Switch to light' : 'Switch to dark'}
          onClick={event => changeAppearance(document.documentElement.dataset.theme === 'dark'
            || (appearance === 'system' && matchMedia('(prefers-color-scheme: dark)').matches) ? 'light' : 'dark',
            { x: event.clientX, y: event.clientY })}>
          {appearance === 'dark' ? <Sun size={18} /> : <Moon size={18} />}</button>
        <button type="button" className={view === 'settings' ? 'rail-button rail-settings active' : 'rail-button rail-settings'} title="Settings (Ctrl+,)"
          aria-label="Settings" onClick={() => navigate('settings')}><Settings2 size={19} /></button>
      </nav>

      <div className="app-window">
        <header className="topbar" data-tauri-drag-region>
          <p className="crumbs" data-tauri-drag-region>
            <button type="button" className="panel-toggle" aria-pressed={leftShown} title={leftShown ? 'Hide sidebar' : 'Show sidebar'}
              aria-label={leftShown ? 'Hide sidebar' : 'Show sidebar'} onClick={toggleLeft}><PanelLeft size={17} /></button>
            <span className="crumb-root">Tracker /</span> <strong>{title}</strong></p>
          <label className="search global-search"><Search size={16} /><input ref={searchRef} type="search" placeholder="Search applications, notes, saved pages"
            aria-label="Search applications" value={search} onChange={event => { setSearch(event.target.value); if (view !== 'applications') navigate('applications'); }} />
            <kbd>Ctrl F</kbd></label>
          <div className="actions">
            <button type="button" className="button outline" title="Due this week" aria-pressed={view === 'applications' && filter === 'week'} onClick={showWeek}>
              <CalendarClock size={15} /> Due this week{dueSoon > 0 && <span className="count-badge">{dueSoon}</span>}</button>
            <button type="button" className="button outline" title="Import image (Ctrl+I)" onClick={() => openImport()}><Upload size={15} /> Import</button>
            <button type="button" className="button ink" onClick={() => setDialog({ type: 'form' })}><Plus size={16} /> Add application</button>
            {hasRight && <button type="button" className="panel-toggle" aria-pressed={rightShown} onClick={toggleRight}
              title={rightShown ? 'Hide Next up panel' : 'Show Next up panel'} aria-label={rightShown ? 'Hide Next up panel' : 'Show Next up panel'}>
              <PanelRight size={17} /></button>}
            <span className="topbar-divider" />
            <WindowControls />
          </div>
        </header>

        <div className={['window-body', hasRight && 'has-right', !leftShown && 'left-closed', !rightShown && 'right-closed',
          compactLeft && 'compact-left', compactRight && 'compact-right'].filter(Boolean).join(' ')}>
          <div className="panel-slot left" inert={!leftShown}>
          <aside className="sidebar">
            <div className="sidebar-head">
              <h2>Workspace</h2>
              <span className="muted">{applications.length} saved</span>
              <button type="button" className="icon-button sidebar-close" title="Hide sidebar" aria-label="Hide sidebar" onClick={toggleLeft}>
                <PanelLeftClose size={16} /></button>
            </div>
            <button type="button" className="new-item" onClick={() => setDialog({ type: 'form' })}><Plus size={15} /> New application</button>
            <nav aria-label="Workspace" ref={workspaceNavRef}>
              <button type="button" className={view === 'applications' && !category ? 'nav-link selected' : 'nav-link'}
                aria-current={view === 'applications' && !category ? 'page' : undefined} onClick={() => navigate('applications')}>
                <Layers size={16} /><span className="nav-text">Applications</span><span className="nav-tally">{unfinishedCount}</span>
              </button>
              <button type="button" className={view === 'pending' ? 'nav-link selected' : 'nav-link'}
                aria-current={view === 'pending' ? 'page' : undefined} onClick={() => navigate('pending')}>
                <Inbox size={16} /><span className="nav-text">Pending review</span>
                {!!dashboard.pending.length && <span className="nav-count">{dashboard.pending.length}</span>}
              </button>
              <button type="button" className={view === 'settings' ? 'nav-link selected' : 'nav-link'}
                aria-current={view === 'settings' ? 'page' : undefined} onClick={() => navigate('settings')}>
                <Settings2 size={16} /><span className="nav-text">Settings</span>
              </button>
            </nav>
            {(categories.length > 0 || organizing) && <>
              <p className="sidebar-label">Categories{organizing && <span className="organizing"> · organizing…</span>}</p>
              <nav aria-label="Categories" className="category-nav" ref={categoryNavRef}>
                {categories.map(([name, count]) => <button type="button" key={name}
                  className={view === 'applications' && category === name ? 'nav-link tree selected' : 'nav-link tree'}
                  aria-current={view === 'applications' && category === name ? 'page' : undefined}
                  onClick={() => { navigate('applications'); setCategory(name); }}
                  onContextMenu={event => {
                    event.preventDefault();
                    contextMenu.open(event.clientX, event.clientY, [
                      { label: 'Show applications', icon: <Eye size={14} />, onSelect: () => { navigate('applications'); setCategory(name); } },
                      { label: 'Rename category…', icon: <Pencil size={14} />, onSelect: () => setCategorySheet({ mode: 'rename', from: name }) },
                    ]);
                  }}>
                  <span className={'cat-icon tone-' + categoryTone(name)}>{categoryIcon(name)}</span>
                  <span className="nav-text">{name}</span><span className="nav-tally">{count}</span>
                </button>)}
              </nav>
            </>}
            <div className="sidebar-bottom">
              <p className="sidebar-label">Quick actions</p>
              <button type="button" className="nav-link" onClick={() => navigate('settings')}><Globe size={16} /><span className="nav-text">Set up Chrome capture</span></button>
              <button type="button" className="nav-link" onClick={() => void importCapture('clipboard', 'opportunity')}><ClipboardPaste size={16} /><span className="nav-text">Paste a screenshot</span></button>
              <button type="button" className="nav-link" onClick={() => guarded(async () => {
                const folder = await tracker.exportBackup();
                if (folder) setFeedback('Backup saved to ' + folder);
              })}><DatabaseBackup size={16} /><span className="nav-text">Back up data</span></button>
              <div className="storage-card">
                <span className="storage-top"><span className="live-dot" /> Stored on this device</span>
                <span className="storage-bar"><span style={{ width: `${applications.length ? Math.round((applications.length - unfinishedCount) / applications.length * 100) : 0}%` }} /></span>
                <span className="storage-meta"><span>{applications.length - unfinishedCount} of {applications.length} submitted</span>
                  <button type="button" className="text-button" onClick={() => { navigate('applications'); setFilter('submitted'); }}>View</button></span>
              </div>
            </div>
          </aside>
          </div>

          <main className="workspace">
            <header className="workspace-header">
              <h1>{view === 'applications' && category ? <span className={'cat-icon tone-' + categoryTone(category)}>{categoryIcon(category)}</span>
                : view === 'pending' ? <Inbox size={18} /> : view === 'settings' ? <Settings2 size={18} /> : <LayoutGrid size={18} />}{title}</h1>
              <span className="header-meta">
                <span><Clock size={14} /> {todayLabel}</span>
                {view === 'applications' && <span className="live-pill"><i /> On device</span>}
              </span>
            </header>

            <div className="view-stage" key={view + ':' + (category ?? '')}>
            {problem && !dialog && <p className="note error" role="alert">{problem}</p>}

            {view === 'applications' && <>
              {applications.length > 0 && <>
                <div className="section-head"><h2>Overview</h2>
                  {filter !== 'all' && <button type="button" className="chip-button" onClick={() => setFilter('all')}><X size={13} /> Clear filter</button>}</div>
                <StatCards applications={applications} now={now} filter={filter} onFilter={setFilter} />
                <div className="section-head"><h2>Pipeline</h2><span className="muted small"><Layers size={13} /> {unfinishedCount} open</span></div>
                <Pipeline applications={applications} now={now} filter={filter} onFilter={setFilter} />
                <div className="chart-grid">
                  <PipelineChart applications={applications} />
                  <ResultsChart applications={applications} filter={filter} onFilter={setFilter} />
                </div>
              </>}
              {groups.length > 0 && <div className="duplicate-banner" role="status">
                <span className="duplicate-banner-icon"><CopyCheck size={17} /></span>
                <span><strong>{groups.length === 1 ? '1 possible duplicate' : `${groups.length} possible duplicates`}</strong>
                  <span className="item-secondary">{groups.reduce((sum, group) => sum + group.members.length, 0)} applications look like the same opportunity saved more than once.</span></span>
                <button type="button" className="button small" onClick={() => setMergeGroups(groups)}>Review</button>
              </div>}
              <section className="list-panel" aria-label="Application list">
                <div className="list-toolbar">
                  <h2>{category ?? 'All applications'} <span className="muted">{visible.length}</span></h2>
                  <div className="filters" role="group" aria-label="Deadline and status filters" ref={filtersRef}>
                    {FILTERS.map(option => <button type="button" key={option.id} aria-pressed={option.id === filter}
                      onClick={() => setFilter(option.id)}>{option.label}</button>)}
                  </div>
                </div>
            {loaded && !visible.length ? <div className="empty">
              <span className="empty-icon"><Inbox size={28} strokeWidth={1.6} /></span>
              <h2>{applications.length ? 'No matching applications' : 'No applications yet'}</h2>
              <p>{applications.length ? 'Try changing the search or filter.'
                : 'Capture a page in Chrome, import a screenshot, or add an application by hand.'}</p>
              {!applications.length && <button type="button" className="text-button" onClick={() => navigate('settings')}>
                Set up Chrome capture <ArrowRight size={15} /></button>}
            </div> : <table className="application-table">
              <thead><tr><th scope="col">Application</th><th scope="col">Deadline</th><th scope="col">Status</th><th scope="col"><span className="sr-only">Actions</span></th></tr></thead>
              <tbody>{visible.map((item, index) => {
                const relative = item.status === 'submitted' ? null : relativeDeadline(item.deadlineAt, now);
                const overdue = hasFilter(item, 'overdue', now);
                const soon = !overdue && hasFilter(item, 'week', now);
                const interactive = (target: EventTarget) => target instanceof Element && !!target.closest('button, input, select, a');
                return <tr key={item.id} aria-selected={selected.has(item.id)} style={{ '--i': Math.min(index, 10) } as React.CSSProperties}
                  className={[item.status === 'submitted' && 'is-done', selected.has(item.id) && 'selected',
                    contextMenu.menu && contextMenuTarget === item.id && 'menu-open'].filter(Boolean).join(' ') || undefined}
                  onClick={event => {
                    if (interactive(event.target)) return;
                    if (event.ctrlKey || event.metaKey || event.shiftKey) selectRow(item, event);
                    else if (selected.size) { setSelected(new Set()); }
                    else setDialog({ type: 'detail', id: item.id });
                  }}
                  onDoubleClick={event => { if (!interactive(event.target)) setDialog({ type: 'form', id: item.id }); }}
                  onContextMenu={event => {
                    event.preventDefault();
                    setContextMenuTarget(item.id);
                    contextMenu.open(event.clientX, event.clientY, rowMenu(item));
                  }}>
                <td><span className="row-main"><OrgAvatar name={item.organization || item.title} />
                  <span className="row-text"><button className="item-title" type="button" onClick={() => setDialog({ type: 'detail', id: item.id })}>{item.title}</button>
                  {groupOf.has(item.id) && <button type="button" className="dup-badge" title="Looks like another saved application"
                    onClick={() => setMergeGroups([groupOf.get(item.id)!])}>Duplicate?</button>}
                  {(item.organization || (!category && item.category)) && <span className="item-secondary">
                    {[item.organization, !category && item.category].filter(Boolean).join(' · ')}</span>}
                  {query && !localMatch(item) && textHits.has(item.id) && <span className="text-hit">Found in saved page</span>}</span></span></td>
                <td><span className={overdue ? 'deadline overdue' : 'deadline'}>
                  {item.deadline ? deadlineLabel(item.deadline) : '—'}
                </span>
                {relative && <span className={'deadline-relative' + (overdue ? ' overdue' : soon ? ' soon' : '')}>{relative}</span>}
                {item.checklist.length > 0 && <span className={'progress-chip' + (item.checklist.every(entry => entry.done) ? ' complete' : '')}
                  title="Documents ready"><ListChecks size={11} />{item.checklist.filter(entry => entry.done).length}/{item.checklist.length}</span>}</td>
                <td><span className={'status-chip ' + (item.outcome ?? item.status)}>
                  <select aria-label={item.title + ' status'} value={item.outcome ?? item.status}
                    onChange={event => guarded(() => chooseStatus(item, event.target.value as Status | Outcome))}>
                    {Object.entries(STATUS).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
                    <optgroup label="Result">
                      {Object.entries(OUTCOME).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
                    </optgroup>
                  </select><ChevronDown size={13} />
                </span></td>
                <td><span className="row-actions">
                  {(item.applicationUrl || item.sourceUrl) && <button
                    className="icon-button" type="button" aria-label={'Open link for ' + item.title} title="Open link"
                    onClick={() => void tracker.openLink((item.applicationUrl || item.sourceUrl)!)
                      .catch(error => setProblem(errorText(error)))}><ExternalIcon size={16} /></button>}
                  <button className="icon-button" type="button" aria-label={'More actions for ' + item.title} title="More actions"
                    aria-haspopup="menu" onClick={event => {
                      const box = event.currentTarget.getBoundingClientRect();
                      setContextMenuTarget(item.id);
                      contextMenu.open(box.right - 220, box.bottom + 4, rowMenu(item));
                    }}><MoreHorizontal size={17} /></button>
                </span></td>
              </tr>;
              })}</tbody>
            </table>}
          </section>
          {selected.size > 0 && <div className="selection-bar" role="toolbar" aria-label="Selected applications">
            <strong>{selected.size} selected</strong>
            <button type="button" className="button small" onClick={() => guarded(() =>
              setStatusFor(applications.filter(item => selected.has(item.id)), 'submitted'))}><CheckCircle2 size={14} /> Mark submitted</button>
            {selected.size > 1 && <button type="button" className="button small" onClick={() =>
              setMergeGroups([manualGroup(applications.filter(item => selected.has(item.id)))])}><Combine size={14} /> Merge</button>}
            <button type="button" className="button small" onClick={() =>
              setCategorySheet({ mode: 'move', ids: [...selected], current: null })}><FolderInput size={14} /> Category</button>
            <button type="button" className="button small danger" onClick={() =>
              askDelete(applications.filter(item => selected.has(item.id)))}><Trash2 size={14} /> Delete</button>
            <button type="button" className="icon-button" aria-label="Clear selection" title="Clear selection (Esc)"
              onClick={() => setSelected(new Set())}><X size={16} /></button>
          </div>}
          {applications.length > 0 && <p className="hint">Tip: right-click an application for quick actions · Ctrl+Click to select several</p>}
        </>}

        {view === 'pending' && <section className="list-panel">
          {dashboard.pending.length > 1 && <div className="list-toolbar">
            <span className="muted">{dashboard.pending.length} captures waiting</span>
            <button type="button" className="text-button danger" onClick={() => askDiscard(dashboard.pending)}>Discard all</button>
          </div>}
          {dashboard.pending.length ? <ul className="capture-list">
            {dashboard.pending.map(item => <li key={item.id} onContextMenu={event => {
              event.preventDefault();
              contextMenu.open(event.clientX, event.clientY, captureMenu(item));
            }}>
              <span className="attachment-icon"><FileImage size={19} /></span>
              <span><strong>{item.sourceTitle || (item.kind === 'submission' ? 'Submission screenshot' : 'Opportunity screenshot')}</strong>
                <span className="item-secondary">{SOURCE[item.source]} · {dateLabel(item.createdAt)}</span>
                {item.kind === 'opportunity' && receiptEvidence([item.sourceTitle, item.analysis?.text].filter(Boolean).join(' ')).length > 0
                  ? <span className="tracked-chip receipt">Looks like a submission receipt</span>
                  : trackedMatch(item) && <button type="button" className="tracked-chip"
                  onClick={() => setDialog({ type: 'detail', id: trackedMatch(item)!.application.id })}>
                  <CopyCheck size={12} /> Already tracked: {trackedMatch(item)!.application.title}</button>}</span>
              <span className="row-actions">
                <button className="icon-button" type="button" aria-label="Discard capture" title="Discard"
                  onClick={() => askDiscard([item])}><Trash2 size={16} /></button>
                <button className="button small tinted" type="button" onClick={() => setDialog({ type: 'review', id: item.id })}>Review <ArrowRight size={15} /></button>
              </span>
            </li>)}
          </ul> : <div className="empty"><span className="empty-icon"><Inbox size={27} /></span>
            <h2>No captures waiting</h2><p>Saved captures appear here until you review them.</p></div>}
        </section>}

        {view === 'settings' && <SettingsView />}
            </div>
          </main>
          <div className="panel-slot right" inert={!rightShown}>
          {view === 'applications' && <Inspector applications={applications} now={now} pending={dashboard.pending.length}
            onOpen={id => setDialog({ type: 'detail', id })} onEdit={id => setDialog({ type: 'form', id })}
            onLink={url => guarded(() => tracker.openLink(url))} onCalendar={addToGoogleCalendar}
            onReviewPending={() => navigate('pending')} onShowWeek={showWeek} />}
          </div>
          <button type="button" className={(compactLeft && leftDrawer) || (compactRight && rightDrawer && hasRight) ? 'panel-scrim show' : 'panel-scrim'}
            aria-label="Close panel" tabIndex={-1} onClick={() => { setLeftDrawer(false); setRightDrawer(false); }} />
        </div>
      </div>

      {dialog?.type === 'import' && <Modal title={importTarget ? 'Update from screenshot' : 'Import an image'}
        onClose={() => { setImportTarget(null); setDialog(null); }}>
        <div className="modal-body">
          {importTarget ? <p className="muted">Add a screenshot of the application portal, an email, or the listing for
            <strong> {applications.find(item => item.id === importTarget)?.title}</strong>. The AI checks it against the checklist and letters.</p>
            : <fieldset className="kind-switch"><legend>Capture type</legend>
            <label><input type="radio" name="captureKind" checked={importKind === 'opportunity'}
              onChange={() => setImportKind('opportunity')} /> Opportunity</label>
            <label><input type="radio" name="captureKind" checked={importKind === 'submission'}
              onChange={() => setImportKind('submission')} /> Submission receipt</label>
          </fieldset>}
          {problem && <div className="note error" role="alert">{problem}</div>}
          <button type="button" className={dragging ? 'import-zone active' : 'import-zone'} disabled={importing}
            onClick={() => void pickImage()}>
            <Upload size={24} /><strong>{importing ? 'Importing…' : 'Drop a file here or browse'}</strong><span>PNG, JPEG, or WebP</span>
          </button>
          <button type="button" className="button clipboard-action" disabled={importing}
            onClick={() => void importCapture('clipboard', importKind)}><Clipboard size={17} /> Paste from clipboard</button>
        </div>
      </Modal>}
      {dragging && !dialog && <div className="drop-overlay"><Upload size={34} /><p>Drop to import a screenshot</p></div>}
      {dialog?.type === 'form' && <EditApplication key={dialog.id ?? 'new'} item={currentApplication} categories={categoryNames}
        applications={applications} onView={id => setDialog({ type: 'detail', id })}
        onClose={() => setDialog(null)} onSaved={afterSave} />}
      {dialog?.type === 'review' && <Review key={dialog.id} id={dialog.id} applications={applications} attachTo={dialog.attachTo}
        onClose={() => setDialog(null)} onSaved={afterSave} />}
      {dialog?.type === 'detail' && currentApplication && <ApplicationDetail item={currentApplication}
        onClose={() => setDialog(null)} onEdit={() => setDialog({ type: 'form', id: currentApplication.id })}
        onAttach={() => openImport('submission')} onChanged={refresh}
        onUpdateFromScreenshot={() => openImport('opportunity', currentApplication.id)}
        onCalendar={() => addToCalendar([currentApplication])} onGoogleCalendar={() => addToGoogleCalendar(currentApplication)}
        onDelete={() => deleteApplication(currentApplication.id)}
        onOpenCapture={capture => setDialog({ type: 'attachment', capture, applicationId: currentApplication.id })} />}
      {dialog?.type === 'attachment' && <AttachmentView key={dialog.capture.id} capture={dialog.capture}
        onClose={() => setDialog({ type: 'detail', id: dialog.applicationId })} />}
      {confirm && <ConfirmSheet confirm={confirm} onClose={() => setConfirm(null)} />}
      {categorySheet && <CategorySheet state={categorySheet} categories={categoryNames}
        onClose={() => setCategorySheet(null)}
        onDone={async (name, message) => {
          if (categorySheet.mode === 'rename') {
            await tracker.renameCategory(categorySheet.from, name);
            if (category === categorySheet.from) setCategory(name);
          } else {
            await tracker.setCategory(categorySheet.ids, name);
            setSelected(new Set());
          }
          setCategorySheet(null);
          setFeedback(message);
          await refresh();
        }} />}
      {mergeGroups && <DuplicatesSheet groups={mergeGroups.filter(group => group.members.every(member =>
        applications.some(item => item.id === member.id)))} now={now}
        onMerge={mergeInto} onIgnore={ignoreGroup} onClose={() => setMergeGroups(null)} />}
      {feedback && <div className="toast" role="status" key={feedback}><Check size={15} /> {feedback}</div>}
      {contextMenu.menu && <ContextMenu menu={contextMenu.menu} onClose={() => { contextMenu.close(); setContextMenuTarget(null); }} />}
    </div>
  );
}

function DuplicatesSheet({ groups, now, onMerge, onIgnore, onClose }: {
  groups: DuplicateGroup[]; now: number;
  onMerge: (keep: Application, others: Application[]) => Promise<void>;
  onIgnore: (group: DuplicateGroup) => void;
  onClose: () => void;
}) {
  const [keep, setKeep] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState('');
  const [problem, setProblem] = useState('');
  const [handled, setHandled] = useState<Set<string>>(() => new Set());
  const open = groups.filter(group => !handled.has(group.key));
  useEffect(() => { if (!open.length) onClose(); }, [open.length, onClose]);
  function preferred(group: DuplicateGroup) {
    const rank = { submitted: 2, inProgress: 1, toApply: 0 } as const;
    return keep[group.key] ?? [...group.members].sort((a, b) => rank[b.status] - rank[a.status]
      || b.captureCount - a.captureCount || a.createdAt - b.createdAt)[0].id;
  }
  async function merge(group: DuplicateGroup) {
    const kept = group.members.find(item => item.id === preferred(group))!;
    setBusy(group.key);
    setProblem('');
    try {
      await onMerge(kept, group.members.filter(item => item.id !== kept.id));
      setHandled(current => new Set(current).add(group.key));
    } catch (error) {
      setProblem(errorText(error));
    } finally {
      setBusy('');
    }
  }
  return <Modal title={open.length > 1 ? `${open.length} possible duplicates` : 'Possible duplicate'} onClose={() => { if (!busy) onClose(); }} wide>
    <div className="modal-body">
      <p className="muted">Choose the one to keep. Merging moves every screenshot and page archive onto it, fills in any missing
        details (organization, links, deadline, notes) from the others, keeps the most advanced status, then removes the extras.</p>
      {problem && <p className="note error" role="alert">{problem}</p>}
      {open.map(group => <section className="dup-group" key={group.key} aria-label="Duplicate group">
        <header><CopyCheck size={15} /><strong>{group.reason}</strong><span className="muted">{group.members.length} applications</span></header>
        <div className="dup-options" role="radiogroup" aria-label="Application to keep">
          {group.members.map(item => {
            const chosen = preferred(group) === item.id;
            const link = item.applicationUrl || item.sourceUrl;
            return <label key={item.id} className={chosen ? 'dup-option chosen' : 'dup-option'}>
              <input type="radio" name={'keep-' + group.key} checked={chosen} onChange={() => setKeep({ ...keep, [group.key]: item.id })} />
              <span className="dup-option-body">
                <span className="dup-keep">{chosen ? 'Keep' : 'Merge into kept'}</span>
                <strong>{item.title}</strong>
                <span className="item-secondary">{item.organization || 'No organization'}</span>
                <span className="dup-facts">
                  <span>{item.deadline ? deadlineLabel(item.deadline) : 'No deadline'}{item.deadlineAt !== null && item.deadlineAt < now ? ' · closed' : ''}</span>
                  <span className={'status-chip static ' + item.status}>{STATUS[item.status]}</span>
                  <span>{item.captureCount} capture{item.captureCount === 1 ? '' : 's'}</span>
                  <span>Added {dateLabel(item.createdAt)}</span>
                  {link && <span className="dup-link" title={link}>{(() => { try { return new URL(link).host; } catch { return link; } })()}</span>}
                </span>
              </span>
            </label>;
          })}
        </div>
        <footer className="actions">
          <button type="button" className="text-button" disabled={!!busy} onClick={() => {
            onIgnore(group); setHandled(current => new Set(current).add(group.key));
          }}>Not duplicates</button>
          <button type="button" className="button primary small" disabled={!!busy} onClick={() => void merge(group)}>
            <Combine size={14} /> {busy === group.key ? 'Merging…' : `Merge ${group.members.length} into one`}</button>
        </footer>
      </section>)}
    </div>
  </Modal>;
}

type CategorySheetState = { mode: 'rename'; from: string } | { mode: 'move'; ids: string[]; current: string | null };

const CATEGORY_TONES = ['orange', 'green', 'pink', 'blue', 'purple', 'teal'];
function categoryTone(name: string) {
  let hash = 0;
  for (const char of name) hash = (hash * 31 + char.charCodeAt(0)) >>> 0;
  return CATEGORY_TONES[hash % CATEGORY_TONES.length];
}

function categoryIcon(name: string) {
  const value = name.toLowerCase();
  const size = 14;
  if (/phd|doctor/.test(value)) return <GraduationCap size={size} />;
  if (/master|bachelor|undergrad|degree|program|course|study/.test(value)) return <School size={size} />;
  if (/intern/.test(value)) return <Rocket size={size} />;
  if (/scholar|bursar/.test(value)) return <Award size={size} />;
  if (/fellow/.test(value)) return <Medal size={size} />;
  if (/grant|fund/.test(value)) return <HandCoins size={size} />;
  if (/compet|hackathon|challenge|contest/.test(value)) return <Trophy size={size} />;
  if (/research|lab/.test(value)) return <FlaskConical size={size} />;
  if (/conference|workshop|school|symposium/.test(value)) return <Presentation size={size} />;
  if (/job|work|position|role|career/.test(value)) return <Briefcase size={size} />;
  return <Folder size={size} />;
}

function CategorySheet({ state, categories, onClose, onDone }: {
  state: CategorySheetState; categories: string[]; onClose: () => void;
  onDone: (name: string, message: string) => Promise<void>;
}) {
  const [name, setName] = useState(state.mode === 'rename' ? state.from : state.current ?? '');
  const [suggested, setSuggested] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState('');
  const count = state.mode === 'move' ? state.ids.length : 0;
  async function submit(event: FormEvent) {
    event.preventDefault();
    const value = name.trim();
    if (!value) return;
    setBusy(true);
    setProblem('');
    try {
      await onDone(value, state.mode === 'rename' ? `Renamed to “${value}”.`
        : `Moved ${count === 1 ? '1 application' : count + ' applications'} to “${value}”.`);
    } catch (error) {
      setProblem(errorText(error));
      setBusy(false);
    }
  }
  return <Modal title={state.mode === 'rename' ? 'Rename category' : 'Move to category'} onClose={() => { if (!busy) onClose(); }}>
    <form className="modal-body form-fields" onSubmit={event => void submit(event)}>
      {problem && <p className="note error" role="alert">{problem}</p>}
      <label>{state.mode === 'rename' ? 'New name' : 'Category'}<input autoFocus value={name} maxLength={40} required
        list="category-sheet-options" placeholder="e.g. Internships" onChange={event => setName(event.target.value)} /></label>
      <datalist id="category-sheet-options">{categories.map(item => <option key={item} value={item} />)}</datalist>
      {state.mode === 'move' && <RefineBox label="Or describe it for the AI"
        placeholder="e.g. “put these with research jobs” · “a new category for summer schools”"
        busy={busy} canUndo={suggested.length > 0}
        onUndo={() => { setName(suggested[suggested.length - 1]); setSuggested(current => current.slice(0, -1)); }}
        onRefine={async instruction => {
          try {
            setProblem('');
            const result = await tracker.suggestCategory(state.ids, instruction);
            setSuggested(current => [...current, name]);
            setName(result);
          } catch (error) {
            setProblem(errorText(error));
          }
        }} />}
      {state.mode === 'move' && categories.length > 0 && <div className="category-picks">
        {categories.map(item => <button type="button" key={item} className={item === name ? 'stage-toggle' : 'stage-toggle'}
          aria-pressed={item === name} onClick={() => setName(item)}>{categoryIcon(item)}{item}</button>)}
      </div>}
      <footer className="modal-actions">
        <button type="button" className="button" disabled={busy} onClick={onClose}>Cancel</button>
        <button type="submit" className="button primary" disabled={busy || !name.trim()}>{state.mode === 'rename' ? 'Rename' : 'Move'}</button>
      </footer>
    </form>
  </Modal>;
}

function ConfirmSheet({ confirm, onClose }: { confirm: Confirm; onClose: () => void }) {
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState('');
  async function run() {
    setBusy(true);
    setProblem('');
    try {
      await confirm.run();
      onClose();
    } catch (error) {
      setProblem(errorText(error));
      setBusy(false);
    }
  }
  return <Modal title={confirm.title} onClose={() => { if (!busy) onClose(); }}>
    <div className="modal-body confirm-body">
      <span className="confirm-icon"><Trash2 size={22} /></span>
      <p className="muted">{confirm.message}</p>
      {problem && <p className="note error" role="alert">{problem}</p>}
      <footer className="modal-actions">
        <button type="button" className="button" disabled={busy} onClick={onClose} autoFocus>Cancel</button>
        <button type="button" className="button danger" disabled={busy} onClick={() => void run()}>
          {busy ? 'Working…' : confirm.action}</button>
      </footer>
    </div>
  </Modal>;
}

function EditApplication({ item, applications, categories, onView, onClose, onSaved }: {
  item?: Application; applications: Application[]; categories: string[]; onView: (id: string) => void;
  onClose: () => void; onSaved: (id: string) => void;
}) {
  const [form, setForm] = useState<ApplicationInput>(item ?? EMPTY_FORM);
  const [problem, setProblem] = useState('');
  const [busy, setBusy] = useState(false);
  const duplicates = findDuplicates(form, item?.sourceUrl, applications, item?.id);
  async function submit(event: FormEvent) {
    event.preventDefault();
    setProblem('');
    setBusy(true);
    try {
      onSaved(await tracker.save(form, item?.id));
    } catch (error) {
      setProblem(errorText(error));
    } finally {
      setBusy(false);
    }
  }
  return <Modal title={item ? 'Edit application' : 'Add application'} onClose={onClose}>
    <form className="modal-body" onSubmit={event => void submit(event)}>
      {problem && <div className="note error" role="alert">{problem}</div>}
      <ApplicationFields value={form} onChange={setForm} categories={categories} />
      <DuplicateWarning matches={duplicates} action="View application" disabled={busy} onSelect={onView} />
      <footer className="modal-actions">
        <button type="button" className="button" onClick={onClose}>Cancel</button>
        <button type="submit" className="button primary" disabled={busy}>{!item && duplicates.length ? 'Save separately' : 'Save application'}</button>
      </footer>
    </form>
  </Modal>;
}

function ApplicationDetail({ item, onClose, onEdit, onAttach, onUpdateFromScreenshot, onChanged, onCalendar, onGoogleCalendar, onDelete, onOpenCapture }: {
  item: Application; onClose: () => void; onEdit: () => void; onAttach: () => void; onUpdateFromScreenshot: () => void;
  onChanged: () => Promise<void>; onCalendar: () => void; onGoogleCalendar: () => void;
  onDelete: () => Promise<void>; onOpenCapture: (capture: Capture) => void;
}) {
  const [attachments, setAttachments] = useState<Capture[]>([]);
  const [problem, setProblem] = useState('');
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [deleting, setDeleting] = useState(false);
  useEffect(() => {
    let live = true;
    void tracker.attachments(item.id).then(value => { if (live) setAttachments(value); })
      .catch(error => { if (live) setProblem(errorText(error)); });
    return () => { live = false; };
  }, [item.id, item.updatedAt]);
  async function remove() {
    setDeleting(true);
    setProblem('');
    try {
      await onDelete();
    } catch (error) {
      setProblem(errorText(error));
      setDeleting(false);
    }
  }
  return <Modal title="Application details" onClose={() => { if (!deleting) onClose(); }} wide>
    <div className="modal-body detail">
      {problem && <p className="note error" role="alert">{problem}</p>}
      <div className="detail-head">
        <h3>{item.title}</h3>
        {(item.organization || item.category) && <p className="muted">{[item.organization, item.category].filter(Boolean).join(' · ')}</p>}
      </div>
      <dl>
        <div><dt>Deadline</dt><dd>{item.deadline ? deadlineLabel(item.deadline) : 'No deadline'}</dd></div>
        <div><dt>Status</dt><dd>{item.outcome ? OUTCOME[item.outcome] : STATUS[item.status]}{item.submittedAt && ' · submitted ' + dateLabel(item.submittedAt)}</dd></div>
      </dl>
      <ProgressPicker item={item} onChanged={onChanged} onError={setProblem} />
      <div className="detail-columns">
        <Checklist item={item} onChanged={onChanged} onError={setProblem} />
        <Letters item={item} onChanged={onChanged} onError={setProblem} />
      </div>
      {item.notes && <div className="notes-block"><h4>Notes</h4>{item.notes}</div>}
      <div className="actions">
        {item.applicationUrl && <ExternalLink url={item.applicationUrl} label="Open application" onError={setProblem} />}
        {item.sourceUrl && <ExternalLink url={item.sourceUrl} label="Open original page" onError={setProblem} />}
        <button type="button" className="text-button" disabled={item.deadlineAt === null} onClick={onGoogleCalendar}>
          <CalendarPlus size={14} /> Add to Google Calendar</button>
        <button type="button" className="text-button" disabled={item.deadlineAt === null} onClick={onCalendar}>
          Download .ics</button>
      </div>
      {attachments.length > 0 && <div className="evidence">
        <h4>Saved captures</h4>
        {attachments.map(item => <button className="attachment-row" type="button" key={item.id} onClick={() => onOpenCapture(item)}>
          <FileImage size={17} /><span>{item.kind === 'submission' ? 'Submission receipt' : 'Opportunity capture'}</span>
          <small>{dateLabel(item.createdAt)}</small><ArrowRight size={15} />
        </button>)}
      </div>}
      {confirmDelete ? <>
        <p id="delete-application-warning" className="note error" role="status">
          This removes the application, its saved captures, and its reminders.
        </p>
        <footer className="modal-actions">
          <button type="button" className="button" disabled={deleting} onClick={() => setConfirmDelete(false)}>Cancel</button>
          <button type="button" className="button danger" disabled={deleting}
            aria-describedby="delete-application-warning" onClick={() => void remove()}>
            {deleting ? 'Deleting…' : 'Confirm deletion'}
          </button>
        </footer>
      </> : <footer className="modal-actions">
        <button type="button" className="text-button danger" onClick={() => setConfirmDelete(true)}>Delete application</button>
        <button type="button" className="button" onClick={onUpdateFromScreenshot}><ListChecks size={16} /> Update from screenshot</button>
        <button type="button" className="button" onClick={onAttach}><Upload size={16} /> Add submission receipt</button>
        <button type="button" className="button primary" onClick={onEdit}>Edit application</button>
      </footer>}
    </div>
  </Modal>;
}

function AttachmentView({ capture, onClose }: { capture: Capture; onClose: () => void }) {
  const { id } = capture;
  const [image, setImage] = useState('');
  const [problem, setProblem] = useState('');
  const [pageText, setPageText] = useState('');
  useEffect(() => {
    let live = true;
    void Promise.all([tracker.image(id), tracker.pageText(id)])
      .then(([image, text]) => { if (live) { setImage(image); setPageText(text); } })
      .catch(error => { if (live) setProblem(errorText(error)); });
    return () => { live = false; };
  }, [id]);
  return <Modal title="Saved capture" onClose={onClose} wide>
    <div className="modal-body">
      {problem && <p className="note error" role="alert">{problem}</p>}
      <CaptureExports capture={capture} onError={setProblem} />
      {image && (capture.fullPage
        ? <div className="preview-image full-page-image" tabIndex={0} aria-label="Full-page screenshot, scroll to see more">
          <img src={image} alt="Saved full-page screenshot" />
        </div>
        : <img className="saved-image" src={image} alt="Saved capture" />)}
      {pageText && <details className="evidence"><summary>Page text</summary><pre>{pageText}</pre></details>}
    </div>
  </Modal>;
}

function SettingsView() {
  const [settings, setSettings] = useState<Settings | null>(null);
  const [apiKey, setApiKey] = useState('');
  const [remove, setRemove] = useState(false);
  const [problem, setProblem] = useState('');
  const [saved, setSaved] = useState(false);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    let live = true;
    void tracker.settings().then(value => { if (live) setSettings(value); })
      .catch(error => { if (live) setProblem(errorText(error)); });
    return () => { live = false; };
  }, []);
  function change(update: Partial<Settings>) {
    setSettings(current => current ? { ...current, ...update } : current);
    setSaved(false);
  }
  function changeReminders(update: (current: ReminderSettings) => Partial<ReminderSettings>) {
    setSettings(current => current ? { ...current, reminders: { ...current.reminders, ...update(current.reminders) } } : current);
    setSaved(false);
  }
  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!settings) return;
    setProblem('');
    setBusy(true);
    try {
      setSettings(await tracker.saveSettings(settings, remove ? '' : apiKey.trim() || undefined));
      setApiKey('');
      setRemove(false);
      setSaved(true);
    } catch (error) {
      setProblem(errorText(error));
    } finally {
      setBusy(false);
    }
  }
  return <div className="settings-grid">
    <AppearanceSettings />
    <BackupSettings />
    <section className="settings-section">
      <h2>Chrome capture</h2>
      <div className="settings-card">
        <p>Open the extension folder. In Chrome, go to <code>chrome://extensions</code>, enable Developer mode, and choose Load unpacked. Select that folder and pin Application Tracker Capture to the toolbar.</p>
        <button type="button" className="button" onClick={() => void tracker.openExtensionFolder()
          .catch(error => setProblem(errorText(error)))}><FolderOpen size={16} /> Open extension folder</button>
      </div>
    </section>
    <form onSubmit={event => void submit(event)}>
      {problem && <p className="note error" role="alert">{problem}</p>}
      {settings && <>
        <section className="settings-section">
          <h2>Reminders</h2>
          <div className="settings-card">
            <div className="settings-row stacked">
              <span>Remind me before a deadline</span>
              <div className="stage-toggles" role="group" aria-label="Reminder times">
                {REMINDER_STAGES.map(stage => {
                  const on = settings.reminders.offsetsMinutes.includes(stage.minutes);
                  return <button type="button" key={stage.minutes} className="stage-toggle" aria-pressed={on}
                    onClick={() => changeReminders(current => ({ offsetsMinutes: current.offsetsMinutes.includes(stage.minutes)
                      ? current.offsetsMinutes.filter(value => value !== stage.minutes)
                      : [...current.offsetsMinutes, stage.minutes] }))}>
                    {on && <Check size={12} />}{stage.label}</button>;
                })}
              </div>
            </div>
            <div className="settings-row">
              <label className="checkbox-label"><input type="checkbox" checked={settings.reminders.overdue}
                onChange={event => { const overdue = event.target.checked; changeReminders(() => ({ overdue })); }} />
                Alert me when a deadline passes and it isn’t marked submitted</label>
            </div>
            <div className="settings-row">
              <label className="checkbox-label"><input type="checkbox" checked={settings.reminders.dailySummary}
                onChange={event => { const dailySummary = event.target.checked; changeReminders(() => ({ dailySummary })); }} />
                Morning summary of this week’s deadlines</label>
              <select className="hour-select" aria-label="Summary time" value={settings.reminders.summaryHour}
                disabled={!settings.reminders.dailySummary}
                onChange={event => { const summaryHour = Number(event.target.value); changeReminders(() => ({ summaryHour })); }}>
                {Array.from({ length: 24 }, (_, hour) => <option key={hour} value={hour}>
                  {new Intl.DateTimeFormat('en', { hour: 'numeric' }).format(new Date(2000, 0, 1, hour))}</option>)}
              </select>
            </div>
            <div className="settings-row">
              <label className="checkbox-label"><input type="checkbox" checked={settings.startAtSignIn}
                onChange={event => change({ startAtSignIn: event.target.checked })} /> Start Application Tracker at sign-in</label>
              <button type="button" className="button small" onClick={() => void tracker.testNotification()
                .then(() => setProblem(''), error => setProblem(errorText(error)))}>Send a test notification</button>
            </div>
          </div>
          <p className="settings-hint">Reminders appear as Windows notifications while the tracker is open or in the tray;
            click one to open that application. If the computer was off, you get only the most urgent reminder, not a backlog.
            Submitted applications are never reminded.</p>
        </section>
        <section className="settings-section">
          <h2>AI analysis</h2>
          <div className="settings-card form-fields">
            <label>OpenRouter API key<input type="password" autoComplete="off" value={apiKey} disabled={remove}
              placeholder={settings.hasOpenRouterKey ? 'Key saved in Windows Credential Manager' : 'Optional'}
              onChange={event => { setApiKey(event.target.value); setSaved(false); }} /></label>
            {settings.hasOpenRouterKey && <label className="checkbox-label"><input type="checkbox" checked={remove}
              onChange={event => { setRemove(event.target.checked); setSaved(false); }} /> Remove saved key</label>}
            <label>OpenRouter model<input value={settings.openRouterModel} onChange={event => change({ openRouterModel: event.target.value })} /></label>
            <label>Local Ollama vision model<input value={settings.ollamaModel} onChange={event => change({ ollamaModel: event.target.value })} /></label>
          </div>
          <p className="settings-hint">With a saved key, every new opportunity capture is summarized automatically: title, deadline, eligibility,
            and the documents you need. Use <code>openrouter/free</code> for free routing; other models may incur charges.</p>
        </section>
        <div className="actions settings-actions">
          <button type="submit" className="button primary" disabled={busy}>Save settings</button>
          {saved && <span className="muted" role="status">Settings saved.</span>}
        </div>
      </>}
    </form>
  </div>;
}

function BackupSettings() {
  const [status, setStatus] = useState('');
  const [problem, setProblem] = useState('');
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  async function run(task: () => Promise<void>) {
    setBusy(true);
    setProblem('');
    setStatus('');
    try { await task(); } catch (error) { setProblem(errorText(error)); } finally { setBusy(false); }
  }
  return <section className="settings-section">
    <h2>Backup</h2>
    <div className="settings-card">
      <div className="settings-row">
        <span>Save a full backup and a spreadsheet (CSV)</span>
        <button type="button" className="button small" disabled={busy} onClick={() => void run(async () => {
          const folder = await tracker.exportBackup();
          if (folder) setStatus('Backup saved to ' + folder);
        })}><DatabaseBackup size={14} /> Export backup…</button>
      </div>
      <div className="settings-row">
        <span>Restore from a backup file</span>
        {confirming ? <span className="actions">
          <button type="button" className="button small" disabled={busy} onClick={() => setConfirming(false)}>Cancel</button>
          <button type="button" className="button small danger" disabled={busy} onClick={() => void run(async () => {
            const count = await tracker.restoreBackup();
            setConfirming(false);
            if (count !== null) {
              setStatus(`Restored ${count} applications. Reloading…`);
              window.setTimeout(() => window.location.reload(), 900);
            }
          })}>Choose backup and replace</button>
        </span> : <button type="button" className="button small" disabled={busy} onClick={() => setConfirming(true)}>Restore…</button>}
      </div>
      {confirming && <p className="note error">Restoring replaces every application, capture and setting with the backup’s.
        Your current data is saved first as a safety copy in the app’s data folder.</p>}
      {problem && <p className="note error" role="alert">{problem}</p>}
      {status && <p className="muted" role="status">{status}</p>}
    </div>
    <p className="settings-hint">The backup includes screenshots and saved pages. The CSV opens in Excel or Google Sheets.</p>
  </section>;
}

const ACCENT_LABEL: Record<Accent, string> = {
  blue: 'Blue', purple: 'Purple', pink: 'Pink', red: 'Red', orange: 'Orange', yellow: 'Yellow', green: 'Green', graphite: 'Graphite',
};

function AppearanceSettings() {
  const [theme, setTheme] = useState<Theme>(loadTheme);
  function update(next: Partial<Theme>) {
    const value = { ...theme, ...next };
    setTheme(value);
    applyTheme(value);
  }
  return <section className="settings-section">
    <h2>Appearance</h2>
    <div className="settings-card">
      <div className="settings-row">
        <span>Theme</span>
        <div className="segmented" role="group" aria-label="Theme">
          {(['system', 'light', 'dark'] as Appearance[]).map(value => <button type="button" key={value}
            aria-pressed={theme.appearance === value} onClick={() => update({ appearance: value })}>
            {value === 'system' ? 'Automatic' : value[0].toUpperCase() + value.slice(1)}</button>)}
        </div>
      </div>
      <div className="settings-row">
        <span>Accent color</span>
        <div className="swatches" role="group" aria-label="Accent color">
          {ACCENTS.map(accent => <button type="button" key={accent} className="swatch" data-color={accent}
            aria-label={ACCENT_LABEL[accent]} title={ACCENT_LABEL[accent]} aria-pressed={theme.accent === accent}
            onClick={() => update({ accent })} />)}
        </div>
      </div>
    </div>
  </section>;
}
