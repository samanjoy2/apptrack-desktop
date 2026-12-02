// Chrome copies this function into the active tab. Keep its dependencies inside it.
export function readPage() {
  const root = document.querySelector('main, [role="main"], article') || document.body;
  const headline = root?.querySelector('h1')?.innerText?.trim() || '';
  const facts = [];
  const deadlines = new Set();
  const jobs = [];
  const links = new Set();
  const deadlineLabel = /\b(?:deadline|closing date|call clos(?:es?|ure)|last (?:date|day)|(?:apply|submit|register) (?:by|before|until|no later than)|(?:applications?(?: windows?)?|submissions?|registration|enrollment)\s+(?:closes?|ends?|due|period|window|will close|(?:are |is )?(?:open|accepted) (?:until|through|from|between)))\b/i;
  const recordDeadline = value => {
    if (typeof value === 'string' && value.trim()) deadlines.add(value.trim().replace(/\s+/g, ' ').slice(0, 150));
  };
  const appLink = /\b(apply now|apply for|start (?:your |an )?application|application form|register now|submit (?:an |your )?application)\b|^apply$/i;
  for (const anchor of document.querySelectorAll('a[href]')) {
    if (links.size >= 30) break;
    const label = (anchor.innerText || anchor.getAttribute('aria-label') || '').trim();
    if (appLink.test(label) && /^https?:\/\//i.test(anchor.href) && anchor.href.length <= 16_384) {
      links.add(anchor.href);
    }
  }

  for (const script of Array.from(document.querySelectorAll('script[type="application/ld+json"]')).slice(0, 40)) {
    if (!script.textContent || script.textContent.length > 250_000) continue;
    try {
      const queue = [JSON.parse(script.textContent)];
      for (let index = 0; index < queue.length && index < 500; index++) {
        const node = queue[index];
        if (!node || typeof node !== 'object') continue;
        if (Array.isArray(node)) {
          queue.push(...node.slice(0, 500));
          continue;
        }
        if (node['@graph']) queue.push(node['@graph']);
        if (node.mainEntity) queue.push(node.mainEntity);
        const types = [node['@type']].flat();
        if (types.some(type => typeof type === 'string' && /(?:^|\/)JobPosting$/.test(type))) jobs.push(node);
        if (!types.some(type => typeof type === 'string' && /(?:^|\/)JobPosting$/.test(type))) {
          recordDeadline(node.applicationDeadline ?? node.submissionDeadline ?? node.registrationDeadline);
        }
      }
    } catch {
      // A page can contain malformed JSON-LD. Its rendered text is still available.
    }
  }

  const normalize = value => typeof value === 'string' ? value.trim().toLowerCase().replace(/\s+/g, ' ') : '';
  const mainJob = jobs.find(job => headline && normalize(job.title) === normalize(headline))
    ?? (jobs.length === 1 ? jobs[0] : undefined);
  if (mainJob) {
    recordDeadline(mainJob.validThrough ?? mainJob.applicationDeadline ?? mainJob.closingDate);
    if (typeof mainJob.hiringOrganization?.name === 'string') {
      facts.push('Organization: ' + mainJob.hiringOrganization.name.trim().slice(0, 240));
    }
  }

  for (const element of document.querySelectorAll('time[datetime], [itemprop="validThrough"], meta[name], meta[property]')) {
    const property = element.getAttribute('itemprop') || element.getAttribute('name') || element.getAttribute('property') || '';
    const context = element.parentElement?.innerText?.trim() || '';
    if (/^(?:(?:job|application|opportunity):)?(?:validThrough|application[-_]?deadline|submission[-_]?deadline|closing[-_]?date)$/i.test(property)
      || (context.length <= 240 && deadlineLabel.test(context))) {
      recordDeadline(element.getAttribute('datetime') || element.getAttribute('content') || element.textContent);
    }
  }

  const text = document.body?.innerText?.trim() || root?.innerText?.trim() || '';
  const lines = text.split(/\r?\n/).map(line => line.trim()).filter(Boolean);
  for (const line of lines) {
    if (links.size >= 30) break;
    const match = line.match(/\b(?:apply (?:at|here|online)|application (?:link|form)|register (?:at|here))\s*:?\s*(https?:\/\/[^\s<>]+)/i);
    if (match) links.add(match[1].replace(/[.,;)\]]+$/, ''));
  }
  // Surface deadline fragments beyond the text preview limit and keep their nearby context.
  const deadlineContext = text.length > 176_000
    ? lines.flatMap((line, index) => deadlineLabel.test(line) ? lines.slice(index, index + 4) : [])
      .slice(0, 100).map(line => line.slice(0, 400))
    : [];
  return {
    title: (headline || (typeof mainJob?.title === 'string' ? mainJob.title : '')).slice(0, 240),
    text: [
      ...Array.from(deadlines, value => 'Structured deadline: ' + value),
      ...new Set(facts),
      ...deadlineContext,
      text,
    ].filter(Boolean).join('\n').slice(0, 180_000),
    links: [...links],
    pixelRatio: window.devicePixelRatio,
  };
}
