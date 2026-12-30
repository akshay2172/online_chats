import { useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/router';
import Head from 'next/head';
import Link from 'next/link';
import { ArrowLeft, Loader2 } from 'lucide-react';
import UserProfile, { type User } from '../../components/UserProfile';
import io, { Socket } from 'socket.io-client';

// Each operation waits for its existing server event before changing the UI.
function profileRequest<T>(socket: Socket, event: string, payload: object, response: string): Promise<T> {
    return new Promise((resolve, reject) => {
        if (!socket?.connected) return reject(new Error('Disconnected'));
        const cleanup = () => {
            clearTimeout(timer);
            socket.off(response, done);
            socket.off('error', fail);
            socket.off('disconnect', fail);
            socket.off('exception', fail);
        };
        const done = (data: T) => { cleanup(); resolve(data); };
        const fail = () => { cleanup(); reject(new Error('Profile operation failed')); };
        const timer = setTimeout(fail, 15000);
        socket.once(response, done);
        socket.once('error', fail);
        socket.once('disconnect', fail);
        socket.once('exception', fail);
        socket.emit(event, payload);
    });
}

export default function ProfilePage() {
    const router = useRouter();
    const { username } = router.query;

    const socketRef = useRef<Socket | null>(null);
    const [attempt, setAttempt] = useState(0);
    const [profileData, setProfileData] = useState<User | null>(null);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState('');

    // We also need the current active username to know if it's "isOwnProfile"
    const [activeUsername, setActiveUsername] = useState('');

    useEffect(() => {
        const storedUsername = localStorage.getItem('username');
        if (storedUsername) {
            setActiveUsername(storedUsername);
        }

        if (typeof username !== 'string') return;
        setProfileData(null);
        setError('');
        setLoading(true);
        const apiUrl = process.env.NEXT_PUBLIC_SOCKET_URL || process.env.NEXT_PUBLIC_API_URL || 'http://localhost:3001';
        const socket = io(apiUrl, { withCredentials: true, auth: { registered: !!storedUsername } });
        socketRef.current = socket;
        const failed = () => {
            setError('Could not load this profile. Check your connection and try again.');
            setLoading(false);
        };
        const timer = setTimeout(failed, 15000);
        socket.on('connect', () => socket.emit('getUserProfile', { username }));
        socket.on('userProfileData', (data: User) => {
            clearTimeout(timer);
            setError('');
            setProfileData(data);
            setLoading(false);
        });
        socket.on('userProfileError', () => {
            clearTimeout(timer);
            setError('Profile unavailable.');
            setLoading(false);
        });
        socket.once('connect_error', failed);
        return () => {
            clearTimeout(timer);
            socket.disconnect();
            socket.removeAllListeners();
            socketRef.current = null;
        };
    }, [username, attempt]);

    const handleUpdate = async (updates: Partial<User>) => {
        if (activeUsername !== username) throw new Error('Profile changed');
        const updated = await profileRequest<User>(socketRef.current, 'updateProfile', { updates }, 'profileUpdateSuccess');
        setProfileData(previous => previous && { ...previous, ...updated });
        for (const key of ['bio', 'displayName', 'status', 'avatar', 'age'] as const) {
            if (updated[key] != null) localStorage.setItem(key, String(updated[key]));
        }
    };

    const handleAvatarUpload = async (file: File) => {
        const imageData = await new Promise<string>((resolve, reject) => {
            const reader = new FileReader();
            reader.onload = () => typeof reader.result === 'string'
                ? resolve(reader.result)
                : reject(new Error('Unable to read image'));
            reader.onerror = () => reject(reader.error || new Error('Unable to read image'));
            reader.readAsDataURL(file);
        });

        const { avatarUrl } = await profileRequest<{ avatarUrl: string }>(
            socketRef.current, 'uploadAvatar', { filename: file.name, imageData }, 'avatarUpdated',
        );
        setProfileData(previous => previous && { ...previous, avatar: avatarUrl });
        localStorage.setItem('avatar', avatarUrl);
        return avatarUrl;
    };

    if (loading) {
        return (
            <div className="min-h-screen flex items-center justify-center bg-gray-50 dark:bg-gray-900">
                <Loader2 role="status" aria-label="Loading profile" className="w-8 h-8 animate-spin text-blue-500" />
            </div>
        );
    }

    if (!profileData) {
        return (
            <div className="min-h-screen flex flex-col items-center justify-center bg-gray-50 dark:bg-gray-900 text-gray-800 dark:text-gray-200">
                <p role="alert" className="p-4 text-center text-lg">{error || 'User not found'}</p>
                <button
                    onClick={() => setAttempt(current => current + 1)}
                    className="px-4 py-2 bg-blue-500 text-white rounded hover:bg-blue-600 transition"
                >
                    Try again
                </button>
                <Link className="p-3 underline" href="/">Return to Orbit</Link>
            </div>
        );
    }

    const isOwnProfile = activeUsername === profileData.username;

    return (
        <div className="min-h-screen bg-gray-50 dark:bg-gray-900 py-4 sm:py-10 px-3 sm:px-6 lg:px-8">
            <Head>
                <title>{profileData.displayName || profileData.username}'s Profile - Orbit</title>
            </Head>

            <div className="max-w-2xl mx-auto">
                <div className="mb-6 flex items-center justify-between">
                    <button
                        onClick={() => {
                            if (document.referrer && new URL(document.referrer).origin === location.origin && history.length > 1) {
                                router.back();
                            } else if (window.opener) {
                                window.close();
                            } else {
                                void router.push(activeUsername ? '/room/general' : '/');
                            }
                        }}
                        className="flex items-center text-gray-600 dark:text-gray-400 hover:text-gray-900 dark:hover:text-white transition"
                    >
                        <ArrowLeft className="w-5 h-5 mr-1" />
                        Go Back
                    </button>
                </div>

                <UserProfile
                    user={{
                        username: profileData.username,
                        displayName: profileData.displayName,
                        avatar: profileData.avatar,
                        bio: profileData.bio,
                        country: profileData.country,
                        gender: profileData.gender,
                        status: profileData.status,
                        createdAt: profileData.createdAt,
                        lastSeen: profileData.lastSeen,
                        globalRole: profileData.globalRole,
                        role: profileData.role,
                        age: profileData.age
                    }}
                    isOwnProfile={isOwnProfile}
                    onUpdate={isOwnProfile ? handleUpdate : undefined}
                    onAvatarUpload={isOwnProfile ? handleAvatarUpload : undefined}
                    onStartDM={undefined} // DMs should probably be started from within a room or direct messages tab, to avoid complex routing states here
                />
            </div>
        </div>
    );
}
