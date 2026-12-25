import { useEffect, useState } from 'react';
import socket from './socket';

type Kind = 'dm' | 'room';
export type Wallpaper = {
  id: string;
  name: string;
  category: 'Galaxy' | 'Nature' | 'Abstract' | 'Minimal';
  image: string;
  thumbnail: string;
};
type Change = { kind: Kind; id: string; backgroundId: string; revision: number };
type Snapshot = Change & { wallpapers: Wallpaper[]; canEdit: boolean };
type Result<T> = ({ success: true } & T) | { success: false; message: string; status: number };

export function backgroundStyle(item?: Wallpaper) {
  return item ? {
    backgroundImage: `linear-gradient(#05081885, #05081885), url("${item.image}")`,
    backgroundPosition: 'center', backgroundSize: 'cover', backgroundRepeat: 'no-repeat',
  } : {};
}

export function useChatAppearance(kind: Kind, id: string, username: string) {
  const [state, setState] = useState<Snapshot>();
  const [connected, setConnected] = useState(false);
  const [error, setError] = useState('');
  const [attempt, setAttempt] = useState(0);
  const retry = () => setAttempt(n => n + 1);

  useEffect(() => {
    setError('');
    setConnected(socket.connected);
    if (!id) { setState(undefined); return; }
    let generation = 0;
    let latest: Change | undefined;
    const updated = (event: Change) => {
      if (event.kind !== kind || event.id !== id || event.revision <= (latest?.revision ?? -1)) return;
      latest = event;
      setState(old => old?.id === id && old.revision < event.revision ? { ...old, ...event } : old);
    };
    const load = async () => {
      if (!socket.connected) return;
      const request = ++generation;
      setConnected(true);
      try {
        const result: Result<Snapshot> = await socket.timeout(8000).emitWithAck('getChatAppearance', { kind, id });
        if (generation !== request) return;
        if (result.success === false) {
          if (result.status === 403) setState(undefined);
          setError(result.message);
          return;
        }
        // A broadcast can arrive between the database read and its acknowledgement.
        setState(latest && latest.revision > result.revision ? { ...result, ...latest } : result);
        setError('');
      } catch {
        if (generation === request) setError('Could not load the background.');
      }
    };
    const joined = (event: { room: string }) => { if (event.room === id) void load(); };
    const roleChanged = (event: { username: string }) => { if (event.username === username) void load(); };
    const refresh = () => {
      if (document.visibilityState === 'visible') void load();
    };
    document.addEventListener('visibilitychange', refresh);
    const offline = () => { generation++; setConnected(false); };
    socket.on('chatAppearanceUpdated', updated);
    socket.on('disconnect', offline);
    if (kind === 'room') {
      socket.on('roomJoined', joined);
      socket.on('userPromoted', roleChanged);
    } else socket.on('connect', load);
    void load();
    return () => {
      generation++;
      document.removeEventListener('visibilitychange', refresh);
      socket.off('chatAppearanceUpdated', updated);
      socket.off('disconnect', offline);
      socket.off('roomJoined', joined);
      socket.off('userPromoted', roleChanged);
      socket.off('connect', load);
    };
  }, [kind, id, username, attempt]);

  const current = state?.id === id ? state : undefined;
  async function apply(backgroundId: string) {
    if (!socket.connected) throw new Error('Reconnect to apply a background.');
    const result: Result<Change> = await socket.timeout(8000).emitWithAck('updateChatAppearance', { kind, id, backgroundId });
    if (result.success === false) {
      if (result.status === 403) retry();
      throw new Error(result.message);
    }
    setState(old => old?.id === id && old.revision < result.revision ? { ...old, ...result } : old);
  }
  const selected = current?.wallpapers.find(item => item.id === current.backgroundId);
  return { kind, id, current, style: backgroundStyle(selected), connected, apply, error, retry };
}

export type Appearance = ReturnType<typeof useChatAppearance>;
