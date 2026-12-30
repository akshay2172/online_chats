import dynamic from 'next/dynamic';
import type { EmojiClickData } from 'emoji-picker-react';
import { useDarkMode } from '../pages/_app';

const Picker = dynamic(async () => {
  const { default: EmojiPicker, Theme, EmojiStyle } = await import('emoji-picker-react');
  return function NativePicker({ onPick }: Props) {
    const { darkMode } = useDarkMode();
    return <EmojiPicker onEmojiClick={onPick} emojiStyle={EmojiStyle.NATIVE}
      width="100%" height="100%" autoFocusSearch={false} skinTonesDisabled
      previewConfig={{ showPreview: false }} theme={darkMode ? Theme.DARK : Theme.LIGHT} />;
  };
}, { ssr: false });

interface Props { onPick: (emoji: EmojiClickData) => void }

export default function EmojiPanel(props: Props) {
  return <div className="orbit-emoji"><Picker {...props} /></div>;
}
