export const GIPHY_API_KEY = process.env.NEXT_PUBLIC_GIPHY_API_KEY || '';

export type GiphyGif = {
  id: string;
  title?: string;
  // Full-size GIF, shown in the message.
  url: string;
  // Small still frame, shown in the picker grid.
  preview: string;
  width: number;
  height: number;
};

type GiphyKind = 'gifs' | 'stickers';

const toNumber = (value: unknown, fallback: number): number => {
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
};

function normalizeGif(item: any): GiphyGif | null {
  const images = item?.images || {};
  const full = images.original || images.downsized_medium || images.downsized;
  const url = full?.url;
  if (!url) return null;

  return {
    id: String(item.id || url),
    title: typeof item.title === 'string' ? item.title : undefined,
    url,
    preview:
      images.fixed_width_small?.url ||
      images.fixed_width_downsampled?.url ||
      images.downsized_small?.url ||
      url,
    width: toNumber(full?.width, 400),
    height: toNumber(full?.height, 300),
  };
}

export async function searchGiphy(
  query: string,
  kind: GiphyKind = 'gifs',
  limit = 24,
): Promise<GiphyGif[]> {
  if (!GIPHY_API_KEY) return [];

  const term = query.trim();
  const action = term ? 'search' : 'trending';
  const params = new URLSearchParams({
    api_key: GIPHY_API_KEY,
    limit: String(limit),
    rating: 'pg-13',
  });
  if (term) params.set('q', term);

  const response = await fetch(`https://api.giphy.com/v1/${kind}/${action}?${params.toString()}`);
  if (!response.ok) throw new Error(`GIF search failed (${response.status})`);

  const data = await response.json();
  return (Array.isArray(data?.data) ? data.data : [])
    .map(normalizeGif)
    .filter((gif: GiphyGif | null): gif is GiphyGif => gif !== null);
}
