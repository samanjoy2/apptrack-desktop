import type { Application, ApplicationInput } from './data';

const commonWords = new Set(['a', 'an', 'and', 'apply', 'application', 'applications', 'at', 'for', 'form',
  'in', 'now', 'of', 'online', 'page', 'portal', 'the', 'to']);

function normalized(value: string | null | undefined) {
  return (value ?? '').normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
}

function titleWords(title: string) {
  return new Set(title.split(' ').filter(word => word && !commonWords.has(word) && !/^\d+$/.test(word)));
}

function comparableLink(value: string | null | undefined) {
  if (!value) return null;
  try {
    const url = new URL(value);
    if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) return null;
    for (const key of [...url.searchParams.keys()]) {
      if (/^(?:utm_|fbclid$|gclid$)/i.test(key)) url.searchParams.delete(key);
    }
    url.searchParams.sort();
    const route = /^#!?\//.test(url.hash) ? url.hash : '';
    return url.host.replace(/^www\./i, '') + url.pathname.replace(/\/+$/, '') + url.search + route;
  } catch {
    return null;
  }
}

export interface DuplicateMatch {
  application: Application;
  reason: string;
}

export function findDuplicates(
  draft: ApplicationInput,
  sourceUrl: string | null | undefined,
  applications: Application[],
  excludeId?: string,
): DuplicateMatch[] {
  const title = normalized(draft.title);
  const organization = normalized(draft.organization);
  const words = titleWords(title);
  const year = title.match(/\b20\d{2}\b/)?.[0];
  const links = new Set([sourceUrl, draft.applicationUrl].map(comparableLink).filter(Boolean));
  const matches: (DuplicateMatch & { score: number })[] = [];
  for (const application of applications) {
    if (application.id === excludeId) continue;
    const existingTitle = normalized(application.title);
    const existingYear = existingTitle.match(/\b20\d{2}\b/)?.[0];
    if (year && existingYear && year !== existingYear) continue;
    if ([application.sourceUrl, application.applicationUrl].some(link => links.has(comparableLink(link)))) {
      matches.push({ application, score: 3, reason: 'Matching link' });
      continue;
    }
    const sameOrg = !!organization && organization === normalized(application.organization);
    const existingWords = titleWords(existingTitle);
    const shared = [...words].filter(word => existingWords.has(word)).length;
    const similarity = shared * 2 / (words.size + existingWords.size);
    if (title === existingTitle && (words.size >= 2 || (words.size > 0 && sameOrg))) {
      matches.push({ application, score: 2, reason: 'Matching title' });
    } else if ((shared >= 2 && similarity >= (sameOrg ? 0.6 : 0.8))
      || (sameOrg && year === existingYear && shared === 1 && words.size === 1 && existingWords.size === 1)) {
      matches.push({ application, score: 1 + similarity / 2, reason: sameOrg ? 'Similar title and organization' : 'Similar title' });
    }
  }
  return matches.sort((a, b) => b.score - a.score || b.application.updatedAt - a.application.updatedAt).slice(0, 5);
}

const IGNORED_KEY = 'tracker-not-duplicates';

export function pairKey(a: string, b: string) {
  return a < b ? a + '|' + b : b + '|' + a;
}

export function loadIgnoredPairs(): Set<string> {
  try {
    const saved: unknown = JSON.parse(localStorage.getItem(IGNORED_KEY) ?? '[]');
    return new Set(Array.isArray(saved) ? saved.filter((value): value is string => typeof value === 'string') : []);
  } catch {
    return new Set();
  }
}

export function saveIgnoredPairs(pairs: Set<string>) {
  try { localStorage.setItem(IGNORED_KEY, JSON.stringify([...pairs])); } catch { /* preference only */ }
}

export interface DuplicateGroup {
  key: string;
  members: Application[];
  reason: string;
}

/** Groups saved applications that look like the same opportunity, skipping pairs the user marked as different. */
export function duplicateGroups(applications: Application[], ignored: Set<string>): DuplicateGroup[] {
  const parent = new Map(applications.map(item => [item.id, item.id]));
  const reasons = new Map<string, string>();
  const root = (id: string): string => {
    let current = id;
    while (parent.get(current) !== current) current = parent.get(current)!;
    return current;
  };
  for (const item of applications) {
    for (const match of findDuplicates(item, item.sourceUrl, applications, item.id)) {
      if (ignored.has(pairKey(item.id, match.application.id))) continue;
      const [a, b] = [root(item.id), root(match.application.id)];
      if (a !== b) parent.set(a, b);
      const key = root(item.id);
      if (!reasons.has(key) || match.reason === 'Matching link') reasons.set(key, match.reason);
    }
  }
  const groups = new Map<string, Application[]>();
  for (const item of applications) {
    const key = root(item.id);
    groups.set(key, [...(groups.get(key) ?? []), item]);
  }
  return [...groups.values()].filter(members => members.length > 1).map(members => {
    const sorted = [...members].sort((a, b) => a.createdAt - b.createdAt);
    const ids = sorted.map(item => item.id);
    const reason = [...reasons.entries()].find(([key]) => ids.includes(key))?.[1] ?? 'Similar title';
    return { key: ids.join(','), members: sorted, reason };
  });
}
