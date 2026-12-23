/**
 * Resolve display names separately from the username used for routing,
 * authorization and mentions. Presence must not be the only source.
 * @typedef {{name?: string, username?: string, displayName?: string}} DisplayNameProfile
 */

/**
 * @param {string} username
 * @param {readonly DisplayNameProfile[]} live
 * @param {readonly DisplayNameProfile[]} directory
 * @param {ReadonlyMap<string, string>} known
 * @param {string} [snapshot]
 * @returns {string}
 */
function resolveChatDisplayName(username, live, directory, known, snapshot) {
    const findName = profiles =>
        profiles.find(profile => (profile.name || profile.username) === username)?.displayName?.trim();
    return findName(live) || findName(directory) || snapshot?.trim() || known.get(username) || username;
}

module.exports = { resolveChatDisplayName };
