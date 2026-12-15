// Report a single chat message. Submissions go to the existing moderation
// report store, so they appear in My Complaints for the reporter and in
// Moderation Reports for moderators.
import React, { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { Flag, Loader2, X } from 'lucide-react';
import { useLanguageRegion } from '../pages/_app';
import { resolveMediaUrl } from '../utils/media-url';

export interface ReportableMessage {
  _id?: string;
  id?: string | number;
  sender: string;
  message: string;
  messageType?: string;
  fileData?: { url?: string; originalName?: string; mimetype?: string } | null;
}

export interface ReportConversation {
  type: 'room' | 'dm';
  id: string;
  label?: string;
}

interface Props {
  message: ReportableMessage;
  senderDisplayName?: string;
  senderAvatar?: string;
  conversation: ReportConversation;
  onClose: () => void;
  onSubmitted?: (result: { duplicate: boolean; reportId?: string; message?: string }) => void;
}

export const MESSAGE_REPORT_REASONS: Array<{ value: string; label: string }> = [
  { value: 'harassment', label: 'Harassment or bullying' },
  { value: 'hate_speech', label: 'Hate speech' },
  { value: 'threats', label: 'Threats or violence' },
  { value: 'spam', label: 'Spam or unwanted content' },
  { value: 'sexual_content', label: 'Sexual or inappropriate content' },
  { value: 'scam', label: 'Scams or malicious links' },
  { value: 'impersonation', label: 'Impersonation' },
  { value: 'other', label: 'Other' },
];

function apiBaseUrl() {
  return (
    process.env.NEXT_PUBLIC_API_URL ||
    process.env.NEXT_PUBLIC_SOCKET_URL ||
    'http://localhost:3001'
  ).replace(/\/+$/, '');
}

function MessagePreview({ message }: { message: ReportableMessage }) {
  const type = message.messageType || 'text';
  const mediaUrl = type === 'gif' || type === 'sticker'
    ? message.message
    : message.fileData?.url
      ? resolveMediaUrl(message.fileData.url)
      : '';
  if (type === 'gif' || type === 'sticker' || type === 'image') {
    if (mediaUrl) {
      return <img src={mediaUrl} alt={type === 'image' ? 'Image' : type === 'gif' ? 'GIF' : 'Sticker'} className="max-h-40 rounded-lg object-contain" />;
    }
  }
  if (type === 'voice' || type === 'audio' || message.fileData?.mimetype?.startsWith('audio/')) {
    return <p className="text-sm">Audio message</p>;
  }
  if (message.fileData?.mimetype?.startsWith('video/')) {
    return <p className="text-sm">Video</p>;
  }
  if (type === 'file') {
    return <p className="text-sm">File: {message.fileData?.originalName || 'Attachment'}</p>;
  }
  return <p className="whitespace-pre-wrap break-words text-sm">{message.message}</p>;
}

export default function ReportMessageDialog({
  message,
  senderDisplayName,
  senderAvatar,
  conversation,
  onClose,
  onSubmitted,
}: Props) {
  const { t } = useLanguageRegion();
  const [reason, setReason] = useState('');
  const [details, setDetails] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !busy) onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [busy, onClose]);

  const messageId = String(message._id || message.id || '');

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (busy || success) return;
    if (!reason) {
      setError(t('Select a reason for your report.'));
      return;
    }
    if (reason === 'other' && !details.trim()) {
      setError(t('Describe the problem when you select Other.'));
      return;
    }
    setBusy(true);
    setError('');
    try {
      const token = localStorage.getItem('accessToken');
      const response = await fetch(`${apiBaseUrl()}/api/reports/message`, {
        method: 'POST',
        credentials: 'include',
        headers: {
          'Content-Type': 'application/json',
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        body: JSON.stringify({
          messageId,
          reason,
          details: details.trim() || undefined,
        }),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) {
        throw new Error(Array.isArray(data.message) ? data.message.join(', ') : data.message || t('Could not submit this report.'));
      }
      const text = data.duplicate
        ? t('You already reported this message. It is still under review.')
        : t('Message reported. You can follow it in My Complaints.');
      setSuccess(text);
      window.dispatchEvent(new CustomEvent('complaintsUpdated'));
      onSubmitted?.({
        duplicate: Boolean(data.duplicate),
        reportId: data.reportId,
        message: text,
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : t('Could not submit this report.'));
    } finally {
      setBusy(false);
    }
  };

  if (typeof document === 'undefined') return null;

  return createPortal(
    <div className="fixed inset-0 z-[150] flex items-center justify-center bg-black/50 p-3 sm:p-4" role="presentation" onClick={() => !busy && onClose()}>
      <div
        role="dialog"
        aria-modal="true"
        aria-label={t('Report message')}
        className="flex max-h-[90dvh] w-full max-w-md flex-col overflow-hidden rounded-2xl border shadow-xl"
        style={{ backgroundColor: 'var(--bg-primary)', borderColor: 'var(--border-color)' }}
        onClick={(event) => event.stopPropagation()}
      >
        <div className="flex items-center justify-between border-b px-4 py-3" style={{ borderColor: 'var(--border-color)' }}>
          <h2 className="flex items-center gap-2 text-base font-semibold" style={{ color: 'var(--text-primary)' }}>
            <Flag className="h-4 w-4 text-orange-500" />
            {t('Report message')}
          </h2>
          <button type="button" onClick={onClose} disabled={busy} aria-label={t('Close')} className="rounded p-1 hover:opacity-70 disabled:opacity-40">
            <X className="h-4 w-4" style={{ color: 'var(--text-muted)' }} />
          </button>
        </div>

        <form onSubmit={(event) => void handleSubmit(event)} className="flex min-h-0 flex-1 flex-col overflow-y-auto">
          <div className="space-y-3 border-b px-4 py-3" style={{ borderColor: 'var(--border-color)' }}>
            <div className="flex items-center gap-2">
              {senderAvatar ? (
                <img src={senderAvatar} alt="" className="h-8 w-8 rounded-full object-cover" />
              ) : (
                <div className="flex h-8 w-8 items-center justify-center rounded-full bg-blue-500 text-xs font-bold text-white">
                  {(senderDisplayName || message.sender || '?').charAt(0).toUpperCase()}
                </div>
              )}
              <div className="min-w-0">
                <p className="truncate text-sm font-semibold" style={{ color: 'var(--text-primary)' }}>
                  {senderDisplayName || message.sender}
                </p>
                <p className="truncate text-xs" style={{ color: 'var(--text-muted)' }}>
                  @{message.sender}
                  {conversation.label ? ` · ${conversation.label}` : ''}
                </p>
              </div>
            </div>
            <div className="rounded-lg p-2.5" style={{ backgroundColor: 'var(--bg-secondary)', color: 'var(--text-primary)' }}>
              <MessagePreview message={message} />
            </div>
          </div>

          <div className="space-y-3 px-4 py-3">
            {success ? (
              <p role="status" className="rounded-lg bg-green-50 p-3 text-sm text-green-700 dark:bg-green-950/30 dark:text-green-300">{success}</p>
            ) : (
              <>
                {error && (
                  <p role="alert" className="rounded-lg bg-red-50 p-3 text-sm text-red-700 dark:bg-red-950/30 dark:text-red-300">{error}</p>
                )}
                <div>
                  <label htmlFor="report-message-reason" className="mb-1 block text-sm font-medium" style={{ color: 'var(--text-primary)' }}>
                    {t('Reason')}
                  </label>
                  <select
                    id="report-message-reason"
                    value={reason}
                    onChange={(event) => setReason(event.target.value)}
                    disabled={busy}
                    required
                    className="w-full rounded-lg border px-3 py-2 text-base sm:text-sm outline-none"
                    style={{ backgroundColor: 'var(--bg-secondary)', borderColor: 'var(--border-color)', color: 'var(--text-primary)' }}
                  >
                    <option value="">{t('Select a reason')}</option>
                    {MESSAGE_REPORT_REASONS.map(option => (
                      <option key={option.value} value={option.value}>{t(option.label)}</option>
                    ))}
                  </select>
                </div>
                <div>
                  <label htmlFor="report-message-details" className="mb-1 block text-sm font-medium" style={{ color: 'var(--text-primary)' }}>
                    {t('Additional details (optional)')}
                  </label>
                  <textarea
                    id="report-message-details"
                    value={details}
                    onChange={(event) => setDetails(event.target.value)}
                    disabled={busy}
                    rows={3}
                    maxLength={2000}
                    placeholder={reason === 'other' ? t('Describe the problem') : t('Add any details that help moderators')}
                    className="w-full resize-none rounded-lg border px-3 py-2 text-base sm:text-sm outline-none"
                    style={{ backgroundColor: 'var(--bg-secondary)', borderColor: 'var(--border-color)', color: 'var(--text-primary)' }}
                  />
                </div>
              </>
            )}
          </div>

          <div className="flex justify-end gap-2 border-t px-4 py-3" style={{ borderColor: 'var(--border-color)' }}>
            {success ? (
              <button type="button" onClick={onClose} className="rounded-lg bg-blue-500 px-4 py-2 text-sm font-medium text-white hover:bg-blue-600">
                {t('Close')}
              </button>
            ) : (
              <>
                <button type="button" onClick={onClose} disabled={busy} className="rounded-lg px-4 py-2 text-sm disabled:opacity-50" style={{ backgroundColor: 'var(--bg-tertiary)', color: 'var(--text-primary)' }}>
                  {t('Cancel')}
                </button>
                <button
                  type="submit"
                  disabled={busy || !reason}
                  className="flex items-center gap-2 rounded-lg bg-orange-500 px-4 py-2 text-sm font-medium text-white hover:bg-orange-600 disabled:cursor-not-allowed disabled:opacity-50"
                >
                  {busy && <Loader2 className="h-4 w-4 animate-spin" />}
                  {t('Submit Report')}
                </button>
              </>
            )}
          </div>
        </form>
      </div>
    </div>,
    document.body,
  );
}
