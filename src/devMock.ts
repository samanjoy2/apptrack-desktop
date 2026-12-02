// Browser-only preview data. Loaded by main.tsx in `npm run dev` when the page is not inside Tauri,
// so the UI can be designed in a normal browser. Never included in the desktop build's runtime path.
import { mockIPC, mockWindows } from '@tauri-apps/api/mocks';
import type { Application, Capture, Dashboard, Settings } from './data';

const now = Math.floor(Date.now() / 1000);
const day = 86400;
const iso = (offsetDays: number) => new Date((now + offsetDays * day) * 1000).toISOString().slice(0, 10);

function app(id: string, title: string, organization: string, category: string, days: number | null,
  status: Application['status'], extra: Partial<Application> = {}): Application {
  return {
    id, title, organization, category, status, applicationUrl: `https://example.com/apply/${id}`, sourceUrl: `https://example.com/listing/${id}`,
    deadline: days === null ? null : { date: iso(days), time: '23:59', offset: null },
    deadlineAt: days === null ? null : now + days * day, notes: null, submittedAt: status === 'submitted' ? now - 3 * day : null,
    createdAt: now - (Number(id) % 3 === 0 ? 2 : 20) * day, updatedAt: now - day, captureCount: 1, recommenders: [], outcome: null,
    checklist: [{ label: 'CV', done: true }, { label: 'Statement of purpose', done: days !== null && days > 5 }, { label: 'Transcript', done: false }],
    ...extra,
  };
}

const applications: Application[] = [
  app('1', 'Summer Research Internship', 'Northwind Institute', 'Internships', 2, 'inProgress'),
  app('2', 'MSc Computer Science', 'Lakeside University', 'Masters programs', 6, 'toApply'),
  app('3', 'Brightpath Scholars Program', 'Brightpath Foundation', 'Scholarships', 11, 'inProgress'),
  app('4', 'ML Engineer Intern', 'Acme Labs', 'Internships', 19, 'toApply'),
  app('5', 'Global Futures Scholarship', 'Global Futures Fund', 'Scholarships', -2, 'toApply'),
  app('6', 'Summit Machine Learning School', 'Summit ML School', 'Summer schools', null, 'toApply'),
  app('7', 'Software Engineering Intern', 'Contoso', 'Internships', -10, 'submitted', { outcome: 'interview' }),
  app('8', 'MSc Data Science', 'Redwood University', 'Masters programs', -25, 'submitted', { outcome: 'accepted' }),
  app('9', 'Research Fellowship', 'Fabrikam Research', 'Fellowships', -15, 'submitted'),
  app('10', 'Horizon Leaders Scholarship', 'Horizon Council', 'Scholarships', -40, 'submitted', { outcome: 'rejected' }),
  app('11', 'AI Residency', 'Tailspin AI', 'Internships', 26, 'inProgress'),
];

const pending: Capture[] = [{
  id: 'c1', kind: 'opportunity', source: 'chrome', sourceTitle: 'PhD Position in Language Technology — Harbor University',
  sourceUrl: 'https://example.com/phd', applicationId: null, createdAt: now - 3600, analysis: null, fullPage: true, archiveFormat: 'mhtml',
}];

const settings: Settings = {
  ollamaModel: 'llava', openRouterModel: 'openrouter/free', startAtSignIn: true, hasOpenRouterKey: false,
  reminders: { offsetsMinutes: [10080, 1440], overdue: true, dailySummary: true, summaryHour: 9 },
};

mockWindows('main');
mockIPC((cmd): unknown => {
  switch (cmd) {
    case 'dashboard': return { applications, pending } satisfies Dashboard;
    case 'settings': return settings;
    case 'application_captures': return [];
    case 'search_saved_text': return [];
    case 'categorize_missing': return 0;
    case 'take_capture_focus': return null;
    default: return null;
  }
}, { shouldMockEvents: true });
