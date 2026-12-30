import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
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

function FeaturedBadges({ data }: { data: AchievementsData }) {
  const available = data.earned.filter(badge => badge.scope === 'global');
  const [selection, setSelection] = useState<string[] | null>(null);
  const [saving, setSaving] = useState(false);
  const [feedback, setFeedback] = useState('');
  const selected = selection ?? data.featuredBadgeCodes ?? [];
  if (!available.length) return null;

  const save = async () => {
    if (saving || !selection) return;
    setSaving(true);
    setFeedback('');
    try {
      await updateFeaturedBadges(selection);
      setFeedback('Featured badges updated.');
    } catch {
      setFeedback('Could not save your badges. Try again.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <fieldset className="min-w-0 space-y-2" disabled={saving}>
      <legend className="font-semibold text-sm">Featured badges</legend>
      <p className="text-xs" style={{ color: 'var(--text-secondary)' }}>Choose up to four earned global badges for your profile.</p>
      <div className="flex flex-wrap gap-2 max-h-48 overflow-y-auto p-1">
        {available.map(badge => {
          const chosen = selected.includes(badge.code);
          return (
            <button key={badge.code} type="button" aria-pressed={chosen}
              className="min-h-11 rounded-lg border px-3 text-sm disabled:opacity-60"
              disabled={!chosen && selected.length >= 4}
              style={{ borderColor: chosen ? 'var(--accent-color)' : 'var(--border-color)' }}
              onClick={() => {
                setFeedback('');
                setSelection(chosen ? selected.filter(code => code !== badge.code) : [...selected, badge.code]);
              }}>
              {chosen && <span aria-hidden="true">✓ </span>}{badge.name}
            </button>
          );
        })}
      </div>
      <button type="button" disabled={!selection} onClick={save}
        className="min-h-11 rounded-lg bg-blue-700 px-4 text-sm text-white disabled:opacity-60">
        {saving ? 'Saving…' : 'Save featured'}
      </button>
      <p role="status" className="text-sm">{feedback}</p>
    </fieldset>
  );
}

export default function AchievementsSection({ username, isOwnProfile = false, compact = false, children }: Props) {
  const [data, setData] = useState<AchievementsData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [category, setCategory] = useState<string>('all');
  const [challenge, setChallenge] = useState<ChallengeInfo | null>(null);
  const [challengeAnswers, setChallengeAnswers] = useState<number[]>([]);
  const [challengeError, setChallengeError] = useState('');
  const [challengeBusy, setChallengeBusy] = useState(false);
  const [showBadgePopup, setShowBadgePopup] = useState(false);
  const [popupMode, setPopupMode] = useState<'single' | 'all'>('all');
  const [selectedBadge, setSelectedBadge] = useState<BadgeInfo | null>(null);
  const badgeContainerRef = useRef<HTMLDivElement>(null);

  const load = useCallback(async () => {
    if (username.startsWith('Guest_')) {
      setLoading(false);
      return;
    }
    try {
      setError('');
      const result = await fetchAchievements(username);
      setData(result);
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

  useEffect(() => {
    if (!showBadgePopup) return;
    const closeOnOutsideClick = (event: MouseEvent) => {
      if (badgeContainerRef.current && !badgeContainerRef.current.contains(event.target as Node)) {
        setShowBadgePopup(false);
      }
    };
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setShowBadgePopup(false);
    };
    document.addEventListener('mousedown', closeOnOutsideClick);
    document.addEventListener('keydown', closeOnEscape);
    return () => {
      document.removeEventListener('mousedown', closeOnOutsideClick);
      document.removeEventListener('keydown', closeOnEscape);
    };
  }, [showBadgePopup]);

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

  // Guest identities have no account stats. Show the profile content only.
  if (username.startsWith('Guest_')) {
    return <div>{children}</div>;
  }

  if (loading && !data) {
    return <><p role="status" className="py-4 text-sm">Loading achievements…</p>{children}</>;
  }
  if (error && !data) {
    return <>
      <p role="alert" className="py-4 text-sm">{error}</p>
      <button type="button" className="min-h-11 underline" onClick={() => void load()}>Retry achievements</button>
      {children}
    </>;
  }
  if (!data) return null;

  const cardStyle = { backgroundColor: 'var(--bg-secondary)', borderColor: 'var(--border-color)' };

  return (
    <section className="mt-5 space-y-3" data-testid="achievements-section">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 className="text-base font-bold" style={{ color: 'var(--text-primary)' }}>Achievements</h3>
          <p className="text-xs" style={{ color: 'var(--text-muted)' }}>
            {data.stats?.totalMessagesSent != null && `${data.stats.totalMessagesSent} messages · `}
            {data.stats?.currentStreak != null && `${data.stats.currentStreak} day streak · `}
            {data.earned.length} badges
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

      {isOwnProfile && <FeaturedBadges key={username} data={data} />}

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
        <div className="relative" ref={badgeContainerRef}>
          <h4 className="mb-1.5 text-xs font-semibold uppercase tracking-wide" style={{ color: 'var(--text-muted)' }}>
            Earned · {filtered.earned.length}
          </h4>
          <div className="flex flex-wrap items-center gap-2" data-testid="earned-badges-strip">
            {filtered.earned.slice(0, 4).map((badge, index) => (
              <button
                key={`${badge.code}-${badge.roomId || 'global'}-${index}`}
                type="button"
                onClick={() => {
                  if (showBadgePopup && popupMode === 'single' && selectedBadge?.code === badge.code && selectedBadge?.roomId === badge.roomId) {
                    setShowBadgePopup(false);
                  } else {
                    setSelectedBadge(badge);
                    setPopupMode('single');
                    setShowBadgePopup(true);
                  }
                }}
                aria-label={`View ${badge.name} badge details`}
                aria-expanded={showBadgePopup}
                data-testid={`earned-badge-${badge.code}${badge.roomName ? `-${badge.roomName}` : ''}`}
                title={`${badge.icon} ${badge.name} — ${badge.description}`}
                className="inline-flex h-9 w-9 items-center justify-center rounded-full text-2xl leading-none transition-transform hover:scale-110 focus:outline-none focus:ring-2 focus:ring-blue-400"
              >
                <span aria-hidden="true">{badge.icon}</span>
              </button>
            ))}
            {filtered.earned.length > 4 && (
              <button
                type="button"
                onClick={() => {
                  if (showBadgePopup && popupMode === 'all') {
                    setShowBadgePopup(false);
                  } else {
                    setPopupMode('all');
                    setSelectedBadge(null);
                    setShowBadgePopup(true);
                  }
                }}
                data-testid="earned-badges-more"
                className="rounded-full px-2 py-1 text-xs font-semibold transition-colors hover:underline"
                style={{ color: 'var(--text-secondary)' }}
              >
                +{filtered.earned.length - 4} more
              </button>
            )}
          </div>
          {showBadgePopup && (
            <div
              role="dialog"
              aria-label="Earned badges"
              data-testid="earned-badges-popup"
              className="absolute left-0 right-0 top-full z-[120] mt-2 max-h-64 overflow-y-auto rounded-xl border p-3 shadow-2xl"
              style={cardStyle}
              onClick={(event) => event.stopPropagation()}
            >
              <div className="mb-2 flex items-center justify-between">
                <p className="text-sm font-semibold" style={{ color: 'var(--text-primary)' }}>
                  {popupMode === 'single' && selectedBadge ? `${selectedBadge.icon} ${selectedBadge.name}` : 'Earned badges'}
                </p>
                <button
                  type="button"
                  onClick={() => setShowBadgePopup(false)}
                  className="rounded-md px-2 py-1 text-xs"
                  style={{ color: 'var(--text-muted)' }}
                  aria-label="Close badge details"
                >
                  ✕
                </button>
              </div>
              <div className="space-y-2">
                {(popupMode === 'single' && selectedBadge ? [selectedBadge] : filtered.earned).map((badge, index) => (
                  <div
                    key={`${badge.code}-${badge.roomId || 'global'}-${index}`}
                    className="flex items-start gap-3 rounded-lg border p-2"
                    style={cardStyle}
                    data-testid={`earned-badge-detail-${badge.code}${badge.roomName ? `-${badge.roomName}` : ''}`}
                  >
                    <span className="text-3xl leading-none">{badge.icon}</span>
                    <div className="min-w-0 flex-1">
                      <p className="text-sm font-bold" style={{ color: 'var(--text-primary)' }}>{badge.name}</p>
                      <p className="mt-1 text-xs leading-relaxed" style={{ color: 'var(--text-secondary)' }}>{badge.description}</p>
                      <div className="mt-1"><BadgeMeta badge={badge} /></div>
                      {badge.earnedAt && (
                        <p className="mt-1 text-[10px]" style={{ color: 'var(--text-muted)' }}>
                          Earned {new Date(badge.earnedAt).toLocaleDateString()}
                        </p>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      {filtered.earned.length === 0 && (
        <p className="text-xs" style={{ color: 'var(--text-muted)' }} data-testid="earned-badges-empty">No badges earned yet.</p>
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
