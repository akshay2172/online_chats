// frontend/components/MessageInput.tsx - ENHANCED WITH FIXES
import React, { useState, useRef, useEffect, useCallback } from 'react';
import {
  Send,
  Paperclip,
  Smile,
  X,
  Mic,
  Image as ImageIcon,
  File as FileIcon,
  AtSign,
  MoreVertical,
  Moon,
  Sun,
  Sparkles,
  FileImage,
  Loader2
} from 'lucide-react';
import type { EmojiClickData } from 'emoji-picker-react';
import EmojiPanel from './EmojiPanel';
import { useDarkMode, useLanguageRegion } from '../pages/_app';
import { GIPHY_API_KEY, searchGiphy, type GiphyGif } from '../utils/giphy';
import ReplyPreview, { ReplyPreviewData } from './ReplyPreview';

interface Props {
  onSend: (message: string, replyTo?: string | null, mentions?: string[], messageType?: 'text' | 'gif' | 'sticker') => void;
  onFileUpload?: (file: File) => void;
  onVoiceRecord?: (audioBlob: Blob) => void;
  onSendGif?: (gifUrl: string, gifData: { width: number; height: number; preview: string }) => void;
  onSendSticker?: (stickerUrl: string) => void;
  replyTo?: any;
  replyPreview?: string;
  replyPreviewData?: ReplyPreviewData | null;
  onCancelReply?: () => void;
  disabled?: boolean;
  users?: string[];
  onTyping?: (isTyping: boolean) => void;
}

const MessageInput: React.FC<Props> = ({
  onSend,
  onFileUpload,
  onVoiceRecord,
  onSendGif,
  onSendSticker,
  replyTo = null,
  replyPreview = '',
  replyPreviewData = null,
  onCancelReply,
  disabled = false,
  users = [],
  onTyping,
}) => {
  const [input, setInput] = useState('');
  const [showEmojiPicker, setShowEmojiPicker] = useState(false);
  const [showMentions, setShowMentions] = useState(false);
  const [showMenu, setShowMenu] = useState(false);
  const [showGifPicker, setShowGifPicker] = useState(false);
  const [showStickerPicker, setShowStickerPicker] = useState(false);
  const [mentionSearch, setMentionSearch] = useState('');
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [isRecording, setIsRecording] = useState(false);
  const [recordingTime, setRecordingTime] = useState(0);
  const [gifSearch, setGifSearch] = useState('');
  const [gifs, setGifs] = useState<GiphyGif[]>([]);
  const [stickers, setStickers] = useState<GiphyGif[]>([]);
  const [isLoadingGifs, setIsLoadingGifs] = useState(false);
  const [isLoadingStickers, setIsLoadingStickers] = useState(false);
  const [isUploading, setIsUploading] = useState(false);

  const { darkMode, toggleDarkMode } = useDarkMode();
  const { t } = useLanguageRegion();

  const inputRef = useRef<HTMLTextAreaElement>(null);
  const emojiPickerRef = useRef<HTMLDivElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const gifPickerRef = useRef<HTMLDivElement>(null);
  const stickerPickerRef = useRef<HTMLDivElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const imageInputRef = useRef<HTMLInputElement>(null);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const recordingTimerRef = useRef<NodeJS.Timeout | null>(null);

  // Typing timeout and stable onTyping ref
  const typingTimeoutRef = useRef<NodeJS.Timeout | null>(null);
  const onTypingRef = useRef(onTyping);
  useEffect(() => {
    onTypingRef.current = onTyping;
  }, [onTyping]);

  const MIN_ROWS = 1;
  const MAX_ROWS = 6;
  const LINE_HEIGHT = 20;

  useEffect(() => {
    inputRef.current?.focus();
  }, [replyTo]);

  // Handle addMention event from ChatWindow
  useEffect(() => {
    const handleAddMention = (event: CustomEvent) => {
      const username = event.detail;
      const mention = `@${username} `;
      const cursorPos = inputRef.current?.selectionStart || input.length;
      const newValue = input.slice(0, cursorPos) + mention + input.slice(cursorPos);
      setInput(newValue);
      setTimeout(() => {
        inputRef.current?.focus();
        const newPos = cursorPos + mention.length;
        inputRef.current?.setSelectionRange(newPos, newPos);
      }, 0);
    };

    window.addEventListener('addMention', handleAddMention as EventListener);
    return () => window.removeEventListener('addMention', handleAddMention as EventListener);
  }, [input]);

  const adjustHeight = () => {
    const el = inputRef.current;
    if (!el) return;
    el.style.height = 'auto';
    const maxH = MAX_ROWS * LINE_HEIGHT;
    const newH = Math.min(Math.max(el.scrollHeight, MIN_ROWS * LINE_HEIGHT), maxH);
    el.style.height = `${newH}px`;
  };

  useEffect(() => {
    adjustHeight();
  }, [input]);

  useEffect(() => {
    const lastWord = input.split(' ').pop() || '';
    if (lastWord.startsWith('@')) {
      setMentionSearch(lastWord.substring(1));
      setShowMentions(true);
    } else {
      setShowMentions(false);
    }
  }, [input]);

  // Typing indicator debounce logic (uses ref to avoid re-firing on every render)
  useEffect(() => {
    if (!onTypingRef.current) return;

    if (input.trim()) {
      onTypingRef.current(true);

      // Clear existing timeout to reset the timer
      if (typingTimeoutRef.current) {
        clearTimeout(typingTimeoutRef.current);
      }

      // Set new timeout to stop typing indicator after 1.5 seconds of inactivity
      typingTimeoutRef.current = setTimeout(() => {
        onTypingRef.current?.(false);
      }, 1500);
    } else {
      // Instantly stop typing if the input is completely empty
      onTypingRef.current(false);
      if (typingTimeoutRef.current) clearTimeout(typingTimeoutRef.current);
    }

    return () => {
      if (typingTimeoutRef.current) {
        clearTimeout(typingTimeoutRef.current);
      }
    };
  }, [input]);

  const extractMentions = (text: string): string[] => {
    const mentionRegex = /@(\w+)/g;
    const mentions: string[] = [];
    let match;
    while ((match = mentionRegex.exec(text)) !== null) {
      mentions.push(match[1]);
    }
    return mentions;
  };

  const filteredUsers = users.filter(user =>
    user.toLowerCase().includes(mentionSearch.toLowerCase())
  );

  const handleMentionSelect = (username: string) => {
    const words = input.split(' ');
    words[words.length - 1] = `@${username} `;
    setInput(words.join(' '));
    setShowMentions(false);
    inputRef.current?.focus();
  };

  // 👉 FIXED: Clearing typing indicator when message is sent
  const handleSend = async () => {
    if ((input.trim() === '' && !selectedFile) || disabled || isUploading) return;

    // Immediately stop the typing indicator and clear the timeout
    if (onTypingRef.current) onTypingRef.current(false);
    if (typingTimeoutRef.current) clearTimeout(typingTimeoutRef.current);

    if (selectedFile && onFileUpload) {
      const uploaded = await handleFileUpload(selectedFile);
      if (uploaded) setSelectedFile(current => current === selectedFile ? null : current);
    } else if (input.trim()) {
      const mentions = extractMentions(input);
      onSend(input.trim(), replyTo ? String(replyTo._id || replyTo.id) : null, mentions, 'text');
      setInput('');
    }

    setShowEmojiPicker(false);
    setTimeout(adjustHeight, 0);
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.nativeEvent.isComposing) return;
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      handleSend();
    }
    if (e.key === 'Escape' && !showEmojiPicker && !showGifPicker && !showStickerPicker && !showMenu) {
      if (replyTo !== null) {
        onCancelReply?.();
      }
      if (selectedFile) {
        setSelectedFile(null);
      }
      setShowEmojiPicker(false);
      setShowMenu(false);
      setShowGifPicker(false);
      setShowStickerPicker(false);
    }
  };

  const handleEmojiClick = (emojiData: EmojiClickData) => {
    const emoji = emojiData.emoji;
    const inputElement = inputRef.current;
    if (inputElement) {
      const start = inputElement.selectionStart || input.length;
      const end = inputElement.selectionEnd || input.length;
      const newValue = input.substring(0, start) + emoji + input.substring(end);
      setInput(newValue);
      setTimeout(() => {
        inputElement.focus();
        const newCursorPos = start + emoji.length;
        inputElement.setSelectionRange(newCursorPos, newCursorPos);
        adjustHeight();
      }, 0);
    } else {
      setInput(prev => prev + emoji);
    }
  };

  const handleFileSelect = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (file) {
      if (file.size > 30 * 1024 * 1024) {
        alert('File size must be less than 30MB');
        return;
      }
      setSelectedFile(file);
      setShowMenu(false);
    }
  };

  const handleImageSelect = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (file) {
      if (file.size > 10 * 1024 * 1024) {
        alert('Image size must be less than 10MB');
        return;
      }
      setSelectedFile(file);
      setShowMenu(false);
    }
  };

  const handleFileUpload = async (file: File): Promise<boolean> => {
    if (!onFileUpload) return false;

    setIsUploading(true);
    try {
      await onFileUpload(file);
      return true;
    } catch {
      // The room displays the failure. Keep the attachment ready for retry.
      return false;
    } finally {
      setIsUploading(false);
    }
  };

  const recordingRequest = useRef<symbol | null>(null);
  const sendRequested = useRef(false);

  const discardRecording = useCallback(() => {
    recordingRequest.current = null;
    sendRequested.current = false;
    const recorder = mediaRecorderRef.current;
    mediaRecorderRef.current = null;
    if (recorder) {
      recorder.ondataavailable = null;
      recorder.onstop = null;
      if (recorder.state !== 'inactive') recorder.stop();
      recorder.stream.getTracks().forEach(track => track.stop());
    }
    if (recordingTimerRef.current) clearInterval(recordingTimerRef.current);
    recordingTimerRef.current = null;
    setIsRecording(false);
    setRecordingTime(0);
  }, []);

  useEffect(() => discardRecording, [discardRecording]);

  const startRecording = async () => {
    if (recordingRequest.current) return;
    const request = Symbol();
    recordingRequest.current = request;
    let acquired: MediaStream | undefined;
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      if (recordingRequest.current !== request) {
        stream.getTracks().forEach(track => track.stop());
        return;
      }
      acquired = stream;
      const supportedMimeType = [
        'audio/webm;codecs=opus',
        'audio/webm',
        'audio/ogg;codecs=opus',
        'audio/ogg',
        'audio/mp4',
      ].find(type => MediaRecorder.isTypeSupported(type));
      const mediaRecorder = supportedMimeType
        ? new MediaRecorder(stream, { mimeType: supportedMimeType })
        : new MediaRecorder(stream);
      mediaRecorderRef.current = mediaRecorder;

      const audioChunks: Blob[] = [];
      mediaRecorder.ondataavailable = (event) => {
        audioChunks.push(event.data);
      };

      mediaRecorder.onstop = () => {
        const send = sendRequested.current;
        discardRecording();
        if (!send) return;
        const mimeType = (mediaRecorder.mimeType || audioChunks.find(chunk => chunk.type)?.type || 'audio/webm')
          .split(';')[0];
        const audioBlob = new Blob(audioChunks, { type: mimeType });
        if (audioBlob.size > 0) onVoiceRecord?.(audioBlob);
      };

      mediaRecorder.start();
      setIsRecording(true);
      setRecordingTime(0);

      recordingTimerRef.current = setInterval(() => {
        setRecordingTime(prev => prev + 1);
      }, 1000);
    } catch {
      if (recordingRequest.current !== request) return;
      acquired?.getTracks().forEach(track => track.stop());
      discardRecording();
      alert('Could not start recording. Check microphone permissions and browser support.');
    }
  };

  const stopRecording = () => {
    const recorder = mediaRecorderRef.current;
    if (recorder?.state !== 'recording') return;
    sendRequested.current = true;
    recorder.stop();
  };

  const cancelRecording = discardRecording;

  const searchGifs = async (query: string) => {
    if (!GIPHY_API_KEY) {
      setGifs([]);
      return;
    }

    setIsLoadingGifs(true);
    try {
      setGifs(await searchGiphy(query, 'gifs', 30));
    } catch (error) {
      console.error('Error fetching GIFs:', error);
      setGifs([]);
    } finally {
      setIsLoadingGifs(false);
    }
  };

  const searchStickers = async () => {
    setIsLoadingStickers(true);
    try {
      setStickers(await searchGiphy('', 'stickers', 24));
    } catch (error) {
      console.error('Error fetching stickers:', error);
      setStickers([]);
    } finally {
      setIsLoadingStickers(false);
    }
  };

  const handleGifSelect = (gif: GiphyGif) => {
    if (!gif.url) {
      console.error('Selected GIF has no usable media URL');
      return;
    }

    if (onSendGif) {
      const gifData = {
        width: gif.width,
        height: gif.height,
        preview: gif.preview,
      };
      onSendGif(gif.url, gifData);
    } else {
      // Fallback: send as special message type
      onSend(gif.url, replyTo ? String(replyTo._id || replyTo.id) : null, [], 'gif');
    }
    setShowGifPicker(false);
    setShowMenu(false);
    setGifSearch('');
  };

  const handleStickerSelect = (stickerUrl: string | undefined) => {
    if (!stickerUrl) {
      console.warn('Sticker URL is undefined');
      return;
    }
    if (onSendSticker) {
      onSendSticker(stickerUrl);
    } else {
      // Fallback: keep the sticker as a structured sticker message, never text.
      onSend(stickerUrl, replyTo?._id || replyTo?.id, [], 'sticker');
    }
    setShowStickerPicker(false);
    setShowGifPicker(false);
    setShowMenu(false);
  };

  const formatRecordingTime = (seconds: number) => {
    const mins = Math.floor(seconds / 60);
    const secs = seconds % 60;
    return `${mins}:${secs.toString().padStart(2, '0')}`;
  };

  useEffect(() => {
    const handleClickOutside = (event: MouseEvent) => {
      const target = event.target as Node;
      if (target instanceof Element && target.closest('[data-composer-toggle]')) return;
      if (showEmojiPicker && emojiPickerRef.current && !emojiPickerRef.current.contains(target)) {
        setShowEmojiPicker(false);
      }
      if (showMenu && menuRef.current && !menuRef.current.contains(target)) {
        setShowMenu(false);
      }
      if (showGifPicker && gifPickerRef.current && !gifPickerRef.current.contains(target)) {
        setShowGifPicker(false);
      }
      if (showStickerPicker && stickerPickerRef.current && !stickerPickerRef.current.contains(target)) {
        setShowStickerPicker(false);
      }
    };

    if (!showEmojiPicker && !showMenu && !showGifPicker && !showStickerPicker) return;
    const dismiss = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      setShowEmojiPicker(false);
      setShowMenu(false);
      setShowGifPicker(false);
      setShowStickerPicker(false);
      inputRef.current?.focus({ preventScroll: true });
    };
    document.addEventListener('keydown', dismiss);
    document.addEventListener('mousedown', handleClickOutside);
    return () => {
      document.removeEventListener('keydown', dismiss);
      document.removeEventListener('mousedown', handleClickOutside);
    };
  }, [showEmojiPicker, showMenu, showGifPicker, showStickerPicker]);

  // Voice recording UI
  if (isRecording) {
    return (
      <div
        className="orbit-composer relative border-t px-2 py-2 sm:px-4 sm:py-3 shrink-0"
        style={{
          backgroundColor: 'var(--bg-primary)',
          borderColor: 'var(--border-color)'
        }}
      >
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center gap-2 flex-1">
            <div className="w-3 h-3 bg-red-500 rounded-full animate-pulse"></div>
            <span className="text-sm" style={{ color: 'var(--text-secondary)' }}>{t('Recording...')}</span>
            <span className="text-sm font-mono" style={{ color: 'var(--text-primary)' }}>
              {formatRecordingTime(recordingTime)}
            </span>
          </div>
          <button
            onClick={cancelRecording}
            className="px-4 py-2 text-sm text-red-600 hover:bg-red-50 dark:hover:bg-red-900/20 rounded-lg transition-colors"
          >
            Cancel
          </button>
          <button
            onClick={stopRecording}
            className="px-4 py-2 bg-blue-500 text-white rounded-lg hover:bg-blue-600 transition-colors"
          >
            Send
          </button>
        </div>
      </div>
    );
  }

  return (
    <div
      className="orbit-composer relative border-t px-2 py-2 sm:px-4 sm:py-3 shrink-0"
      style={{
        backgroundColor: 'var(--bg-primary)',
        borderColor: 'var(--border-color)'
      }}
    >
      {/* Reply Preview */}
      {replyTo !== null && (
        <div
          className="mb-3 flex items-center justify-between rounded-lg px-3 py-2 border-l-4 min-w-0"
          style={{
            backgroundColor: 'var(--bg-secondary)',
            borderLeftColor: 'var(--accent-color)'
          }}
        >
          <div className="flex items-center space-x-2 overflow-hidden min-w-0">
            {replyPreviewData ? (
              <div className="min-w-0 flex-1">
                <ReplyPreview data={{ ...replyPreviewData, sender: replyPreviewData.sender }} />
              </div>
            ) : (
              <>
                <span
                  className="text-sm font-medium shrink-0"
                  style={{ color: 'var(--accent-color)' }}
                >
                  Replying to:
                </span>
                <span
                  className="text-sm truncate min-w-0"
                  style={{ color: 'var(--text-secondary)' }}
                >
                  {replyPreview}
                </span>
              </>
            )}
          </div>
          <button
            aria-label={t('Cancel reply')} onClick={onCancelReply}
            className="p-1 rounded-full transition-colors shrink-0 hover-bg-tertiary"
          >
            <X className="w-4 h-4" style={{ color: 'var(--text-muted)' }} />
          </button>
        </div>
      )}

      {/* Selected File Preview */}
      {selectedFile && (
        <div
          className="mb-3 flex items-center justify-between rounded-lg px-3 py-2 border"
          style={{
            backgroundColor: 'var(--bg-secondary)',
            borderColor: 'var(--border-color)'
          }}
        >
          <div className="flex items-center space-x-2 overflow-hidden">
            {selectedFile.type.startsWith('image/') ? (
              <ImageIcon className="w-5 h-5 shrink-0" style={{ color: 'var(--text-muted)' }} />
            ) : (
              <FileIcon className="w-5 h-5 shrink-0" style={{ color: 'var(--text-muted)' }} />
            )}
            <span className="text-sm truncate" style={{ color: 'var(--text-secondary)' }}>
              {selectedFile.name}
            </span>
            <span className="text-xs shrink-0" style={{ color: 'var(--text-muted)' }}>
              ({(selectedFile.size / 1024).toFixed(1)} KB)
            </span>
          </div>
          <button
            disabled={isUploading} aria-label={t('Remove attachment')} onClick={() => setSelectedFile(null)}
            className="p-1 rounded-full transition-colors shrink-0 hover-bg-tertiary"
          >
            <X className="w-4 h-4" style={{ color: 'var(--text-muted)' }} />
          </button>
        </div>
      )}

      {isUploading && (
        <div role="status" className="mb-2 flex items-center gap-2 text-sm">
          <Loader2 className="size-4 animate-spin" aria-hidden="true" />
          {t('Uploading...')}
        </div>
      )}

      {/* Mentions Dropdown */}
      {showMentions && filteredUsers.length > 0 && (
        <div
          className="mb-2 border rounded-lg shadow-lg max-h-40 overflow-y-auto"
          style={{
            backgroundColor: 'var(--menu-bg)',
            borderColor: 'var(--border-color)'
          }}
        >
          {filteredUsers.map(user => (
            <button
               key={user}
               onClick={() => handleMentionSelect(user)}
               className="w-full px-4 py-2 text-left flex items-center gap-2 transition-colors hover-bg-menu"
               style={{
                 color: 'var(--text-primary)',
               }}
             >
              <AtSign className="w-4 h-4" style={{ color: 'var(--accent-color)' }} />
              <span className="text-sm">{user}</span>
            </button>
          ))}
        </div>
      )}

      {/* GIF Picker */}
      {showGifPicker && (
        <div
          ref={gifPickerRef}
          className="mb-2 border rounded-lg shadow-lg p-4 orbit-tray overflow-y-auto"
          style={{
            backgroundColor: 'var(--menu-bg)',
            borderColor: 'var(--border-color)'
          }}
        >
          <div className="mb-3">
            <input
              type="text"
              aria-label={t('Search GIFs...')} placeholder={t('Search GIFs...')}
              value={gifSearch}
              onChange={(e) => {
                setGifSearch(e.target.value);
                searchGifs(e.target.value);
              }}
              className="w-full p-2 border rounded transition-colors"
              style={{
                backgroundColor: 'var(--bg-secondary)',
                borderColor: 'var(--border-color)',
                color: 'var(--text-primary)'
              }}
            />
          </div>
          {!GIPHY_API_KEY ? (
            <p className="py-4 text-center text-sm" style={{ color: 'var(--text-muted)' }}>
              GIF search is unavailable.
            </p>
          ) : isLoadingGifs ? (
            <div className="flex items-center justify-center py-8">
              <Loader2 className="w-8 h-8 animate-spin" style={{ color: 'var(--accent-color)' }} />
            </div>
          ) : (
            <div className="grid grid-cols-3 gap-2">
              {gifs.map((gif, i) => (
                <button type="button" key={gif.id} onClick={() => handleGifSelect(gif)}
                  aria-label={`Send GIF ${gif.title || i + 1}`} className="rounded hover:opacity-80">
                  <img src={gif.preview} alt="" loading="lazy" className="w-full h-24 object-cover rounded" />
                </button>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Sticker Picker */}
      {showStickerPicker && (
        <div
          ref={stickerPickerRef}
          className="mb-2 border rounded-lg shadow-lg p-4 orbit-tray overflow-y-auto"
          style={{
            backgroundColor: 'var(--menu-bg)',
            borderColor: 'var(--border-color)'
          }}
        >
          <div className="flex items-center justify-between mb-3">
            <span className="text-sm font-medium" style={{ color: 'var(--text-primary)' }}>{t('Stickers')}</span>
            <button
              onClick={() => searchStickers()}
              className="text-xs px-2 py-1 rounded transition-colors"
              style={{
                backgroundColor: 'var(--bg-secondary)',
                color: 'var(--text-secondary)'
              }}
            >
              Refresh
            </button>
          </div>
          {!GIPHY_API_KEY ? (
            <p role="status">Stickers are unavailable.</p>
          ) : isLoadingStickers ? (
            <div className="flex items-center justify-center py-8">
              <Loader2 className="w-8 h-8 animate-spin" style={{ color: 'var(--accent-color)' }} />
            </div>
          ) : stickers.length === 0 ? (
            <div className="text-center py-4" style={{ color: 'var(--text-muted)' }}>
              No stickers available. Click refresh to load.
            </div>
          ) : (
            <div className="grid grid-cols-4 gap-2">
              {stickers.map((sticker, i) => (
                <button type="button" key={sticker.id} onClick={() => handleStickerSelect(sticker.url)}
                  aria-label={`Send sticker ${sticker.title || i + 1}`} className="rounded hover:opacity-80">
                  <img src={sticker.preview} alt="" loading="lazy" className="w-full h-20 object-contain rounded" />
                </button>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Input Row */}
      <div className="flex items-end gap-2 min-w-0">
        <input
          ref={fileInputRef}
          type="file"
          onChange={handleFileSelect}
          className="hidden"
          accept=".pdf,.doc,.docx,.zip,audio/*,video/*"
        />
        <input
          ref={imageInputRef}
          type="file"
          onChange={handleImageSelect}
          className="hidden"
          accept="image/*"
        />

        {/* Menu Button */}
        <div className="relative shrink-0">
          <button
            data-composer-toggle aria-expanded={showMenu}
            onClick={() => { setShowEmojiPicker(false); setShowGifPicker(false); setShowStickerPicker(false); setShowMenu(!showMenu); }}
            className="p-2 rounded-full transition-colors hover-bg-secondary hover-text-primary"
            style={{
              color: 'var(--text-muted)',
            }}
            title={t('More options')}
          >
            <MoreVertical className="w-5 h-5" />
          </button>

          {/* Menu Dropdown */}
          {showMenu && (
            <div
              ref={menuRef}
              className="absolute bottom-full left-0 mb-2 rounded-xl shadow-xl py-1.5 orbit-tray overflow-y-auto min-w-[180px] z-50 theme-menu border"
              style={{
                backgroundColor: 'var(--menu-bg)',
                borderColor: 'var(--border-color)'
              }}
            >
              <button
                onClick={() => {
                  imageInputRef.current?.click();
                  setShowMenu(false);
                }}
                className="w-full px-4 py-2 text-sm flex items-center gap-2 theme-menu-item transition-colors"
                style={{ color: 'var(--text-primary)' }}
              >
                <ImageIcon className="w-4 h-4" />
                Attach Image
              </button>

              <button
                onClick={() => {
                  fileInputRef.current?.click();
                  setShowMenu(false);
                }}
                className="w-full px-4 py-2 text-sm flex items-center gap-2 theme-menu-item transition-colors"
                style={{ color: 'var(--text-primary)' }}
              >
                <Paperclip className="w-4 h-4" />
                Attach File
              </button>

              <button
                onClick={() => {
                  toggleDarkMode();
                  setShowMenu(false);
                }}
                className="w-full px-4 py-2 text-sm flex items-center gap-2 theme-menu-item transition-colors"
                style={{ color: 'var(--text-primary)' }}
              >
                {darkMode ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
                {darkMode ? 'Light Mode' : 'Dark Mode'}
              </button>

              <button
                onClick={() => {
                  setShowGifPicker(!showGifPicker);
                  setShowStickerPicker(false);
                  setShowMenu(false);
                  if (!showGifPicker) searchGifs('');
                }}
                className="w-full px-4 py-2 text-sm flex items-center gap-2 theme-menu-item transition-colors"
                style={{ color: 'var(--text-primary)' }}
              >
                <FileImage className="w-4 h-4" />
                GIFs
              </button>

              <button
                onClick={() => {
                  setShowStickerPicker(!showStickerPicker);
                  setShowGifPicker(false);
                  setShowMenu(false);
                  searchStickers();
                }}
                className="w-full px-4 py-2 text-sm flex items-center gap-2 theme-menu-item transition-colors"
                style={{ color: 'var(--text-primary)' }}
              >
                <Sparkles className="w-4 h-4" />
                Stickers
              </button>
            </div>
          )}
        </div>

        {/* Text Input */}
        <div className="flex-1 min-w-0 flex items-end">
          <textarea
            ref={inputRef}
            aria-label={t('Type a message')}
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={handleKeyDown}
            placeholder={disabled ? t('Connecting...') : t('Type a message... (@mention users)')}
            disabled={disabled}
            rows={MIN_ROWS}
            style={{
              minHeight: '44px',
              maxHeight: `min(${MAX_ROWS * LINE_HEIGHT}px, 30dvh)`,
              backgroundColor: 'var(--bg-secondary)',
              color: 'var(--text-primary)'
            }}
            className="w-full min-w-0 resize-none overflow-y-auto py-2.5 pl-3 pr-11 border-0 rounded-2xl focus:outline-none focus:ring-2 focus:ring-blue-500 transition-all disabled:opacity-50 disabled:cursor-not-allowed text-[15px] leading-5 break-words"
          />

          <button
            data-composer-toggle aria-expanded={showEmojiPicker}
            onClick={() => { setShowMenu(false); setShowGifPicker(false); setShowStickerPicker(false); setShowEmojiPicker(!showEmojiPicker); }}
            className="relative -ml-11 size-11 shrink-0 grid place-items-center rounded-full transition-colors"
            style={{
              color: 'var(--text-muted)',
              '--hover-bg': 'var(--bg-tertiary)',
              '--hover-color': 'var(--text-primary)'
            } as React.CSSProperties}
            onMouseEnter={(e) => {
              e.currentTarget.style.backgroundColor = 'var(--bg-tertiary)';
              e.currentTarget.style.color = 'var(--text-primary)';
            }}
            onMouseLeave={(e) => {
              e.currentTarget.style.backgroundColor = 'transparent';
              e.currentTarget.style.color = 'var(--text-muted)';
            }}
            title={t('Add emoji')}
          >
            <Smile className="w-5 h-5" />
          </button>

          {/* Emoji Picker */}
          {showEmojiPicker && (
            <div
              ref={emojiPickerRef}
              className="orbit-room-picker absolute bottom-full z-50 shadow-2xl rounded-xl overflow-hidden"
            >
              <EmojiPanel onPick={handleEmojiClick} />
            </div>
          )}
        </div>

        {/* Voice Record Button */}
        {onVoiceRecord && !input.trim() && !selectedFile && (
          <button
            onClick={startRecording}
            disabled={disabled}
            className="p-3 rounded-full transition-all duration-200 shrink-0"
            style={{
              backgroundColor: 'var(--bg-secondary)',
              color: 'var(--text-muted)'
            }}
            onMouseEnter={(e) => {
              e.currentTarget.style.backgroundColor = 'var(--bg-tertiary)';
              e.currentTarget.style.color = 'var(--text-primary)';
            }}
            onMouseLeave={(e) => {
              e.currentTarget.style.backgroundColor = 'var(--bg-secondary)';
              e.currentTarget.style.color = 'var(--text-muted)';
            }}
            title={t('Record voice message')}
          >
            <Mic className="w-5 h-5" />
          </button>
        )}

        {/* Send Button */}
        {(input.trim() || selectedFile) && (
          <button
            onClick={handleSend}
            aria-label={t('Send message')}
            disabled={disabled || isUploading}
            className={`p-3 rounded-full transition-all duration-200 shrink-0 ${!disabled && !isUploading
              ? 'bg-blue-500 hover:bg-blue-600 text-white shadow-md hover:shadow-lg transform hover:scale-105'
              : 'cursor-not-allowed'
              }`}
            style={disabled || isUploading ? {
              backgroundColor: 'var(--bg-tertiary)',
              color: 'var(--text-muted)'
            } : {}}
          >
            <Send className="w-5 h-5" />
          </button>
        )}
      </div>
    </div>
  );
};

export default MessageInput;