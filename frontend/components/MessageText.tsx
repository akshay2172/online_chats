import React from 'react';

interface Props {
  text: string;
  mentions?: string[];
  mentionClassName?: string;
}

const escapeRegExp = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

export default function MessageText({
  text,
  mentions = [],
  mentionClassName = 'mention-highlight',
}: Props) {
  const mentionAlternatives = [...new Set(mentions)]
    .filter(Boolean)
    .map(escapeRegExp);
  const mentionPattern = mentionAlternatives.length
    ? `|@(?:${mentionAlternatives.join('|')})(?=$|[^a-zA-Z0-9_])`
    : '';
  const tokenRegex = new RegExp(`https?:\\/\\/[^\\s<>"']+${mentionPattern}`, 'gi');
  const children: React.ReactNode[] = [];
  let lastIndex = 0;
  let match: RegExpExecArray | null;
  let key = 0;

  while ((match = tokenRegex.exec(text)) !== null) {
    if (match.index > lastIndex) {
      children.push(text.slice(lastIndex, match.index));
    }

    const token = match[0];
    if (/^https?:\/\//i.test(token)) {
      const url = token.replace(/[.,!?;:)\]}]+$/, '');
      const trailingText = token.slice(url.length);
      children.push(
        <a
          key={key++}
          href={url}
          target="_blank"
          rel="noopener noreferrer"
          className="underline underline-offset-2 break-all"
        >
          {url}
        </a>,
      );
      if (trailingText) children.push(<React.Fragment key={key++}>{trailingText}</React.Fragment>);
    } else {
      children.push(
        <span key={key++} className={mentionClassName}>
          {token}
        </span>,
      );
    }
    lastIndex = tokenRegex.lastIndex;
  }

  if (lastIndex < text.length) children.push(text.slice(lastIndex));
  return <>{children}</>;
}
