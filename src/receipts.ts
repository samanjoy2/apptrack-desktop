import type { Application } from './data';

const STRONG: RegExp[] = [
  /\bthanks?(?:\s+you)?\s+for\s+(?:applying|submitting|your\s+(?:application|submission))\b/i,
  /\b(?:your\s+)?(?:application|submission|form)\s+(?:has\s+been|was|is)\s+(?:successfully\s+)?(?:submitted|received|completed|sent|recorded)\b/i,
  /\b(?:application|submission|form)\s+(?:successfully\s+)?(?:submitted|received|complete|completed|confirmed)\b/i,
  /\bsuccessfully\s+(?:submitted|applied|sent)\b/i,
  /\bwe(?:\s+have|'ve)?\s+(?:received|got)\s+your\s+(?:application|submission)\b/i,
  /\byou(?:\s+have|'ve)\s+(?:successfully\s+)?(?:applied|submitted)\b/i,
  /\b(?:application|submission)\s+confirmation\b/i,
  /\bsubmission\s+(?:successful|complete)\b/i,
];
const WEAK: RegExp[] = [
  /\b(?:confirmation|reference|application|submission|tracking)\s+(?:number|no\.?|id|code|#)\s*[:#]?\s*[A-Z0-9-]{4,}/i,
  /\bconfirmation\s+(?:e-?mail|email)\s+(?:has\s+been\s+)?sent\b/i,
  /\bstatus\s*:\s*(?:submitted|received|under\s+review)\b/i,
  /\bwe\s+will\s+(?:review|be\s+in\s+touch|contact\s+you)\b/i,
];

/** Returns the confirmation phrases found if the text reads like a submission receipt. */
export function receiptEvidence(text: string): string[] {
  const clean = text.replace(/\s+/g, ' ');
  const strong = STRONG.map(pattern => clean.match(pattern)?.[0]).filter((value): value is string => !!value);
  const weak = WEAK.map(pattern => clean.match(pattern)?.[0]).filter((value): value is string => !!value);
  return strong.length && strong.length * 2 + weak.length >= 2 ? [...strong, ...weak] : [];
}

function normalized(value: string | null | undefined) {
  return (value ?? '').normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
}

function host(value: string | null | undefined) {
  try { return value ? new URL(value).host.replace(/^www\./, '') : null; } catch { return null; }
}

function bare(value: string | null | undefined) {
  try {
    if (!value) return null;
    const url = new URL(value);
    return url.host.replace(/^www\./, '') + url.pathname.replace(/\/+$/, '');
  } catch {
    return null;
  }
}

const filler = new Set(['a', 'an', 'and', 'the', 'of', 'for', 'in', 'to', 'at', 'on', 'application', 'apply', 'program', 'programme']);

export interface ReceiptMatch { application: Application; score: number; why: string }

/** Ranks saved applications by how likely the receipt belongs to them; unsubmitted ones win ties. */
export function rankReceiptMatches(applications: Application[], text: string, links: (string | null | undefined)[]): ReceiptMatch[] {
  const body = ' ' + normalized(text) + ' ';
  const linkSet = new Set(links.map(bare).filter(Boolean));
  const hosts = new Set(links.map(host).filter(Boolean));
  const ranked: ReceiptMatch[] = [];
  for (const application of applications) {
    let score = 0;
    let why = '';
    const appLinks = [application.applicationUrl, application.sourceUrl];
    if (appLinks.some(link => linkSet.has(bare(link)))) { score += 6; why = 'Same page link'; }
    else if (appLinks.some(link => hosts.has(host(link)))) { score += 2; why = 'Same website'; }
    const title = normalized(application.title);
    if (title.length >= 6 && body.includes(' ' + title + ' ')) {
      score += 5; why ||= 'Title appears on the receipt';
    } else {
      const words = title.split(' ').filter(word => word.length > 2 && !filler.has(word));
      const found = words.filter(word => body.includes(' ' + word + ' ')).length;
      if (words.length && found / words.length >= .6) { score += 3 * found / words.length; why ||= 'Title words appear on the receipt'; }
    }
    const organization = normalized(application.organization);
    if (organization.length >= 3 && body.includes(' ' + organization + ' ')) { score += 1.5; why ||= 'Organization appears on the receipt'; }
    if (score >= 2) ranked.push({ application, score: score - (application.status === 'submitted' ? 1.5 : 0), why });
  }
  return ranked.sort((a, b) => b.score - a.score || b.application.updatedAt - a.application.updatedAt);
}

/** Best-effort title of what was submitted, read from the receipt wording. */
export function receiptTitle(text: string): string | null {
  const match = text.replace(/\s+/g, ' ')
    .match(/\b(?:applying|applied|application|submission|registering|registration)\s+(?:to|for)\s+(?:the\s+|our\s+)?([^.!?|]{4,140}?)(?:\s+(?:has|at|with|is|was)\b|[.!?|]|$)/i);
  return match ? match[1].trim().replace(/[\s,;:–-]+$/, '') : null;
}
