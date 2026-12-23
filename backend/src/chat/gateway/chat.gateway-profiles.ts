import { SubscribeMessage, MessageBody, ConnectedSocket } from '@nestjs/websockets';
import { AuthenticatedSocket } from '../../../middleware/socket-auth.middleware';
import { SecurityLogger } from '../../utils/security-logger';
import { InputSanitizer } from '../../utils/input-sanitizer';
import * as Dto from '../dto/chat.dto';






import { ChatGatewayDirectMessageHandlers } from './chat.gateway-direct-messages';

export abstract class ChatGatewayProfileHandlers extends ChatGatewayDirectMessageHandlers {
  @SubscribeMessage('updateProfile')
  async handleUpdateProfile(
    @MessageBody() data: Dto.UpdateProfileDto,
    @ConnectedSocket() client: AuthenticatedSocket,
  ) {
    try {
      const authUsername = client.data.user?.username;

      if (!authUsername) {
        client.emit('error', { message: 'Unauthorized to update this profile.' });
        return;
      }

      // Profile text is user-supplied and is shown to other users. Strip HTML and
      // keep image fields on HTTPS or our own upload path (stored XSS guard).
      const updates: Dto.ProfileUpdatesDto = { ...data.updates };
      if (updates.displayName !== undefined) {
        updates.displayName = InputSanitizer.sanitizeText(updates.displayName, 100);
      }
      if (updates.bio !== undefined) {
        updates.bio = InputSanitizer.sanitizeText(updates.bio, 500);
      }
      for (const key of ['avatar', 'coverPhoto'] as const) {
        const value = updates[key];
        if (value !== undefined && value !== '' &&
          !value.startsWith('/uploads/') && !/^https:\/\//i.test(value)) {
          client.emit('error', {
            message: 'Profile images must use an HTTPS URL or an uploaded image.',
          });
          return;
        }
      }

      const updatedUser = await this.chatService.updateUserProfile(
        authUsername,
        updates,
      );

      if (updatedUser) {
        // Broadcast profile update to all rooms where user is a member
        const rooms = await this.chatService.getRoomsByUser(authUsername);
        rooms.forEach(room => {
          this.server.to(room.name).emit('userProfileUpdated', {
            username: authUsername,
            updates,
          });
        });

        client.emit('profileUpdateSuccess', updatedUser);
      } else {
        client.emit('error', { message: 'Failed to update profile. If you are a guest, you must register an account to save a profile.' });
      }
    } catch (error) {
      SecurityLogger.logError(error, { event: 'updateProfile', user: client.data.user?.username });
      client.emit('error', { message: 'An error occurred while updating the profile.' });
    }
  }

  // Room Management

  @SubscribeMessage('getUserProfile')
  async handleGetUserProfile(
    @MessageBody() data: Dto.UserProfileDto,
    @ConnectedSocket() client: AuthenticatedSocket,
  ) {
    try {
      const requester = client.data.user?.username;
      const registeredProfile = await this.chatService.getUserFullProfile(data.username, requester);
      if (registeredProfile) {
        let isFriend = false;
        let isBlocked = false;

        if (requester && requester !== data.username) {
          isFriend = await this.chatService.areFriends(requester, data.username);
          isBlocked = await this.chatService.isUserBlocked(requester, data.username);
        }

        client.emit('userProfileData', {
          ...registeredProfile,
          identityType: 'registered',
          isGuest: false,
          isFriend,
          isBlocked,
        });
        return;
      }

      // Guests have no database account. Resolve them from the trusted active
      // guest session/presence registry instead of returning "User not found".
      const guestProfile = typeof this.chatService.getGuestFullProfile === 'function'
        ? await this.chatService.getGuestFullProfile({
            username: data.username,
            guestId: data.guestId,
            viewerUsername: requester,
          })
        : null;
      if (!guestProfile) {
        client.emit('userProfileError', { message: 'User not found.' });
        return;
      }

      client.emit('userProfileData', {
        ...guestProfile,
        identityType: 'guest',
        isGuest: true,
        isFriend: false,
        isBlocked: false,
      });
    } catch (error) {
      SecurityLogger.logError(error, { event: 'getUserProfile', user: client.data.user?.username });
      client.emit('userProfileError', { message: 'Failed to load profile.' });
    }
  }

  @SubscribeMessage('refreshPrivacyPresence')
  async handleRefreshPrivacyPresence(@ConnectedSocket() client: AuthenticatedSocket) {
    const username = client.data.user?.username;
    if (!username) return;

    try {
      const rooms = await this.chatService.getRoomsByUser(username);
      for (const room of rooms) {
        this.server.to(room.name).emit(
          'updateUsers',
          await this.chatService.getUsersInRoomWithRoles(room.name),
        );
      }
    } catch (error) {
      SecurityLogger.logError(error, { event: 'refreshPrivacyPresence', user: username });
      client.emit('error', { message: 'Failed to refresh privacy settings.' });
    }
  }


  @SubscribeMessage('uploadAvatar')
  async handleUploadAvatar(
    @MessageBody() data: Dto.ImageUploadDto,
    @ConnectedSocket() client: AuthenticatedSocket,
  ) {
    try {
      const username = client.data.user?.username;
      if (!username) {
        client.emit('error', { message: 'Authentication required.' });
        return;
      }

      // Convert base64 to buffer
      const base64Data = data.imageData.replace(/^data:image\/\w+;base64,/, '');
      const buffer = Buffer.from(base64Data, 'base64');

      const file: Express.Multer.File = {
        buffer,
        originalname: data.filename || 'avatar.png',
        mimetype: 'image/png',
        size: buffer.length,
      } as Express.Multer.File;

      const avatarPath = await this.uploadService.validateAndUploadAvatar(file);

      // Build full URL
      const baseUrl = process.env.API_URL || `http://localhost:${process.env.PORT || 3001}`;
      const avatarUrl = `${baseUrl}${avatarPath}`;

      // Update user in DB
      await this.chatService.updateUserProfile(username, { avatar: avatarUrl });

      client.emit('avatarUpdated', { avatarUrl });
    } catch (error) {
      SecurityLogger.logError(error, { event: 'uploadAvatar', user: client.data.user?.username });
      client.emit('error', { message: 'Failed to upload avatar.' });
    }
  }


  @SubscribeMessage('uploadCoverPhoto')
  async handleUploadCoverPhoto(
    @MessageBody() data: Dto.ImageUploadDto,
    @ConnectedSocket() client: AuthenticatedSocket,
  ) {
    try {
      const username = client.data.user?.username;
      if (!username) {
        client.emit('error', { message: 'Authentication required.' });
        return;
      }

      // Convert base64 to buffer
      const base64Data = data.imageData.replace(/^data:image\/\w+;base64,/, '');
      const buffer = Buffer.from(base64Data, 'base64');

      const file: Express.Multer.File = {
        buffer,
        originalname: data.filename || 'cover.png',
        mimetype: 'image/png',
        size: buffer.length,
      } as Express.Multer.File;

      const coverPath = await this.uploadService.validateAndUploadAvatar(file); // reusing avatar validation for now

      // Build full URL
      const baseUrl = process.env.API_URL || `http://localhost:${process.env.PORT || 3001}`;
      const coverUrl = `${baseUrl}${coverPath}`;

      // Update user in DB
      await this.chatService.updateUserProfile(username, { coverPhoto: coverUrl });

      client.emit('coverPhotoUpdated', { coverUrl });

      // Broadcast cover update to all rooms the user is in
      const rooms = await this.chatService.getRoomsByUser(username);
      rooms.forEach(room => {
        this.server.to(room.name).emit('userProfileUpdated', {
          username,
          updates: { coverPhoto: coverUrl },
        });
      });
    } catch (error) {
      SecurityLogger.logError(error, { event: 'uploadAvatar', user: client.data.user?.username });
      client.emit('error', { message: error instanceof Error ? error.message : 'Failed to upload avatar.' });
    }
  }

  // ==================== FRIEND SYSTEM ====================


  @SubscribeMessage('getSiteUsers')
  async handleGetSiteUsers(
    @ConnectedSocket() client: AuthenticatedSocket,
  ) {
    try {
      const users = await this.chatService.getAllRegisteredUsers();
      const mapped = users.map(u => ({
        name: u.username,
        username: u.username,
        displayName: u.displayName || u.username,
        avatar: u.avatar || null,
        gender: u.gender || 'other',
        country: u.country || 'Unknown',
        status: u.status || 'offline',
        globalRole: this.chatService.getEffectiveGlobalRole(u.username, u.globalRole),
      }));
      client.emit('siteUsersList', mapped);
    } catch (error) {
      client.emit('error', { message: 'Failed to fetch site users' });
    }
  }
}
