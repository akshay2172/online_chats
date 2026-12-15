export function problemReportsApiUrl() {
  return (
    process.env.NEXT_PUBLIC_API_URL ||
    process.env.NEXT_PUBLIC_SOCKET_URL ||
    'http://localhost:3001'
  ).replace(/\/+$/, '');
}

export async function problemReportRequest(path: string, init?: RequestInit) {
  const token = typeof window !== 'undefined' ? localStorage.getItem('accessToken') : null;
  const isFormData = typeof FormData !== 'undefined' && init?.body instanceof FormData;
  const response = await fetch(`${problemReportsApiUrl()}/api/problem-reports${path}`, {
    ...init,
    credentials: 'include',
    cache: 'no-store',
    headers: {
      ...(init?.body && !isFormData ? { 'Content-Type': 'application/json' } : {}),
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...init?.headers,
    },
  });
  const contentType = response.headers.get('content-type') || '';
  const data = contentType.includes('application/json')
    ? await response.json().catch(() => ({}))
    : await response.text().catch(() => '');
  if (!response.ok) {
    const message =
      data && typeof data === 'object'
        ? (Array.isArray((data as any).message)
            ? (data as any).message.join(', ')
            : (data as any).message)
        : '';
    throw new Error(message || 'The request could not be completed. Please try again.');
  }
  return data;
}

export async function fetchProblemAttachment(url: string): Promise<string> {
  const token = typeof window !== 'undefined' ? localStorage.getItem('accessToken') : null;
  const response = await fetch(`${problemReportsApiUrl()}${url}`, {
    credentials: 'include',
    headers: token ? { Authorization: `Bearer ${token}` } : {},
    cache: 'no-store',
  });
  if (!response.ok) throw new Error('Could not load screenshot.');
  const blob = await response.blob();
  return URL.createObjectURL(blob);
}
