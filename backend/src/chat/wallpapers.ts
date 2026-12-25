export type Wallpaper = {
  id: string;
  name: string;
  category: 'Galaxy' | 'Abstract' | 'Nature' | 'Minimal';
  image: string;
  thumbnail: string;
};

function wallpaper(id: string, name: string, category: Wallpaper['category']): Wallpaper {
  const path = `/images/chat-backgrounds/${category.toLowerCase()}/${id}`;
  return { id, name, category, image: path + '.webp', thumbnail: path + '-thumb.webp' };
}

export const wallpapers = [
  wallpaper('planet-01', 'Blue Orbit', 'Galaxy'),
  wallpaper('nebula-01', 'Violet Nebula', 'Galaxy'),
  wallpaper('cosmos-01', 'Deep Space', 'Galaxy'),
  wallpaper('ocean-01', 'Lunar Tide', 'Nature'),
  wallpaper('mountains-01', 'Obsidian Peaks', 'Nature'),
  wallpaper('waves-01', 'Light Waves', 'Abstract'),
  wallpaper('gradient-01', 'Aurora', 'Abstract'),
  wallpaper('dusk-01', 'Rose Dusk', 'Abstract'),
  wallpaper('dark-01', 'Midnight', 'Minimal'),
  wallpaper('hearts-01', 'Heartbeats', 'Minimal'),
];
