import { useOverlay } from '../utils/useOverlay';
import React, { useState, useEffect, useCallback, useRef } from 'react';
import { Search, X, Filter, ArrowRight, ArrowLeft, Image as ImageIcon, FileText, Film, Mic, Sparkles } from 'lucide-react';
import { useLanguageRegion } from '../pages/_app';
import { resolveMediaUrl } from '../utils/media-url';

export interface SearchMessage {
    _id: string;
    sender: string;
    message: string;
    createdAt: string;
    timestamp?: string;
    messageType?: string;
    fileData?: { url?: string; originalName?: string; mimetype?: string } | null;
    room?: string;
    conversationId?: string;
    conversationType?: 'room' | 'dm';
    contextLabel?: string;
    senderDisplayName?: string;
    senderAvatar?: string;
}

export interface SearchFilters {
    from?: string;
    has?: 'image' | 'file' | 'link' | 'gif' | 'voice';
    before?: string;
    after?: string;
    mentions?: string;
}

export type SearchScope = 'conversation' | 'all';

interface SearchPanelProps {
    isOpen: boolean;
    onClose: () => void;
    results: SearchMessage[];
    onSearch: (query: string, filters: SearchFilters, skip?: number, scope?: SearchScope) => void;
    onJumpToMessage: (message: SearchMessage) => void;
    users: Array<{ name: string; displayName?: string; avatar?: string }>;
    currentUsername: string;
    restrictUserFilters?: boolean;
    isLoading: boolean;
    hasMore: boolean;
    allowAllScope?: boolean;
    initialQuery?: string;
    initialFilters?: SearchFilters;
    initialScope?: SearchScope;
    initialScrollTop?: number;
    onStateChange?: (state: { query: string; filters: SearchFilters; scope: SearchScope; scrollTop: number }) => void;
}

const highlightMatch = (text: string, query: string) => {
    if (!query) return text;
    const parts = text.split(new RegExp(`(${query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')})`, 'gi'));
    return (
        <>
            {parts.map((part, i) =>
                part.toLowerCase() === query.toLowerCase()
                    ? <span key={i} className="bg-yellow-200 dark:bg-yellow-900/50 text-yellow-900 dark:text-yellow-100 px-0.5 rounded">{part}</span>
                    : part
            )}
        </>
    );
};

const mediaLabel = (msg: SearchMessage) => {
    switch (msg.messageType) {
        case 'image': return 'Image';
        case 'gif': return 'GIF';
        case 'sticker': return 'Sticker';
        case 'voice':
        case 'audio': return 'Audio';
        case 'file': return msg.fileData?.originalName ? `File: ${msg.fileData.originalName}` : 'File';
        default:
            if (msg.fileData?.mimetype?.startsWith('video/')) return 'Video';
            return '';
    }
};

export default function SearchPanel({
    isOpen,
    onClose,
    results,
    onSearch,
    onJumpToMessage,
    users,
    currentUsername,
    restrictUserFilters = false,
    isLoading,
    hasMore,
    allowAllScope = false,
    initialQuery = '',
    initialFilters = {},
    initialScope = 'conversation',
    initialScrollTop = 0,
    onStateChange,
}: SearchPanelProps) {
    const { formatDateTime, t } = useLanguageRegion();
    const filterLabels: Record<keyof SearchFilters, string> = {
        from: 'From',
        has: 'Has',
        before: 'Before',
        after: 'After',
        mentions: 'Mentions',
    };
    const [query, setQuery] = useState(initialQuery);
    const [filters, setFilters] = useState<SearchFilters>(initialFilters);
    const [scope, setScope] = useState<SearchScope>(allowAllScope ? initialScope : 'conversation');
    const [activeFilterType, setActiveFilterType] = useState<keyof SearchFilters | null>(null);
    const [filterInput, setFilterInput] = useState('');
    const filterMenuRef = useRef<HTMLDivElement>(null);
    const resultsRef = useRef<HTMLDivElement>(null);
    const scrollRestoredRef = useRef(false);
    const stateRef = useRef({ query, filters, scope, scrollTop: initialScrollTop });
    stateRef.current = { ...stateRef.current, query, filters, scope };

    useEffect(() => {
        const handleClickOutside = (event: MouseEvent) => {
            if (filterMenuRef.current && !filterMenuRef.current.contains(event.target as Node)) {
                setActiveFilterType(null);
            }
        };
        document.addEventListener('mousedown', handleClickOutside);
        return () => document.removeEventListener('mousedown', handleClickOutside);
    }, []);

    // Save the query and filters in the parent so they survive navigation.
    useEffect(() => {
        onStateChange?.({ query, filters, scope, scrollTop: stateRef.current.scrollTop });
    }, [query, filters, scope, onStateChange]);

    // Restore the previous result scroll position when returning from a message.
    useEffect(() => {
        if (scrollRestoredRef.current || isLoading) return;
        if (initialScrollTop > 0 && resultsRef.current && results.length > 0) {
            resultsRef.current.scrollTop = initialScrollTop;
            scrollRestoredRef.current = true;
        }
    }, [initialScrollTop, isLoading, results]);

    const handleSearch = useCallback(() => {
        if (!query.trim() && !Object.values(filters).some(value => Boolean(value?.trim()))) return;
        onSearch(query, filters, 0, scope);
    }, [onSearch, query, filters, scope]);

    const toggleFilter = (type: keyof SearchFilters) => {
        if (activeFilterType === type) {
            setActiveFilterType(null);
        } else {
            // Opening a filter only opens the card. It must not add a value by itself.
            setActiveFilterType(type);
            setFilterInput(restrictUserFilters && (type === 'from' || type === 'mentions') ? '' : filters[type] || '');
        }
    };

    const applyFilter = (type: keyof SearchFilters, value: string) => {
        if (restrictUserFilters && (type === 'from' || type === 'mentions') && value && !users.some(user => user.name === value)) return;
        const newFilters = { ...filters, [type]: value };
        if (!value) delete newFilters[type];
        setFilters(newFilters);
        setActiveFilterType(null);
        setFilterInput('');
        onSearch(query, newFilters, 0, scope);
    };

    const removeFilter = (type: keyof SearchFilters) => {
        const newFilters = { ...filters };
        delete newFilters[type];
        setFilters(newFilters);
        // Keep the result list in step with the chips.
        onSearch(query, newFilters, 0, scope);
    };

    const changeScope = (nextScope: SearchScope) => {
        setScope(nextScope);
        if (query.trim() || Object.values(filters).some(filter => Boolean(filter?.trim()))) {
            onSearch(query, filters, 0, nextScope);
        }
    };

    // One search box matches the username and the display name.
    const userMatches = (user: { name: string; displayName?: string }) => {
        const term = filterInput.trim().toLowerCase().replace(/^@/, '');
        if (!term) return true;
        return user.name.toLowerCase().includes(term)
            || (user.displayName || '').toLowerCase().includes(term);
    };

    // Show the display name in the chip, and the username as a fallback.
    const filterChipValue = (type: keyof SearchFilters, value?: string) => {
        if (!value) return '';
        if (type === 'from' || type === 'mentions') {
            const match = users.find(user => user.name === value);
            if (match) return match.displayName || match.name;
        }
        return value;
    };

    const renderFilterInput = () => {
        if (!activeFilterType) return null;

        switch (activeFilterType) {
            case 'has':
                return (
                    <div className="w-full max-w-full rounded-lg shadow-xl z-50 py-1"
                        style={{ backgroundColor: 'var(--bg-primary)', border: '1px solid var(--border-color)' }}>
                        {['image', 'file', 'link', 'gif', 'voice'].map((opt) => (
                            <button
                                key={opt}
                                type="button"
                                onClick={() => applyFilter('has', opt as any)}
                                className="w-full min-h-10 text-left px-4 py-2.5 text-sm transition-colors hover-bg-secondary capitalize"
                                style={{ color: 'var(--text-primary)' }}
                            >
                                {t(opt)}
                            </button>
                        ))}
                    </div>
                );
            case 'before':
            case 'after':
                return (
                    <div className="w-full max-w-full p-3 rounded-lg shadow-xl z-50"
                        style={{ backgroundColor: 'var(--bg-primary)', border: '1px solid var(--border-color)' }}>
                        <input
                            type="date"
                            aria-label={filterLabels[activeFilterType]}
                            className="w-full min-h-11 p-2 text-base sm:text-sm rounded outline-none"
                            style={{ backgroundColor: 'var(--bg-secondary)', color: 'var(--text-primary)', border: '1px solid var(--border-color)' }}
                            onChange={(e) => applyFilter(activeFilterType, e.target.value)}
                        />
                    </div>
                );
            case 'from':
            case 'mentions':
                const suggestions = users.filter(userMatches);

                return (
                    <div className="w-full rounded-lg shadow-xl z-50 overflow-hidden"
                        style={{ backgroundColor: 'var(--bg-primary)', border: '1px solid var(--border-color)' }}>
                        <input
                            type="text"
                            placeholder={t('Search by username or display name...')}
                            autoFocus
                            className="w-full min-h-11 p-3 text-base sm:text-sm border-b outline-none placeholder:text-xs sm:placeholder:text-sm"
                            style={{ backgroundColor: 'var(--bg-primary)', borderColor: 'var(--border-color)', color: 'var(--text-primary)' }}
                            value={filterInput}
                            onChange={(e) => setFilterInput(e.target.value)}
                            onKeyDown={(e) => {
                                if (e.key === 'Enter') {
                                    const value = suggestions[0]?.name || (restrictUserFilters ? '' : filterInput);
                                    if (value) applyFilter(activeFilterType, value);
                                } else if (e.key === 'Escape') {
                                    setActiveFilterType(null);
                                }
                            }}
                        />
                        <div className="max-h-56 overflow-y-auto overscroll-contain">
                            {suggestions.length === 0 && (
                                <p className="px-3 py-4 text-xs text-center" style={{ color: 'var(--text-muted)' }}>
                                    {t('No users found')}
                                </p>
                            )}
                            {suggestions.map((u) => (
                                <button
                                    key={u.name}
                                    type="button"
                                    onClick={() => applyFilter(activeFilterType, u.name)}
                                    className="w-full min-h-11 flex items-center gap-3 px-3 py-2.5 text-sm transition-colors hover-bg-secondary"
                                    style={{ color: 'var(--text-primary)' }}
                                >
                                    {u.avatar ? (
                                        <img src={u.avatar} alt={u.name} className="w-8 h-8 rounded-full object-cover shrink-0" />
                                    ) : (
                                        <div className="w-8 h-8 rounded-full flex items-center justify-center text-xs font-bold shrink-0 bg-blue-500 text-white">
                                            {(u.displayName || u.name).charAt(0).toUpperCase()}
                                        </div>
                                    )}
                                    <div className="flex flex-col items-start min-w-0 overflow-hidden">
                                        <span className="font-medium text-sm truncate w-full flex justify-start" style={{ color: 'var(--text-primary)' }}>
                                            {u.displayName || u.name}
                                        </span>
                                        <span className="text-xs truncate w-full flex justify-start" style={{ color: 'var(--text-muted)' }}>
                                            @{u.name}
                                        </span>
                                    </div>
                                </button>
                            ))}
                        </div>
                    </div>
                );
        }
    };

    const [compact, setCompact] = useState(false);
    useEffect(() => {
        const mobile = window.matchMedia('(max-width: 1023.98px)');
        const sync = () => setCompact(mobile.matches);
        sync();
        mobile.addEventListener('change', sync);
        return () => mobile.removeEventListener('change', sync);
    }, []);
    const sidebar = useOverlay<HTMLElement>(isOpen && compact, () => {
        if (activeFilterType) setActiveFilterType(null);
        else onClose();
    });
    if (!isOpen) return null;

    const senderInfo = (msg: SearchMessage) => {
        const user = users.find(u => u.name === msg.sender);
        return {
            displayName: msg.senderDisplayName || user?.displayName || msg.sender,
            avatar: msg.senderAvatar || user?.avatar,
        };
    };

    const resultPreview = (msg: SearchMessage) => {
        const type = msg.messageType || 'text';
        if (type === 'gif' || type === 'sticker' || type === 'image') {
            const url = type === 'image' && msg.fileData?.url ? resolveMediaUrl(msg.fileData.url) : msg.message;
            const label = mediaLabel(msg);
            return (
                <span className="flex items-center gap-2 min-w-0">
                    {url && <img src={url} alt={label} className="h-10 w-10 shrink-0 rounded object-cover" />}
                    <span className="flex items-center gap-1 text-sm min-w-0" style={{ color: 'var(--text-primary)' }}>
                        {type === 'gif' ? <ImageIcon className="h-3.5 w-3.5 shrink-0" /> : type === 'sticker' ? <Sparkles className="h-3.5 w-3.5 shrink-0" /> : <ImageIcon className="h-3.5 w-3.5 shrink-0" />}
                        <span className="truncate">{label}</span>
                    </span>
                </span>
            );
        }
        if (type === 'voice' || type === 'audio' || msg.fileData?.mimetype?.startsWith('audio/')) {
            return <span className="flex items-center gap-1.5 text-sm" style={{ color: 'var(--text-primary)' }}><Mic className="h-3.5 w-3.5" /> {t('Audio message')}</span>;
        }
        if (msg.fileData?.mimetype?.startsWith('video/')) {
            return <span className="flex items-center gap-1.5 text-sm" style={{ color: 'var(--text-primary)' }}><Film className="h-3.5 w-3.5" /> {t('Video')}</span>;
        }
        if (type === 'file') {
            return <span className="flex items-center gap-1.5 text-sm break-words" style={{ color: 'var(--text-primary)' }}><FileText className="h-3.5 w-3.5 shrink-0" /> {msg.fileData?.originalName || msg.message || t('File')}</span>;
        }
        return (
            <p className="text-sm line-clamp-3 leading-relaxed break-words" style={{ color: 'var(--text-primary)' }}>
                {highlightMatch(msg.message || '', query)}
            </p>
        );
    };

    return (
        <aside ref={sidebar} tabIndex={-1}
            onKeyDown={e => {
                if (!compact && e.key === 'Escape' && !activeFilterType) onClose();
            }}
            aria-label={t('Advanced Filters')}
            className="orbit-search fixed inset-0 z-[130] flex h-[100dvh] w-screen max-w-full flex-col overflow-hidden border-l shadow-2xl lg:static lg:z-auto lg:h-full lg:w-[400px] lg:max-w-[400px] lg:shrink-0"
            style={{ backgroundColor: 'var(--bg-primary)', borderColor: 'var(--border-color)' }}
        >
            {/* Header */}
            <div className="p-3 sm:p-4 border-b flex items-center justify-between shrink-0" style={{ backgroundColor: 'var(--bg-secondary)', borderColor: 'var(--border-color)' }}>
                <h3 className="font-bold text-base sm:text-lg flex items-center gap-2 min-w-0" style={{ color: 'var(--text-primary)' }}>
                    <Filter className="w-5 h-5 shrink-0 text-blue-500" />
                    <span className="truncate">{t('Advanced Filters')}</span>
                </h3>
                <button
                    type="button"
                    onClick={onClose}
                    aria-label={t('Close search')}
                    className="p-2 min-h-10 min-w-10 flex items-center justify-center rounded-full transition-colors hover:opacity-80"
                    style={{ backgroundColor: 'var(--bg-primary)', color: 'var(--text-secondary)' }}
                >
                    <span className="lg:hidden"><ArrowLeft className="w-5 h-5" /></span>
                    <span className="hidden lg:inline"><X className="w-5 h-5" /></span>
                </button>
            </div>

            {/* Search Bar & Filters */}
            <div className="orbit-search-controls p-3 sm:p-4 space-y-3 sm:space-y-4 shadow-sm shrink-0">
                {allowAllScope && (
                    <div className="grid grid-cols-2 gap-2" role="group" aria-label={t('Search scope')}>
                        {(['conversation', 'all'] as const).map((option) => (
                            <button
                                key={option}
                                type="button"
                                onClick={() => changeScope(option)}
                                aria-pressed={scope === option}
                                className={`min-h-10 rounded-lg px-3 py-2 text-xs font-semibold border transition-colors ${scope === option ? 'bg-blue-500 border-blue-500 text-white' : ''}`}
                                style={scope === option ? {} : { backgroundColor: 'var(--bg-secondary)', borderColor: 'var(--border-color)', color: 'var(--text-secondary)' }}
                            >
                                {option === 'conversation' ? t('This conversation') : t('All conversations')}
                            </button>
                        ))}
                    </div>
                )}
                <div className="relative">
                    <input
                        type="text"
                        placeholder={t('Filter messages...')}
                        aria-label={t('Filter messages...')}
                        className="w-full min-h-11 pl-10 pr-12 py-3 sm:py-2.5 text-base sm:text-sm rounded-xl outline-none focus:ring-2 focus:ring-blue-500 transition-all border font-medium"
                        style={{ backgroundColor: 'var(--bg-secondary)', borderColor: 'var(--border-color)', color: 'var(--text-primary)' }}
                        value={query}
                        onChange={(e) => setQuery(e.target.value)}
                        onKeyDown={(e) => e.key === 'Enter' && handleSearch()}
                    />
                    <Search className="w-5 h-5 absolute left-3 top-1/2 -translate-y-1/2" style={{ color: 'var(--text-muted)' }} />
                    <button
                        type="button"
                        aria-label={t('Search')}
                        onClick={handleSearch}
                        className="absolute right-2 top-1/2 -translate-y-1/2 p-2 min-h-9 min-w-9 flex items-center justify-center bg-blue-500 text-white rounded-lg hover:bg-blue-600 transition-colors shadow-lg shadow-blue-500/20"
                    >
                        <ArrowRight className="w-4 h-4" />
                    </button>
                </div>

                {/* Filter Selection Chips */}
                <div className="relative min-w-0" ref={filterMenuRef}>
                    <div className="flex flex-wrap gap-2">
                        {(['from', 'has', 'before', 'after', 'mentions'] as const).map((type) => (
                            <div key={type} className="relative max-w-full min-w-0">
                                <button
                                    type="button"
                                    onClick={() => toggleFilter(type)}
                                    className={`flex items-center gap-1.5 min-h-9 px-3 py-2 text-xs font-bold rounded-full border transition-all max-w-full ${activeFilterType === type
                                        ? 'bg-blue-500 border-blue-500 text-white shadow-md'
                                        : filters[type]
                                            ? 'bg-blue-50 border-blue-200 text-blue-600 dark:bg-blue-900/20 dark:border-blue-800 dark:text-blue-300'
                                            : 'hover:opacity-80'
                                        }`}
                                    style={{
                                        backgroundColor: activeFilterType !== type && !filters[type] ? 'var(--bg-secondary)' : undefined,
                                        borderColor: activeFilterType !== type && !filters[type] ? 'var(--border-color)' : undefined,
                                        color: activeFilterType !== type && !filters[type] ? 'var(--text-secondary)' : undefined
                                    }}
                                >
                                    {t(filterLabels[type])}:
                                    {filters[type] && (
                                        <span className="opacity-80 font-normal truncate max-w-[7rem] sm:max-w-[10rem]">
                                            {filterChipValue(type, filters[type])}
                                        </span>
                                    )}
                                    {filters[type] && (
                                        <span
                                            role="button"
                                            tabIndex={0}
                                            aria-label={`${t('Remove filter')} ${filterLabels[type]}`}
                                            className="shrink-0 inline-flex items-center hover:text-red-500"
                                            onClick={(e) => { e.stopPropagation(); removeFilter(type); }}
                                            onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); e.stopPropagation(); removeFilter(type); } }}
                                        >
                                            <X className="w-3.5 h-3.5" />
                                        </span>
                                    )}
                                </button>
                            </div>
                        ))}
                    </div>
                    {activeFilterType && (
                        <div className="mt-2">
                            {renderFilterInput()}
                        </div>
                    )}
                </div>
            </div>

            {/* Results */}
            <div
                ref={resultsRef}
                className="min-h-0 flex-1 overflow-y-auto overflow-x-hidden overscroll-contain"
                onScroll={(e) => { stateRef.current.scrollTop = e.currentTarget.scrollTop; }}
                data-testid="search-results"
            >
                {isLoading ? (
                    <div className="flex flex-col items-center justify-center h-48 space-y-3 opacity-50">
                        <div className="w-8 h-8 border-4 border-blue-500 border-t-transparent rounded-full animate-spin"></div>
                        <p className="text-sm dark:text-gray-400">{t('Searching history...')}</p>
                    </div>
                ) : results.length > 0 ? (
                    <div className="w-full">
                        <p className="px-4 py-2 text-xs font-bold text-gray-400 uppercase tracking-wider dark:text-gray-500">
                            {results.length} {t('Results')}
                        </p>
                        {results.map((msg) => {
                            const sender = senderInfo(msg);
                            const context = msg.contextLabel || (msg.conversationType === 'room' ? (msg.room || msg.conversationId) : msg.conversationType === 'dm' ? 'Direct message' : '');
                            return (
                                <button
                                    key={msg._id}
                                    type="button"
                                    data-result-id={msg._id}
                                    className="w-full min-w-0 p-3.5 sm:p-4 border-b text-left group cursor-pointer transition-colors hover-bg-secondary"
                                    style={{ borderColor: 'var(--border-color)' }}
                                    onClick={() => onJumpToMessage(msg)}
                                >
                                    <div className="flex items-center justify-between gap-2 mb-1.5 min-w-0">
                                        <span className="flex items-center gap-2 min-w-0">
                                            {sender.avatar ? (
                                                <img src={sender.avatar} alt="" className="h-6 w-6 shrink-0 rounded-full object-cover" />
                                            ) : (
                                                <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-blue-500 text-[10px] font-bold text-white">
                                                    {(sender.displayName || msg.sender || '?').charAt(0).toUpperCase()}
                                                </span>
                                            )}
                                            <span className="truncate font-bold text-sm text-blue-600 dark:text-blue-400">{sender.displayName}</span>
                                            {sender.displayName !== msg.sender && <span className="truncate text-xs" style={{ color: 'var(--text-muted)' }}>@{msg.sender}</span>}
                                        </span>
                                        <span className="shrink-0 text-[10px] font-medium" style={{ color: 'var(--text-muted)' }}>{formatDateTime(msg.createdAt || msg.timestamp || '')}</span>
                                    </div>
                                    {resultPreview(msg)}
                                    <div className="flex items-center justify-between gap-2 mt-2 min-w-0">
                                        {context && (
                                            <span className="truncate rounded-full px-2 py-0.5 text-[10px] font-medium" style={{ backgroundColor: 'var(--bg-tertiary)', color: 'var(--text-secondary)' }}>
                                                {context}
                                            </span>
                                        )}
                                        <span className="shrink-0 text-[11px] font-bold text-blue-500 dark:text-blue-400 uppercase tracking-tight opacity-100 sm:opacity-0 sm:group-hover:opacity-100 transition-opacity">
                                            {t('Jump to message')}
                                        </span>
                                    </div>
                                </button>
                            );
                        })}
                        {hasMore && (
                            <button
                                type="button"
                                disabled={isLoading}
                                onClick={() => onSearch(query, filters, results.length, scope)}
                                className="w-full min-h-11 p-3 text-sm font-semibold text-blue-600 hover:bg-blue-50 disabled:opacity-50 dark:hover:bg-blue-900/20"
                            >
                                {isLoading ? t('Loading...') : t('Load more results')}
                            </button>
                        )}
                    </div>
                ) : query || Object.keys(filters).length > 0 ? (
                    <div className="flex flex-col items-center justify-center h-64 text-center p-8">
                        <div className="w-16 h-16 bg-gray-100 dark:bg-gray-800 rounded-full flex items-center justify-center mb-4">
                            <Search className="w-8 h-8 text-gray-400" />
                        </div>
                        <h4 className="font-bold dark:text-white mb-1">{t('No results found')}</h4>
                        <p className="text-sm text-gray-500 dark:text-gray-400">{t('Try adjusting your filters or search terms')}</p>
                    </div>
                ) : (
                    <div className="flex flex-col items-center justify-center h-64 text-center p-8 text-gray-400">
                        <p className="text-sm">{t('Search messages with keywords, sender, date or message type')}</p>
                    </div>
                )}
            </div>
        </aside>
    );
}
