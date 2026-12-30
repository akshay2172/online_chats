# Orbit — Real-time chat

## Media feature configuration

Room and direct-message uploads send the backend's relative `/uploads/...` URL and resolve it against `NEXT_PUBLIC_API_URL` (or `NEXT_PUBLIC_SOCKET_URL`) when displaying media. GIF and sticker search requires a GIPHY API key configured as `NEXT_PUBLIC_GIPHY_API_KEY` in the frontend environment (`frontend/.env.local`) before building/running the app. Do not commit API keys. Restart the frontend after you change this value.

## Authentication session configuration

Registered logins use short-lived 15-minute access cookies and per-session refresh cookies. Refresh sessions slide forward by seven days of inactivity by default; set `REFRESH_TOKEN_INACTIVITY_DAYS` to a value from 1 to 90 to change the idle window. Refresh JWTs are stored server-side only as SHA-256 hashes, and a short overlap allows simultaneous refreshes from browser tabs.

### Before deploying the backend

- Set `NODE_ENV=production` and leave `DEV_LOGIN_ENABLED` unset or set it to `false`. Confirm you can sign in to the owner account normally before deploying.
- Set `ALLOWED_ORIGINS` to comma-separated HTTPS frontend origins, for example `https://chat.example.com,https://www.example.com`. Include non-default ports where needed. Paths and wildcards are rejected. For local development the default is `http://localhost:3000`.
- Supply independent, randomly generated values for `JWT_SECRET`, `JWT_REFRESH_SECRET` and `OTP_SECRET` through your hosting provider's secret settings. Production checks for distinct values of at least 32 bytes each after trimming. Keep existing values if they meet these requirements. Rotating token secrets can require users to sign in again and rotating the OTP secret invalidates outstanding codes.
- Production startup stops if any of these checks fail. Socket.IO clients must supply an allowed `Origin` or, when absent, a trusted `Referer` for same-origin polling. Preserve these headers at the reverse proxy.
- Configure `NEXT_PUBLIC_API_URL` and `NEXT_PUBLIC_SOCKET_URL` in the frontend. Auth cookies are HttpOnly, Secure in production and default to `SameSite=Lax`. For cross-site deployments set `AUTH_COOKIE_SAME_SITE=none`, which also forces Secure. Leave `AUTH_COOKIE_DOMAIN` unset unless sharing cookies across subdomains is intentional.

Before release, test normal sign-in, token refresh, chat connection and reconnection, sending a message and logout in staging with the intended frontend and backend hostnames.

## 🎯 Issues Fixed

### 1. **Three Dots Vertical Positioning** ✅
- **Problem**: Three dots menu appeared at the bottom of messages
- **Solution**: Changed from `items-end` to `items-start` and centered vertically using `top-1/2 -translate-y-1/2`
- **Location**: `ChatWindow.tsx` - Hover actions div positioning

### 2. **Reaction System Overriding** ✅
- **Problem**: Different users' reactions were overriding each other
- **Solution**: Implemented proper reaction merging logic in the backend
  - Each emoji maintains an array of users who reacted
  - New reactions are added to existing emoji groups
  - No reactions are lost when multiple users react
- **Location**: `chat_gateway.ts` - `handleReaction` method

### 3. **Remove Reactions** ✅
- **Problem**: Users couldn't remove their own reactions
- **Solution**: 
  - Added `action` parameter ('add' | 'remove') to reaction handler
  - Visual feedback: user's reactions appear highlighted
  - Click again to remove reaction
- **Location**: `ChatWindow.tsx` - `handleReact` method and `chat_gateway.ts`

### 4. **Reply Text Size** ✅
- **Problem**: Reply preview text was smaller than normal message text
- **Solution**: Changed reply preview from `text-xs` to `text-sm` (15px) matching message text
- **Location**: `ChatWindow.tsx` - Reply reference section

### 5. **Action Menu Positioning** ✅
- **Problem**: Action menu went outside chat window when replying to top/bottom messages
- **Solution**: 
  - Implemented dynamic positioning calculation
  - Checks available space above and below message
  - Automatically positions menu to stay within viewport
- **Location**: `ChatWindow.tsx` - `calculateMenuPosition` function

### 6. **Message Persistence on Refresh** ✅
- **Problem**: All messages disappeared on page refresh
- **Solution**: 
  - Implemented server-side message storage
  - Messages stored in-memory per room
  - New users receive all existing messages on join
  - Messages persist across user sessions
- **Location**: `chat_service.ts` - Added message storage methods

## 🚀 Additional Professional Improvements

### 7. **Connection Status Indicator**
- Real-time connection status display
- Visual indicator when disconnected
- Reconnection handling with user feedback

### 8. **Improved Error Handling**
- Duplicate message prevention using unique IDs
- Graceful handling of connection issues
- Loading states for better UX

### 9. **Better Animations & Transitions**
- Smooth scroll behavior
- Fade-in animations for new messages
- Slide-in animations for toasts
- Hover state transitions

### 10. **Enhanced Accessibility**
- Focus visible states
- Proper keyboard navigation
- ARIA labels for screen readers
- Better contrast ratios

### 11. **Code Optimization**
- useCallback hooks for performance
- Proper cleanup in useEffect
- Memoization of expensive operations
- Reduced re-renders

### 12. **Custom Scrollbar Styling**
- Sleeker, modern scrollbar design
- Better visibility
- Consistent cross-browser experience

### 13. **Reaction UI Improvements**
- Visual indication of user's own reactions
- Hover tooltips showing who reacted
- Count display for multiple reactions
- Smooth scale animations

### 14. **Message Deletion Confirmation**
- Confirmation dialog before deletion
- Prevents accidental deletions
- Clear user feedback

### 15. **Report Message Feature**
- Confirmation before reporting
- Visual feedback after reporting
- Toast notification

### 16. **Typing Indicator Enhancement**
- Multiple users typing support
- Smooth animations
- Automatic cleanup

### 17. **Room Header Improvements**
- Shows current user
- Message count display
- Online/offline status
- Better visual hierarchy

### 18. **Toast Notifications**
- Close button for manual dismissal
- Better animations
- Icon support
- Auto-dismiss after 5 seconds

## 📋 Implementation Details

### Backend Changes (NestJS)

**chat.service.ts**:
```typescript
- Added message storage: messages: Record<string, StoredMessage[]>
- Methods: addMessageToRoom, getMessagesInRoom, updateMessageInRoom, deleteMessageFromRoom
- Message limit: 1000 messages per room (prevents memory issues)
```

**chat.gateway.ts**:
```typescript
- loadMessages event: Sends existing messages to new users
- Improved reactMessage handler: Merges reactions instead of replacing
- Added reportMessage handler
- Better message ID handling
```

### Frontend Changes (React/Next.js)

**ChatWindow.tsx**:
```typescript
- Dynamic menu positioning with calculateMenuPosition()
- Centered three-dots menu: top-1/2 -translate-y-1/2
- Improved reaction display with user highlighting
- Better reply preview styling
```

**[id].tsx**:
```typescript
- Added loadMessages listener
- Connection status tracking
- useCallback optimization
- Better error handling
```

## 🔄 Migration Guide

### To Update Your Project:

1. **Replace Backend Files**:
   - `chat.service.ts` - Adds message persistence
   - `chat_gateway.ts` - Fixes reactions and adds message loading

2. **Replace Frontend Files**:
   - `ChatWindow.tsx` - All UI fixes
   - `[id].tsx` - Connection handling and persistence
   - `globals.css` - Better styling and animations
   - `UserToast.tsx` - Improved notifications

3. **No Database Changes Required**:
   - Messages are stored in-memory
   - For production, consider adding database persistence

## ⚠️ Known Limitations

1. **In-Memory Storage**: Messages are lost on server restart
   - **Solution**: Add MongoDB/PostgreSQL for production

2. **Message Limit**: 1000 messages per room
   - **Solution**: Implement pagination or database storage

3. **No Message Editing**: Users can only delete messages
   - **Future Enhancement**: Add edit functionality

4. **No File Attachments**: Only text messages supported
   - **Future Enhancement**: Implement file upload

## 🎨 UI/UX Enhancements

### Colors & Theming
- Consistent color palette
- Better contrast ratios
- Hover states on all interactive elements

### Responsive Design
- Mobile-friendly layout
- Adaptive menu positioning
- Touch-friendly button sizes

### Microinteractions
- Button hover effects
- Scale animations on reactions
- Smooth transitions throughout

## 🔐 Security Considerations

1. **Input Sanitization**: All messages should be sanitized (add in production)
2. **Rate Limiting**: Consider adding rate limits for messages
3. **Authentication**: Current system uses username only (enhance for production)
4. **XSS Protection**: React handles this by default, but validate on backend

## 📊 Performance Optimizations

1. **useCallback**: Prevents unnecessary re-renders
2. **Message Deduplication**: Prevents duplicate messages
3. **Efficient State Updates**: Immutable updates using spread operators
4. **Conditional Rendering**: Only renders when necessary

## 🧪 Testing Recommendations

1. **Test reaction system**: Multiple users, same emoji
2. **Test message persistence**: Refresh browser, join from new tab
3. **Test menu positioning**: Messages at top and bottom of chat
4. **Test connection handling**: Disconnect network, reconnect
5. **Test typing indicators**: Multiple users typing simultaneously

## 📝 Future Enhancements

- [ ] Database persistence (MongoDB/PostgreSQL)
- [ ] Message editing
- [ ] File attachments
- [ ] Voice messages
- [ ] Read receipts for all users
- [ ] User profiles with avatars
- [ ] Private messaging
- [ ] Room creation UI
- [ ] Message search
- [ ] @mentions
- [ ] Message threading
- [ ] Rich text formatting
- [ ] Code syntax highlighting
- [ ] Link previews
- [ ] Emoji autocomplete
- [ ] Giphy integration

## 🤝 Contributing

When adding new features:
1. Follow existing code style
2. Add TypeScript types
3. Handle errors gracefully
4. Test with multiple users
5. Update this README

## 📄 License

[Your License Here]

---

**Built with ❤️ using NestJS, Next.js, Socket.IO, and Tailwind CSS**
