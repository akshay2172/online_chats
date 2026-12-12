// Compact reply preview that renders media by type instead of a raw URL.
import React from 'react';
import { File as FileIcon, Film, Image as ImageIcon, Mic, Reply, Sparkles } from 'lucide-react';
import { resolveMediaUrl } from '../utils/media-url';
import { useLanguageRegion } from '../pages/_app';

export interface ReplyPreviewData {
  sender?: string;
  message?: string;
  messageType?: string;
  fileData?: { url?: string; originalName?: string; mimetype?: string } | null;
  isDeleted?: boolean;
}

interface Props {
  data: ReplyPreviewData | null;
  onClick?: () => void;
  light?: boolean;
}

export default function ReplyPreview({ data, onClick, light = false }: Props) {
  const { t } = useLanguageRegion();
  if (!data) return null;

  const mediaUrl = data.messageType === 'gif' || data.messageType === 'sticker'
    ? data.message
    : data.fileData?.url
      ? resolveMediaUrl(data.fileData.url)
      : '';
  const color = light ? '#dbeafe' : 'var(--text-secondary)';
  const muted = light ? '#bfdbfe' : 'var(--text-muted)';

  const renderBody = () => {
    if (data.isDeleted) {
      return <span style={{ color: muted }}>{t('Media unavailable')}</span>;
    }
    if (data.messageType === 'gif' || data.messageType === 'sticker') {
      return mediaUrl ? (
        <span className="flex items-center gap-2">
          <img src={mediaUrl} alt={data.messageType === 'gif' ? 'GIF' : 'Sticker'} className="h-10 w-10 rounded object-contain" />
          <span className="flex items-center gap-1 text-xs" style={{ color }}>
            {data.messageType === 'gif' ? <ImageIcon className="h-3 w-3" /> : <Sparkles className="h-3 w-3" />}
            {data.messageType === 'gif' ? 'GIF' : t('Sticker')}
          </span>
        </span>
      ) : <span style={{ color: muted }}>{t('Media unavailable')}</span>;
    }
    if (data.messageType === 'image') {
      return mediaUrl ? (
        <span className="flex items-center gap-2">
          <img src={mediaUrl} alt={data.fileData?.originalName || 'Image'} className="h-10 w-10 rounded object-cover" />
          <span className="flex items-center gap-1 text-xs" style={{ color }}><ImageIcon className="h-3 w-3" /> {t('Image')}</span>
        </span>
      ) : <span style={{ color: muted }}>{t('Media unavailable')}</span>;
    }
    if (data.messageType === 'voice' || data.fileData?.mimetype?.startsWith('audio/')) {
      return <span className="flex items-center gap-1 text-xs" style={{ color }}><Mic className="h-3.5 w-3.5" /> {t('Audio message')}</span>;
    }
    if (data.fileData?.mimetype?.startsWith('video/')) {
      return <span className="flex items-center gap-1 text-xs" style={{ color }}><Film className="h-3.5 w-3.5" /> {t('Video')}</span>;
    }
    if (data.messageType === 'file') {
      return <span className="flex items-center gap-1 text-xs" style={{ color }}><FileIcon className="h-3.5 w-3.5" /> {data.fileData?.originalName || t('File')}</span>;
    }
    return <span className="line-clamp-2 break-words text-sm" style={{ color }}>{data.message || t('Message unavailable')}</span>;
  };

  return (
    <div
      className={`mb-1.5 rounded-lg border-l-4 px-3 py-2 text-sm ${onClick ? 'cursor-pointer hover:opacity-80' : ''}`}
      style={{
        backgroundColor: light ? 'rgba(0,0,0,0.15)' : 'var(--bg-tertiary)',
        borderLeftColor: light ? '#ffffff' : 'var(--accent-color)',
      }}
      onClick={onClick}
    >
      <div className="flex items-start gap-2">
        <Reply className="mt-0.5 h-3.5 w-3.5 shrink-0" style={{ color: light ? '#ffffff' : 'var(--accent-color)' }} />
        <div className="min-w-0 flex-1">
          <div className="mb-0.5 text-xs font-semibold" style={{ color: light ? '#ffffff' : 'var(--text-secondary)' }}>
            {data.sender || t('Original message')}
          </div>
          <div className="max-w-full overflow-hidden">{renderBody()}</div>
        </div>
      </div>
    </div>
  );
}
