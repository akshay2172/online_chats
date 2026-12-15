import { useEffect, useState } from 'react';
import { ImageOff, Loader2 } from 'lucide-react';
import { fetchProblemAttachment } from '../utils/problem-report-api';

interface Props {
  url: string;
  filename: string;
}

export default function ProblemAttachment({ url, filename }: Props) {
  const [src, setSrc] = useState('');
  const [error, setError] = useState(false);

  useEffect(() => {
    let active = true;
    let objectUrl = '';
    setSrc('');
    setError(false);
    fetchProblemAttachment(url)
      .then((value) => {
        if (!active) {
          URL.revokeObjectURL(value);
          return;
        }
        objectUrl = value;
        setSrc(value);
      })
      .catch(() => {
        if (active) setError(true);
      });
    return () => {
      active = false;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [url]);

  if (error) {
    return (
      <span className="flex items-center gap-1.5 rounded-lg border px-2 py-1 text-xs" style={{ borderColor: 'var(--border-color)', color: 'var(--text-muted)' }}>
        <ImageOff className="h-3.5 w-3.5" /> {filename}
      </span>
    );
  }
  if (!src) {
    return (
      <span className="flex items-center gap-1.5 rounded-lg border px-2 py-1 text-xs" style={{ borderColor: 'var(--border-color)', color: 'var(--text-muted)' }}>
        <Loader2 className="h-3.5 w-3.5 animate-spin" /> {filename}
      </span>
    );
  }
  return (
    <a href={src} target="_blank" rel="noreferrer" className="block max-w-full overflow-hidden rounded-lg border" style={{ borderColor: 'var(--border-color)' }}>
      <img src={src} alt={filename} className="max-h-48 max-w-full object-contain" />
    </a>
  );
}
