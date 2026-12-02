import { invoke } from '@tauri-apps/api/core';

export type Status = 'toApply' | 'inProgress' | 'submitted';
export type CaptureKind = 'opportunity' | 'submission';
export type Provider = 'ollama' | 'openRouter';

export interface Deadline {
  date: string;
  time: string | null;
  offset: string | null;
}

export interface ApplicationInput {
  title: string;
  organization: string | null;
  applicationUrl: string | null;
  deadline: Deadline | null;
  notes?: string | null;
  category?: string | null;
  checklist?: ChecklistItem[] | null;
}

export interface ChecklistItem { label: string; done: boolean }
export type RecommenderStatus = 'asked' | 'agreed' | 'submitted' | 'declined';
export interface Recommender { name: string; contact: string | null; status: RecommenderStatus; askedAt: number | null }
export type Outcome = 'interview' | 'accepted' | 'waitlisted' | 'rejected';

export interface Application extends ApplicationInput {
  id: string;
  sourceUrl: string | null;
  deadlineAt: number | null;
  status: Status;
  submittedAt: number | null;
  createdAt: number;
  updatedAt: number;
  captureCount: number;
  category: string | null;
  checklist: ChecklistItem[];
  recommenders: Recommender[];
  outcome: Outcome | null;
}

export interface Analysis {
  title: string | null;
  organization: string | null;
  deadline: Deadline | null;
  deadlineEvidence: string[];
  links: string[];
  qrCodes: string[];
  text: string;
  ocrError: string | null;
}

export interface Capture {
  id: string;
  kind: CaptureKind;
  source: 'chrome' | 'clipboard' | 'file';
  sourceTitle: string | null;
  sourceUrl: string | null;
  applicationId: string | null;
  createdAt: number;
  analysis: Analysis | null;
  fullPage: boolean;
  archiveFormat: 'mhtml' | 'html' | null;
}

export interface Dashboard {
  applications: Application[];
  pending: Capture[];
}

export interface Settings {
  ollamaModel: string;
  openRouterModel: string;
  startAtSignIn: boolean;
  hasOpenRouterKey: boolean;
  reminders: ReminderSettings;
}

export interface ReminderSettings {
  offsetsMinutes: number[];
  overdue: boolean;
  dailySummary: boolean;
  summaryHour: number;
}

export const REMINDER_STAGES: { minutes: number; label: string }[] = [
  { minutes: 20160, label: '2 weeks' }, { minutes: 10080, label: '1 week' }, { minutes: 4320, label: '3 days' },
  { minutes: 1440, label: '1 day' }, { minutes: 180, label: '3 hours' }, { minutes: 60, label: '1 hour' },
];

export interface Suggestion {
  title: string | null;
  organization: string | null;
  deadline: Deadline | null;
  deadlineEvidence: string | null;
  deadlineIssue: string | null;
  applicationUrl: string | null;
  kind?: string | null;
  location?: string | null;
  compensation?: string | null;
  summary?: string | null;
  eligibility?: string[];
  documents?: string[];
  confidence?: 'high' | 'medium' | 'low' | null;
  usedImage: boolean;
}

export function suggestionNotes(suggestion: Suggestion) {
  const lines: string[] = [];
  if (suggestion.summary) lines.push(suggestion.summary);
  const facts = [suggestion.kind && suggestion.kind[0].toUpperCase() + suggestion.kind.slice(1),
    suggestion.location, suggestion.compensation].filter(Boolean);
  if (facts.length) lines.push(facts.join(' · '));
  if (suggestion.eligibility?.length) lines.push('', 'Eligibility', ...suggestion.eligibility.map(item => '• ' + item));
  return lines.join('\n').trim();
}

/** A follow-up correction for an earlier AI answer. */
export interface Refinement { instruction: string; previous: unknown }

export interface ProgressUpdate {
  completed: string[];
  newItems: string[];
  letters: { name: string; status: RecommenderStatus }[];
  reason: string | null;
  method: 'ai' | 'search';
  aiError: string | null;
}

export interface ReceiptMatch {
  candidates: { id: string; score: number; reason: string }[];
  matchId: string | null;
  confidence: 'high' | 'medium' | 'low' | null;
  reason: string | null;
  title: string | null;
  organization: string | null;
  isReceipt: boolean | null;
  method: 'ai' | 'search';
  aiError: string | null;
}

export const tracker = {
  dashboard: () => invoke<Dashboard>('dashboard'),
  focusedCapture: () => invoke<string | null>('take_capture_focus'),
  capture: (id: string) => invoke<Capture>('capture_detail', { id }),
  image: (id: string) => invoke<string>('capture_image', { id }),
  pageText: (id: string) => invoke<string>('capture_page_text', { id }),
  exportCapture: (id: string, kind: 'screenshot' | 'pageArchive') => invoke<boolean>('export_capture', { id, kind }),
  attachments: (id: string) => invoke<Capture[]>('application_captures', { id }),
  importImage: (path: string, kind: CaptureKind) => invoke<string>('import_image', { path, kind }),
  importClipboard: (kind: CaptureKind) => invoke<string>('import_clipboard', { kind }),
  save: (input: ApplicationInput, id?: string, captureId?: string) =>
    invoke<string>('save_application', { input, id, captureId }),
  attach: (captureId: string, applicationId: string) =>
    invoke<void>('attach_capture', { captureId, applicationId }),
  matchReceipt: (id: string, refinement?: Refinement) => invoke<ReceiptMatch>('match_receipt', { id, refinement }),
  refineAnalysis: (id: string, refinement: Refinement) => invoke<Suggestion>('refine_analysis', { id, refinement }),
  progressFromCapture: (captureId: string, applicationId: string, refinement?: Refinement) =>
    invoke<ProgressUpdate>('progress_from_capture', { captureId, applicationId, refinement }),
  suggestCategory: (ids: string[], instruction: string) => invoke<string>('suggest_category', { ids, instruction }),
  recordNewSubmission: (captureId: string, input: ApplicationInput) =>
    invoke<string>('record_new_submission', { captureId, input }),
  recordSubmission: (captureId: string, applicationId: string) =>
    invoke<void>('record_submission', { captureId, applicationId }),
  discard: (id: string) => invoke<void>('discard_capture', { id }),
  deleteApplication: (id: string) => invoke<void>('delete_application', { id }),
  merge: (keep: string, duplicates: string[]) => invoke<void>('merge_applications', { keep, duplicates }),
  status: (id: string, status: Status) => invoke<void>('set_status', { id, status }),
  submitted: (id: string, submitted: boolean) => invoke<void>('set_submitted', { id, submitted }),
  openLink: (url: string) => invoke<void>('open_link', { url }),
  settings: () => invoke<Settings>('settings'),
  saveSettings: (input: Settings, apiKey?: string) => invoke<Settings>('save_settings', { input, apiKey }),
  analyze: (id: string, provider: Provider) => invoke<Suggestion>('analyze_with_provider', { id, provider }),
  analyzeAutomatically: (id: string) => invoke<Suggestion | null>('analyze_automatically', { id }),
  openExtensionFolder: () => invoke<void>('open_extension_folder'),
  testNotification: () => invoke<void>('test_notification'),
  categorizeMissing: () => invoke<number>('categorize_missing'),
  setChecklist: (id: string, items: ChecklistItem[]) => invoke<void>('set_checklist', { id, items }),
  setRecommenders: (id: string, items: Recommender[]) => invoke<void>('set_recommenders', { id, items }),
  setOutcome: (id: string, outcome: Outcome | null) => invoke<void>('set_outcome', { id, outcome }),
  searchSavedText: (query: string) => invoke<string[]>('search_saved_text', { query }),
  exportBackup: () => invoke<string | null>('export_backup'),
  restoreBackup: () => invoke<number | null>('restore_backup'),
  saveCalendar: (fileName: string, contents: string) => invoke<boolean>('save_calendar', { fileName, contents }),
  setCategory: (ids: string[], category: string) => invoke<number>('set_category', { ids, category }),
  renameCategory: (from: string, to: string) => invoke<number>('rename_category', { from, to }),
};

export const STATUS: Record<Status, string> = {
  toApply: 'To apply',
  inProgress: 'In progress',
  submitted: 'Submitted',
};

export const OUTCOME: Record<Outcome, string> = {
  interview: 'Interview',
  accepted: 'Accepted',
  waitlisted: 'Waitlisted',
  rejected: 'Rejected',
};

export const RECOMMENDER_STATUS: Record<RecommenderStatus, string> = {
  asked: 'Asked',
  agreed: 'Agreed',
  submitted: 'Submitted',
  declined: 'Declined',
};

/** Builds an .ics calendar with one event per deadline and alerts a week and a day before. */
export function calendarFile(items: Application[], now = Date.now()) {
  const stamp = (ms: number) => new Date(ms).toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
  const text = (value: string) => value.replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\r?\n/g, '\\n');
  const fold = (line: string) => {
    if (line.length <= 75) return line;
    const parts = [line.slice(0, 75)];
    for (let at = 75; at < line.length; at += 74) parts.push(' ' + line.slice(at, at + 74));
    return parts.join('\r\n');
  };
  const lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Application Tracker//Deadlines//EN', 'CALSCALE:GREGORIAN', 'METHOD:PUBLISH'];
  for (const item of items) {
    if (item.deadlineAt === null) continue;
    const link = item.applicationUrl || item.sourceUrl;
    const open = item.checklist.filter(entry => !entry.done).map(entry => '• ' + entry.label);
    const description = [item.organization, link, open.length ? 'Still to prepare:\n' + open.join('\n') : null]
      .filter(Boolean).join('\n\n');
    lines.push('BEGIN:VEVENT', `UID:${item.id}-deadline@application-tracker`, `DTSTAMP:${stamp(now)}`,
      `DTSTART:${stamp(item.deadlineAt * 1000 - 3_600_000)}`, `DTEND:${stamp(item.deadlineAt * 1000)}`,
      `SUMMARY:${text('Deadline: ' + item.title)}`);
    if (description) lines.push(`DESCRIPTION:${text(description)}`);
    if (link) lines.push(`URL:${link}`);
    for (const trigger of ['-P7D', '-P1D']) {
      lines.push('BEGIN:VALARM', 'ACTION:DISPLAY', `DESCRIPTION:${text(item.title)}`, `TRIGGER;RELATED=END:${trigger}`, 'END:VALARM');
    }
    lines.push('END:VEVENT');
  }
  lines.push('END:VCALENDAR');
  return lines.map(fold).join('\r\n') + '\r\n';
}

/**
 * A Google Calendar "create event" link with the deadline already filled in. Opening it in the browser shows
 * Google's event editor; nothing is added until the user presses Save there.
 */
export function googleCalendarUrl(item: Application) {
  if (item.deadlineAt === null) return null;
  const stamp = (ms: number) => new Date(ms).toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
  const end = item.deadlineAt * 1000;
  const link = item.applicationUrl || item.sourceUrl;
  const open = item.checklist.filter(entry => !entry.done).map(entry => '• ' + entry.label);
  const details = [
    item.organization,
    link && `Apply: ${link}`,
    open.length ? 'Still to prepare:\n' + open.join('\n') : null,
    'Added from Application Tracker',
  ].filter(Boolean).join('\n\n');
  const params = new URLSearchParams({
    action: 'TEMPLATE',
    text: 'Deadline: ' + item.title,
    dates: `${stamp(end - 3_600_000)}/${stamp(end)}`,
    details: details.slice(0, 1500),
  });
  if (item.organization) params.set('location', item.organization);
  return 'https://calendar.google.com/calendar/render?' + params.toString();
}

export const SOURCE: Record<Capture['source'], string> = {
  chrome: 'Chrome',
  clipboard: 'Clipboard',
  file: 'Image file',
};

export const EMPTY_FORM: ApplicationInput = { title: '', organization: null, applicationUrl: null, deadline: null, notes: null, category: null, checklist: null };

export function relativeDeadline(deadlineAt: number | null, now: number) {
  if (deadlineAt === null) return null;
  const diff = deadlineAt - now;
  const days = Math.round(Math.abs(diff) / 86400);
  if (diff < 0) return days < 1 ? 'Closed today' : `Closed ${days}d ago`;
  if (diff < 3600) return 'Closes within the hour';
  if (diff < 86400) return `Closes in ${Math.round(diff / 3600)}h`;
  return days === 1 ? 'Closes tomorrow' : `${days} days left`;
}

export type Appearance = 'system' | 'light' | 'dark';
export const ACCENTS = ['blue', 'purple', 'pink', 'red', 'orange', 'yellow', 'green', 'graphite'] as const;
export type Accent = typeof ACCENTS[number];
export interface Theme { appearance: Appearance; accent: Accent }
const THEME_KEY = 'tracker-theme';

export function loadTheme(): Theme {
  try {
    const saved = JSON.parse(localStorage.getItem(THEME_KEY) ?? '{}') as Partial<Theme>;
    return {
      appearance: saved.appearance === 'light' || saved.appearance === 'dark' ? saved.appearance : 'system',
      accent: ACCENTS.includes(saved.accent as Accent) ? saved.accent as Accent : 'blue',
    };
  } catch {
    return { appearance: 'system', accent: 'blue' };
  }
}

export function applyTheme(theme: Theme) {
  const root = document.documentElement;
  if (theme.appearance === 'system') delete root.dataset.theme; else root.dataset.theme = theme.appearance;
  root.dataset.accent = theme.accent;
  try { localStorage.setItem(THEME_KEY, JSON.stringify(theme)); } catch { /* preference only */ }
}
const dateFormat = new Intl.DateTimeFormat('en', { month: 'short', day: 'numeric', year: 'numeric' });
const clockFormat = new Intl.DateTimeFormat('en', { hour: 'numeric', minute: '2-digit' });

export function dateLabel(seconds: number) {
  return dateFormat.format(seconds * 1000);
}

export function deadlineLabel(deadline: Deadline) {
  const [year, month, day] = deadline.date.split('-').map(Number);
  const label = dateFormat.format(new Date(year, month - 1, day));
  if (!deadline.time) return deadline.offset ? `${label} · end of day (${deadline.offset})` : label;
  const [hours, minutes] = deadline.time.split(':').map(Number);
  const time = clockFormat.format(new Date(year, month - 1, day, hours, minutes));
  return [label + ', ' + time, deadline.offset].filter(Boolean).join(' ');
}

export function errorText(error: unknown) {
  return error instanceof Error ? error.message : String(error);
}

export function webUrl(value: string | null | undefined) {
  if (!value) return null;
  try {
    const url = new URL(value);
    if ((url.protocol === 'http:' || url.protocol === 'https:') && !url.username && !url.password) return url;
  } catch {
    return null;
  }
  return null;
}

export function matchUrl(value: string | null | undefined) {
  const url = webUrl(value);
  if (!url) return null;
  url.hash = '';
  for (const key of [...url.searchParams.keys()]) {
    if (key.toLowerCase().startsWith('utm_') || ['fbclid', 'gclid'].includes(key.toLowerCase())) {
      url.searchParams.delete(key);
    }
  }
  url.searchParams.sort();
  return url.href;
}
