/**
 * Sender/mention options for advanced search. DM participants come from the
 * selected conversation (or its saved peer), never from online presence.
 */
function getSearchFilterUsers(target, currentUser, siteUsers, conversations, activeConversation) {
    const directory = siteUsers.map(u => ({
        name: u.name || u.username,
        displayName: u.displayName,
        avatar: u.avatar,
    }));
    if (target?.type !== 'dm') return directory;

    const matchesTarget = conv => conv && (conv._id === target.id || conv.conversationId === target.id);
    const conversation = conversations.find(matchesTarget)
        || (matchesTarget(activeConversation) ? activeConversation : undefined);
    const peer = conversation?.otherUser || target.otherUser;
    const peerName = peer?.username || conversation?.participants?.find(name => name !== currentUser.name);

    return [
        currentUser,
        { name: peerName, displayName: peer?.displayName, avatar: peer?.avatar },
    ].filter((user, index, participants) =>
        user.name && participants.findIndex(p => p.name === user.name) === index
    ).map(user => {
        const profile = directory.find(u => u.name === user.name);
        return {
            name: user.name,
            displayName: user.displayName || profile?.displayName,
            avatar: user.avatar || profile?.avatar,
        };
    });
}

module.exports = { getSearchFilterUsers };
