import { ExternalLink, Info, MessageCircle, Sparkles } from 'lucide-react';
import { APP_INFO, CHANGELOG } from '../utils/app-info';
import { useLanguageRegion } from '../pages/_app';

export default function AboutPanel() {
  const { t } = useLanguageRegion();
  const buildLabel = APP_INFO.buildTime
    ? new Date(APP_INFO.buildTime).toLocaleString()
    : t('Not available');

  return (
    <div className="space-y-5 min-w-0">
      <div className="flex flex-col items-center space-y-3 py-2 text-center">
        <div className="flex h-20 w-20 items-center justify-center rounded-2xl bg-gradient-to-br from-blue-500 to-purple-600 shadow-lg">
          <MessageCircle className="h-10 w-10 text-white" />
        </div>
        <div>
          <h4 className="text-xl font-bold" style={{ color: 'var(--text-primary)' }}>{APP_INFO.name}</h4>
          <p className="text-sm" style={{ color: 'var(--text-secondary)' }}>
            {t('Version')} {APP_INFO.version}
          </p>
        </div>
        <p className="max-w-sm text-sm" style={{ color: 'var(--text-secondary)' }}>
          {t(APP_INFO.description)}
        </p>
      </div>

      <div className="rounded-xl border p-3 text-sm" style={{ borderColor: 'var(--border-color)', backgroundColor: 'var(--bg-secondary)' }}>
        <p className="flex items-center gap-1.5 font-semibold" style={{ color: 'var(--text-primary)' }}>
          <Info className="h-4 w-4" /> {t('Release information')}
        </p>
        <dl className="mt-2 space-y-1 text-xs" style={{ color: 'var(--text-secondary)' }}>
          <div className="flex flex-wrap gap-1">
            <dt className="font-medium">{t('Application')}:</dt>
            <dd>{APP_INFO.name}</dd>
          </div>
          <div className="flex flex-wrap gap-1">
            <dt className="font-medium">{t('Current version')}:</dt>
            <dd>{APP_INFO.version}</dd>
          </div>
          <div className="flex flex-wrap gap-1">
            <dt className="font-medium">{t('Build time')}:</dt>
            <dd>{buildLabel}</dd>
          </div>
          <div className="flex flex-wrap gap-1">
            <dt className="font-medium">{t('Built with')}:</dt>
            <dd>Next.js, React, NestJS, MongoDB, Socket.IO</dd>
          </div>
          <div className="flex flex-wrap gap-1">
            <dt className="font-medium">{t('Developer')}:</dt>
            <dd>{APP_INFO.developer}</dd>
          </div>
        </dl>
      </div>

      <div className="flex flex-col gap-2">
        <a
          href={APP_INFO.repositoryUrl}
          target="_blank"
          rel="noreferrer noopener"
          className="flex items-center justify-between gap-2 rounded-lg border px-3 py-2.5 text-sm font-medium"
          style={{ borderColor: 'var(--border-color)', color: 'var(--text-primary)' }}
        >
          <span className="min-w-0 truncate">{t('GitHub repository')}</span>
          <ExternalLink className="h-4 w-4 shrink-0" style={{ color: 'var(--text-muted)' }} />
        </a>
        <a
          href={APP_INFO.supportUrl}
          target="_blank"
          rel="noreferrer noopener"
          className="flex items-center justify-between gap-2 rounded-lg border px-3 py-2.5 text-sm font-medium"
          style={{ borderColor: 'var(--border-color)', color: 'var(--text-primary)' }}
        >
          <span className="min-w-0 truncate">{t('Support and issue tracker')}</span>
          <ExternalLink className="h-4 w-4 shrink-0" style={{ color: 'var(--text-muted)' }} />
        </a>
      </div>

      <div>
        <h4 className="mb-2 flex items-center gap-1.5 text-base font-semibold" style={{ color: 'var(--text-primary)' }}>
          <Sparkles className="h-4 w-4 text-yellow-500" /> {t("What's New")}
        </h4>
        <div className="space-y-3">
          {CHANGELOG.map((entry, index) => (
            <div key={`${entry.version}-${entry.date}-${index}`} className="rounded-xl border p-3" style={{ borderColor: 'var(--border-color)', backgroundColor: 'var(--bg-secondary)' }}>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-sm font-semibold" style={{ color: 'var(--text-primary)' }}>
                  {t('Version')} {entry.version}
                </span>
                <span className="text-xs" style={{ color: 'var(--text-muted)' }}>{entry.date}</span>
              </div>
              <ul className="mt-2 list-disc space-y-1 pl-5 text-xs leading-relaxed" style={{ color: 'var(--text-secondary)' }}>
                {entry.changes.map((change, changeIndex) => (
                  <li key={changeIndex} className="break-words">{t(change)}</li>
                ))}
              </ul>
            </div>
          ))}
        </div>
      </div>

      <p className="pt-1 text-center text-xs" style={{ color: 'var(--text-muted)' }}>
        © {new Date().getFullYear()} {APP_INFO.copyrightHolder}. {t('All rights reserved.')}
      </p>
    </div>
  );
}
