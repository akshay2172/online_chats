// frontend/components/DMFloatingCard.tsx
// frontend/components/DMFloatingCard.tsx
import React, { useState, useEffect, useRef, useCallback } from 'react';
import MessagePopover from './MessagePopover';
import EmojiPanel from './EmojiPanel';
import ChatImage from './ChatImage';
import { useOverlay } from '../utils/useOverlay';
import {
    MessageCircle, Search, X, User as UserIcon, MoreVertical, Trash2,
    ArrowLeft, Send, Paperclip, Image as ImageIcon, Loader2, Check, CheckCheck,
    Minimize2, Maximize2, Settings, Smile, Edit2, FileIcon, MessageSquare, PlusCircle,
    Mic, MicOff, Copy, Reply, Ban, Forward, Pin, PinOff, Flag, AtSign, Sparkles, Filter
} from 'lucide-react';

import { useDarkMode, useLanguageRegion } from '../pages/_app';
import AppearancePicker from './AppearancePicker';
import { useChatAppearance } from '../utils/useChatAppearance';
import socket from '../utils/socket';
import { resolveMediaUrl } from '../utils/media-url';
import MessageText from './MessageText';
import ReplyPreview from './ReplyPreview';
import ForwardDialog, { ForwardDestination } from './ForwardDialog';
import ReportMessageDialog from './ReportMessageDialog';
import { GIPHY_API_KEY, searchGiphy, type GiphyGif } from '../utils/giphy';

interface DMConversation {
    _id: string;
    participants: string[];
    lastMessage: string;
    lastMessageSender?: string;
    lastMessageAt: string;
    unreadCount: number;
    otherUser: {
        username: string;
        avatar?: string;
        status?: string;
        displayName?: string;
        bio?: string;
    };
}

interface DMMsg {
    _id: string;
    conversationId: string;
    sender: string;
    receiver: string;
    message: string;
    messageType?: string;
    fileData?: any;
    readAt?: string;
    deliveredAt?: string;
    isEdited?: boolean;
    editedAt?: string;
    replyTo?: string;
    replyToMessage?: {
        sender: string;
        message: string;
        messageId: string;
        messageType?: string;
        fileData?: { url?: string; originalName?: string; mimetype?: string };
        isDeleted?: boolean;
    };
    isForwarded?: boolean;
    forwardedFrom?: string;
    caption?: string;
    reactions?: Array<{ emoji: string; users: string[] }>;
    isPinned?: boolean;
    isReported?: boolean;
    createdAt: string;
}

interface DMFloatingCardProps {
    isOpen: boolean;
    onClose: () => void;
    onMinimize?: () => void;
    currentUser: string;
    currentDisplayName?: string;
    conversations: DMConversation[];
    activeDMConversation: DMConversation | null;
    dmMessages: DMMsg[];
    dmUnreadTotal: number;
    onStartDM: (username: string) => void;
    onSendDMMessage: (conversationId: string, message: string, receiver: string, messageType?: string, fileData?: any, replyTo?: string) => void;
    onDeleteDM: (conversationId: string) => void;
    onMarkDMAsRead: (conversationId: string) => void;
    onLoadDMMessages: (conversationId: string) => void;
    onViewProfile?: (username: string, report?: boolean) => void;
    onReactDM: (conversationId: string, messageId: string, emoji: string, action: 'add' | 'remove') => void;
    onDeleteDMMessage: (conversationId: string, messageId: string) => void;
    onEditDMMessage: (conversationId: string, messageId: string, newMessage: string) => void;
    onSendDMGif: (conversationId: string, receiver: string, gifUrl: string, gifData: any, replyTo?: string) => void;
    onDMFileUpload: (conversationId: string, receiver: string, file: File) => void;
    blockedInfo?: {
        targetUsername: string;
        direction: 'blockedByTarget' | 'blockedByYou' | 'privacy';
        message: string;
        targetUser?: { username: string; avatar?: string; displayName?: string; status?: string };
    } | null;
    onClearBlockedInfo?: () => void;
    onPinDMMessage?: (conversationId: string, messageId: string) => void;
    onUnpinDMMessage?: (conversationId: string, messageId: string) => void;
    onReportDMMessage?: (conversationId: string, messageId: string) => void;
    onSendDMSticker?: (conversationId: string, receiver: string, stickerUrl: string, replyTo?: string) => void;
    onForwardMessage?: (conversationId: string, messageId: string, destinations: ForwardDestination[], caption?: string) => void;
    forwardRooms?: Array<{ name: string; displayName?: string }>;
    jumpTarget?: { conversationId: string; messageId: string; nonce: number } | null;
    onReportSubmitted?: (result: { duplicate: boolean; reportId?: string; message?: string }) => void;
}

const getStatusColor = (status?: string) => {
    switch (status) {
        case 'online': return '#22c55e';
        case 'away': return '#eab308';
        case 'busy': return '#ef4444';
        default: return '#9ca3af';
    }
};

export default function DMFloatingCard({
    isOpen, onClose, onMinimize, currentUser, currentDisplayName, conversations, activeDMConversation,
    dmMessages: allMessages, dmUnreadTotal, onStartDM, onSendDMMessage, onDeleteDM,
    onMarkDMAsRead, onLoadDMMessages, onViewProfile, onReactDM, onDeleteDMMessage,
    onEditDMMessage, onSendDMGif, onDMFileUpload, blockedInfo, onClearBlockedInfo,
    onPinDMMessage, onUnpinDMMessage, onReportDMMessage, onSendDMSticker,
    onForwardMessage, forwardRooms = [], jumpTarget, onReportSubmitted
}: DMFloatingCardProps) {
    const [isMinimized, setIsMinimized] = useState(false);
    const [search, setSearch] = useState('');
    const [activeChat, setActiveChat] = useState<DMConversation | null>(null);

    const dmMessages = React.useMemo(
        () => allMessages.filter(message => message.conversationId === activeChat?._id),
        [allMessages, activeChat?._id],
    );

    // Input states
    // Drafts stay local and are scoped to one conversation.
    const [drafts, setDrafts] = useState<Record<string, string>>({});
    const messageText = activeChat ? drafts[activeChat._id] ?? '' : '';
    const setMessageText = (text: string) => {
        if (!activeChat) return;
        setDrafts(previous => ({ ...previous, [activeChat._id]: text }));
    };
    const [isSending, setIsSending] = useState(false);
    const [replyTo, setReplyTo] = useState<DMMsg | null>(null);
    const displayNameFor = (username: string): string =>
        username === currentUser ? (currentDisplayName || username)
            : username === activeChat?.otherUser.username ? (activeChat.otherUser.displayName || username)
            : (conversations.find(conversation => conversation.otherUser?.username === username)?.otherUser?.displayName || username);

    // Pickers
    const [showEmojiPicker, setShowEmojiPicker] = useState(false);
    const [showGifPicker, setShowGifPicker] = useState(false);
    const [gifSearch, setGifSearch] = useState('');
    const [gifs, setGifs] = useState<GiphyGif[]>([]);
    const [isLoadingGifs, setIsLoadingGifs] = useState(false);
    const [showStickerPicker, setShowStickerPicker] = useState(false);
    const [stickers, setStickers] = useState<GiphyGif[]>([]);
    const [isLoadingStickers, setIsLoadingStickers] = useState(false);
    const appearance = useChatAppearance('dm', isOpen ? activeChat?._id ?? '' : '', currentUser);
    const [pickerId, setPickerId] = useState('');
    const [showPinned, setShowPinned] = useState(false);
    const [forwardingMessage, setForwardingMessage] = useState<DMMsg | null>(null);
    const [reportingMessage, setReportingMessage] = useState<DMMsg | null>(null);
    const lastHandledJumpRef = useRef<number | null>(null);

    // Hover & Edit & Menu
    const [editingMessageId, setEditingMessageId] = useState<string | null>(null);
    const [editMessageText, setEditMessageText] = useState('');
    const [activeMenuId, setActiveMenuId] = useState<string | null>(null);
    const [highlightedPinnedMessageId, setHighlightedPinnedMessageId] = useState<string | null>(null);
    const menuAnchor = useRef<HTMLElement | null>(null);
    const [reactionTarget, setReactionTarget] = useState<string | null>(null);

    const [dmTypingUser, setDmTypingUser] = useState<string | null>(null);
    const dmTypingTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);

    // DM Message Search
    const [showDMSearch, setShowDMSearch] = useState(false);
    const [dmSearchQuery, setDmSearchQuery] = useState('');

    // Voice Recording
    const [isRecording, setIsRecording] = useState(false);
    const [recordingDuration, setRecordingDuration] = useState(0);
    const mediaRecorderRef = useRef<MediaRecorder | null>(null);
    const recordingIntervalRef = useRef<ReturnType<typeof setInterval> | null>(null);

    const messagesEndRef = useRef<HTMLDivElement>(null);
    const chatContainerRef = useRef<HTMLDivElement>(null);
    const messageRefs = useRef<Map<string, HTMLDivElement>>(new Map());
    const inputRef = useRef<HTMLTextAreaElement>(null);
    const fileInputRef = useRef<HTMLInputElement>(null);
    const { darkMode } = useDarkMode();
    const { formatTime, formatRelativeTimestamp } = useLanguageRegion();

    useEffect(() => {
        setReplyTo(null);
        setActiveMenuId(null);
        setReactionTarget(null);
        setShowStickerPicker(false);
        setShowGifPicker(false);
        setShowEmojiPicker(false);
        setDmTypingUser(null);
        setShowPinned(false);
        setShowDMSearch(false);
        setDmSearchQuery('');
        if (inputRef.current) inputRef.current.style.height = 'auto';
        return () => {
            if (dmTypingTimeoutRef.current) clearTimeout(dmTypingTimeoutRef.current);
        };
    }, [activeChat?._id]);

    const handleBackToChats = () => {
        setActiveChat(null);
        setShowDMSearch(false);
        setDmSearchQuery('');
        onClearBlockedInfo?.();
    };

    useEffect(() => {
        const reset = ({ conversationId }: { conversationId: string }) => {
            if (activeChat?._id !== conversationId) return;
            setReplyTo(null);
            setEditingMessageId(null);
            setShowPinned(false);
            setShowDMSearch(false);
            setDmSearchQuery('');
        };
        const remove = (data: { conversationId: string }) => {
            reset(data);
            if (activeChat?._id === data.conversationId) setActiveChat(null);
        };
        socket.on('dmConversationCleared', reset);
        socket.on('dmConversationDeleted', remove);
        return () => {
            socket.off('dmConversationCleared', reset);
            socket.off('dmConversationDeleted', remove);
        };
    }, [activeChat?._id]);

    const handleMinimizeToggle = () => {
        setIsMinimized(!isMinimized);
        if (onMinimize) onMinimize();
    };

    useEffect(() => {
        if (isOpen && activeDMConversation) {
            setActiveChat(activeDMConversation);
            onLoadDMMessages(activeDMConversation._id);
            setIsMinimized(false);
        }
    }, [activeDMConversation, isOpen, onLoadDMMessages]);

    // Sync active chat if it exists in conversations (to catch unreadCount updates)
    useEffect(() => {
        if (activeChat) {
            const updated = conversations.find(c => c._id === activeChat._id);
            if (updated && (updated.unreadCount !== activeChat.unreadCount || updated.otherUser !== activeChat.otherUser)) {
                setActiveChat({ ...activeChat, ...updated });
            }
        }
    }, [conversations, activeChat]);

    // Scroll to bottom (only on new messages, not reactions)
    const prevMessageCount = useRef(0);
    useEffect(() => {
        if (dmMessages.length > prevMessageCount.current) {
            messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
        }
        prevMessageCount.current = dmMessages.length;
    }, [dmMessages, isOpen, activeChat]);

    // Mark auto-read
    useEffect(() => {
        if (isOpen && !isMinimized && activeChat && activeChat.unreadCount > 0) {
            onMarkDMAsRead(activeChat._id);
        }
    }, [isOpen, isMinimized, activeChat, activeChat?.unreadCount, onMarkDMAsRead]);

    useEffect(() => {
        const handleDMTyping = (data: { conversationId: string; username: string; isTyping: boolean }) => {
            if (activeChat && data.conversationId === activeChat._id) {
                setDmTypingUser(data.isTyping ? data.username : null);
            }
        };
        socket.on('dmUserTyping', handleDMTyping);
        return () => { socket.off('dmUserTyping', handleDMTyping); };
    }, [activeChat?._id]);

    useEffect(() => {
        const handleClickOutside = () => {
            setActiveMenuId(null);
            setReactionTarget(null);
        };
        if (activeMenuId || reactionTarget) {
            document.addEventListener('click', handleClickOutside);
            return () => document.removeEventListener('click', handleClickOutside);
        }
    }, [activeMenuId, reactionTarget]);

    const card = useOverlay<HTMLDivElement>(isOpen && !isMinimized, () => {
        if (pickerId || reportingMessage || forwardingMessage || editingMessageId) return;
        if (showEmojiPicker || showGifPicker || showStickerPicker) {
            setShowEmojiPicker(false);
            setShowGifPicker(false);
            setShowStickerPicker(false);
        } else if (showDMSearch) {
            setShowDMSearch(false);
        } else if (activeChat || blockedInfo) {
            handleBackToChats();
        } else {
            onClose();
        }
    });

    const pinnedMessages = dmMessages.filter(msg => msg.isPinned);

    const jumpToPinnedMessage = (messageId: string) => {
        const messageElement = messageRefs.current.get(messageId);
        if (!messageElement) return;
        setHighlightedPinnedMessageId(null);
        messageElement.scrollIntoView({ behavior: 'smooth', block: 'center' });
        window.requestAnimationFrame(() => setHighlightedPinnedMessageId(messageId));
        window.setTimeout(() => {
            setHighlightedPinnedMessageId(current => current === messageId ? null : current);
        }, 3000);
    };

    // Jump to a message chosen from search results once its conversation and
    // message window are loaded.
    useEffect(() => {
        if (!jumpTarget || !activeChat || activeChat._id !== jumpTarget.conversationId) return;
        if (lastHandledJumpRef.current === jumpTarget.nonce) return;
        if (!dmMessages.some(msg => msg._id === jumpTarget.messageId)) return;
        lastHandledJumpRef.current = jumpTarget.nonce;
        const timer = window.setTimeout(() => {
            setShowDMSearch(false);
            setDmSearchQuery('');
            jumpToPinnedMessage(jumpTarget.messageId);
        }, 120);
        return () => window.clearTimeout(timer);
    }, [jumpTarget, activeChat, dmMessages]);

    const openChat = (conv: DMConversation) => {
        setActiveChat(conv);
        onLoadDMMessages(conv._id);
        if (conv.unreadCount > 0) {
            onMarkDMAsRead(conv._id);
        }
        setReplyTo(null);
        setActiveMenuId(null);
        setShowEmojiPicker(false);
        setShowGifPicker(false);
        setShowStickerPicker(false);
        setSearch('');
        if (onClearBlockedInfo) onClearBlockedInfo();
    };

    const handleSend = () => {
        if (!messageText.trim() || !activeChat) return;
        setIsSending(true);
        onSendDMMessage(
            activeChat._id,
            messageText.trim(),
            activeChat.otherUser.username,
            'text',
            null,
            replyTo ? replyTo._id : undefined
        );
        setMessageText('');
        setReplyTo(null);
        if (inputRef.current) {
            inputRef.current.style.height = 'auto';
        }

        // Immediately stop typing indicator
        if (dmTypingTimeoutRef.current) clearTimeout(dmTypingTimeoutRef.current);
        socket.emit('dmTyping', {
            conversationId: activeChat._id,
            receiverUsername: activeChat.otherUser.username,
            isTyping: false
        });

        setTimeout(() => setIsSending(false), 200);
        inputRef.current?.focus();
    };

    const handleFileSelect = async (e: React.ChangeEvent<HTMLInputElement>) => {
        const file = e.target.files?.[0];
        if (!file || !activeChat) return;
        if (file.size > 30 * 1024 * 1024) {
            alert('File size must be less than 30MB');
            return;
        }
        await onDMFileUpload(activeChat._id, activeChat.otherUser.username, file);
        if (fileInputRef.current) fileInputRef.current.value = '';
    };

    const searchGifs = async (query: string) => {
        if (!GIPHY_API_KEY) {
            setGifs([]);
            return;
        }

        setIsLoadingGifs(true);
        try {
            setGifs(await searchGiphy(query, 'gifs', 20));
        } catch (e) {
            console.error(e);
            setGifs([]);
        } finally {
            setIsLoadingGifs(false);
        }
    };

    const handleSendGif = (gif: GiphyGif) => {
        if (!activeChat) return;
        if (!gif.url) return;
        const gifData = {
            width: gif.width,
            height: gif.height,
            preview: gif.preview,
        };
        onSendDMGif(activeChat._id, activeChat.otherUser.username, gif.url, gifData, replyTo?._id);
        setReplyTo(null);
        setShowGifPicker(false);
        setGifSearch('');
    };

    const searchStickers = async () => {
        setIsLoadingStickers(true);
        try {
            setStickers(await searchGiphy('', 'stickers', 24));
        } catch (e) {
            console.error(e);
            setStickers([]);
        } finally {
            setIsLoadingStickers(false);
        }
    };

    const handleSendSticker = (stickerUrl?: string) => {
        if (!stickerUrl || !activeChat || !onSendDMSticker) return;
        onSendDMSticker(activeChat._id, activeChat.otherUser.username, stickerUrl, replyTo?._id);
        setReplyTo(null);
        setShowStickerPicker(false);
    };

    const openMessageMenu = (msg: DMMsg, event: React.MouseEvent<HTMLButtonElement>) => {
        event.stopPropagation();
        menuAnchor.current = event.currentTarget;
        setReactionTarget(null);
        setActiveMenuId(previous => previous === msg._id ? null : msg._id);
    };

    const handleEditSave = (msgId: string) => {
        if (!activeChat || !editMessageText.trim()) return;
        onEditDMMessage(activeChat._id, msgId, editMessageText.trim());
        setEditingMessageId(null);
        setEditMessageText('');
    };

    const handleCopyText = (text: string) => {
        navigator.clipboard.writeText(text);
        setActiveMenuId(null);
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
        if (recordingIntervalRef.current) clearInterval(recordingIntervalRef.current);
        recordingIntervalRef.current = null;
        setIsRecording(false);
        setRecordingDuration(0);
    }, []);

    useEffect(() => discardRecording, [discardRecording, isOpen, isMinimized, activeChat?._id]);

    const startVoiceRecording = async () => {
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
            recordingIntervalRef.current = setInterval(() => setRecordingDuration(prev => prev + 1), 1000);

            mediaRecorder.ondataavailable = (e) => {
                if (e.data.size > 0) audioChunks.push(e.data);
            };

            mediaRecorder.onstop = () => {
                const send = sendRequested.current;
                discardRecording();
                if (!send) return;
                const mimeType = (mediaRecorder.mimeType || audioChunks.find(chunk => chunk.type)?.type || 'audio/webm')
                    .split(';')[0];
                const audioBlob = new Blob(audioChunks, { type: mimeType });
                if (audioBlob.size > 0 && activeChat) {
                    const extension = mimeType === 'audio/mp4' ? 'mp4' : mimeType === 'audio/ogg' ? 'ogg' : 'webm';
                    const file = new File([audioBlob], `voice.${extension}`, { type: mimeType });
                    onDMFileUpload(activeChat._id, activeChat.otherUser.username, file);
                }
            };

            mediaRecorder.start();
            setIsRecording(true);
        } catch {
            if (recordingRequest.current !== request) return;
            acquired?.getTracks().forEach(track => track.stop());
            discardRecording();
            alert('Could not start recording. Check microphone permissions and browser support.');
        }
    };

    const stopVoiceRecording = () => {
        const recorder = mediaRecorderRef.current;
        if (recorder?.state !== 'recording') return;
        sendRequested.current = true;
        recorder.stop();
    };

    const cancelVoiceRecording = discardRecording;

    const filteredConversations = conversations.filter((c) =>
        c.otherUser && (
            c.otherUser.username.toLowerCase().includes(search.toLowerCase()) ||
            c.otherUser.displayName?.toLowerCase().includes(search.toLowerCase())
        )
    );

    const showBlockedPanel = Boolean(blockedInfo && activeChat?.otherUser.username !== blockedInfo.targetUsername);

    if (!isOpen) return null;


    if (isMinimized) {
        return (
            <div
                className="orbit-minimized fixed right-2 max-w-full w-64 h-12 rounded-t-xl shadow-[0_-4px_15px_rgba(0,0,0,0.1)] border border-b-0 cursor-pointer overflow-hidden flex items-center justify-between px-4 z-50 transition-colors"
                style={{ backgroundColor: 'var(--bg-primary)', borderColor: 'var(--border-color)' }}
                onClick={handleMinimizeToggle}
            >
                <div className="flex items-center gap-2">
                    <MessageCircle className="w-5 h-5" style={{ color: 'var(--accent-color)' }} />
                    <span className="font-semibold text-sm" style={{ color: 'var(--text-primary)' }}>Messages</span>
                    {dmUnreadTotal > 0 && (
                        <span className="bg-red-500 text-white text-xs font-bold px-1.5 py-0.5 rounded-full ml-1">
                            {dmUnreadTotal > 99 ? '99+' : dmUnreadTotal}
                        </span>
                    )}
                </div>
                <div className="flex items-center gap-2">
                    <button className="p-1 hover:bg-black/10 dark:hover:bg-white/10 rounded" onClick={(e) => { e.stopPropagation(); handleMinimizeToggle(); }} aria-label="Maximize"><Maximize2 className="w-4 h-4" /></button>
                    <button className="p-1 hover:bg-black/10 dark:hover:bg-white/10 rounded" onClick={(e) => { e.stopPropagation(); onClose(); }} aria-label="Close"><X className="w-4 h-4" /></button>
                </div>
            </div>
        );
    }

    return (
        <div
            ref={card} role="dialog" aria-label="Direct messages" tabIndex={-1}
            className={`orbit-dm fixed z-50 shadow-2xl flex min-h-0 min-w-0 ${activeChat || blockedInfo ? 'orbit-dm-active' : ''}`}
            style={{
                backgroundColor: 'var(--bg-primary)',
                borderColor: 'var(--border-color)',
                borderBottomWidth: 0
            }}
        >
            {/* LEFT PANEL: Conversation List */}
            <div
                className={`flex flex-col h-full shrink-0 transition-all overflow-hidden rounded-tl-xl ${
                    (activeChat || blockedInfo) ? 'hidden lg:flex lg:w-1/3 border-r' : 'w-full'
                }`}
                style={{ borderColor: 'var(--border-color)' }}
            >
                <div className="p-3 border-b flex items-center justify-between" style={{ borderColor: 'var(--border-color)' }}>
                    <div className="flex items-center gap-2">
                        <MessageCircle className="w-5 h-5" style={{ color: 'var(--accent-color)' }} />
                        <h3 className="font-semibold text-sm" style={{ color: 'var(--text-primary)' }}>Chats</h3>
                    </div>
                    <div className="flex items-center gap-1">
                        <button className="p-1.5 rounded-lg hover:bg-black/5 dark:hover:bg-white/5 transition-colors" onClick={handleMinimizeToggle} aria-label="Minimize"><Minimize2 className="w-4 h-4" /></button>
                        <button className="p-1.5 rounded-lg hover:bg-black/5 dark:hover:bg-white/5 transition-colors" onClick={onClose} aria-label="Close"><X className="w-4 h-4" /></button>
                    </div>
                </div>

                <div className="p-2 border-b" style={{ borderColor: 'var(--border-color)' }}>
                    <div className="relative">
                        <Search className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2" style={{ color: 'var(--text-muted)' }} />
                        <input
                            type="text"
                            aria-label="Search conversations" placeholder="Search users..."
                            value={search}
                            onChange={(e) => setSearch(e.target.value)}
                            className="w-full pl-9 pr-3 py-1.5 text-sm rounded-lg outline-none transition-colors border"
                            style={{ backgroundColor: 'var(--bg-secondary)', color: 'var(--text-primary)', borderColor: 'var(--border-color)' }}
                        />
                    </div>
                </div>

                <div className="flex-1 overflow-y-auto">
                    {conversations.length === 0 ? (
                        <div className="p-8 text-center text-sm" style={{ color: 'var(--text-muted)' }}>
                            No messages yet
                        </div>
                    ) : filteredConversations.length === 0 ? (
                        <p role="status" className="p-5 text-center text-sm">No matching conversations</p>
                    ) : filteredConversations.map((conv) => (
                        <div role="button" tabIndex={0} aria-current={activeChat?._id === conv._id ? 'true' : undefined}
                            onKeyDown={event => {
                                if (event.key === 'Enter' || event.key === ' ') {
                                    event.preventDefault();
                                    openChat(conv);
                                }
                            }}
                            key={conv._id}
                            onClick={() => openChat(conv)}
                            className={`relative p-3 flex items-center gap-3 cursor-pointer transition-colors border-b last:border-0 group select-none ${activeChat?._id === conv._id ? '' : 'hover-bg-secondary'}`}
                            style={{
                                backgroundColor: activeChat?._id === conv._id ? 'var(--bg-tertiary)' : 'transparent',
                                borderColor: 'var(--border-color)'
                            }}
                        >
                            <div className="relative shrink-0 w-10 h-10">
                                {conv.otherUser.avatar ? (
                                    <img src={conv.otherUser.avatar} alt={conv.otherUser.username} className="w-10 h-10 rounded-full object-cover border" style={{ borderColor: 'var(--border-color)' }} />
                                ) : (
                                    <div className="w-10 h-10 rounded-full flex items-center justify-center font-bold text-lg text-white" style={{ backgroundColor: 'var(--accent-color)' }}>
                                        {conv.otherUser.username.charAt(0).toUpperCase()}
                                    </div>
                                )}
                                <div
                                    className="absolute -bottom-1 -right-1 w-3.5 h-3.5 rounded-full border-2"
                                    style={{ backgroundColor: getStatusColor(conv.otherUser.status), borderColor: 'var(--bg-primary)' }}
                                />
                            </div>

                            <div className="flex-1 min-w-0 pr-6">
                                <div className="flex justify-between items-center mb-0.5">
                                    <span className="flex min-w-0 items-center gap-1 text-sm font-medium" style={{ color: 'var(--text-primary)' }}>
                                        <span className="truncate">{conv.otherUser.displayName || conv.otherUser.username}</span>
                                    </span>
                                    <span className="text-[10px] shrink-0 ml-2" style={{ color: 'var(--text-muted)' }}>
                                        {conv.lastMessageAt ? formatRelativeTimestamp(conv.lastMessageAt) : null}
                                    </span>
                                </div>
                                <div className="flex items-center gap-1.5 overflow-hidden">
                                    {conv.lastMessageSender === currentUser && (
                                        <CheckCheck className="w-3 h-3 shrink-0" style={{ color: 'var(--accent-color)' }} />
                                    )}
                                    <p className="text-xs truncate max-w-[120px]" style={{ color: conv.unreadCount > 0 ? 'var(--text-primary)' : 'var(--text-secondary)', fontWeight: conv.unreadCount > 0 ? 600 : 400 }}>
                                        {conv.lastMessage || (conv.lastMessageSender ? 'Sent a file' : 'No messages')}
                                    </p>
                                </div>
                            </div>

                            {conv.unreadCount > 0 && (
                                <div className="absolute right-3 top-1/2 -translate-y-1/2 bg-blue-500 text-white text-[10px] font-bold px-1.5 py-0.5 rounded-full">
                                    {conv.unreadCount > 99 ? '99+' : conv.unreadCount}
                                </div>
                            )}
                        </div>
                    ))}
                </div>
            </div>

            {/* RIGHT PANEL: Blocked State */}
            {showBlockedPanel && blockedInfo && (
                <div className="flex flex-col h-full min-h-0 min-w-0 w-full lg:w-2/3 relative overflow-hidden sm:rounded-tr-xl" style={{ backgroundColor: 'var(--bg-secondary)' }}>
                    {/* Blocked Header */}
                    <div className="p-3 border-b flex justify-between items-center gap-2 shrink-0" style={{ borderColor: 'var(--border-color)', backgroundColor: 'var(--bg-primary)' }}>
                        <div className="flex items-center gap-3 min-w-0 flex-1">
                            <button type="button" onClick={handleBackToChats} aria-label="Go back" title="Back to chats" className="shrink-0 p-2 rounded-lg hover-bg-secondary" style={{ color: 'var(--text-muted)' }}>
                                <ArrowLeft className="w-5 h-5" />
                            </button>
                            <div className="relative w-8 h-8 shrink-0">
                                {blockedInfo.targetUser?.avatar ? (
                                    <img src={blockedInfo.targetUser.avatar} alt="Avatar" className="w-8 h-8 rounded-full object-cover" />
                                ) : (
                                    <div className="w-8 h-8 rounded-full flex items-center justify-center font-bold text-white text-xs" style={{ backgroundColor: '#ef4444' }}>
                                        {blockedInfo.targetUsername.charAt(0).toUpperCase()}
                                    </div>
                                )}
                            </div>
                            <div className="min-w-0">
                                <div className="font-semibold text-sm truncate" style={{ color: 'var(--text-primary)' }}>
                                    {blockedInfo.targetUser?.displayName || blockedInfo.targetUsername}
                                </div>
                                <div className="text-[10px] text-red-500 font-medium">
                                    {blockedInfo.direction === 'privacy' ? 'Messaging unavailable' : 'Blocked'}
                                </div>
                            </div>
                        </div>
                    </div>

                    {/* Blocked Message Body */}
                    <div className="flex-1 min-h-0 min-w-0 overflow-y-auto flex flex-col items-center p-3 sm:p-6 lg:p-8 text-center break-words">
                        <div className="w-12 h-12 sm:w-16 sm:h-16 shrink-0 rounded-full flex items-center justify-center mt-auto mb-3" style={{ backgroundColor: 'rgba(239,68,68,0.1)' }}>
                            <Ban className="w-8 h-8 text-red-500" />
                        </div>
                        <p className="text-base font-semibold mb-2" style={{ color: 'var(--text-primary)' }}>
                            {blockedInfo.direction === 'blockedByYou'
                                ? 'You have blocked this user'
                                : blockedInfo.direction === 'blockedByTarget'
                                    ? 'This user has blocked you'
                                    : 'Messaging unavailable'}
                        </p>
                        <p className="text-sm mb-auto max-w-full" style={{ color: 'var(--text-muted)' }}>
                            {blockedInfo.direction === 'blockedByYou'
                                ? 'Unblock them from their profile to send messages.'
                                : blockedInfo.message || "You can't message this user because of their privacy settings."}
                        </p>
                    </div>

                    {/* Disabled Input */}
                    <div className="p-2 sm:p-3 shrink-0 border-t opacity-50 pointer-events-none" style={{ borderColor: 'var(--border-color)', backgroundColor: 'var(--bg-primary)' }}>
                        <div className="flex items-center gap-2">
                            <input
                                type="text"
                                placeholder="You can't message this user"
                                disabled
                                className="flex-1 min-w-0 w-full rounded-full px-3 py-2 text-sm cursor-not-allowed border"
                                style={{ backgroundColor: 'var(--bg-secondary)', color: 'var(--text-muted)', borderColor: 'var(--border-color)' }}
                            />
                            <button disabled className="p-2 shrink-0 bg-gray-400 text-white rounded-full cursor-not-allowed">
                                <Send className="w-4 h-4" />
                            </button>
                        </div>
                    </div>
                </div>
            )}

            {/* RIGHT PANEL: Active Chat */}
            {activeChat && !showBlockedPanel && (
                <div className="flex flex-col h-full min-h-0 min-w-0 w-full lg:w-2/3 relative overflow-visible" style={{ backgroundColor: 'var(--bg-secondary)' }}>

                    {pickerId === activeChat._id && (
                        <AppearancePicker chat={appearance} close={() => setPickerId('')} />
                    )}
                    {/* Chat Header */}
                    <div className="orbit-dm-header p-2 border-b flex flex-col gap-2 shrink-0" style={{ borderColor: 'var(--border-color)', backgroundColor: 'var(--bg-primary)' }}>
                        <div className="flex justify-between items-center">
                            <div className="flex items-center gap-2 min-w-0 cursor-pointer hover:opacity-80 transition-opacity" tabIndex={0} role="button"
                                onKeyDown={e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); e.currentTarget.click(); } }} onClick={() => onViewProfile && onViewProfile(activeChat.otherUser.username)}>
                                <div className="relative w-8 h-8 shrink-0">
                                    {activeChat.otherUser.avatar ? (
                                        <img src={activeChat.otherUser.avatar} alt="Avatar" className="w-8 h-8 rounded-full object-cover" />
                                    ) : (
                                        <div className="w-8 h-8 rounded-full flex items-center justify-center font-bold text-white text-xs" style={{ backgroundColor: 'var(--accent-color)' }}>
                                            {activeChat.otherUser.username.charAt(0).toUpperCase()}
                                        </div>
                                    )}
                                    <div className="absolute -bottom-0.5 -right-0.5 w-2.5 h-2.5 rounded-full border-2" style={{ backgroundColor: getStatusColor(activeChat.otherUser.status), borderColor: 'var(--bg-primary)' }} />
                                </div>
                                <div className="min-w-0">
                                    <div className="flex items-center gap-1.5 text-sm font-semibold" style={{ color: 'var(--text-primary)' }}>
                                        <span className="truncate">{activeChat.otherUser.displayName || activeChat.otherUser.username}</span>
                                    </div>
                                    <div className="text-[10px]" style={{ color: 'var(--text-secondary)' }}>
                                        {activeChat.otherUser.status === 'online' ? 'Active now' : 'Offline'}
                                    </div>
                                </div>
                            </div>
                            <div className="flex shrink-0">
                                <details key={activeChat._id} className="relative"
                                    onBlur={event => {
                                        if (!event.currentTarget.contains(event.relatedTarget)) event.currentTarget.open = false;
                                    }}
                                    onKeyDown={event => { if (event.key === 'Escape') { event.currentTarget.open = false; event.stopPropagation(); } }}>
                                    <summary className="p-1.5 cursor-pointer list-none" aria-label="Conversation menu"
                                        style={{ color: 'var(--text-muted)' }}><MoreVertical size={16} /></summary>
                                    <div className="absolute right-0 top-full z-50 max-h-[60dvh] overflow-y-auto w-48 rounded-xl border p-1 shadow-xl text-sm theme-menu"
                                        style={{ backgroundColor: 'var(--bg-primary)', borderColor: 'var(--border-color)', color: 'var(--text-primary)' }}>
                                        {[
                                            { label: 'View Profile', action: () => onViewProfile?.(activeChat.otherUser.username) },
                                            { label: 'Search Messages', action: () => setShowDMSearch(true) },
                                            { label: 'Pinned Messages', disabled: !pinnedMessages.length, action: () => setShowPinned(true) },
                                            ...(appearance.current?.canEdit ? [{ label: 'Chat Appearance', action: () => setPickerId(activeChat._id) }] : []),
                                            { label: 'Clear Chat', action: () => {
                                                if (window.confirm('Clear your message history? The chat will stay in your list. This cannot be undone.')) {
                                                    socket.emit('clearDMConversation', { conversationId: activeChat._id });
                                                }
                                            } },
                                            { label: 'Delete Chat', action: () => onDeleteDM(activeChat._id) },
                                            { label: 'Report User', action: () => onViewProfile?.(activeChat.otherUser.username, true) },
                                        ].map(item => (
                                            <button key={item.label} type="button" disabled={'disabled' in item && !!item.disabled}
                                                className="block w-full rounded-lg px-3 py-2 text-left hover:bg-blue-500/15 disabled:opacity-40"
                                                onClick={event => {
                                                    event.currentTarget.closest('details')?.removeAttribute('open');
                                                    item.action();
                                                }}>{item.label}</button>
                                        ))}
                                    </div>
                                </details>
                                <button
                                    className="p-1.5 rounded-lg transition-colors"
                                    style={{ color: 'var(--text-muted)' }}
                                    onClick={() => window.dispatchEvent(new CustomEvent('openDMAdvancedSearch', {
                                        detail: {
                                            conversationId: activeChat._id,
                                            label: activeChat.otherUser.displayName || activeChat.otherUser.username,
                                            otherUser: activeChat.otherUser,
                                        },
                                    }))}
                                    title="Advanced search"
                                    aria-label="Advanced search in this conversation"
                                >
                                    <Filter className="w-4 h-4" />
                                </button>
                                <button
                                    className="p-1.5 rounded-lg transition-colors"
                                    style={{ color: showDMSearch ? 'var(--accent-color)' : 'var(--text-muted)' }}
                                    onClick={() => { setShowDMSearch(!showDMSearch); setDmSearchQuery(''); }}
                                    title="Search messages"
                                    aria-label="Search messages"
                                >
                                    <Search className="w-4 h-4" />
                                </button>
                                <button
                                    className="p-1.5 rounded-lg transition-colors"
                                    style={{ color: 'var(--text-muted)' }}
                                    onClick={handleBackToChats}
                                    aria-label="Go back"
                                >
                                    <ArrowLeft className="w-4 h-4" />
                                </button>
                                <button onClick={onClose} aria-label="Close direct messages" className="lg:hidden">
                                    <X className="w-4 h-4" />
                                </button>
                            </div>
                        </div>
                        {showDMSearch && (
                            <div className="flex items-center gap-2">
                                <div className="relative flex-1">
                                    <Search className="w-3.5 h-3.5 absolute left-2.5 top-1/2 -translate-y-1/2" style={{ color: 'var(--text-muted)' }} />
                                    <input
                                        type="text"
                                        placeholder="Search messages..."
                                        value={dmSearchQuery}
                                        onChange={(e) => setDmSearchQuery(e.target.value)}
                                        className="w-full pl-8 pr-3 py-1.5 text-xs rounded-lg outline-none border"
                                        style={{ backgroundColor: 'var(--bg-secondary)', color: 'var(--text-primary)', borderColor: 'var(--border-color)' }}
                                        autoFocus
                                    />
                                </div>
                                {dmSearchQuery && (
                                    <span className="text-[10px] shrink-0" style={{ color: 'var(--text-muted)' }}>
                                        {dmMessages.filter(m => m.message.toLowerCase().includes(dmSearchQuery.toLowerCase())).length} results
                                    </span>
                                )}
                                <button aria-label="Close message search" onClick={() => { setShowDMSearch(false); setDmSearchQuery(''); }} className="p-1 rounded" style={{ color: 'var(--text-muted)' }}>
                                    <X className="w-3.5 h-3.5" />
                                </button>
                            </div>
                        )}
                    </div>

                    {/* Pinned messages bar */}
                    {pinnedMessages.length > 0 && (
                        <div className="shrink-0 border-b px-3 py-1.5" style={{ borderColor: 'var(--border-color)', backgroundColor: 'var(--pinned-bg)' }}>
                            <button onClick={() => setShowPinned(!showPinned)} className="flex w-full items-center gap-2 text-xs font-medium" style={{ color: 'var(--pinned-text)' }}>
                                <Pin className="h-3.5 w-3.5" />
                                {pinnedMessages.length} {pinnedMessages.length === 1 ? 'pinned message' : 'pinned messages'}
                            </button>
                            {showPinned && (
                                <div className="mt-1 max-h-28 space-y-1 overflow-y-auto">
                                    {pinnedMessages.map(pinned => (
                                        <button
                                            key={pinned._id}
                                            onClick={() => jumpToPinnedMessage(pinned._id)}
                                            className="block w-full truncate rounded px-2 py-1 text-left text-xs"
                                            style={{ backgroundColor: 'var(--bg-primary)', color: 'var(--text-primary)' }}
                                        >
                                            <span className="font-semibold">{pinned.sender}:</span>{' '}
                                            {pinned.messageType === 'text' ? pinned.message.substring(0, 60) : `[${pinned.messageType || 'media'}]`}
                                        </button>
                                    ))}
                                </div>
                            )}
                        </div>
                    )}

                    {appearance.error && appearance.connected && (
                        <button className="py-1 text-xs text-blue-400" onClick={appearance.retry}>
                            Background unavailable · Retry
                        </button>
                    )}
                    {/* Messages Area */}
                    <div
                        ref={chatContainerRef}
                        className="flex-1 min-h-0 overflow-y-auto overscroll-contain overflow-x-hidden p-3 space-y-4 relative"
                        style={{ backgroundColor: 'var(--bg-secondary)', ...appearance.style }}
                    >
                        {dmMessages.length === 0 ? (
                            <div className="flex flex-col items-center justify-center h-full text-center" style={{ color: 'var(--text-muted)' }}>
                                <MessageCircle className="w-12 h-12 mb-3 opacity-20" />
                                <p className="text-sm">No messages yet.</p>
                                <p className="text-xs">Say hello to {activeChat.otherUser.username}!</p>
                            </div>
                        ) : (
                            (dmSearchQuery
                                ? dmMessages.filter(m => m.message.toLowerCase().includes(dmSearchQuery.toLowerCase()))
                                : dmMessages
                            ).map((msg, index) => {
                                const isMine = msg.sender === currentUser;
                                const quickReactions = ['👍', '❤️', '😂', '😮', '😢', '🎉'];

                                return (
                                    <div
                                        key={msg._id}
                                        ref={(el: HTMLDivElement | null) => {
                                            if (el) {
                                                messageRefs.current.set(msg._id, el);
                                            } else {
                                                messageRefs.current.delete(msg._id);
                                            }
                                        }}
                                        className={`flex flex-col ${isMine ? 'items-end' : 'items-start'} max-w-full group ${highlightedPinnedMessageId === msg._id ? 'animate-message-highlight animate-message-highlight-pulse' : ''}`}
                                    >


                                        {/* Message Bubble Wrapper */}
                                        <div className="orbit-dm-bubble relative flex flex-col gap-1 min-w-0">
                                            {/* Three-dot menu (left of mine, right of theirs) */}
                                            <div className={`orbit-dm-actions absolute top-0 ${isMine ? 'right-full mr-1' : 'left-full ml-1'}`}>
                                                <button onClick={event => openMessageMenu(msg, event)}
                                                    className="grid size-10 place-items-center rounded-full hover-bg-menu"
                                                    aria-label="Direct message options" aria-expanded={activeMenuId === msg._id || reactionTarget === msg._id}>
                                                    <MoreVertical className="w-4 h-4" />
                                                </button>
                                            {reactionTarget === msg._id && menuAnchor.current && (
                                                <MessagePopover anchor={menuAnchor.current} label="More reactions" picker close={() => setReactionTarget(null)}>
                                                    <EmojiPanel onPick={({ emoji }) => {
                                                        const selected = msg.reactions?.some(r => r.emoji === emoji && r.users.includes(currentUser));
                                                        onReactDM(activeChat._id, msg._id, emoji, selected ? 'remove' : 'add');
                                                        setReactionTarget(null);
                                                    }} />
                                                </MessagePopover>
                                            )}
                                            {activeMenuId === msg._id && menuAnchor.current && (
                                                <MessagePopover anchor={menuAnchor.current} label="Direct message options" close={() => setActiveMenuId(null)}>
                                                    {/* Quick Reactions Row */}
                                                    <div className="px-3 py-2 border-b" style={{ borderColor: 'var(--border-color)' }}>
                                                        <div className="flex justify-between">
                                                            {quickReactions.map((emoji) => {
                                                                const hasReacted = msg.reactions?.some(r => r.emoji === emoji && r.users.includes(currentUser));
                                                                return (
                                                                    <button
                                                                        key={emoji} aria-pressed={!!hasReacted}
                                                                        onClick={() => { onReactDM(activeChat._id, msg._id, emoji, hasReacted ? 'remove' : 'add'); setActiveMenuId(null); }}
                                                                        className={`text-base hover:scale-125 transition-transform ${hasReacted ? 'scale-110 opacity-100' : 'opacity-70'}`}
                                                                    >
                                                                        {emoji}
                                                                    </button>
                                                                );
                                                            })}
                                                        </div>
                                                    </div>

                                                    {/* More reactions */}
                                                    <button
                                                        onClick={() => { setReactionTarget(msg._id); setActiveMenuId(null); }}
                                                        className="w-full px-4 py-2 text-sm flex items-center gap-2 transition-colors hover:opacity-80"
                                                        style={{ color: 'var(--text-primary)' }}
                                                    >
                                                        <Smile className="w-4 h-4" /> More reactions
                                                    </button>

                                                    <button
                                                        onClick={() => { setReplyTo(msg); setActiveMenuId(null); }}
                                                        className="w-full px-4 py-2 text-sm flex items-center gap-2 transition-colors hover:opacity-80"
                                                        style={{ color: 'var(--text-primary)' }}
                                                    >
                                                        <Reply className="w-4 h-4" /> Reply
                                                    </button>

                                                    <button
                                                        onClick={() => handleCopyText(msg.message)}
                                                        className="w-full px-4 py-2 text-sm flex items-center gap-2 transition-colors hover:opacity-80"
                                                        style={{ color: 'var(--text-primary)' }}
                                                    >
                                                        <Copy className="w-4 h-4" /> Copy text
                                                    </button>

                                                    <button
                                                        onClick={() => { setForwardingMessage(msg); setActiveMenuId(null); }}
                                                        className="w-full px-4 py-2 text-sm flex items-center gap-2 transition-colors hover:opacity-80"
                                                        style={{ color: 'var(--text-primary)' }}
                                                    >
                                                        <Forward className="w-4 h-4" /> Forward
                                                    </button>

                                                    {msg.isPinned ? (
                                                        <button onClick={() => { onUnpinDMMessage?.(activeChat._id, msg._id); setActiveMenuId(null); }}
                                                            className="w-full px-4 py-2 text-sm flex items-center gap-2 transition-colors hover:opacity-80"
                                                            style={{ color: 'var(--text-primary)' }}>
                                                            <PinOff className="w-4 h-4" /> Unpin
                                                        </button>
                                                    ) : (
                                                        <button onClick={() => { onPinDMMessage?.(activeChat._id, msg._id); setActiveMenuId(null); }}
                                                            className="w-full px-4 py-2 text-sm flex items-center gap-2 transition-colors hover:opacity-80"
                                                            style={{ color: 'var(--text-primary)' }}>
                                                            <Pin className="w-4 h-4" /> Pin
                                                        </button>
                                                    )}

                                                    {!isMine && (
                                                        <button
                                                            onClick={() => { setReportingMessage(msg); setActiveMenuId(null); }}
                                                            className="w-full px-4 py-2 text-sm flex items-center gap-2 text-orange-600 transition-colors hover:opacity-80"
                                                        >
                                                            <Flag className="w-4 h-4" /> Report
                                                        </button>
                                                    )}

                                                    {isMine && msg.messageType === 'text' && (
                                                        <button
                                                            onClick={() => { setEditingMessageId(msg._id); setEditMessageText(msg.message); setActiveMenuId(null); }}
                                                            className="w-full px-4 py-2 text-sm flex items-center gap-2 transition-colors hover:opacity-80"
                                                            style={{ color: 'var(--text-primary)' }}
                                                        >
                                                            <Edit2 className="w-4 h-4" /> Edit
                                                        </button>
                                                    )}

                                                    {isMine && (
                                                        <button
                                                            onClick={() => { onDeleteDMMessage(activeChat._id, msg._id); setActiveMenuId(null); }}
                                                            className="w-full px-4 py-2 text-sm flex items-center gap-2 text-red-500 transition-colors hover:opacity-80"
                                                        >
                                                            <Trash2 className="w-4 h-4" /> Delete
                                                        </button>
                                                    )}
                                                </MessagePopover>
                                            )}
                                        </div>

                                            {/* Message Bubble */}
                                            <div
                                                className={`rounded-2xl px-3 py-2 text-sm relative break-words overflow-hidden shadow-sm min-w-0 ${isMine
                                                    ? 'bg-blue-500 text-white rounded-tr-none'
                                                    : 'rounded-tl-none'
                                                    }`}
                                                style={!isMine ? { backgroundColor: 'var(--bg-primary)', border: '1px solid var(--border-color)', color: 'var(--text-primary)', wordBreak: 'break-word' } : { wordBreak: 'break-word' }}
                                            >
                                                {!isMine && (
                                                    <div className="mb-0.5 flex flex-wrap items-center gap-1 text-[11px] font-medium" style={{ color: 'var(--text-secondary)' }}>
                                                        <span>{displayNameFor(msg.sender)}</span>
                                                    </div>
                                                )}
                                                {msg.replyToMessage && (
                                                    <ReplyPreview data={{ ...msg.replyToMessage, sender: displayNameFor(msg.replyToMessage.sender) }} light={isMine} />
                                                )}

                                                {msg.isForwarded && (
                                                    <p className={`mb-1 flex items-center gap-1 text-[10px] font-medium ${isMine ? 'text-blue-100' : ''}`} style={!isMine ? { color: 'var(--text-secondary)' } : {}}>
                                                        <Forward className="h-3 w-3" /> Forwarded{msg.forwardedFrom ? ` · ${displayNameFor(msg.forwardedFrom)}` : ''}
                                                    </p>
                                                )}

                                                {msg.caption && (
                                                    <p className="mb-1 whitespace-pre-wrap break-words text-sm">{msg.caption}</p>
                                                )}

                                                {editingMessageId === msg._id ? (
                                                    <div className="flex gap-2">
                                                        <input
                                                            value={editMessageText}
                                                            onChange={(e) => setEditMessageText(e.target.value)}
                                                            className="rounded px-2 py-1 outline-none text-sm"
                                                            style={{ backgroundColor: isMine ? 'rgba(0,0,0,0.2)' : 'var(--bg-secondary)', color: isMine ? 'white' : 'var(--text-primary)' }}
                                                            autoFocus
                                                            onKeyDown={(e) => { if (e.key === 'Enter') handleEditSave(msg._id); if (e.key === 'Escape') setEditingMessageId(null); }}
                                                        />
                                                        <button aria-label="Save edit" onClick={() => handleEditSave(msg._id)} className="p-1"><Check className="w-4 h-4" /></button>
                                                        <button aria-label="Cancel edit" onClick={() => setEditingMessageId(null)} className="p-1"><X className="w-4 h-4" /></button>
                                                    </div>
                                                ) : (
                                                    <>
                                                        {msg.messageType === 'gif' || msg.messageType === 'sticker' ? (
                                                            <ChatImage src={msg.message} alt={msg.messageType === 'sticker' ? 'Sticker' : 'GIF'} />
                                                        ) : msg.messageType === 'image' && msg.fileData?.url ? (
                                                            <a href={resolveMediaUrl(msg.fileData.url)} target="_blank" rel="noopener noreferrer">
                                                                <ChatImage src={resolveMediaUrl(msg.fileData.url)} alt={msg.fileData.originalName || 'Uploaded image'} />
                                                            </a>
                                                        ) : (msg.messageType === 'voice' || (msg.messageType === 'file' && msg.fileData?.mimetype?.startsWith('audio/'))) && msg.fileData?.url ? (
                                                            <div className="flex items-center gap-2 p-1">
                                                                <audio controls preload="metadata" className="max-w-[200px] h-8" style={{ filter: isMine ? 'invert(1)' : 'none' }}>
                                                                    <source src={resolveMediaUrl(msg.fileData.url)} type={msg.fileData.mimetype || 'audio/webm'} />
                                                                </audio>
                                                            </div>
                                                        ) : msg.messageType === 'file' && msg.fileData?.url ? (
                                                            <a href={resolveMediaUrl(msg.fileData.url)} target="_blank" rel="noopener noreferrer" className="flex items-center gap-2 underline">
                                                                <FileIcon className="w-4 h-4" /> {msg.fileData.originalName}
                                                            </a>
                                                        ) : (
                                                            <div className="whitespace-pre-wrap message-text min-w-0">
                                                                <MessageText text={msg.message} />
                                                            </div>
                                                        )}

                                                        {msg.isEdited && <span className="text-[11px] ml-2 italic">edited</span>}

                                                        {/* Timestamp & Read Receipt */}
                                                        <div className={`flex items-center justify-end gap-1 mt-1 ${isMine ? 'text-blue-100' : ''}`}
                                                            style={!isMine ? { color: 'var(--text-muted)' } : {}}
                                                        >
                                                            <span className="text-[11px]">{formatTime(msg.createdAt)}</span>
                                                            {isMine && (
                                                                msg.readAt ? (
                                                                    <CheckCheck className="w-3.5 h-3.5" style={{ color: '#4ADE80' }} />
                                                                ) : msg.deliveredAt ? (
                                                                    <CheckCheck className="w-3.5 h-3.5 opacity-50" />
                                                                ) : (
                                                                    <Check className="w-3.5 h-3.5 opacity-50" />
                                                                )
                                                            )}
                                                        </div>
                                                    </>
                                                )}
                                            </div>

                                            {/* Reactions OUTSIDE the bubble */}
                                            {msg.reactions && msg.reactions.length > 0 && (
                                                <div className={`flex flex-wrap gap-1 mt-1 ${isMine ? 'justify-end' : 'justify-start'}`}>
                                                    {msg.reactions.map(r => (
                                                        <button key={r.emoji} aria-pressed={r.users.includes(currentUser)} className="min-h-8 text-xs px-2 py-1 rounded-full cursor-pointer border"
                                                            style={{ backgroundColor: 'var(--bg-primary)', borderColor: 'var(--border-color)' }}
                                                            onClick={() => onReactDM(activeChat._id, msg._id, r.emoji, r.users.includes(currentUser) ? 'remove' : 'add')}>
                                                            {r.emoji} <span className="text-xs ml-0.5">{r.users.length}</span>
                                                        </button>
                                                    ))}
                                                </div>
                                            )}
                                        </div>
                                    </div>
                                );
                            })
                        )}
                        <div ref={messagesEndRef} />
                    </div>

                    {/* DM Typing Indicator - outside scroll area */}
                    {dmTypingUser && (
                        <div className="px-4 py-1.5 text-xs border-t shrink-0" style={{ color: 'var(--text-muted)', borderColor: 'var(--border-color)', backgroundColor: 'var(--bg-secondary)' }}>
                            <div className="flex items-center gap-2">
                                <div className="flex space-x-1">
                                    <span className="w-1.5 h-1.5 rounded-full typing-dot" style={{ backgroundColor: 'var(--accent-color)' }} />
                                    <span className="w-1.5 h-1.5 rounded-full typing-dot" style={{ backgroundColor: 'var(--accent-color)' }} />
                                    <span className="w-1.5 h-1.5 rounded-full typing-dot" style={{ backgroundColor: 'var(--accent-color)' }} />
                                </div>
                                <span>{dmTypingUser} is typing...</span>
                            </div>
                        </div>
                    )}

                    {/* Floating Pickers */}
                    {showEmojiPicker && (
                        <div className="orbit-dm-picker absolute left-2 z-50 rounded-xl shadow-2xl">
                            <EmojiPanel onPick={({ emoji }) => setMessageText(messageText + emoji)} />
                        </div>
                    )}

                    {showStickerPicker && (
                        <div className="orbit-dm-picker absolute left-2 z-50 shadow-2xl rounded-xl p-3 flex flex-col border" style={{ backgroundColor: 'var(--bg-primary)', borderColor: 'var(--border-color)' }}>
                            <div className="mb-2 flex items-center justify-between">
                                <span className="text-sm font-medium" style={{ color: 'var(--text-primary)' }}>Stickers</span>
                                <button onClick={() => void searchStickers()} className="text-xs" style={{ color: 'var(--text-secondary)' }}>Refresh</button>
                            </div>
                            <div className="flex-1 overflow-y-auto grid grid-cols-3 gap-1 content-start">
                                {!GIPHY_API_KEY ? (
                                    <p className="col-span-3 py-4 text-center text-sm" style={{ color: 'var(--text-muted)' }}>
                                        Stickers are unavailable.
                                    </p>
                                ) : isLoadingStickers ? (
                                    <div className="col-span-3 flex justify-center py-4"><Loader2 className="animate-spin" /></div>
                                ) : stickers.length === 0 ? (
                                    <p className="col-span-3 py-4 text-center text-sm" style={{ color: 'var(--text-muted)' }}>No stickers available.</p>
                                ) : stickers.map((sticker, i) => (
                                    <button type="button" key={sticker.id} onClick={() => handleSendSticker(sticker.url)}
                                      aria-label={`Send sticker ${sticker.title || i + 1}`} className="rounded hover:opacity-80">
                                      <img src={sticker.preview} alt="" loading="lazy" className="w-full h-20 object-contain rounded" />
                                    </button>
                                ))}
                            </div>
                        </div>
                    )}

                    {showGifPicker && (
                        <div className="orbit-dm-picker absolute left-2 z-50 shadow-2xl rounded-xl p-2 flex flex-col border" style={{ backgroundColor: 'var(--bg-primary)', borderColor: 'var(--border-color)' }}>
                            <input type="text" aria-label="Search GIFs" placeholder="Search GIPHY GIFs..." value={gifSearch} onChange={e => { setGifSearch(e.target.value); searchGifs(e.target.value); }} className="w-full p-2 text-sm rounded mb-2 border outline-none" style={{ backgroundColor: 'var(--bg-secondary)', color: 'var(--text-primary)', borderColor: 'var(--border-color)' }} />
                            <div className="flex-1 overflow-y-auto grid grid-cols-2 gap-1 content-start">
                                {!GIPHY_API_KEY ? (
                                    <p className="col-span-2 py-4 text-center text-sm" style={{ color: 'var(--text-muted)' }}>
                                        GIF search is unavailable.
                                    </p>
                                ) : isLoadingGifs ? (
                                    <div className="col-span-2 flex justify-center py-4"><Loader2 className="animate-spin" /></div>
                                ) : gifs.map((g, i) => (
                                    <button type="button" key={g.id} onClick={() => handleSendGif(g)}
                                      aria-label={`Send GIF ${g.title || i + 1}`} className="rounded hover:opacity-80">
                                      <img src={g.preview} alt="" loading="lazy" className="w-full h-24 object-cover rounded" />
                                    </button>
                                ))}
                            </div>
                        </div>
                    )}

                    {/* Input Area */}
                    {blockedInfo && activeChat && blockedInfo.targetUsername === activeChat.otherUser.username ? (
                        <div className="p-3 border-t" style={{ borderColor: 'var(--border-color)', backgroundColor: 'rgba(239,68,68,0.05)' }}>
                            <div className="flex items-center justify-center gap-2 text-red-500 text-sm py-1 min-w-0">
                                <Ban className="w-4 h-4 shrink-0" />
                                <span className="font-medium min-w-0 break-words">
                                    {blockedInfo.message || (
                                        blockedInfo.direction === 'blockedByYou'
                                            ? 'You have blocked this user. Unblock to send messages.'
                                            : blockedInfo.direction === 'blockedByTarget'
                                                ? 'This user has blocked you.'
                                                : "You can't message this user because of their privacy settings."
                                    )}
                                </span>
                            </div>
                        </div>
                    ) : (
                        <div className="orbit-dm-composer p-2 border-t" style={{ borderColor: 'var(--border-color)', backgroundColor: 'var(--bg-primary)' }}>
                            {replyTo && (
                                <div className="mb-2 flex items-center gap-2">
                                    <div className="min-w-0 flex-1">
                                        <ReplyPreview data={{
                                            sender: displayNameFor(replyTo.sender),
                                            message: replyTo.message,
                                            messageType: replyTo.messageType,
                                            fileData: replyTo.fileData,
                                        }} />
                                    </div>
                                    <button onClick={() => setReplyTo(null)} className="p-1 rounded hover:opacity-70" aria-label="Cancel reply"><X className="w-3 h-3" /></button>
                                </div>
                            )}

                            {/* Voice Recording UI */}
                            {isRecording ? (
                                <div className="flex items-center gap-3 py-1">
                                    <div className="flex items-center gap-2 flex-1">
                                        <div className="w-3 h-3 rounded-full bg-red-500 animate-pulse" />
                                        <span className="text-sm font-medium" style={{ color: 'var(--text-primary)' }}>Recording... {recordingDuration}s</span>
                                    </div>
                                    <button onClick={cancelVoiceRecording} className="p-2 rounded-full hover:opacity-80" style={{ color: 'var(--text-muted)' }} title="Cancel">
                                        <X className="w-5 h-5" />
                                    </button>
                                    <button onClick={stopVoiceRecording} className="p-2 bg-red-500 text-white rounded-full hover:bg-red-600 transition-colors" title="Send Voice">
                                        <Send className="w-4 h-4" />
                                    </button>
                                </div>
                            ) : (
                                <div className="orbit-dm-input">
                                    <button aria-label="Add emoji" aria-expanded={showEmojiPicker}
                                        className="p-1.5 transition-colors" style={{ color: 'var(--text-muted)' }}
                                        onClick={() => { setShowEmojiPicker(!showEmojiPicker); setShowGifPicker(false); setShowStickerPicker(false); }}
                                    >
                                        <Smile className="w-5 h-5" />
                                    </button>
                                    <button
                                        className="p-1.5 transition-colors" style={{ color: 'var(--text-muted)' }}
                                        aria-label="Attach file" onClick={() => fileInputRef.current?.click()}
                                    >
                                        <Paperclip className="w-5 h-5" />
                                    </button>
                                    <button
                                        className="p-1 font-bold font-mono border rounded px-1 min-w-[32px] text-center text-xs" style={{ color: 'var(--text-muted)', borderColor: 'var(--border-color)' }}
                                        onClick={() => { setShowGifPicker(!showGifPicker); setShowStickerPicker(false); setShowEmojiPicker(false); searchGifs(''); }}
                                        title="GIFs"
                                    >
                                        GIF
                                    </button>
                                    <button
                                        className="p-1.5 transition-colors" style={{ color: 'var(--text-muted)' }}
                                        onClick={() => { setShowStickerPicker(!showStickerPicker); setShowGifPicker(false); setShowEmojiPicker(false); if (!showStickerPicker) void searchStickers(); }}
                                        title="Stickers"
                                    >
                                        <Sparkles className="w-5 h-5" />
                                    </button>
                                    <button
                                        className="p-1.5 transition-colors" style={{ color: 'var(--text-muted)' }}
                                        onClick={startVoiceRecording}
                                        title="Voice Message"
                                    >
                                        <Mic className="w-5 h-5" />
                                    </button>

                                    <input type="file" ref={fileInputRef} className="hidden" onChange={handleFileSelect} />

                                    <textarea
                                        ref={inputRef}
                                        aria-label="Direct message" placeholder="Message..."
                                        value={messageText}
                                        onChange={(e) => {
                                            setMessageText(e.target.value);
                                            // Auto-resize
                                            e.target.style.height = 'auto';
                                            e.target.style.height = Math.min(e.target.scrollHeight, 100) + 'px';

                                            // Emit typing
                                            if (activeChat) {
                                                socket.emit('dmTyping', {
                                                    conversationId: activeChat._id,
                                                    receiverUsername: activeChat.otherUser.username,
                                                    isTyping: true
                                                });
                                                // Clear previous timeout and set new one to emit stop typing after 2s
                                                if (dmTypingTimeoutRef.current) clearTimeout(dmTypingTimeoutRef.current);
                                                dmTypingTimeoutRef.current = setTimeout(() => {
                                                    socket.emit('dmTyping', {
                                                        conversationId: activeChat._id,
                                                        receiverUsername: activeChat.otherUser.username,
                                                        isTyping: false
                                                    });
                                                }, 2000);
                                            }
                                        }}
                                        onKeyDown={(e) => {
                                            if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                                                e.preventDefault();
                                                handleSend();
                                            }
                                        }}
                                        rows={1}
                                        className="min-w-0 w-full rounded-2xl px-3 py-2 text-sm focus:ring-1 focus:ring-blue-500 outline-none border resize-none"
                                        style={{
                                            backgroundColor: 'var(--bg-secondary)',
                                            color: 'var(--text-primary)',
                                            borderColor: 'var(--border-color)',
                                            maxHeight: '100px',
                                            overflowY: 'auto',
                                            overflowX: 'hidden',
                                        }}
                                    />
                                    <button
                                        onClick={handleSend}
                                        aria-label="Send direct message" disabled={isSending || !messageText.trim()}
                                        className="p-2 bg-blue-500 text-white rounded-full hover:bg-blue-600 disabled:opacity-50 disabled:cursor-not-allowed transition-colors"
                                    >
                                        {isSending ? <Loader2 className="w-4 h-4 animate-spin" /> : <Send className="w-4 h-4 -ml-0.5 mt-0.5" />}
                                    </button>
                                </div>
                            )}
                        </div>
                    )}

                </div>
            )}

            {reportingMessage && activeChat && (
                <ReportMessageDialog
                    message={{
                        _id: reportingMessage._id,
                        sender: reportingMessage.sender,
                        message: reportingMessage.message,
                        messageType: reportingMessage.messageType,
                        fileData: reportingMessage.fileData,
                    }}
                    senderDisplayName={reportingMessage.sender === activeChat.otherUser.username
                        ? (activeChat.otherUser.displayName || activeChat.otherUser.username)
                        : reportingMessage.sender}
                    senderAvatar={reportingMessage.sender === activeChat.otherUser.username ? activeChat.otherUser.avatar : undefined}
                    conversation={{ type: 'dm', id: activeChat._id, label: activeChat.otherUser.displayName || activeChat.otherUser.username }}
                    onClose={() => setReportingMessage(null)}
                    onSubmitted={onReportSubmitted}
                />
            )}

            {forwardingMessage && activeChat && onForwardMessage && (
                <ForwardDialog
                    source={{
                        message: forwardingMessage.message,
                        messageType: forwardingMessage.messageType,
                        fileData: forwardingMessage.fileData,
                        sender: forwardingMessage.sender,
                    }}
                    rooms={forwardRooms}
                    conversations={conversations
                        .filter(conv => conv.otherUser)
                        .map(conv => ({ id: conv._id, label: conv.otherUser.displayName || conv.otherUser.username }))}
                    onClose={() => setForwardingMessage(null)}
                    onSend={(destinations, caption) => onForwardMessage(activeChat._id, forwardingMessage._id, destinations, caption)}
                />
            )}
        </div>
    );
}
