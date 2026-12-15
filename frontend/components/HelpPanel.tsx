import { useMemo, useState } from 'react';
import { ChevronDown, ChevronUp, HelpCircle, Search, X } from 'lucide-react';
import { FAQ_CATEGORIES, FAQ_ITEMS } from '../utils/help-content';
import { useLanguageRegion } from '../pages/_app';

export default function HelpPanel() {
  const { t } = useLanguageRegion();
  const [query, setQuery] = useState('');
  const [category, setCategory] = useState('all');
  const [expanded, setExpanded] = useState<Record<string, boolean>>({});

  const filtered = useMemo(() => {
    const needle = query.trim().toLowerCase();
    return FAQ_ITEMS.filter(item => {
      if (category !== 'all' && item.category !== category) return false;
      if (!needle) return true;
      return (
        item.question.toLowerCase().includes(needle) ||
        item.answer.toLowerCase().includes(needle)
      );
    });
  }, [category, query]);

  const toggle = (id: string) => {
    setExpanded(prev => ({ ...prev, [id]: !prev[id] }));
  };

  return (
    <div className="space-y-4 min-w-0">
      <div className="relative">
        <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2" style={{ color: 'var(--text-muted)' }} />
        <input
          type="search"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder={t('Search help questions...')}
          aria-label={t('Search help questions')}
          className="w-full rounded-lg border py-2.5 pl-10 pr-10 text-base sm:text-sm outline-none focus:ring-2 focus:ring-blue-500"
          style={{ backgroundColor: 'var(--bg-secondary)', borderColor: 'var(--border-color)', color: 'var(--text-primary)' }}
        />
        {query && (
          <button
            type="button"
            onClick={() => setQuery('')}
            aria-label={t('Clear help search')}
            className="absolute right-3 top-1/2 -translate-y-1/2 p-1"
            style={{ color: 'var(--text-muted)' }}
          >
            <X className="h-4 w-4" />
          </button>
        )}
      </div>

      <div className="flex flex-wrap gap-2" aria-label={t('FAQ categories')}>
        <button
          type="button"
          onClick={() => setCategory('all')}
          aria-pressed={category === 'all'}
          className="rounded-full border px-3 py-1.5 text-xs font-medium"
          style={{
            borderColor: category === 'all' ? 'var(--accent-color)' : 'var(--border-color)',
            backgroundColor: category === 'all' ? 'var(--accent-color)' : 'var(--bg-secondary)',
            color: category === 'all' ? '#fff' : 'var(--text-primary)',
          }}
        >
          {t('All')}
        </button>
        {FAQ_CATEGORIES.map(item => (
          <button
            key={item.id}
            type="button"
            onClick={() => setCategory(item.id)}
            aria-pressed={category === item.id}
            className="rounded-full border px-3 py-1.5 text-xs font-medium"
            style={{
              borderColor: category === item.id ? 'var(--accent-color)' : 'var(--border-color)',
              backgroundColor: category === item.id ? 'var(--accent-color)' : 'var(--bg-secondary)',
              color: category === item.id ? '#fff' : 'var(--text-primary)',
            }}
          >
            {t(item.label)}
          </button>
        ))}
      </div>

      {filtered.length === 0 ? (
        <div className="flex flex-col items-center rounded-xl border py-10 text-center" style={{ borderColor: 'var(--border-color)', color: 'var(--text-muted)' }}>
          <HelpCircle className="mb-3 h-10 w-10" />
          <p className="font-medium">{t('No questions match your search')}</p>
          <p className="mt-1 text-sm">{t('Try another word or choose a different category.')}</p>
          <button
            type="button"
            onClick={() => { setQuery(''); setCategory('all'); }}
            className="mt-3 rounded-lg px-3 py-2 text-sm font-medium text-white"
            style={{ backgroundColor: 'var(--accent-color)' }}
          >
            {t('Show all questions')}
          </button>
        </div>
      ) : (
        <div className="space-y-2">
          <p className="text-xs" style={{ color: 'var(--text-muted)' }}>
            {filtered.length} {t(filtered.length === 1 ? 'question' : 'questions')}
          </p>
          {filtered.map(item => {
            const isOpen = Boolean(expanded[item.id]);
            const categoryLabel = FAQ_CATEGORIES.find(c => c.id === item.category)?.label || '';
            return (
              <div key={item.id} className="overflow-hidden rounded-lg border" style={{ borderColor: 'var(--border-color)' }}>
                <button
                  type="button"
                  onClick={() => toggle(item.id)}
                  aria-expanded={isOpen}
                  aria-controls={`faq-answer-${item.id}`}
                  className="flex w-full items-center justify-between gap-2 px-3.5 py-3 text-left"
                  style={{ backgroundColor: 'var(--bg-secondary)' }}
                >
                  <span className="min-w-0">
                    <span className="block text-sm font-medium break-words" style={{ color: 'var(--text-primary)' }}>
                      {t(item.question)}
                    </span>
                    <span className="mt-0.5 block text-[11px]" style={{ color: 'var(--text-muted)' }}>
                      {t(categoryLabel)}
                    </span>
                  </span>
                  {isOpen
                    ? <ChevronUp className="h-4 w-4 shrink-0" style={{ color: 'var(--text-muted)' }} />
                    : <ChevronDown className="h-4 w-4 shrink-0" style={{ color: 'var(--text-muted)' }} />}
                </button>
                {isOpen && (
                  <div
                    id={`faq-answer-${item.id}`}
                    className="px-3.5 py-3 text-sm leading-relaxed break-words"
                    style={{ color: 'var(--text-secondary)', backgroundColor: 'var(--bg-primary)' }}
                  >
                    {t(item.answer)}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
