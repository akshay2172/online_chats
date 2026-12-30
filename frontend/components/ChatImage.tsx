import { useState } from 'react';

export default function ChatImage({ src, alt }: { src: string; alt: string }) {
  const [failed, setFailed] = useState<string>();
  if (!src || failed === src) return <span className="text-sm">{alt} unavailable</span>;
  return <img src={src} alt={alt} loading="lazy" decoding="async"
    onError={() => setFailed(src)}
    className="max-h-64 max-w-full rounded-lg object-contain"
    style={{ width: 'min(100%, 22rem)', minHeight: '3rem' }} />;
}
