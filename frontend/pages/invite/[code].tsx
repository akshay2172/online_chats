import Link from 'next/link';
import { useRouter } from 'next/router';
import { useEffect, useState } from 'react';

export default function InvitePage() {
  const router = useRouter();
  const { code } = router.query;
  const [invite, setInvite] = useState<{ roomName: string; createdBy: string; description?: string } | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [error, setError] = useState('');
  const [isLoading, setIsLoading] = useState(true);
  const [isAccepting, setIsAccepting] = useState(false);
  const apiUrl = (
    process.env.NEXT_PUBLIC_API_URL ||
    process.env.NEXT_PUBLIC_SOCKET_URL ||
    'http://localhost:3001'
  ).replace(/\/+$/, '');

  useEffect(() => {
    if (!code) return;
    const controller = new AbortController();
    setInvite(null);
    setIsLoading(true);
    setError('');
    fetch(`${apiUrl}/api/invites/${encodeURIComponent(String(code))}`, {
      cache: 'no-store',
      signal: controller.signal,
    }).then(async response => {
      const data = await response.json();
      if (!response.ok || !data.roomName) throw new Error(data.message || 'Invalid or expired invite');
      if (!controller.signal.aborted) setInvite(data);
    }).catch(requestError => {
      if (!controller.signal.aborted) {
        setError(requestError instanceof Error ? requestError.message : 'Could not load this invite.');
      }
    }).finally(() => {
      if (!controller.signal.aborted) setIsLoading(false);
    });
    return () => controller.abort();
  }, [code, apiUrl, attempt]);

  const acceptInvite = async () => {
    const username = localStorage.getItem('username');
    const token = localStorage.getItem('accessToken');

    if (!username) {
      router.push({ pathname: '/', query: { redirect: `/invite/${encodeURIComponent(String(code))}` } });
      return;
    }

    setIsAccepting(true);
    setError('');
    try {
      const response = await fetch(`${apiUrl}/api/invites/${encodeURIComponent(String(code))}/use`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        credentials: 'include',
        body: JSON.stringify({}),
      });

      const result = await response.json();
      if (!response.ok || !result.success || !result.roomName) {
        throw new Error(result.error || result.message || 'This invite could not be accepted.');
      }

      await router.push(`/room/${encodeURIComponent(result.roomName)}`);
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : 'This invite could not be accepted.');
    } finally {
      setIsAccepting(false);
    }
  };

  return (
    <main className="min-h-dvh grid place-items-center p-4">
      <section className="theme-card max-w-md min-w-0 w-full p-5 sm:p-8 rounded-xl border shadow-lg [overflow-wrap:anywhere]">
        <h1 className="text-2xl font-bold mb-3">Room Invitation</h1>
        {isLoading && <p role="status">Loading invite…</p>}
        {invite && (
          <>
            <p>You’ve been invited to join <strong>{invite.roomName}</strong></p>
            <p className="my-4 text-sm">Invited by <strong>{invite.createdBy}</strong></p>
            {invite.description && <p className="mb-4 text-sm">{invite.description}</p>}
          </>
        )}
        {error && <p role="alert" className="mb-4">{error}</p>}
        {!isLoading && (
          <button
            onClick={invite ? acceptInvite : () => setAttempt(value => value + 1)}
            disabled={isAccepting}
            className="w-full py-3 bg-blue-700 hover:bg-blue-800 text-white rounded-lg font-medium disabled:opacity-60"
          >
            {!invite ? 'Try again' : isAccepting ? 'Accepting…' : 'Accept Invitation'}
          </button>
        )}
        <Link href="/" className="block text-center underline mt-2 py-3">Back to Orbit</Link>
      </section>
    </main>
  );
}
