// frontend/components/ChatWindow.tsx - ENHANCED WITH THEME & INTERACTIONS
import React, { useEffect, useRef, useState, useCallback } from 'react';
import { createPortal } from 'react-dom';
import EmojiPicker, { EmojiClickData, Theme as EmojiTheme } from 'emoji-picker-react';
import {
  MoreVertical,
  Reply,
  Flag,
  Trash2,
  X,
  MessageSquare,
  Smile,
  Check,
  CheckCheck,
  Edit,
  Pin,
  PinOff,
  Search,
  Image as ImageIcon,
  File,
  Download,
  Play,
  Copy,
  Forward,
  AtSign,
} from 'lucide-react';
import { useDarkMode, useLanguageRegion } from '../pages/_app';
import LinkPreview from './LinkPreview';
import MessageText from './MessageText';
import type { BadgeProfile } from '../utils/badge-api';
import ReplyPreview from './ReplyPreview';
import ForwardDialog, { ForwardDestination } from './ForwardDialog';
import ReportMessageDialog, { ReportConversation } from './ReportMessageDialog';
import { resolveMediaUrl } from '../utils/media-url';
import { resolveChatDisplayName } from '../utils/chat-display-name';

export interface Message {
  _id?: string;
  id?: string | number;
  sender: string;
  senderDisplayName?: string;
  message: string;
  editedMessage?: string;
  reactions?: Array<{ emoji: string; users: string[] }>;
  replyTo?: string | null;
  replyToMessage?: {
    sender: string;
    senderDisplayName?: string;
    message: string;
    messageId: string;
    messageType?: string;
    fileData?: { filename?: string; originalName?: string; mimetype?: string; size?: number; url?: string };
    isDeleted?: boolean;
  };
  isReported?: boolean;
  timestamp?: string;
  createdAt?: string;
  isRead?: boolean;
  readBy?: string[];
  avatar?: string;
  isEdited?: boolean;
  editedAt?: string;
  isPinned?: boolean;
  isForwarded?: boolean;
  forwardedFrom?: string;
  caption?: string;
  messageType?: 'text' | 'file' | 'image' | 'voice' | 'gif' | 'sticker';
  fileData?: {
    filename: string;
    originalName: string;
    mimetype: string;
    size: number;
    url: string;
  };
  mentions?: string[];
  status?: 'online' | 'away' | 'busy' | 'offline';
}

interface Props {
  background?: React.CSSProperties;
  messages: Message[];
  onUpdateMessage?: (idx: number, updatedMsg: Message) => void;
  onDeleteMessage?: (messageId: string) => void;
  onReportMessage?: (messageId: string) => void;
  onReplyToMessage?: (message: Message) => void;
  onEditMessage?: (messageId: string, newText: string) => void;
  onPinMessage?: (messageId: string) => void;
  onUnpinMessage?: (messageId: string) => void;
  onReact: (messageId: string, emoji: string, action: 'add' | 'remove') => void;
  onBlockUser?: (username: string) => void;
  currentUser?: string;
  currentUserRole?: string;
  currentUserGlobalRole?: string;
  replyTo?: Message | null;
  onCancelReply?: () => void;
  onSearch?: (query: string) => void;
  pinnedMessages?: Message[];
  onlineUsers?: string[];
  unreadMessageId?: string | null;
  showSearch?: boolean;
  onToggleSearch?: () => void;
  onJumpToMessage?: (messageId: string) => void;
  onAtBottomChange?: (atBottom: boolean) => void;
  hasMoreMessages?: boolean;
  onLoadOlderMessages?: () => Promise<void>;
  highlightedMessageId?: string | null;
  users?: Array<{ name: string; displayName?: string; status?: string; avatar?: string; role?: string; globalRole?: string }>;
  profileUsers?: Array<{ name?: string; username?: string; displayName?: string; avatar?: string }>;
  badgeProfiles?: Record<string, BadgeProfile>;
  roomId?: string;
  forwardRooms?: Array<{ name: string; displayName?: string }>;
  forwardConversations?: Array<{ id: string; label: string }>;
  onForwardMessage?: (messageId: string, destinations: ForwardDestination[], caption?: string) => void;
  reportConversation?: ReportConversation;
  onReportSubmitted?: (result: { duplicate: boolean; reportId?: string; message?: string }) => void;
}

const ChatWindow: React.FC<Props> = ({
  messages,
  onDeleteMessage,
  onReportMessage,
  onReplyToMessage,
  onEditMessage,
  onPinMessage,
  onUnpinMessage,
  onBlockUser,
  currentUser = 'You',
  currentUserRole = 'member',
  currentUserGlobalRole = 'user',
  replyTo,
  onReact,
  onCancelReply,
  onSearch,
  pinnedMessages = [],
  onlineUsers = [],
  unreadMessageId = null,
  showSearch = false,
  onToggleSearch,
  onJumpToMessage,
  onAtBottomChange,
  hasMoreMessages = false,
  onLoadOlderMessages,
  highlightedMessageId,
  users = [],
  profileUsers = [],
  forwardRooms = [],
  forwardConversations = [],
  onForwardMessage,
  background,
  reportConversation,
  onReportSubmitted,
  roomId,
}) => {
  const messagesEndRef = useRef<HTMLDivElement | null>(null);
  const chatRef = useRef<HTMLDivElement | null>(null);
  const [knownDisplayNames, setKnownDisplayNames] = useState<Map<string, string>>(() => new Map());
  useEffect(() => {
    setKnownDisplayNames(previous => {
      const next = new Map(previous);
      let changed = false;
      // Cache directory names and the most recent room presence, even after a user leaves.
      for (const profile of [...profileUsers, ...users]) {
        const key = profile.name || ('username' in profile && typeof profile.username === 'string' ? profile.username : undefined);
        const name = profile.displayName?.trim();
        if (key && name && next.get(key) !== name) {
          next.set(key, name);
          changed = true;
        }
      }
      return changed ? next : previous;
    });
  }, [profileUsers, users]);
  const [hoveredMessage, setHoveredMessage] = useState<string | null>(null);
  const [activeMenu, setActiveMenu] = useState<string | null>(null);
  const [activeEmojiPicker, setActiveEmojiPicker] = useState<string | null>(null);
  const [menuPosition, setMenuPosition] = useState<'top' | 'bottom'>('bottom');
  const [menuSide, setMenuSide] = useState<'left' | 'right'>('right');
  const [menuCoords, setMenuCoords] = useState<{ top: number; left: number }>({ top: 0, left: 0 });
  const [menuMaxHeight, setMenuMaxHeight] = useState(400);
  const [forwardingMessage, setForwardingMessage] = useState<Message | null>(null);
  const [reportingMessage, setReportingMessage] = useState<Message | null>(null);
  const [editingMessage, setEditingMessage] = useState<string | null>(null);
  const [editText, setEditText] = useState('');
  const [showPinned, setShowPinned] = useState(false);
  const [tempHighlight, setTempHighlight] = useState<string | null>(null);
  const messageRefs = useRef<Map<string, HTMLDivElement>>(new Map());
  const loadingOlderMessagesRef = useRef(false);
  const { darkMode } = useDarkMode();
  const { formatTime: formatLocalizedTime, formatDate: formatLocalizedDate, formatDateSeparator: formatLocalizedDateSeparator, t } = useLanguageRegion();

  const scrollToBottom = () => {
    messagesEndRef.current?.scrollIntoView({ behavior: "smooth" });
  };

  const shouldAutoScroll = useRef(true);

  useEffect(() => {
    if (shouldAutoScroll.current) {
      scrollToBottom();
      onAtBottomChange?.(true);
    }
  }, [messages, onAtBottomChange]);

  const onScroll = () => {
    const el = chatRef.current;
    if (el) {
      const isAtBottom = el.scrollHeight - el.scrollTop - el.clientHeight < 50;
      shouldAutoScroll.current = isAtBottom;
      onAtBottomChange?.(isAtBottom);

      if (el.scrollTop <= 24 && hasMoreMessages && onLoadOlderMessages && !loadingOlderMessagesRef.current) {
        loadingOlderMessagesRef.current = true;
        const previousScrollHeight = el.scrollHeight;
        void onLoadOlderMessages().then(() => {
          window.requestAnimationFrame(() => {
            const currentChat = chatRef.current;
            if (currentChat) currentChat.scrollTop += currentChat.scrollHeight - previousScrollHeight;
            loadingOlderMessagesRef.current = false;
          });
        }).catch(() => {
          loadingOlderMessagesRef.current = false;
        });
      }
    }
  };

  useEffect(() => {
    const handleClickOutside = () => {
      setActiveMenu(null);
      setActiveEmojiPicker(null);
    };

    if (activeMenu !== null || activeEmojiPicker !== null) {
      document.addEventListener('click', handleClickOutside);
      return () => document.removeEventListener('click', handleClickOutside);
    }
  }, [activeMenu, activeEmojiPicker]);

  // Escape closes any open message menu.
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setActiveMenu(null);
        setActiveEmojiPicker(null);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  const calculateMenuPosition = (buttonRect: DOMRect, isMine: boolean): 'top' | 'bottom' => {
    const viewportPadding = 8;
    const menuWidth = Math.min(220, window.innerWidth - viewportPadding * 2);
    const preferredSide: 'left' | 'right' = isMine ? 'left' : 'right';
    const spaceLeft = buttonRect.left - viewportPadding;
    const spaceRight = window.innerWidth - buttonRect.right - viewportPadding;
    const side = preferredSide === 'left'
      ? (spaceLeft >= menuWidth + 6 || spaceLeft >= spaceRight ? 'left' : 'right')
      : (spaceRight >= menuWidth + 6 || spaceRight >= spaceLeft ? 'right' : 'left');

    setMenuSide(side);
    const maxHeight = Math.max(80, Math.min(400, window.innerHeight - viewportPadding * 2));
    setMenuMaxHeight(maxHeight);

    const left = side === 'left'
      ? buttonRect.left - menuWidth - 6
      : buttonRect.right + 6;
    const top = Math.max(
      viewportPadding,
      Math.min(buttonRect.top, window.innerHeight - maxHeight - viewportPadding),
    );
    setMenuCoords({
      top,
      left: Math.max(viewportPadding, Math.min(left, window.innerWidth - menuWidth - viewportPadding)),
    });
    return 'bottom';
  };

  const handleMenuToggle = (messageId: string, isMine: boolean, e: React.MouseEvent) => {
    e.stopPropagation();
    if (activeMenu === messageId) {
      setActiveMenu(null);
    } else {
      const position = calculateMenuPosition(e.currentTarget.getBoundingClientRect(), isMine);
      setMenuPosition(position);
      setActiveMenu(messageId);
      setActiveEmojiPicker(null);
    }
  };

  const handleEdit = (msg: Message) => {
    setEditingMessage(msg._id || msg.id?.toString() || '');
    setEditText(msg.editedMessage || msg.message);
    setActiveMenu(null);
  };

  const handleSaveEdit = (messageId: string) => {
    if (onEditMessage && editText.trim() !== '') {
      onEditMessage(messageId, editText.trim());
      setEditingMessage(null);
      setEditText('');
    }
  };

  const handleCancelEdit = () => {
    setEditingMessage(null);
    setEditText('');
  };

  const handleCopyText = (text: string) => {
    navigator.clipboard.writeText(text);
    setActiveMenu(null);
  };

  const handleForward = (msg: Message) => {
    setActiveMenu(null);
    setForwardingMessage(msg);
  };

  const handleMention = (username: string) => {
    const event = new CustomEvent('addMention', { detail: username });
    window.dispatchEvent(event);
    setActiveMenu(null);
  };

  // Enhanced scroll to message with highlight animation
  const scrollToMessage = useCallback((messageId: string, highlight: boolean = true) => {
    const messageEl = messageRefs.current.get(messageId);
    if (messageEl && chatRef.current) {
      const wrapper = messageEl.parentElement;
      messageEl.scrollIntoView({ behavior: 'smooth', block: 'center' });

      if (highlight) {
        setTempHighlight(messageId);
        if (wrapper) {
          wrapper.classList.add('animate-message-highlight');
          wrapper.classList.add('animate-message-highlight-pulse');
        }

        setTimeout(() => {
          if (wrapper) {
            wrapper.classList.remove('animate-message-highlight');
            wrapper.classList.remove('animate-message-highlight-pulse');
          }
          setTempHighlight(null);
        }, 3000);
      }
    }
  }, []);

  // Expose scrollToMessage via callback
  useEffect(() => {
    if (onJumpToMessage) {
      const handleJump = (e: CustomEvent) => {
        scrollToMessage(e.detail, true);
      };
      window.addEventListener('jumpToMessage', handleJump as EventListener);
      return () => window.removeEventListener('jumpToMessage', handleJump as EventListener);
    }
  }, [onJumpToMessage, scrollToMessage]);

  const formatTime = (timestamp?: string) => {
    if (!timestamp) return '';
    return formatLocalizedTime(timestamp);
  };

  const formatFileSize = (bytes: number) => {
    if (bytes < 1024) return bytes + ' B';
    if (bytes < 1024 * 1024) return (bytes / 1024).toFixed(1) + ' KB';
    return (bytes / (1024 * 1024)).toFixed(1) + ' MB';
  };

  const formatDateSeparator = (dateStr?: string): string => {
    if (!dateStr) return '';
    return formatLocalizedDateSeparator(dateStr);
  };

  const shouldShowDateSeparator = (currentMsg: Message, prevMsg?: Message): boolean => {
    const currentDate = currentMsg.createdAt || currentMsg.timestamp;
    const prevDate = prevMsg?.createdAt || prevMsg?.timestamp;
    if (!currentDate) return false;
    if (!prevDate) return true;

    const currentDay = formatLocalizedDate(currentDate);
    const previousDay = formatLocalizedDate(prevDate);
    return !!currentDay && !!previousDay && currentDay !== previousDay;
  };

  const quickReactions = ['👍', '❤️', '😂', '😮', '😢', '🎉'];

  const hasUserReacted = (msg: Message, emoji: string): boolean => {
    return msg.reactions?.some(r => r.emoji === emoji && r.users.includes(currentUser)) || false;
  };

  const getMessageId = (msg: Message): string => {
    return msg._id || msg.id?.toString() || '';
  };

  const isUserOnline = (username: string): boolean => {
    return onlineUsers.includes(username);
  };

  const getUserStatus = (username: string): string => {
    const user = users.find(u => u.name === username);
    return user?.status || (isUserOnline(username) ? 'online' : 'offline');
  };

  const getUserAvatar = (username: string): string | undefined => {
    const user = users.find(u => u.name === username);
    const profileUser = profileUsers.find(candidate => (candidate.name || candidate.username) === username);
    return user?.avatar || profileUser?.avatar;
  };

  const getUserRole = (username: string): string | undefined => {
    const user = users.find(u => u.name === username);
    return user?.role;
  };

  const getUserDisplayName = (username: string, snapshot?: string): string =>
    resolveChatDisplayName(username, users, profileUsers, knownDisplayNames, snapshot);

  const getRepliedMessage = (replyToId: string | null): Message | null => {
    if (!replyToId) return null;
    return messages.find(m => (m._id || m.id?.toString()) === replyToId) || null;
  };

  const getStatusColor = (status?: string) => {
    switch (status) {
      case 'online': return 'bg-green-500';
      case 'away': return 'bg-yellow-500';
      case 'busy': return 'bg-red-500';
      default: return 'bg-gray-400';
    }
  };

  const getHierarchyWeight = (role?: string, globalRole?: string) => {
    if (globalRole === 'owner') return 100;
    if (globalRole === 'admin') return 80;
    if (globalRole === 'global_mod') return 60;
    if (role === 'owner') return 40;
    if (role === 'moderator') return 20;
    return 0;
  };

  const canModerate = (targetUsername: string) => {
    if (targetUsername === currentUser) return false;
    const target = users.find(user => user.name === targetUsername);
    const targetWeight = getHierarchyWeight(target?.role, target?.globalRole);
    const myWeight = getHierarchyWeight(currentUserRole, currentUserGlobalRole);
    return myWeight > targetWeight && myWeight > 0;
  };

  const renderMessageContent = (msg: Message, isMe: boolean = false) => {
    const msgId = getMessageId(msg);
    const isEditing = editingMessage === msgId;
    const fileUrl = msg.fileData?.url ? resolveMediaUrl(msg.fileData.url) : '';

    if (isEditing) {
      return (
        <div className="space-y-2">
          <textarea
            value={editText}
            onChange={(e) => setEditText(e.target.value)}
            className="w-full p-2 border rounded-lg resize-none focus:outline-none focus:ring-2 focus:ring-blue-500 transition-colors"
            style={{
              backgroundColor: 'var(--bg-secondary)',
              borderColor: 'var(--border-color)',
              color: 'var(--text-primary)',
            }}
            rows={3}
            autoFocus
          />
          <div className="flex gap-2">
            <button
              onClick={() => handleSaveEdit(msgId)}
              className="px-3 py-1 bg-blue-500 text-white rounded-lg text-sm hover:bg-blue-600 transition-colors"
            >
              Save
            </button>
            <button
              onClick={handleCancelEdit}
              className="px-3 py-1 rounded-lg text-sm transition-colors"
              style={{
                backgroundColor: 'var(--bg-tertiary)',
                color: 'var(--text-secondary)',
              }}
            >
              Cancel
            </button>
          </div>
        </div>
      );
    }

    // 1. Define your backend base URL at the top of ChatWindow.tsx or in a config file


    // ... later in your render logic ...

    if (msg.messageType === 'image' && msg.fileData) {
      return (
        <div className="space-y-2">
          <img
            src={fileUrl}
            alt={msg.fileData.originalName}
            crossOrigin="anonymous"
            className="max-h-64 rounded-lg cursor-pointer hover:opacity-90 transition-opacity"
            style={{ maxWidth: 'min(384px, 100%)' }}
            onClick={() => window.open(fileUrl, '_blank')}
            onError={(e) => {
              console.error('Image load error:', fileUrl);
              // Fallback: try to reload without CORS
              const img = e.currentTarget;
              img.crossOrigin = '';
              img.src = fileUrl + '?retry=' + Date.now();
            }}
          />
          <p className="text-xs opacity-75" style={{ color: 'var(--text-muted)' }}>
            {msg.fileData.originalName}
          </p>
        </div>
      );
    }

    if (msg.messageType === 'gif' || msg.messageType === 'sticker') {
      return (
        <div className="space-y-2">
          <img
            src={msg.message}
            alt={msg.messageType === 'gif' ? 'GIF' : 'Sticker'}
            crossOrigin="anonymous"
            className="max-h-64 rounded-lg bg-transparent"
            style={{ maxWidth: 'min(384px, 100%)' }}
          />
        </div>
      );
    }

    if (msg.messageType === 'file' && msg.fileData) {
      return (
        <div
          className="flex items-center gap-3 p-3 rounded-lg transition-colors"
          style={{ backgroundColor: 'var(--bg-secondary)' }}
        >
          <File className="w-8 h-8" style={{ color: 'var(--text-muted)' }} />
          <div className="flex-1 min-w-0">
            <p className="text-sm font-medium truncate" style={{ color: 'var(--text-primary)' }}>
              {msg.fileData.originalName}
            </p>
            <p className="text-xs" style={{ color: 'var(--text-muted)' }}>
              {formatFileSize(msg.fileData.size)}
            </p>
          </div>
          <a
            href={fileUrl}
            download={msg.fileData.originalName}
            className="p-2 rounded-full transition-colors"
            style={{ '--hover-bg': 'var(--bg-tertiary)' } as React.CSSProperties}
            onMouseEnter={(e) => e.currentTarget.style.backgroundColor = 'var(--bg-tertiary)'}
            onMouseLeave={(e) => e.currentTarget.style.backgroundColor = 'transparent'}
          >
            <Download className="w-4 h-4" style={{ color: 'var(--text-primary)' }} />
          </a>
        </div>
      );
    }

    if (msg.messageType === 'voice' && msg.fileData) {
      return (
        <div
          className="flex items-center gap-3 p-3 rounded-lg"
          style={{ backgroundColor: 'var(--bg-secondary)' }}
        >
          <audio
            controls
            className="flex-1"
            preload="metadata"
            crossOrigin="anonymous"
          >
            <source src={fileUrl} type={msg.fileData.mimetype || 'audio/webm'} />
            Your browser does not support the audio element.
          </audio>
        </div>
      );
    }

    const displayMessage = msg.editedMessage || msg.message;

    // Extract URLs for LinkPreviews
    const urlRegex = /(https?:\/\/[^\s]+)/g;
    const urls = (msg.editedMessage || msg.message).match(urlRegex) || [];
    const uniqueUrls = [...new Set(urls)].slice(0, 3); // Max 3 previews to prevent spam

    return (
      <div>
        <p
          className={`message-text text-[15px] leading-relaxed ${isMe ? 'text-white' : ''}`}
          style={!isMe ? { color: 'var(--text-primary)' } : {}}
        >
          <MessageText
            text={displayMessage}
            mentions={msg.mentions}
            mentionClassName={isMe ? 'mention-highlight-me' : 'mention-highlight'}
          />
        </p>
        {msg.isEdited && (
          <p className="text-xs mt-1" style={{ color: 'var(--text-muted)' }}>
            (edited)
          </p>
        )}

        {/* Render Link Previews below the text */}
        {uniqueUrls.length > 0 && (
          <div className="mt-2 space-y-2">
            {uniqueUrls.map((url, i) => (
              <LinkPreview key={i} url={url} />
            ))}
          </div>
        )}
      </div>
    );
  };

  return (
    <div
      className="flex flex-col h-full overflow-hidden relative"
      style={{ backgroundColor: 'var(--bg-primary)' }}
    >
      {/* Pinned Messages Bar */}
      {pinnedMessages.length > 0 && (
        <div
          className="border-b px-6 py-2 shrink-0 pinned-bar transition-all duration-300"
        >
          <button
            onClick={() => setShowPinned(!showPinned)}
            className="flex items-center gap-2 text-sm hover:opacity-80 transition-opacity"
          >
            <Pin className="w-4 h-4" />
            <span>{pinnedMessages.length} {t('pinned messages')}</span>
          </button>
          {showPinned && (
            <div className="mt-2 space-y-1 max-h-32 overflow-y-auto">
              {pinnedMessages.map(msg => (
                <div
                  key={getMessageId(msg)}
                  className="text-sm p-2 rounded cursor-pointer transition-all hover:opacity-80"
                  style={{
                    backgroundColor: 'var(--bg-primary)',
                    color: 'var(--text-primary)'
                  }}
                  onClick={() => scrollToMessage(getMessageId(msg))}
                >
                  <span className="font-medium">{getUserDisplayName(msg.sender, msg.senderDisplayName)}:</span>
                  <span className="ml-1 opacity-80">{msg.message.substring(0, 60)}...</span>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Messages Container */}
      <div
        ref={chatRef}
        onScroll={onScroll}
        className="flex-1 overflow-y-auto overflow-x-hidden px-6 py-4 space-y-6"
        style={{ backgroundColor: 'var(--bg-secondary)', ...background }}
      >
        {messages.length === 0 ? (
          <div
            className="flex flex-col items-center justify-center h-full space-y-3"
            style={{ color: 'var(--text-muted)' }}
          >
            <div
              className="w-16 h-16 rounded-full flex items-center justify-center"
              style={{ backgroundColor: 'var(--bg-tertiary)' }}
            >
              <MessageSquare className="w-8 h-8" style={{ color: 'var(--text-muted)' }} />
            </div>
            <p className="text-sm">{t('No messages yet')}</p>
          </div>
        ) : (
          messages.map((msg, index) => {
            const isMe = msg.sender === currentUser;
            const msgId = getMessageId(msg);
            const showActions = hoveredMessage === msgId || activeMenu === msgId || activeEmojiPicker === msgId;
            const isUnreadStart = msgId === unreadMessageId;
            const repliedMsg = getRepliedMessage(msg.replyTo);
            const isHighlighted = msgId === highlightedMessageId || msgId === tempHighlight;
            const userStatus = getUserStatus(msg.sender);
            const userAvatar = getUserAvatar(msg.sender) || msg.avatar;
            const prevMsg = index > 0 ? messages[index - 1] : undefined;


            return (
              <React.Fragment key={msgId}>
                {/* Date Separator */}
                {shouldShowDateSeparator(msg, index > 0 ? messages[index - 1] : undefined) && (
                  <div className="flex items-center gap-4 my-6">
                    <div className="flex-1 h-px" style={{ backgroundColor: 'var(--border-color)' }}></div>
                    <span
                      className="text-xs font-semibold px-3 py-1 rounded-full select-none"
                      style={{
                        backgroundColor: 'var(--bg-tertiary)',
                        color: 'var(--text-muted)',
                      }}
                    >
                      {formatDateSeparator(msg.createdAt || msg.timestamp)}
                    </span>
                    <div className="flex-1 h-px" style={{ backgroundColor: 'var(--border-color)' }}></div>
                  </div>
                )}
                {/* Unread Messages Divider */}
                {isUnreadStart && (
                  <div className="flex items-center gap-3 my-4">
                    <div className="flex-1 h-px bg-red-400"></div>
                    <span className="text-xs font-medium text-red-500 bg-red-50 dark:bg-red-900/20 px-3 py-1 rounded-full">
                      {t('New Messages')}
                    </span>
                    <div className="flex-1 h-px bg-red-400"></div>
                  </div>
                )}

                <div
                  className={`w-full rounded-lg ${isHighlighted ? 'animate-message-highlight animate-message-highlight-pulse' : ''}`}
                  onMouseEnter={() => setHoveredMessage(msgId)}
                  onMouseLeave={() => {
                    if (activeMenu !== msgId && activeEmojiPicker !== msgId) {
                      setHoveredMessage(null);
                    }
                  }}
                >
                  <div
                    ref={(el: HTMLDivElement | null) => {
                      if (el) {
                        messageRefs.current.set(msgId, el);
                      } else {
                        messageRefs.current.delete(msgId);
                      }
                      return;
                    }}
                    className={`group flex items-start gap-3 max-w-[75%] ${isMe ? 'flex-row-reverse ml-auto' : 'flex-row'}`}
                    data-message-id={msgId}
                  >
                  {/* Avatar */}
                  {!isMe && (
                    <div
                      className="relative shrink-0 cursor-pointer"
                      onClick={() => window.dispatchEvent(new CustomEvent('viewProfileInSidebar', { detail: msg.sender }))}
                    >
                      {userAvatar ? (
                        <img
                          src={userAvatar}
                          alt={msg.sender}
                          className="w-8 h-8 rounded-full object-cover"
                        />
                      ) : (
                        <div
                          className="w-8 h-8 rounded-full flex items-center justify-center text-white text-sm font-medium"
                          style={{ backgroundColor: 'var(--accent-color)' }}
                        >
                          {msg.sender.charAt(0).toUpperCase()}
                        </div>
                      )}
                      {/* Status Indicator */}
                      <div
                        className={`absolute -bottom-0.5 -right-0.5 w-3 h-3 border-2 rounded-full ${getStatusColor(userStatus)}`}
                        style={{ borderColor: 'var(--bg-primary)' }}
                      />
                    </div>
                  )}

                  <div className={`flex flex-col min-w-0 ${isMe ? 'items-end' : 'items-start'} max-w-full`}>
                    {/* Reply Preview (type aware: text, image, GIF, sticker, video, audio, file) */}
                    {(repliedMsg || msg.replyToMessage) && (
                      <ReplyPreview
                        data={repliedMsg ? {
                          sender: getUserDisplayName(repliedMsg.sender, repliedMsg.senderDisplayName),
                          message: repliedMsg.editedMessage || repliedMsg.message,
                          messageType: repliedMsg.messageType,
                          fileData: repliedMsg.fileData,
                        } : msg.replyToMessage ? { ...msg.replyToMessage, sender: getUserDisplayName(msg.replyToMessage.sender, msg.replyToMessage.senderDisplayName) } : null}
                        onClick={repliedMsg ? () => scrollToMessage(getMessageId(repliedMsg)) : undefined}
                      />
                    )}

                    <div className="relative min-w-0 max-w-full">
                      {/* Message Actions & Menus */}
                      {showActions && (
                        <div
                          className={`absolute ${isMe ? 'right-full mr-2' : 'left-full ml-2'} top-1/2 -translate-y-1/2 flex items-center space-x-1 rounded-full shadow-lg border p-1 z-[60] transition-all`}
                          style={{
                            backgroundColor: 'var(--menu-bg)',
                            borderColor: 'var(--border-color)'
                          }}
                        >
                          <button
                            onClick={(e) => handleMenuToggle(msgId, isMe, e)}
                            className="w-7 h-7 flex items-center justify-center rounded-full transition-colors hover-bg-menu"
                            style={{
                              color: 'var(--text-muted)',
                            }}
                            aria-label={t('Message options')}
                          >
                            <MoreVertical className="w-4 h-4" />
                          </button>

                          {/* Emoji Picker */}
                          {activeEmojiPicker === msgId && (
                            <div
                              className={`absolute ${menuSide === 'left' ? 'right-0' : 'left-0'} ${menuPosition === 'top' ? 'bottom-full mb-2' : 'top-full mt-2'} z-[60] shadow-2xl rounded-xl overflow-hidden`}
                              onClick={(e) => e.stopPropagation()}
                            >
                              <EmojiPicker
                                onEmojiClick={(emojiData: EmojiClickData) => {
                                  onReact(msgId, emojiData.emoji, 'add');
                                  setActiveEmojiPicker(null);
                                }}
                                width={300}
                                height={350}
                                previewConfig={{ showPreview: false }}
                                skinTonesDisabled
                                theme={darkMode ? EmojiTheme.DARK : EmojiTheme.LIGHT}
                              />
                            </div>
                          )}

                          {/* Message Menu */}
                          {activeMenu === msgId && (
                            createPortal(<div
                              className="fixed rounded-xl shadow-xl py-1.5 min-w-[180px] max-w-[calc(100vw-16px)] z-[90] overflow-y-auto theme-menu border"
                              style={{
                                top: menuCoords.top,
                                left: menuCoords.left,
                                width: Math.min(220, typeof window !== 'undefined' ? window.innerWidth - 16 : 220),
                                backgroundColor: 'var(--menu-bg)',
                                maxHeight: `${menuMaxHeight}px`,
                                overscrollBehavior: 'contain',
                              }}
                              onClick={(e) => e.stopPropagation()}
                            >
                              {/* Quick Reactions */}
                              <div className="px-3 py-2 border-b" style={{ borderColor: 'var(--border-color)' }}>
                                <div className="flex justify-between">
                                  {quickReactions.map((emoji) => {
                                    const hasReacted = hasUserReacted(msg, emoji);
                                    return (
                                      <button
                                        key={emoji}
                                        onClick={() => {
                                          onReact(msgId, emoji, hasReacted ? 'remove' : 'add');
                                          setActiveMenu(null);
                                        }}
                                        className={`text-lg hover:scale-110 transition-transform ${hasReacted ? 'scale-110 opacity-100' : 'opacity-70'}`}
                                      >
                                        {emoji}
                                      </button>
                                    );
                                  })}
                                </div>
                              </div>

                              {/* Menu Items */}
                              <button
                                onClick={() => {
                                  setActiveEmojiPicker(msgId);
                                  setActiveMenu(null);
                                }}
                                className="w-full px-4 py-2 text-sm flex items-center gap-2 theme-menu-item transition-colors"
                                style={{ color: 'var(--text-primary)' }}
                              >
                                <Smile className="w-4 h-4" />
                                {t('More reactions')}
                              </button>

                              <button
                                onClick={() => {
                                  onReplyToMessage?.(msg);
                                  setActiveMenu(null);
                                }}
                                className="w-full px-4 py-2 text-sm flex items-center gap-2 theme-menu-item transition-colors"
                                style={{ color: 'var(--text-primary)' }}
                              >
                                <Reply className="w-4 h-4" />
                                {t('Reply')}
                              </button>

                              <button
                                onClick={() => handleCopyText(msg.message)}
                                className="w-full px-4 py-2 text-sm flex items-center gap-2 theme-menu-item transition-colors"
                                style={{ color: 'var(--text-primary)' }}
                              >
                                <Copy className="w-4 h-4" />
                                {t('Copy text')}
                              </button>

                              <button
                                onClick={() => handleForward(msg)}
                                className="w-full px-4 py-2 text-sm flex items-center gap-2 theme-menu-item transition-colors"
                                style={{ color: 'var(--text-primary)' }}
                              >
                                <Forward className="w-4 h-4" />
                                {t('Forward')}
                              </button>

                              {!isMe && (
                                <button
                                  onClick={() => handleMention(msg.sender)}
                                  className="w-full px-4 py-2 text-sm flex items-center gap-2 theme-menu-item transition-colors"
                                  style={{ color: 'var(--text-primary)' }}
                                >
                                  <AtSign className="w-4 h-4" />
                                  {t('Mention')} {msg.sender}
                                </button>
                              )}

                              {/* Edit (own messages only) */}
                              {isMe && msg.messageType === 'text' && (
                                <button
                                  onClick={() => handleEdit(msg)}
                                  className="w-full px-4 py-2 text-sm flex items-center gap-2 theme-menu-item transition-colors"
                                  style={{ color: 'var(--text-primary)' }}
                                >
                                  <Edit className="w-4 h-4" />
                                  {t('Edit')}
                                </button>
                              )}

                              {/* Pin/Unpin */}
                              {msg.isPinned ? (
                                <button
                                  onClick={() => {
                                    onUnpinMessage?.(msgId);
                                    setActiveMenu(null);
                                  }}
                                  className="w-full px-4 py-2 text-sm flex items-center gap-2 theme-menu-item transition-colors"
                                  style={{ color: 'var(--text-primary)' }}
                                >
                                  <PinOff className="w-4 h-4" />
                                  {t('Unpin')}
                                </button>
                              ) : (
                                <button
                                  onClick={() => {
                                    onPinMessage?.(msgId);
                                    setActiveMenu(null);
                                  }}
                                  className="w-full px-4 py-2 text-sm flex items-center gap-2 theme-menu-item transition-colors"
                                  style={{ color: 'var(--text-primary)' }}
                                >
                                  <Pin className="w-4 h-4" />
                                  {t('Pin')}
                                </button>
                              )}

                              {/* Report */}
                              {!isMe && (
                                <button
                                  onClick={() => {
                                    setReportingMessage(msg);
                                    setActiveMenu(null);
                                  }}
                                  className="w-full px-4 py-2 text-sm flex items-center gap-2 theme-menu-item text-orange-600 hover:bg-orange-50 dark:hover:bg-orange-900/20"
                                >
                                  <Flag className="w-4 h-4" />
                                  {t('Report')}
                                </button>
                              )}

                              {/* Delete */}
                              {(isMe || canModerate(msg.sender)) && (
                                <button
                                  onClick={() => {
                                    onDeleteMessage?.(msgId);
                                    setActiveMenu(null);
                                  }}
                                  className="w-full px-4 py-2 text-sm flex items-center gap-2 theme-menu-item text-red-600 hover:bg-red-50 dark:hover:bg-red-900/20"
                                >
                                  <Trash2 className="w-4 h-4" />
                                  {t('Delete')}
                                </button>
                              )}

                            </div>, document.body)
                          )}
                        </div>
                      )}

                      {/* Message Bubble */}
                      <div
                        className={`px-4 py-2.5 rounded-2xl relative min-w-0 max-w-full transition-all ${isMe
                          ? 'bg-blue-400 dark:bg-blue-500 text-white rounded-br-md'
                          : 'rounded-bl-md shadow-sm'
                          } ${msg.isReported ? 'opacity-60' : ''} ${msg.isPinned ? 'ring-2 ring-amber-400' : ''}`}
                        style={!isMe ? {
                          backgroundColor: 'var(--bg-primary)',
                          border: '1px solid var(--border-color)',
                          color: 'var(--text-primary)'
                        } : {}}
                      >
                        {msg.isPinned && (
                          <Pin className="w-3 h-3 absolute -top-1 -right-1 text-amber-500" />
                        )}

                        {!isMe && (
                          <p
                            className="mb-1 flex flex-wrap items-center gap-1 break-words text-xs font-medium"
                            style={{ color: 'var(--text-secondary)' }}
                          >
                            <span>{getUserDisplayName(msg.sender, msg.senderDisplayName)}</span>
                          </p>
                        )}

                        {msg.isForwarded && (
                          <p className="mb-1 flex items-center gap-1 text-[11px] font-medium opacity-80">
                            <Forward className="h-3 w-3" />
                            {t('Forwarded')}{msg.forwardedFrom ? ` · ${getUserDisplayName(msg.forwardedFrom)}` : ''}
                          </p>
                        )}

                        {msg.caption && (
                          <p className="mb-1 whitespace-pre-wrap break-words text-sm">{msg.caption}</p>
                        )}

                        {renderMessageContent(msg, isMe)}

                        {/* Timestamp & Read Status */}
                        <div className={`flex items-center justify-end mt-1 space-x-1 ${isMe ? 'text-blue-100' : ''}`}
                          style={!isMe ? { color: 'var(--text-muted)' } : {}}
                        >
                          <span className="text-[11px]">{formatTime(msg.timestamp || msg.createdAt)}</span>
                          {isMe && msg.readBy && (
                            msg.readBy.length > 1 ? (
                              <CheckCheck className="w-3.5 h-3.5" style={{ color: '#4ADE80' }} />
                            ) : (
                              <Check className="w-3.5 h-3.5" />
                            )
                          )}
                        </div>
                      </div>
                      {/* Reactions */}
                      {msg.reactions && msg.reactions.length > 0 && (
                        <div className={`flex flex-wrap gap-1 mt-1.5 ${isMe ? 'justify-end' : 'justify-start'}`}>
                          {msg.reactions.map((reaction, i) => {
                            const userHasReacted = reaction.users.includes(currentUser);
                            return (
                              <button
                                key={i}
                                onClick={() => onReact(msgId, reaction.emoji, userHasReacted ? 'remove' : 'add')}
                                className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-sm border transition-all hover:scale-105 ${userHasReacted
                                  ? 'bg-blue-50 dark:bg-blue-900/30 border-blue-200 dark:border-blue-700 text-blue-600 dark:text-blue-300 shadow-sm'
                                  : 'border-gray-200 dark:border-gray-700 hover:bg-gray-50 dark:hover:bg-gray-700'
                                  }`}
                                style={!userHasReacted ? {
                                  backgroundColor: 'var(--bg-primary)',
                                  borderColor: 'var(--border-color)',
                                  color: 'var(--text-secondary)'
                                } : {}}
                                title={reaction.users.join(', ')}
                              >
                                <span>{reaction.emoji}</span>
                                {reaction.users.length > 1 && (
                                  <span className="text-xs font-medium">{reaction.users.length}</span>
                                )}
                              </button>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  </div>
                </div>
                </div>
              </React.Fragment>
            );
          })
        )}
        <div ref={messagesEndRef} />
      </div>

      {reportingMessage && reportConversation && (
        <ReportMessageDialog
          message={{
            _id: getMessageId(reportingMessage),
            sender: reportingMessage.sender,
            message: reportingMessage.message,
            messageType: reportingMessage.messageType,
            fileData: reportingMessage.fileData,
          }}
          senderDisplayName={getUserDisplayName(reportingMessage.sender, reportingMessage.senderDisplayName)}
          senderAvatar={getUserAvatar(reportingMessage.sender) || reportingMessage.avatar}
          conversation={reportConversation}
          onClose={() => setReportingMessage(null)}
          onSubmitted={onReportSubmitted}
        />
      )}

      {forwardingMessage && onForwardMessage && (
        <ForwardDialog
          source={{
            message: forwardingMessage.message,
            messageType: forwardingMessage.messageType,
            fileData: forwardingMessage.fileData,
            sender: forwardingMessage.sender,
          }}
          rooms={forwardRooms}
          conversations={forwardConversations}
          onClose={() => setForwardingMessage(null)}
          onSend={(destinations, caption) => onForwardMessage(getMessageId(forwardingMessage), destinations, caption)}
        />
      )}

    </div>
  );
};

export default ChatWindow;
