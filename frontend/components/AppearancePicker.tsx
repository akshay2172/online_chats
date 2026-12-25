import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Check, X } from 'lucide-react';
import { Appearance, backgroundStyle } from '../utils/useChatAppearance';

export default function AppearancePicker({ chat, close }: { chat: Appearance; close: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [category, setCategory] = useState('All');
  const [choice, setChoice] = useState<string>();
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [failed, setFailed] = useState('');
  const { current } = chat;
  const selected = choice ?? current?.backgroundId;
  const preview = current?.wallpapers.find(item => item.id === selected);

  useEffect(() => {
    const element = dialog.current!;
    element.showModal();
    return () => element.close();
  }, []);

  async function save() {
    if (!selected || saving) return;
    setSaving(true);
    setError('');
    try {
      await chat.apply(selected);
      close();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Unable to save the background.');
      setSaving(false);
    }
  }

  return createPortal(
    <dialog ref={dialog} aria-label="Chat Appearance" onCancel={close}
      className="m-auto w-[min(32rem,94vw)] max-h-[92dvh] rounded-2xl border border-white/10 bg-slate-950 text-white shadow-2xl backdrop:bg-black/70">
      <div className="flex flex-col max-h-[90dvh]">
        <header className="flex items-center justify-between px-5 py-3">
          <div>
            <h2 className="text-lg font-semibold">Chat Appearance</h2>
            <p className="text-xs text-slate-400">{chat.kind === 'dm' ? 'Shared with both participants' : 'Visible to everyone in this room'}</p>
          </div>
          <button aria-label="Close appearance" className="p-2" onClick={close}><X size={20} /></button>
        </header>
        <section className="overflow-y-auto px-4 pb-3">
          <div className="rounded-xl bg-slate-900 p-4 flex flex-col gap-3 text-sm" style={backgroundStyle(preview)}>
            {preview && <img hidden key={preview.id} src={preview.image} alt="" onError={() => setFailed(preview.id)} onLoad={() => setFailed('')} />}
            <span className="self-start rounded-2xl rounded-bl-sm bg-slate-800 px-3 py-2">How does this look?</span>
            <span className="self-end rounded-2xl rounded-br-sm bg-blue-600 px-3 py-2">Looks good!</span>
            <span className="self-center bg-black/50 px-3 py-1 rounded-full text-xs">{preview?.name ?? 'Default'}</span>
          </div>
          <div className="flex flex-wrap gap-1 py-3">
            {['All', 'Galaxy', 'Abstract', 'Nature', 'Minimal'].map(label =>
              <button key={label} aria-pressed={category === label} onClick={() => setCategory(label)}
                className="rounded-full px-3 py-2 text-xs bg-white/5 aria-pressed:bg-blue-600">{label}</button>)}
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
            {current?.wallpapers.filter(item => category === 'All' || item.category === category).map(item =>
              <button key={item.id} aria-pressed={item.id === selected} disabled={saving}
                className="relative overflow-hidden rounded-xl border-2 border-transparent aria-pressed:border-blue-400"
                onClick={() => { setChoice(item.id); setError(''); }}>
                <img loading="lazy" className="w-full aspect-[8/5] object-cover" src={item.thumbnail} alt="" />
                <span className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-black pt-4 pb-1 text-xs">{item.name}</span>
                {item.id === selected && <Check className="absolute top-1 right-1 rounded-full bg-blue-600 p-1" size={23} />}
              </button>)}
          </div>
        </section>
        <footer className="border-t border-white/10 p-4">
          <p role="status" className="text-sm text-slate-300">
            {!chat.connected ? 'Disconnected. Waiting to reconnect…' : chat.error || error ||
              (failed === selected ? 'Preview unavailable.' : !current ? 'Loading backgrounds…' : '')}
            {chat.error && <button className="underline ml-2" onClick={chat.retry}>Retry</button>}
          </p>
          <div className="flex flex-wrap items-center justify-between gap-2 text-sm font-medium">
            <button disabled={saving} className="py-3 text-slate-300" onClick={() => { setChoice('default'); setError(''); }}>Reset to Default</button>
            <button className="rounded-xl px-4 py-3 bg-blue-600 disabled:opacity-50"
              disabled={!current?.canEdit || !chat.connected || saving || selected === current.backgroundId || failed === selected}
              onClick={save}>{saving ? 'Applying…' : 'Apply Background'}</button>
          </div>
        </footer>
      </div>
    </dialog>, document.body,
  );
}
