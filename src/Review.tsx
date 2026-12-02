import { useEffect, useRef, useState, type FormEvent } from 'react';
import { writeText } from '@tauri-apps/plugin-clipboard-manager';
import {
  BadgeCheck, Banknote, Briefcase, Check, Clipboard, FileText, Image as ImageIcon, Link2, MapPin, QrCode, RotateCw, ScanLine, Sparkles,
} from 'lucide-react';
import { ApplicationFields, CaptureExports, DuplicateWarning, ExternalLink, Modal, RefineBox } from './components';
import { UpdatePanel } from './progress';
import { findDuplicates } from './duplicates';
import { rankReceiptMatches, receiptEvidence, receiptTitle } from './receipts';
import {
  EMPTY_FORM, SOURCE, STATUS, dateLabel, deadlineLabel, errorText, suggestionNotes, tracker, webUrl,
  type Application, type ApplicationInput, type Capture, type Provider, type ReceiptMatch, type Suggestion,
} from './data';

const NEW = '__new__';

function applicationOption(application: Application) {
  return <option key={application.id} value={application.id}>
    {[application.title, application.organization, STATUS[application.status]].filter(Boolean).join(' · ')}
  </option>;
}

function mergeSuggestion(form: ApplicationInput, suggestion: Suggestion, automatic = false): ApplicationInput {
  return {
    title: suggestion.title ?? form.title,
    organization: suggestion.organization ?? form.organization,
    deadline: (automatic && suggestion.deadlineIssue ? null : suggestion.deadline) ?? form.deadline,
    applicationUrl: suggestion.applicationUrl ?? form.applicationUrl,
    notes: form.notes?.trim() ? form.notes : suggestionNotes(suggestion) || form.notes || null,
    checklist: form.checklist?.length ? form.checklist
      : suggestion.documents?.length ? suggestion.documents.map(label => ({ label, done: false })) : form.checklist ?? null,
  };
}

const KIND_LABEL: Record<string, string> = {
  job: 'Job', internship: 'Internship', fellowship: 'Fellowship', scholarship: 'Scholarship',
  grant: 'Grant', program: 'Program', competition: 'Competition', other: 'Opportunity',
};

export function Review({ id, applications, attachTo, onClose, onSaved }: {
  attachTo?: string;
  id: string;
  applications: Application[];
  onClose: () => void;
  onSaved: (id?: string, message?: string) => void;
}) {
  const [capture, setCapture] = useState<Capture | null>(null);
  const [image, setImage] = useState('');
  const [pageText, setPageText] = useState('');
  const [form, setForm] = useState<ApplicationInput>(EMPTY_FORM);
  const [target, setTarget] = useState('');
  const [processing, setProcessing] = useState(true);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState('');
  const [copyStatus, setCopyStatus] = useState('');
  const [suggestion, setSuggestion] = useState<Suggestion | null>(null);
  const [provider, setProvider] = useState<Provider | ''>('');
  const [history, setHistory] = useState<{ suggestion: Suggestion; form: ApplicationInput }[]>([]);
  const [changedFields, setChangedFields] = useState<Set<string>>(() => new Set());
  const [receiptHistory, setReceiptHistory] = useState<ReceiptMatch[]>([]);
  const [updateTarget, setUpdateTarget] = useState<string | null>(attachTo ?? null);
  const [receiptChoice, setReceiptChoice] = useState<'auto' | 'yes' | 'no'>('auto');
  const changed = useRef(false);
  const targetChosen = useRef(false);
  const [receiptMatch, setReceiptMatch] = useState<ReceiptMatch | null>(null);
  const [matching, setMatching] = useState(false);
  const [newTitle, setNewTitle] = useState('');
  const [newOrganization, setNewOrganization] = useState('');
  const newEdited = useRef(false);

  useEffect(() => {
    let active = true;
    void tracker.image(id).then(value => { if (active) setImage(value); })
      .catch(error => { if (active) setProblem(errorText(error)); });
    void tracker.pageText(id).then(value => { if (active) setPageText(value); })
      .catch(error => { if (active) setProblem(errorText(error)); });
    void tracker.capture(id).then(value => {
      if (!active) return;
      setCapture(value);
      if (!changed.current) {
        const analysis = value.analysis;
        setForm({
          title: analysis?.title ?? value.sourceTitle ?? '',
          organization: analysis?.organization ?? null,
          applicationUrl: analysis?.links.length === 1 ? analysis.links[0]
            : analysis?.links.length ? null : value.sourceUrl,
          deadline: analysis?.deadline ?? null,
          notes: null,
        });
      }
      if (value.kind === 'opportunity' && !value.applicationId) {
        setProvider('openRouter');
        // Skip the AI listing analysis for confirmation pages; they are recorded as submissions instead.
        void tracker.pageText(id).catch(() => '').then(text =>
          receiptEvidence([value.sourceTitle, value.analysis?.text, text].filter(Boolean).join(' ')).length
            ? null : tracker.analyzeAutomatically(id)).then(result => {
          if (!active || !result) return;
          setSuggestion(result);
          if (!changed.current) setForm(current => mergeSuggestion(current, result, true));
        }).catch(error => { if (active) setProblem(errorText(error)); })
          .finally(() => { if (active) setProvider(''); });
      }
    }).catch(error => { if (active) setProblem(errorText(error)); })
      .finally(() => { if (active) setProcessing(false); });
    return () => { active = false; };
  }, [id]);

  const analysis = capture?.analysis;
  const receiptText = [capture?.sourceTitle, analysis?.text, pageText].filter(Boolean).join(' ');
  const evidence = capture?.kind === 'opportunity' && !capture.applicationId ? receiptEvidence(receiptText) : [];
  const converting = capture?.kind === 'opportunity' && !capture.applicationId
    && (receiptChoice === 'yes' || (receiptChoice === 'auto' && evidence.length > 0));
  const submission = capture?.kind === 'submission' || converting;
  const pendingReceipt = submission && !!capture && !capture.applicationId;
  const byId = new Map(applications.map(item => [item.id, item]));
  // Retrieval-augmented match from the backend; the local word match is only a fallback if that call fails.
  const retrieved = receiptMatch
    ? receiptMatch.candidates.flatMap(candidate => byId.has(candidate.id)
      ? [{ application: byId.get(candidate.id)!, why: candidate.reason }] : [])
    : submission && !matching ? rankReceiptMatches(applications, receiptText,
      [capture?.sourceUrl, ...(analysis?.links ?? []), ...(analysis?.qrCodes ?? [])]) : [];
  const aiPick = receiptMatch?.method === 'ai' ? receiptMatch.matchId : undefined;
  const top = receiptMatch?.candidates[0];
  const confidentSearch = !receiptMatch || (!!top && (top.reason !== 'Similar wording' || top.score >= 3));
  const best = aiPick ? retrieved.find(item => item.application.id === aiPick)
    : aiPick === null || !confidentSearch ? undefined : retrieved[0];
  const suggested = retrieved.map(match => match.application);
  const suggestedIds = new Set(suggested.map(application => application.id));
  const otherApplications = applications.filter(application => !suggestedIds.has(application.id));
  const duplicates = submission ? [] : findDuplicates(form, capture?.sourceUrl, applications);
  const creating = target === NEW;
  const proposedTitle = receiptMatch?.title || receiptTitle(receiptText) || capture?.sourceTitle || '';

  useEffect(() => {
    if (!pendingReceipt || receiptMatch || !capture) return;
    let live = true;
    setMatching(true);
    void tracker.matchReceipt(capture.id).then(result => { if (live) setReceiptMatch(result); })
      .catch(() => undefined)
      .finally(() => { if (live) setMatching(false); });
    return () => { live = false; };
  }, [pendingReceipt, capture, receiptMatch]);

  useEffect(() => {
    if (matching || targetChosen.current || !submission) return;
    setTarget(best ? best.application.id : capture && !capture.applicationId ? NEW : '');
  }, [best?.application.id, matching, submission, capture]);

  useEffect(() => {
    if (newEdited.current) return;
    setNewTitle(proposedTitle);
    setNewOrganization(receiptMatch?.organization ?? '');
  }, [proposedTitle, receiptMatch?.organization]);

  function setValue(next: ApplicationInput) {
    changed.current = true;
    setForm(next);
  }

  async function complete(action: () => Promise<string | undefined>, message?: string) {
    setProblem('');
    setBusy(true);
    try {
      onSaved(await action(), message);
    } catch (error) {
      setProblem(errorText(error));
    } finally {
      setBusy(false);
    }
  }

  function submit(event: FormEvent) {
    event.preventDefault();
    if (!capture) return;
    void complete(async () => {
      if (submission) {
        if (creating) {
          if (!newTitle.trim()) throw new Error('Enter a title for the new application.');
          return tracker.recordNewSubmission(id, { ...EMPTY_FORM, title: newTitle.trim(),
            organization: newOrganization.trim() || null, applicationUrl: capture.sourceUrl });
        }
        if (!target) throw new Error('Select the application you submitted.');
        if (converting) await tracker.recordSubmission(id, target);
        else await tracker.attach(id, target);
        return target;
      }
      return tracker.save(form, undefined, id);
    }, submission ? `Marked “${creating ? newTitle.trim() : applications.find(item => item.id === target)?.title ?? 'application'}” as submitted.` : undefined);
  }

  async function copy(value: string) {
    try {
      await writeText(value);
      setCopyStatus('Copied to clipboard.');
    } catch (error) {
      setProblem(errorText(error));
    }
  }

  async function askProvider(selected: Provider) {
    setProblem('');
    setSuggestion(null);
    setProvider(selected);
    try {
      setSuggestion(await tracker.analyze(id, selected));
    } catch (error) {
      setProblem(errorText(error));
    } finally {
      setProvider('');
    }
  }

  function useSuggestion() {
    if (!suggestion) return;
    setValue(mergeSuggestion(form, suggestion));
  }

  // Follow-up corrections: the AI redoes its answer, the form takes the corrected values, and Undo steps back.
  async function refineSuggestion(instruction: string) {
    if (!suggestion) return;
    setProblem('');
    try {
      const next = await tracker.refineAnalysis(id, { instruction, previous: suggestion });
      setHistory(current => [...current, { suggestion, form }]);
      setChangedFields(new Set(['title', 'organization', 'deadline', 'applicationUrl', 'summary', 'documents', 'eligibility', 'kind', 'location', 'compensation']
        .filter(key => JSON.stringify((suggestion as unknown as Record<string, unknown>)[key] ?? null)
          !== JSON.stringify((next as unknown as Record<string, unknown>)[key] ?? null))));
      setSuggestion(next);
      changed.current = true;
      setForm(current => {
        const oldNotes = suggestionNotes(suggestion);
        const oldDocs = JSON.stringify((suggestion.documents ?? []).map(label => ({ label, done: false })));
        return {
          ...current,
          title: next.title ?? current.title,
          organization: next.organization ?? current.organization,
          deadline: next.deadline ?? current.deadline,
          applicationUrl: next.applicationUrl ?? current.applicationUrl,
          notes: !current.notes?.trim() || current.notes === oldNotes ? suggestionNotes(next) || null : current.notes,
          checklist: !current.checklist?.length || JSON.stringify(current.checklist) === oldDocs
            ? (next.documents ?? []).map(label => ({ label, done: false })) : current.checklist,
        };
      });
    } catch (error) {
      setProblem(errorText(error));
    }
  }

  function undoSuggestion() {
    const last = history[history.length - 1];
    if (!last) return;
    setSuggestion(last.suggestion);
    setForm(last.form);
    setHistory(current => current.slice(0, -1));
    setChangedFields(new Set());
  }

  async function refineReceipt(instruction: string) {
    if (!capture) return;
    setProblem('');
    try {
      const next = await tracker.matchReceipt(capture.id, { instruction, previous: receiptMatch });
      if (receiptMatch) setReceiptHistory(current => [...current, receiptMatch]);
      targetChosen.current = false;
      newEdited.current = false;
      setReceiptMatch(next);
    } catch (error) {
      setProblem(errorText(error));
    }
  }

  function undoReceipt() {
    const last = receiptHistory[receiptHistory.length - 1];
    if (!last) return;
    targetChosen.current = false;
    newEdited.current = false;
    setReceiptMatch(last);
    setReceiptHistory(current => current.slice(0, -1));
  }

  const updating = updateTarget ? applications.find(item => item.id === updateTarget) : undefined;

  return (
    <Modal title={updating ? 'Update from screenshot' : submission ? 'Record a submission' : 'Review capture'} onClose={onClose} wide>
      <div className="review-layout">
        <section className="capture-preview" aria-label="Capture evidence">
          <div className={capture?.fullPage ? 'preview-image full-page-image' : 'preview-image'}
            tabIndex={capture?.fullPage && image ? 0 : undefined} aria-label={capture?.fullPage ? 'Full-page screenshot, scroll to see more' : undefined}>
            {image ? <img src={image} alt="Captured opportunity or submission page" />
              : <ImageIcon size={32} strokeWidth={1.3} />}
          </div>
          {capture && <div className="capture-caption">
            <span>{SOURCE[capture.source]} · {dateLabel(capture.createdAt)}
              {capture.source === 'chrome' && (capture.fullPage ? ' · Full-page screenshot' : ' · Visible area screenshot')}</span>
            {capture.sourceUrl && <ExternalLink url={capture.sourceUrl} label="Open source" onError={setProblem} />}
          </div>}
          {capture && <CaptureExports capture={capture} onError={setProblem} />}
          {pageText && <details className="evidence">
            <summary><FileText size={16} /> Page text</summary>
            <pre>{pageText}</pre>
          </details>}
          {analysis?.text && <details className="evidence">
            <summary><ScanLine size={16} /> Text from image</summary>
            <pre>{analysis.text}</pre>
          </details>}
          {!!analysis?.qrCodes.length && <div className="evidence">
            <h3><QrCode size={16} /> QR codes</h3>
            {analysis.qrCodes.map(value => (
              <div className="suggested-link" key={value}>
                <span title={value}>{value}</span>
                {!submission && webUrl(value) && <button type="button" className="button small"
                  onClick={() => setValue({ ...form, applicationUrl: value })}>Use link</button>}
                <button className="icon-button" type="button" aria-label="Copy QR contents"
                  onClick={() => void copy(value)}><Clipboard size={15} /></button>
              </div>
            ))}
            <div className="muted" role="status">{copyStatus}</div>
          </div>}
        </section>
        {updating && capture && !capture.applicationId ? <div className="review-form">
          <UpdatePanel captureId={capture.id} application={updating}
            onDone={message => onSaved(updating.id, message)}
            onCancel={() => { if (attachTo) onClose(); else setUpdateTarget(null); }} />
        </div> : <form className="review-form" onSubmit={submit}>
          {processing && <div className="note loading" role="status"><ScanLine size={17} /> Reading image and available page details…</div>}
          {problem && <div className="note error" role="alert">{problem}</div>}
          {analysis?.ocrError && <div className="note">{analysis.ocrError} You can enter details manually.</div>}
          {converting && <div className="receipt-banner" role="status">
            <span className="receipt-icon"><BadgeCheck size={18} /></span>
            <span><strong>{receiptChoice === 'yes' ? 'Recording as a submission receipt' : 'This looks like a submission confirmation'}</strong>
              {evidence.length > 0 && <span className="item-secondary">Found “{evidence[0]}”</span>}</span>
            <button type="button" className="text-button" onClick={() => { setReceiptChoice('no'); targetChosen.current = false; }}>
              Not a receipt</button>
          </div>}
          {submission ? (
            <div className="form-fields">
              {matching && <div className="receipt-match searching" role="status">
                <span className="muted">Searching your applications…</span>
                <div className="ai-shimmer" /><div className="ai-shimmer short" />
              </div>}
              {!matching && best && target === best.application.id && <div className="receipt-match">
                <span className="muted">{receiptMatch?.method === 'ai'
                  ? `AI match${receiptMatch.confidence ? ' · ' + receiptMatch.confidence + ' confidence' : ''}` : 'Best match · ' + best.why}</span>
                <strong>{best.application.title}</strong>
                <span className="item-secondary">{[best.application.organization, STATUS[best.application.status],
                  best.application.deadline && 'Due ' + deadlineLabel(best.application.deadline)].filter(Boolean).join(' · ')}</span>
                {best.application.status === 'submitted' && <span className="item-secondary">Already marked submitted. This adds the receipt as proof.</span>}
                {receiptMatch?.method === 'ai' && receiptMatch.reason && <span className="item-secondary">“{receiptMatch.reason}”</span>}
              </div>}
              {!matching && creating && <div className="receipt-match new">
                <span className="muted">{receiptMatch?.method === 'ai' ? 'No saved application matches this receipt'
                  : suggested.length ? 'Not sure it’s one of these' : 'Not in your tracker yet'} · A new one will be created as submitted</span>
                {receiptMatch?.method === 'ai' && receiptMatch.reason && <span className="item-secondary">“{receiptMatch.reason}”</span>}
                <label>Title<input value={newTitle} maxLength={240} required placeholder="What did you apply for?"
                  onChange={event => { newEdited.current = true; setNewTitle(event.target.value); }} /></label>
                <label>Organization<input value={newOrganization} maxLength={240} placeholder="Optional"
                  onChange={event => { newEdited.current = true; setNewOrganization(event.target.value); }} /></label>
              </div>}
              {receiptMatch?.aiError && <p className="muted">AI matching was unavailable ({receiptMatch.aiError}), so this uses search only.</p>}
              {!matching && capture && !capture.applicationId && <RefineBox label="Wrong match? Tell the AI"
                placeholder="e.g. “this is for the PhD, not the master’s” or “it’s a new one, call it Climate Fellowship”"
                busy={busy} onRefine={refineReceipt} canUndo={receiptHistory.length > 0} onUndo={undoReceipt} />}
              <label>{best || creating ? 'Not right? Choose another' : 'Application'}
                <select value={target} required disabled={matching} onChange={event => { targetChosen.current = true; setTarget(event.target.value); }}>
                  {capture && !capture.applicationId && <option value={NEW}>＋ Create a new application</option>}
                  {(!capture || capture.applicationId) && <option value="">Select the application you submitted</option>}
                  {suggested.length > 0 && <optgroup label="Suggested matches">{suggested.map(applicationOption)}</optgroup>}
                  {otherApplications.length > 0 && <optgroup label="Other applications">{otherApplications.map(applicationOption)}</optgroup>}
                </select>
              </label>
              <p className="muted">
                {creating ? 'The new application is saved as submitted, with this screenshot as proof.'
                  : 'The screenshot is saved as proof, and the application is marked submitted.'}
              </p>
            </div>
          ) : <>
            {capture?.kind === 'opportunity' && !capture.applicationId &&
              <button type="button" className="text-button receipt-switch" onClick={() => setReceiptChoice('yes')}>
                <BadgeCheck size={14} /> Is this a confirmation page? Record it as a submission</button>}
            <DuplicateWarning matches={duplicates} action="Update this one" disabled={busy}
              onSelect={applicationId => setUpdateTarget(applicationId)} />
            <ApplicationFields value={form} onChange={setValue} />
            {!!analysis?.deadlineEvidence.length && <div className="evidence deadline-evidence">
              <h3>{pageText ? 'Deadline evidence from page' : 'Deadline evidence'}</h3>
              {!analysis.deadline && <p>Review the source and enter a date if it’s clear.</p>}
              <ul>{analysis.deadlineEvidence.slice(0, 8).map(value => <li key={value}>{value}</li>)}</ul>
            </div>}
            {!!analysis?.links.length && <details className="evidence">
              <summary><Link2 size={16} /> Links found</summary>
              {analysis.links.slice(0, 30).map(link => <div key={link} className="suggested-link">
                <span title={link}>{link}</span>
                <button className="button small" type="button" onClick={() => setValue({ ...form, applicationUrl: link })}>Use link</button>
              </div>)}
            </details>}
            <section className="ai-card" aria-label="AI analysis" aria-busy={!!provider}>
              <div className="ai-card-header">
                <span className="ai-glyph"><Sparkles size={15} /></span>
                <h3>AI analysis</h3>
                <div className="actions">
                  <button className="button small tinted" type="button" disabled={!!provider || !capture}
                    onClick={() => void askProvider('openRouter')}>
                    {suggestion ? <><RotateCw size={12} /> Re-run</> : 'Run OpenRouter'}</button>
                  <button className="button small" type="button" disabled={!!provider || !capture}
                    onClick={() => void askProvider('ollama')}>Local Ollama</button>
                </div>
              </div>
              {provider && <div role="status" className="ai-loading">
                <p className="muted">{provider === 'openRouter' ? 'Reading the listing with OpenRouter…' : 'Reading the listing with Ollama…'}</p>
                <div className="ai-shimmer" /><div className="ai-shimmer short" />
              </div>}
              {!provider && !suggestion && <p>Summarizes the listing, finds the deadline, eligibility and the documents you need.
                Runs automatically when an OpenRouter key is saved in Settings.</p>}
              {!provider && suggestion && <>
                {suggestion.summary && <p className={'ai-summary' + (changedFields.has('summary') ? ' changed' : '')}>{suggestion.summary}</p>}
                <div className="ai-chips">
                  {suggestion.kind && <span className="chip"><Briefcase size={12} />{KIND_LABEL[suggestion.kind] ?? suggestion.kind}</span>}
                  {suggestion.location && <span className="chip"><MapPin size={12} />{suggestion.location}</span>}
                  {suggestion.compensation && <span className="chip"><Banknote size={12} />{suggestion.compensation}</span>}
                  {suggestion.confidence && <span className={'chip ' + suggestion.confidence}>{suggestion.confidence[0].toUpperCase() + suggestion.confidence.slice(1)} confidence</span>}
                  <span className="chip">{suggestion.usedImage ? 'Screenshot + text' : 'Text only'}</span>
                </div>
                <dl className="suggestion-fields">
                  {suggestion.title && <div className={changedFields.has('title') ? 'changed' : undefined}><dt>Title</dt><dd>{suggestion.title}</dd></div>}
                  {suggestion.organization && <div className={changedFields.has('organization') ? 'changed' : undefined}><dt>Organization</dt><dd>{suggestion.organization}</dd></div>}
                  {suggestion.deadline && <div className={changedFields.has('deadline') ? 'changed' : undefined}><dt>Deadline</dt><dd>{deadlineLabel(suggestion.deadline)}</dd></div>}
                  {suggestion.applicationUrl && <div className={changedFields.has('applicationUrl') ? 'changed' : undefined}><dt>Application link</dt><dd>{suggestion.applicationUrl}</dd></div>}
                  {suggestion.deadlineEvidence && <div><dt>Source wording</dt><dd>“{suggestion.deadlineEvidence}”</dd></div>}
                </dl>
                {(!!suggestion.eligibility?.length || !!suggestion.documents?.length) && <div className="ai-columns">
                  {!!suggestion.eligibility?.length && <div><h4>Eligibility</h4>
                    <ul>{suggestion.eligibility.map(item => <li key={item}>{item}</li>)}</ul></div>}
                  {!!suggestion.documents?.length && <div className={changedFields.has('documents') ? 'changed' : undefined}><h4>Documents to prepare</h4>
                    <ul>{suggestion.documents.map(item => <li key={item}>{item}</li>)}</ul></div>}
                </div>}
                {suggestion.deadlineIssue && <p className="note" role="status">{suggestion.deadlineIssue}</p>}
                {suggestion.deadlineEvidence && !suggestion.deadline &&
                  <p>Enter a deadline manually if the closing date is clear.</p>}
                {!suggestion.title && !suggestion.organization && !suggestion.deadline && !suggestion.applicationUrl &&
                  <p>No application fields found.</p>}
                <div className="actions">
                  <button type="button" className="button small primary" onClick={useSuggestion}><Check size={13} /> Apply to form</button>
                  {changedFields.size > 0 && <span className="muted changed-note">Highlighted: changed by your last correction</span>}
                </div>
                <RefineBox busy={!!provider} onRefine={refineSuggestion} canUndo={history.length > 0} onUndo={undoSuggestion}
                  placeholder="e.g. “the deadline is the January round” · “it’s a PhD, not a master’s” · “shorter summary”" />
              </>}
            </section>
          </>}
          <footer className="modal-actions">
            <button type="button" className="text-button danger" disabled={busy}
              onClick={() => void complete(async () => { await tracker.discard(id); return undefined; })}>Discard capture</button>
            <button type="submit" className="button primary" disabled={busy || !capture || (submission && (matching || !target || (creating && !newTitle.trim())))}>
              <Check size={16} /> {submission ? creating ? 'Create & mark submitted' : 'Mark as submitted' : duplicates.length ? 'Save separately' : 'Save application'}
            </button>
          </footer>
        </form>}
      </div>
    </Modal>
  );
}
