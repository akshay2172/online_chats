import { useState } from 'react';
import { FileText, ShieldCheck } from 'lucide-react';
import { LEGAL_LAST_UPDATED, LEGAL_PARTS } from '../utils/help-content';
import { useLanguageRegion } from '../pages/_app';

export default function TermsPrivacyPanel() {
  const { t } = useLanguageRegion();
  const [activePart, setActivePart] = useState(LEGAL_PARTS[0].id);

  const scrollTo = (sectionId: string, partId: string) => {
    setActivePart(partId);
    if (typeof document === 'undefined') return;
    const element = document.getElementById(`legal-${sectionId}`);
    if (element) element.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };

  return (
    <div className="space-y-4 min-w-0 text-sm">
      <div className="flex items-center gap-2 rounded-lg border px-3 py-2" style={{ borderColor: 'var(--border-color)', backgroundColor: 'var(--bg-secondary)' }}>
        <ShieldCheck className="h-4 w-4 shrink-0" style={{ color: 'var(--accent-color)' }} />
        <p className="text-xs" style={{ color: 'var(--text-secondary)' }}>
          {t('Last updated')}: {LEGAL_LAST_UPDATED}
        </p>
      </div>

      <nav aria-label={t('Table of contents')} className="rounded-xl border p-3" style={{ borderColor: 'var(--border-color)', backgroundColor: 'var(--bg-secondary)' }}>
        <p className="mb-2 flex items-center gap-1.5 text-sm font-semibold" style={{ color: 'var(--text-primary)' }}>
          <FileText className="h-4 w-4" /> {t('Contents')}
        </p>
        <div className="space-y-2">
          {LEGAL_PARTS.map(part => (
            <div key={part.id}>
              <button
                type="button"
                onClick={() => scrollTo(part.sections[0].id, part.id)}
                className="text-sm font-semibold"
                style={{ color: activePart === part.id ? 'var(--accent-color)' : 'var(--text-primary)' }}
              >
                {t(part.title)}
              </button>
              <ul className="mt-1 space-y-1 pl-3">
                {part.sections.map(section => (
                  <li key={section.id}>
                    <button
                      type="button"
                      onClick={() => scrollTo(section.id, part.id)}
                      className="text-left text-xs leading-snug break-words hover:underline"
                      style={{ color: 'var(--text-secondary)' }}
                    >
                      {t(section.title)}
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </div>
      </nav>

      {LEGAL_PARTS.map(part => (
        <section key={part.id} className="space-y-4">
          <h3 className="text-lg font-bold" style={{ color: 'var(--text-primary)' }}>{t(part.title)}</h3>
          {part.sections.map(section => (
            <div key={section.id} id={`legal-${section.id}`} className="scroll-mt-2 space-y-2">
              <h4 className="text-base font-semibold" style={{ color: 'var(--text-primary)' }}>{t(section.title)}</h4>
              {section.paragraphs?.map((paragraph, index) => (
                <p key={index} className="leading-relaxed break-words" style={{ color: 'var(--text-secondary)' }}>
                  {t(paragraph)}
                </p>
              ))}
              {section.bullets && (
                <ul className="list-disc space-y-1.5 pl-5" style={{ color: 'var(--text-secondary)' }}>
                  {section.bullets.map((bullet, index) => (
                    <li key={index} className="leading-relaxed break-words">{t(bullet)}</li>
                  ))}
                </ul>
              )}
              {section.reviewNote && (
                <p className="rounded-lg border border-yellow-500/40 bg-yellow-50 p-2 text-xs text-yellow-800 dark:bg-yellow-950/30 dark:text-yellow-200 break-words">
                  {t('Review note')}: {t(section.reviewNote)}
                </p>
              )}
            </div>
          ))}
        </section>
      ))}
    </div>
  );
}
