import { useCallback, useEffect, useMemo, useState } from 'react';
import type { ReactNode } from 'react';
import {
  completeChallenge,
  fetchAchievements,
  fetchChallenge,
  updateFeaturedBadges,
  type AchievementsData,
  type BadgeInfo,
  type ChallengeInfo,
} from '../../utils/badge-api';

const CATEGORY_LABELS: Record<string, string> = {
  personality: 'Personality',
  chat_activity: 'Chat Activity',
  social: 'Social',
  special: 'Special',
  room_achievements: 'Room Achievements',
};

interface Props {
  username: string;
  isOwnProfile?: boolean;
  compact?: boolean;
  children?: ReactNode;
}

function BadgeMeta({ badge }: { badge: BadgeInfo }) {
  const meta: string[] = [badge.rarity, badge.scope === 'room' ? 'Room-specific' : 'Global'];
  if (badge.roomName) meta.push(`Room: ${badge.roomName}`);
  return (
    <span className="text-[10px] capitalize" style={{ color: 'var(--text-muted)' }}>
      {meta.filter(Boolean).join(' · ')}
    </span>
  );
}

export default function AchievementsSection({ username, isOwnProfile = false, compact = false, children }: Props) {
  const [data, setData] = useState<AchievementsData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [category, setCategory] = useState<string>('all');
  const [selected, setSelected] = useState<string[]>([]);
  const [saving, setSaving] = useState(false);
  const [saveMessage, setSaveMessage] = useState('');
  const [challenge, setChallenge] = useState<ChallengeInfo | null>(null);
  const [challengeAnswers, setChallengeAnswers] = useState<number[]>([]);
  const [challengeError, setChallengeError] = useState('');
  const [challengeBusy, setChallengeBusy] = useState(false);
  const [selectedEarnedBadge, setSelectedEarnedBadge] = useState<BadgeInfo | null>(null);

  const load = useCallback(async () => {
    try {
      setError('');
      const result = await fetchAchievements(username);
      setData(result);
      setSelected(result.featuredBadgeCodes || []);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not load achievements.');
    } finally {
      setLoading(false);
    }
  }, [username]);

  useEffect(() => {
    setLoading(true);
    void load();
    const onChange = () => { void load(); };
    window.addEventListener('badgesChanged', onChange);
    return () => window.removeEventListener('badgesChanged', onChange);
  }, [load]);

  const filtered = useMemo(() => {
    if (!data) return { earned: [] as BadgeInfo[], inProgress: [] as BadgeInfo[], locked: [] as BadgeInfo[] };
    if (category === 'all') {
      return { earned: data.earned, inProgress: data.inProgress, locked: data.locked };
    }
    return {
      earned: data.earned.filter(b => b.category === category),
      inProgress: data.inProgress.filter(b => b.category === category),
      locked: data.locked.filter(b => b.category === category),
    };
  }, [data, category]);

  const ownGlobalEarned = useMemo(
    () => (data?.earned || []).filter(b => b.scope === 'global'),
    [data],
  );

  const toggleFeatured = (code: string) => {
    setSaveMessage('');
    setSelected(previous => {
      if (previous.includes(code)) return previous.filter(item => item !== code);
      if (previous.length >= 4) {
        setSaveMessage('You can feature up to four badges.');
        return previous;
      }
      return [...previous, code];
    });
  };

  const saveFeatured = async () => {
    setSaving(true);
    setSaveMessage('');
    try {
      await updateFeaturedBadges(selected);
      setSaveMessage('Featured badges updated.');
      await load();
    } catch (err) {
      setSaveMessage(err instanceof Error ? err.message : 'Could not update featured badges.');
    } finally {
      setSaving(false);
    }
  };

  const openPureSoulChallenge = async () => {
    setChallengeError('');
    try {
      const info = await fetchChallenge('pure_soul');
      setChallenge(info);
      setChallengeAnswers(new Array(info.questions.length).fill(-1));
    } catch (err) {
      setChallengeError(err instanceof Error ? err.message : 'Could not load challenge.');
    }
  };

  const submitChallenge = async () => {
    if (!challenge) return;
    if (challengeAnswers.some(answer => answer < 0)) {
      setChallengeError('Answer every question first.');
      return;
    }
    setChallengeBusy(true);
    setChallengeError('');
    try {
      await completeChallenge(challenge.code, challengeAnswers);
      setChallenge(null);
      await load();
    } catch (err) {
      setChallengeError(err instanceof Error ? err.message : 'Could not submit challenge.');
    } finally {
      setChallengeBusy(false);
    }
  };

  if (loading && !data) {
    return <div className="py-4 text-sm" style={{ color: 'var(--text-muted)' }}>Loading achievements…</div>;
  }
  if (error && !data) {
    return <div className="py-4 text-sm text-red-500">{error}</div>;
  }
  if (!data) return null;

  const cardStyle = { backgroundColor: 'var(--bg-secondary)', borderColor: 'var(--border-color)' };

  return (
    <section className="mt-5 space-y-3" data-testid="achievements-section">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 className="text-base font-bold" style={{ color: 'var(--text-primary)' }}>Achievements</h3>
          <p className="text-xs" style={{ color: 'var(--text-muted)' }}>
            {data.stats?.totalMessagesSent ?? 0} messages · {data.stats?.currentStreak ?? 0} day streak · {data.earned.length} badges
          </p>
        </div>
        {isOwnProfile && (
          <button
            type="button"
            onClick={() => { void load(); }}
            className="rounded-lg border px-2.5 py-1 text-xs font-medium"
            style={{ borderColor: 'var(--border-color)', color: 'var(--text-primary)' }}
          >
            Refresh
          </button>
        )}
      </div>

      {isOwnProfile && (
        <div className="rounded-xl border p-3" style={cardStyle}>
          <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
            <div>
              <p className="text-sm font-semibold" style={{ color: 'var(--text-primary)' }}>Featured badges</p>
              <p className="text-xs" style={{ color: 'var(--text-muted)' }}>Choose up to 4 earned global badges to feature in your profile.</p>
            </div>
            <button
              type="button"
              onClick={() => { void saveFeatured(); }}
              disabled={saving}
              className="rounded-lg px-3 py-1.5 text-xs font-semibold text-white disabled:opacity-50"
              style={{ backgroundColor: 'var(--accent-color)' }}
            >
              {saving ? 'Saving…' : 'Save featured'}
            </button>
          </div>
          <div className="flex flex-wrap gap-1.5">
            {ownGlobalEarned.length === 0 && (
              <span className="text-xs" style={{ color: 'var(--text-muted)' }}>Earn a global badge to feature it here.</span>
            )}
            {ownGlobalEarned.map(badge => {
              const isSelected = selected.includes(badge.code);
              return (
                <button
                  key={badge.code}
                  type="button"
                  onClick={() => toggleFeatured(badge.code)}
                  aria-pressed={isSelected}
                  className={`inline-flex items-center gap-1 rounded-full border px-2 py-1 text-xs transition-colors ${isSelected ? 'ring-2 ring-blue-400' : ''}`}
                  style={cardStyle}
                  title={badge.description}
                >
                  <span>{badge.icon}</span>
                  <span>{badge.name}</span>
                </button>
              );
            })}
          </div>
          {saveMessage && <p className="mt-2 text-xs" style={{ color: 'var(--text-secondary)' }}>{saveMessage}</p>}
          <button
            type="button"
            onClick={() => setSelected([])}
            className="mt-2 text-xs underline"
            style={{ color: 'var(--text-muted)' }}
          >
            Remove all featured badges
          </button>
        </div>
      )}

      <div className="flex flex-wrap gap-1.5">
        <button
          type="button"
          onClick={() => setCategory('all')}
          className={`rounded-full border px-2.5 py-1 text-xs ${category === 'all' ? 'font-semibold' : ''}`}
          style={{ ...cardStyle, color: 'var(--text-primary)' }}
        >
          All
        </button>
        {Object.entries(CATEGORY_LABELS).map(([key, label]) => (
          <button
            key={key}
            type="button"
            onClick={() => setCategory(key)}
            className={`rounded-full border px-2.5 py-1 text-xs ${category === key ? 'font-semibold' : ''}`}
            style={{ ...cardStyle, color: 'var(--text-primary)' }}
          >
            {label}
          </button>
        ))}
      </div>

      {challengeError && <p className="text-xs text-red-500">{challengeError}</p>}

      {isOwnProfile && !data.earned.some(b => b.code === 'pure_soul') && !challenge && (
        <button
          type="button"
          onClick={() => { void openPureSoulChallenge(); }}
          className="rounded-lg border px-3 py-1.5 text-xs font-medium"
          style={{ ...cardStyle, color: 'var(--text-primary)' }}
        >
          😇 Take the Pure Soul challenge
        </button>
      )}

      {challenge && (
        <div className="space-y-2 rounded-xl border p-3" style={cardStyle}>
          <p className="text-sm font-semibold" style={{ color: 'var(--text-primary)' }}>{challenge.icon} {challenge.name} challenge</p>
          {challenge.questions.map((question, questionIndex) => (
            <div key={question.id} className="space-y-1">
              <p className="text-xs font-medium" style={{ color: 'var(--text-primary)' }}>{question.prompt}</p>
              <div className="flex flex-wrap gap-1.5">
                {question.options.map((option, optionIndex) => (
                  <button
                    key={option}
                    type="button"
                    onClick={() => setChallengeAnswers(previous => {
                      const next = [...previous];
                      next[questionIndex] = optionIndex;
                      return next;
                    })}
                    className={`rounded-lg border px-2 py-1 text-xs ${challengeAnswers[questionIndex] === optionIndex ? 'ring-2 ring-blue-400' : ''}`}
                    style={cardStyle}
                  >
                    {option}
                  </button>
                ))}
              </div>
            </div>
          ))}
          <div className="flex gap-2">
            <button
              type="button"
              disabled={challengeBusy}
              onClick={() => { void submitChallenge(); }}
              className="rounded-lg px-3 py-1.5 text-xs font-semibold text-white disabled:opacity-50"
              style={{ backgroundColor: 'var(--accent-color)' }}
            >
              {challengeBusy ? 'Submitting…' : 'Submit answers'}
            </button>
            <button
              type="button"
              onClick={() => setChallenge(null)}
              className="rounded-lg border px-3 py-1.5 text-xs"
              style={cardStyle}
            >
              Cancel
            </button>
          </div>
        </div>
      )}

      {filtered.earned.length > 0 && (
        <div>
          <h4 className="mb-1.5 text-xs font-semibold uppercase tracking-wide" style={{ color: 'var(--text-muted)' }}>
            Earned · {filtered.earned.length}
          </h4>
          <div className="flex flex-wrap items-center gap-3">
            {filtered.earned.map((badge, index) => {
              const isSelected = selectedEarnedBadge?.code === badge.code
                && (selectedEarnedBadge?.roomId || '') === (badge.roomId || '');
              return (
                <button
                  key={`${badge.code}-${badge.roomId || 'global'}-${index}`}
                  type="button"
                  onClick={() => setSelectedEarnedBadge(isSelected ? null : badge)}
                  aria-label={`View ${badge.name} badge details`}
                  aria-expanded={isSelected}
                  className={`flex h-14 w-14 items-center justify-center rounded-xl border text-3xl transition-transform hover:scale-110 focus:outline-none focus:ring-2 focus:ring-blue-400 ${isSelected ? 'ring-2 ring-blue-400' : ''}`}
                  style={cardStyle}
                  data-testid={`earned-badge-${badge.code}${badge.roomName ? `-${badge.roomName}` : ''}`}
                >
                  <span aria-hidden="true">{badge.icon}</span>
                </button>
              );
            })}
          </div>
          {selectedEarnedBadge && filtered.earned.some(badge =>
            badge.code === selectedEarnedBadge.code && (badge.roomId || '') === (selectedEarnedBadge.roomId || '')
          ) && (
            <div className="mt-3 rounded-xl border p-3 shadow-sm" style={cardStyle} role="region" aria-label={`${selectedEarnedBadge.name} badge details`}>
              <div className="flex items-start gap-3">
                <span className="text-4xl leading-none">{selectedEarnedBadge.icon}</span>
                <div className="min-w-0 flex-1">
                  <p className="text-sm font-bold" style={{ color: 'var(--text-primary)' }}>{selectedEarnedBadge.name}</p>
                  <p className="mt-1 text-xs leading-relaxed" style={{ color: 'var(--text-secondary)' }}>{selectedEarnedBadge.description}</p>
                  <div className="mt-1"><BadgeMeta badge={selectedEarnedBadge} /></div>
                  {selectedEarnedBadge.earnedAt && (
                    <p className="mt-1 text-[10px]" style={{ color: 'var(--text-muted)' }}>
                      Earned {new Date(selectedEarnedBadge.earnedAt).toLocaleDateString()}
                    </p>
                  )}
                </div>
                <button
                  type="button"
                  onClick={() => setSelectedEarnedBadge(null)}
                  className="rounded-md px-2 py-1 text-xs"
                  style={{ color: 'var(--text-muted)' }}
                  aria-label="Close badge details"
                >
                  ✕
                </button>
              </div>
            </div>
          )}
        </div>
      )}

      {children}

      {filtered.inProgress.length > 0 && (
        <div>
          <h4 className="mb-1.5 text-xs font-semibold uppercase tracking-wide" style={{ color: 'var(--text-muted)' }}>
            In progress · {filtered.inProgress.length}
          </h4>
          <div className="space-y-2">
            {filtered.inProgress.map(badge => (
              <div key={badge.code} className="rounded-lg border p-2.5" style={cardStyle} data-testid={`progress-badge-${badge.code}`}>
                <div className="flex items-center justify-between gap-2">
                  <p className="text-sm font-semibold" style={{ color: 'var(--text-primary)' }}>{badge.icon} {badge.name}</p>
                  <span className="text-xs" style={{ color: 'var(--text-secondary)' }}>
                    {badge.progress ? `${badge.progress.current} / ${badge.progress.target}` : ''}
                  </span>
                </div>
                <p className="text-xs" style={{ color: 'var(--text-secondary)' }}>{badge.hint || badge.description}</p>
                {badge.progress && (
                  <div className="mt-1.5 h-1.5 w-full overflow-hidden rounded-full" style={{ backgroundColor: 'var(--bg-tertiary)' }}>
                    <div className="h-full rounded-full" style={{ width: `${badge.progress.percent}%`, backgroundColor: 'var(--accent-color)' }} />
                  </div>
                )}
                {badge.progress && <p className="mt-1 text-[10px]" style={{ color: 'var(--text-muted)' }}>{badge.progress.percent}% complete</p>}
              </div>
            ))}
          </div>
        </div>
      )}

      {filtered.locked.length > 0 && (
        <div>
          <h4 className="mb-1.5 text-xs font-semibold uppercase tracking-wide" style={{ color: 'var(--text-muted)' }}>
            Locked · {filtered.locked.length}
          </h4>
          <div className={`grid gap-2 ${compact ? 'grid-cols-1' : 'grid-cols-1 sm:grid-cols-2'}`}>
            {filtered.locked.map(badge => (
              <div key={badge.code} className="rounded-lg border p-2.5 opacity-80" style={cardStyle} data-testid={`locked-badge-${badge.code}`}>
                <div className="flex items-start gap-2">
                  <span className="text-xl grayscale">{badge.isSecret ? '❓' : badge.icon}</span>
                  <div className="min-w-0">
                    <p className="text-sm font-semibold" style={{ color: 'var(--text-primary)' }}>{badge.name}</p>
                    <p className="text-xs" style={{ color: 'var(--text-secondary)' }}>{badge.description}</p>
                    {badge.hint && <p className="text-[10px]" style={{ color: 'var(--text-muted)' }}>{badge.hint}</p>}
                    <BadgeMeta badge={badge} />
                  </div>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}
    </section>
  );
}
