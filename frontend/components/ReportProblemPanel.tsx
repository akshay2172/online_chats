import { useEffect, useRef, useState } from 'react';
import { AlertTriangle, CheckCircle2, ImagePlus, Loader2, X } from 'lucide-react';
import { useLanguageRegion } from '../pages/_app';
import { APP_INFO } from '../utils/app-info';
import { problemReportRequest } from '../utils/problem-report-api';
import {
  MAX_ATTACHMENTS,
  PROBLEM_CATEGORIES,
  buildDiagnostics,
  validateAttachmentFile,
  validateProblemReportDraft,
} from '../utils/problem-reports';

interface Props {
  isGuest?: boolean;
  onOpenMyReports?: () => void;
}

export default function ReportProblemPanel({ isGuest = false, onOpenMyReports }: Props) {
  const { t } = useLanguageRegion();
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [category, setCategory] = useState('');
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [stepsToReproduce, setStepsToReproduce] = useState('');
  const [expectedBehaviour, setExpectedBehaviour] = useState('');
  const [actualBehaviour, setActualBehaviour] = useState('');
  const [files, setFiles] = useState<File[]>([]);
  const [diagnostics, setDiagnostics] = useState<any>(null);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [submitted, setSubmitted] = useState<{ reportId: string; title: string } | null>(null);

  useEffect(() => {
    setDiagnostics(buildDiagnostics({
      userAgent: typeof navigator !== 'undefined' ? navigator.userAgent : '',
      width: typeof window !== 'undefined' ? window.innerWidth : 1280,
      pathname: typeof window !== 'undefined' ? window.location.pathname : '/',
      appVersion: APP_INFO.version,
      now: new Date(),
    }));
  }, []);

  if (isGuest) {
    return (
      <div className="rounded-xl border p-4 text-sm" style={{ borderColor: 'var(--border-color)', color: 'var(--text-secondary)' }}>
        {t('Sign in to submit a problem report and track its status.')}
      </div>
    );
  }

  const resetForm = () => {
    setCategory('');
    setTitle('');
    setDescription('');
    setStepsToReproduce('');
    setExpectedBehaviour('');
    setActualBehaviour('');
    setFiles([]);
    setFieldErrors({});
    setError('');
    setSubmitted(null);
  };

  const handleFiles = (selected: FileList | null) => {
    if (!selected) return;
    const next = [...files];
    let fileError = '';
    for (const file of Array.from(selected)) {
      if (next.length >= MAX_ATTACHMENTS) {
        fileError = t('You can attach up to 3 screenshots.');
        break;
      }
      const problem = validateAttachmentFile(file);
      if (problem) {
        fileError = t(problem);
        continue;
      }
      next.push(file);
    }
    setFiles(next);
    if (fileError) setError(fileError);
    else if (error && error.startsWith('Use a') || error.startsWith('Each screenshot') || error.startsWith('The selected') || error.startsWith('You can attach')) setError('');
    if (fileInputRef.current) fileInputRef.current.value = '';
  };

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (busy) return;
    setError('');
    const draft = {
      category,
      title,
      description,
      stepsToReproduce,
      expectedBehaviour,
      actualBehaviour,
    };
    const validation = validateProblemReportDraft(draft);
    if (!validation.valid) {
      setFieldErrors(validation.errors as unknown as Record<string, string>);
      setError(t(Object.values(validation.errors)[0]));
      return;
    }
    setFieldErrors({});
    setBusy(true);
    const currentDiagnostics = buildDiagnostics({
      userAgent: navigator.userAgent,
      width: window.innerWidth,
      pathname: window.location.pathname,
      appVersion: APP_INFO.version,
      now: new Date(),
    });
    const formData = new FormData();
    formData.append('category', category);
    formData.append('title', title.trim());
    formData.append('description', description.trim());
    if (stepsToReproduce.trim()) formData.append('stepsToReproduce', stepsToReproduce.trim());
    if (expectedBehaviour.trim()) formData.append('expectedBehaviour', expectedBehaviour.trim());
    if (actualBehaviour.trim()) formData.append('actualBehaviour', actualBehaviour.trim());
    formData.append('diagnostics', JSON.stringify(currentDiagnostics));
    files.forEach(file => formData.append('attachments', file, file.name));

    try {
      const result = await problemReportRequest('', { method: 'POST', body: formData });
      const report = result?.report;
      setSubmitted({ reportId: report?.reportId || '', title: report?.title || title.trim() });
      setDiagnostics(currentDiagnostics);
    } catch (err) {
      // Keep all entered data and attachments so the user can retry.
      setError(err instanceof Error ? err.message : t('Could not submit the report. Please try again.'));
    } finally {
      setBusy(false);
    }
  };

  if (submitted) {
    return (
      <div className="space-y-4 rounded-xl border p-4 text-center" style={{ borderColor: 'var(--border-color)', backgroundColor: 'var(--bg-secondary)' }}>
        <CheckCircle2 className="mx-auto h-12 w-12 text-green-500" />
        <div>
          <h4 className="text-lg font-semibold" style={{ color: 'var(--text-primary)' }}>{t('Report submitted')}</h4>
          <p className="mt-1 text-sm" style={{ color: 'var(--text-secondary)' }}>
            {t('Your report was saved. Report ID:')} <span className="font-mono font-semibold">{submitted.reportId}</span>
          </p>
        </div>
        <div className="flex flex-col gap-2">
          {onOpenMyReports && (
            <button
              type="button"
              onClick={() => { const title = submitted.title; onOpenMyReports(); }}
              className="w-full rounded-lg bg-blue-500 px-4 py-2.5 text-sm font-medium text-white hover:bg-blue-600"
            >
              {t('View My Problem Reports')}
            </button>
          )}
          <button
            type="button"
            onClick={resetForm}
            className="w-full rounded-lg border px-4 py-2.5 text-sm font-medium"
            style={{ borderColor: 'var(--border-color)', color: 'var(--text-primary)' }}
          >
            {t('Submit another report')}
          </button>
        </div>
      </div>
    );
  }

  const inputStyle = {
    backgroundColor: 'var(--bg-secondary)',
    borderColor: 'var(--border-color)',
    color: 'var(--text-primary)',
  };
  const labelClass = 'mb-1 block text-sm font-medium';
  const inputClass = 'w-full rounded-lg border px-3 py-2.5 text-base sm:text-sm outline-none focus:ring-2 focus:ring-blue-500';

  return (
    <form onSubmit={(event) => void handleSubmit(event)} className="space-y-4 min-w-0" noValidate>
      {error && (
        <div role="alert" className="rounded-lg bg-red-50 p-3 text-sm text-red-700 dark:bg-red-950/30 dark:text-red-300 break-words">
          {error}
        </div>
      )}

      <div>
        <label htmlFor="problem-category" className={labelClass} style={{ color: 'var(--text-primary)' }}>
          {t('Problem category')} <span className="text-red-500">*</span>
        </label>
        <select
          id="problem-category"
          value={category}
          onChange={(event) => setCategory(event.target.value)}
          required
          disabled={busy}
          aria-invalid={Boolean(fieldErrors.category)}
          className={inputClass}
          style={inputStyle}
        >
          <option value="">{t('Select a category')}</option>
          {PROBLEM_CATEGORIES.map(option => (
            <option key={option.value} value={option.value}>{t(option.label)}</option>
          ))}
        </select>
      </div>

      <div>
        <label htmlFor="problem-title" className={labelClass} style={{ color: 'var(--text-primary)' }}>
          {t('Problem title')} <span className="text-red-500">*</span>
        </label>
        <input
          id="problem-title"
          type="text"
          value={title}
          onChange={(event) => setTitle(event.target.value)}
          maxLength={150}
          required
          disabled={busy}
          aria-invalid={Boolean(fieldErrors.title)}
          placeholder={t('Example: Messages are not loading in direct chats')}
          className={inputClass}
          style={inputStyle}
        />
      </div>

      <div>
        <label htmlFor="problem-description" className={labelClass} style={{ color: 'var(--text-primary)' }}>
          {t('Problem description')} <span className="text-red-500">*</span>
        </label>
        <textarea
          id="problem-description"
          value={description}
          onChange={(event) => setDescription(event.target.value)}
          rows={4}
          maxLength={5000}
          required
          disabled={busy}
          aria-invalid={Boolean(fieldErrors.description)}
          placeholder={t('Explain what happened and what you were trying to do.')}
          className={`${inputClass} resize-y`}
          style={inputStyle}
        />
      </div>

      <div>
        <label htmlFor="problem-steps" className={labelClass} style={{ color: 'var(--text-primary)' }}>
          {t('Steps to reproduce (optional)')}
        </label>
        <textarea
          id="problem-steps"
          value={stepsToReproduce}
          onChange={(event) => setStepsToReproduce(event.target.value)}
          rows={3}
          maxLength={5000}
          disabled={busy}
          placeholder={t('1. Open a direct conversation\n2. Send a message\n3. Refresh the page')}
          className={`${inputClass} resize-y`}
          style={inputStyle}
        />
      </div>

      <div>
        <label htmlFor="problem-expected" className={labelClass} style={{ color: 'var(--text-primary)' }}>
          {t('Expected behaviour (optional)')}
        </label>
        <textarea
          id="problem-expected"
          value={expectedBehaviour}
          onChange={(event) => setExpectedBehaviour(event.target.value)}
          rows={2}
          maxLength={3000}
          disabled={busy}
          placeholder={t('What did you expect to happen?')}
          className={`${inputClass} resize-y`}
          style={inputStyle}
        />
      </div>

      <div>
        <label htmlFor="problem-actual" className={labelClass} style={{ color: 'var(--text-primary)' }}>
          {t('Actual behaviour (optional)')}
        </label>
        <textarea
          id="problem-actual"
          value={actualBehaviour}
          onChange={(event) => setActualBehaviour(event.target.value)}
          rows={2}
          maxLength={3000}
          disabled={busy}
          placeholder={t('What actually happened?')}
          className={`${inputClass} resize-y`}
          style={inputStyle}
        />
      </div>

      <div>
        <label htmlFor="problem-screenshots" className={labelClass} style={{ color: 'var(--text-primary)' }}>
          {t('Screenshots (optional)')}
        </label>
        <input
          ref={fileInputRef}
          id="problem-screenshots"
          type="file"
          accept="image/jpeg,image/png,image/webp,image/gif"
          multiple
          disabled={busy || files.length >= MAX_ATTACHMENTS}
          onChange={(event) => handleFiles(event.target.files)}
          className="sr-only"
        />
        <button
          type="button"
          onClick={() => fileInputRef.current?.click()}
          disabled={busy || files.length >= MAX_ATTACHMENTS}
          className="flex w-full items-center justify-center gap-2 rounded-lg border border-dashed px-3 py-2.5 text-sm disabled:opacity-50"
          style={{ borderColor: 'var(--border-color)', color: 'var(--text-secondary)' }}
        >
          <ImagePlus className="h-4 w-4" />
          {t('Add screenshots')} ({files.length}/{MAX_ATTACHMENTS})
        </button>
        <p className="mt-1 text-xs" style={{ color: 'var(--text-muted)' }}>
          {t('JPEG, PNG, GIF or WebP images up to 5 MB each. Screenshots stay private.')}
        </p>
        {files.length > 0 && (
          <ul className="mt-2 space-y-1.5">
            {files.map((file, index) => (
              <li key={`${file.name}-${index}`} className="flex items-center justify-between gap-2 rounded-lg border px-2.5 py-1.5 text-xs" style={{ borderColor: 'var(--border-color)' }}>
                <span className="min-w-0 truncate" style={{ color: 'var(--text-primary)' }}>{file.name}</span>
                <button
                  type="button"
                  onClick={() => setFiles(prev => prev.filter((_, i) => i !== index))}
                  disabled={busy}
                  aria-label={`${t('Remove')} ${file.name}`}
                  className="p-1 disabled:opacity-40"
                  style={{ color: 'var(--text-muted)' }}
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>

      <div className="rounded-lg border p-3" style={{ borderColor: 'var(--border-color)', backgroundColor: 'var(--bg-secondary)' }}>
        <p className="flex items-center gap-1.5 text-sm font-medium" style={{ color: 'var(--text-primary)' }}>
          <AlertTriangle className="h-4 w-4 text-yellow-500" />
          {t('Diagnostic information sent with this report')}
        </p>
        <ul className="mt-2 space-y-1 text-xs" style={{ color: 'var(--text-secondary)' }}>
          <li>{t('Browser')}: {diagnostics ? `${diagnostics.browser}${diagnostics.browserVersion ? ` ${diagnostics.browserVersion}` : ''}` : '—'}</li>
          <li>{t('Operating system')}: {diagnostics?.os || '—'}</li>
          <li>{t('Device type')}: {diagnostics?.deviceType || '—'}</li>
          <li>{t('Application version')}: {diagnostics?.appVersion || APP_INFO.version}</li>
          <li>{t('Current page')}: {diagnostics?.currentPage || '—'}</li>
          <li>{t('Submission time')}: {t('set when you submit')}</li>
        </ul>
        <p className="mt-2 text-xs" style={{ color: 'var(--text-muted)' }}>
          {t('We never collect passwords, access tokens, cookies, or unrelated private messages.')}
        </p>
      </div>

      <button
        type="submit"
        disabled={busy}
        className="flex w-full items-center justify-center gap-2 rounded-lg px-4 py-2.5 text-base font-medium text-white disabled:cursor-not-allowed disabled:opacity-50"
        style={{ backgroundColor: 'var(--accent-color)' }}
      >
        {busy && <Loader2 className="h-4 w-4 animate-spin" />}
        {busy ? t('Submitting...') : t('Submit Problem Report')}
      </button>
    </form>
  );
}
