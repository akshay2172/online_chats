import { useRouter } from 'next/router';
import { useEffect, useState } from 'react';

export default function InvitePage() {
  const router = useRouter();
  const { code } = router.query;
  const [invite, setInvite] = useState(null);
  const [error, setError] = useState('');
  const [isLoading, setIsLoading] = useState(true);
  const [isAccepting, setIsAccepting] = useState(false);
  const apiUrl = (
    process.env.NEXT_PUBLIC_API_URL ||
    process.env.NEXT_PUBLIC_SOCKET_URL ||
    'http://localhost:3001'
  ).replace(/\/+$/, '');

  useEffect(() => {
    if (code) {
      void fetchInvite();
    }
  }, [code]);

  const fetchInvite = async () => {
    setIsLoading(true);
    setError('');
    try {
      const response = await fetch(`${apiUrl}/api/invites/${encodeURIComponent(String(code))}`, {
        cache: 'no-store',
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.message || 'Invalid or expired invite');
      setInvite(data);
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : 'Could not load this invite.');
    } finally {
      setIsLoading(false);
    }
  };

  const acceptInvite = async () => {
    const username = localStorage.getItem('username');
    const token = localStorage.getItem('accessToken');

    if (!username) {
      router.push({ pathname: '/', query: { redirect: `/invite/${encodeURIComponent(String(code))}` } });
      alert('Please log in to accept invite');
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

      await router.push({
        pathname: `/room/${encodeURIComponent(result.roomName)}`,
        query: { username },
      });
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : 'This invite could not be accepted.');
    } finally {
      setIsAccepting(false);
    }
  };

  if (isLoading) {
    return (
      <div className="min-h-screen flex items-center justify-center">
        <p>Loading invite...</p>
      </div>
    );
  }
  
  if (error) {
    return (
      <div className="min-h-screen flex items-center justify-center">
        <div className="text-center">
          <h1 className="text-2xl font-bold text-red-600 mb-2">Error</h1>
          <p>{error}</p>
        </div>
      </div>
    );
  }
  
  return (
    <div className="min-h-screen flex items-center justify-center bg-gray-100">
      <div className="max-w-md w-full p-8 bg-white rounded-lg shadow-lg">
        <h1 className="text-2xl font-bold mb-2">Room Invitation</h1>
        <p className="text-gray-600 mb-6">
          You've been invited to join <strong>{invite?.roomName}</strong>
        </p>
        
        <div className="mb-6 p-4 bg-gray-50 rounded">
          <p className="text-sm text-gray-600">
            Invited by: <strong>{invite?.createdBy}</strong>
          </p>
          {invite?.description && (
            <p className="text-sm text-gray-600 mt-2">
              {invite.description}
            </p>
          )}
        </div>
        
        <button
          onClick={acceptInvite}
          disabled={isAccepting}
          className="w-full py-3 bg-blue-600 hover:bg-blue-700 text-white rounded-lg font-medium transition-colors"
        >
          {isAccepting ? 'Accepting...' : 'Accept Invitation'}
        </button>
      </div>
    </div>
  );
}