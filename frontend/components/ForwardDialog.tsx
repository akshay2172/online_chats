import { useOverlay } from '../utils/useOverlay';
// Forward message dialog: pick one or more conversations and add a caption.
import React, { useState } from 'react';
import { X, Send, FileText, Image as ImageIcon, File, Mic, Film, Loader2 } from 'lucide-react';
import { useLanguageRegion } from '../pages/_app';
import { resolveMediaUrl } from '../utils/media-url';

export interface ForwardDestination {
  type: 'room' | 'dm';
  id: string;
  label: string;
}

export interface ForwardSource {
  message: string;
  messageType?: string;
  fileData?: { url?: string; originalName?: string; mimetype?: string } | null;
  sender?: string;
}

interface Props {
  source: ForwardSource;
  rooms: Array<{ name: string; displayName?: string }>;
  conversations: Array<{ id: string; label: string }>;
  onClose: () => void;
  onSend: (destinations: ForwardDestination[], caption?: string) => Promise<void> | void;
}

const mediaUrl = (source: ForwardSource) => {
  if (source.messageType === 'gif' || source.messageType === 'sticker') {
    return source.message;
  }
  return source.fileData?.url ? resolveMediaUrl(source.fileData.url) : '';
};

export default function ForwardDialog({ source, rooms, conversations, onClose, onSend }: Props) {
  const { t } = useLanguageRegion();
  const [selected, setSelected] = useState<Record<string, ForwardDestination>>({});
  const [caption, setCaption] = useState('');
  const [busy, setBusy] = useState(false);

  const dialog = useOverlay<HTMLDivElement>(true, () => { if (!busy) onClose(); });

  const toggle = (destination: ForwardDestination) => {
    setSelected(prev => {
      const next = { ...prev };
      if (next[destination.id]) delete next[destination.id];
      else next[destination.id] = destination;
      return next;
    });
  };

  const handleSubmit = async () => {
    const destinations = Object.values(selected);
    if (destinations.length === 0 || busy) return;
    setBusy(true);
    try {
      await onSend(destinations, caption.trim() || undefined);
      onClose();
    } finally {
      setBusy(false);
    }
  };

  const previewUrl = mediaUrl(source);
  const isAnimated = source.messageType === 'gif' || source.messageType === 'sticker';
  const isImage = source.messageType === 'image' && previewUrl;
  const isAudio = source.messageType === 'voice' || source.fileData?.mimetype?.startsWith('audio/');
  const isVideo = source.fileData?.mimetype?.startsWith('video/');

  const renderPreview = () => {
    if ((isAnimated || isImage) && previewUrl) {
      return <img src={previewUrl} alt="Forward preview" className="max-h-32 rounded-lg object-contain" />;
    }
    if (isAudio) {
      return <span className="flex items-center gap-2 text-sm"><Mic className="h-4 w-4" /> {t('Audio message')}</span>;
    }
    if (isVideo) {
      return <span className="flex items-center gap-2 text-sm"><Film className="h-4 w-4" /> {t('Video')}</span>;
    }
    if (source.messageType === 'file') {
      return <span className="flex items-center gap-2 text-sm"><File className="h-4 w-4" /> {source.fileData?.originalName || t('File')}</span>;
    }
    return (
      <p className="line-clamp-3 whitespace-pre-wrap break-words text-sm">
        <ImageIcon className="mr-1 inline h-3.5 w-3.5" />
        {source.message}
      </p>
    );
  };

  return (
    <div className="orbit-screen z-[120] flex items-center justify-center bg-black/50 p-4" ref={dialog} role="dialog" aria-modal="true" aria-label={t('Forward message')}>
      <div className="orbit-dialog flex max-h-[85vh] w-full max-w-md flex-col overflow-hidden rounded-2xl border shadow-xl" style={{ backgroundColor: 'var(--bg-primary)', borderColor: 'var(--border-color)' }}>
        <div className="flex items-center justify-between border-b px-4 py-3" style={{ borderColor: 'var(--border-color)' }}>
          <h2 className="text-base font-semibold" style={{ color: 'var(--text-primary)' }}>{t('Forward message')}</h2>
          <button onClick={onClose} disabled={busy} className="rounded p-1 hover:opacity-70" aria-label={t('Close')}>
            <X className="h-4 w-4" style={{ color: 'var(--text-muted)' }} />
          </button>
        </div>

        <div className="border-b px-4 py-3" style={{ borderColor: 'var(--border-color)' }}>
          <div className="mb-1 flex items-center gap-2 text-xs" style={{ color: 'var(--text-muted)' }}>
            <FileText className="h-3.5 w-3.5" />
            {source.sender ? `${t('From')} ${source.sender}` : t('Original message')}
          </div>
          <div className="rounded-lg p-2" style={{ backgroundColor: 'var(--bg-secondary)', color: 'var(--text-primary)' }}>
            {renderPreview()}
          </div>
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto px-4 py-3">
          <p className="mb-2 text-xs font-semibold uppercase tracking-wide" style={{ color: 'var(--text-muted)' }}>{t('Send to')}</p>
          {rooms.length === 0 && conversations.length === 0 && (
            <p className="text-sm" style={{ color: 'var(--text-muted)' }}>{t('No destinations available')}</p>
          )}
          {rooms.length > 0 && (
            <>
              <p className="mb-1 mt-2 text-xs font-medium" style={{ color: 'var(--text-secondary)' }}>{t('Rooms')}</p>
              {rooms.map(room => (
                <label key={`room:${room.name}`} className="flex cursor-pointer items-center gap-2 rounded px-2 py-1.5 text-sm hover:opacity-80" style={{ color: 'var(--text-primary)' }}>
                  <input
                    type="checkbox"
                    checked={!!selected[room.name]}
                    onChange={() => toggle({ type: 'room', id: room.name, label: room.displayName || room.name })}
                  />
                  {room.displayName || room.name}
                </label>
              ))}
            </>
          )}
          {conversations.length > 0 && (
            <>
              <p className="mb-1 mt-3 text-xs font-medium" style={{ color: 'var(--text-secondary)' }}>{t('Direct messages')}</p>
              {conversations.map(conversation => (
                <label key={`dm:${conversation.id}`} className="flex cursor-pointer items-center gap-2 rounded px-2 py-1.5 text-sm hover:opacity-80" style={{ color: 'var(--text-primary)' }}>
                  <input
                    type="checkbox"
                    checked={!!selected[conversation.id]}
                    onChange={() => toggle({ type: 'dm', id: conversation.id, label: conversation.label })}
                  />
                  {conversation.label}
                </label>
              ))}
            </>
          )}
        </div>

        <div className="border-t px-4 py-3" style={{ borderColor: 'var(--border-color)' }}>
          <textarea
            value={caption}
            onChange={(event) => setCaption(event.target.value)}
            placeholder={t('Add a message (optional)')}
            maxLength={1000}
            rows={2}
            className="mb-2 w-full resize-none rounded-lg border px-3 py-2 text-sm outline-none"
            style={{ backgroundColor: 'var(--bg-secondary)', borderColor: 'var(--border-color)', color: 'var(--text-primary)' }}
          />
          <div className="flex justify-end gap-2">
            <button onClick={onClose} disabled={busy} className="rounded-lg px-3 py-2 text-sm" style={{ backgroundColor: 'var(--bg-tertiary)', color: 'var(--text-primary)' }}>
              {t('Cancel')}
            </button>
            <button
              onClick={() => void handleSubmit()}
              disabled={busy || Object.keys(selected).length === 0}
              className="flex items-center gap-2 rounded-lg bg-blue-500 px-3 py-2 text-sm font-medium text-white hover:bg-blue-600 disabled:cursor-not-allowed disabled:opacity-50"
            >
              {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />}
              {t('Forward')}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
