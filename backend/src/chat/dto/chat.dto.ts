import { Type } from 'class-transformer';
import { ArrayMaxSize, IsArray, IsBoolean, IsEnum, IsIn, IsInt, IsNotEmpty, IsNumber, IsOptional, IsString, Matches, Max, MaxLength, Min, ValidateNested } from 'class-validator';

const USER = /^[A-Za-z0-9_-]{1,50}$/;
const ROOM = /^[a-zA-Z0-9\s\-_]{3,50}$/;
const ID = /^[A-Za-z0-9_-]{1,128}$/;
const CLIENT_MESSAGE_ID = /^[A-Za-z0-9_-]{8,64}$/;

export class FileDataDto {
  @IsString() @MaxLength(255) filename: string;
  @IsString() @MaxLength(255) originalName: string;
  @IsString() @MaxLength(100) mimetype: string;
  @IsNumber() @Min(0) @Max(30 * 1024 * 1024) size: number;
  @IsString() @MaxLength(2048) url: string;
  @IsOptional() @IsString() @MaxLength(14 * 1024 * 1024) base64?: string;
  @IsOptional() @IsNumber() @Min(0) @Max(10000) width?: number;
  @IsOptional() @IsNumber() @Min(0) @Max(10000) height?: number;
  @IsOptional() @IsString() @MaxLength(2048) preview?: string;
}
export class GifDataDto { @IsOptional() @IsNumber() @Min(0) @Max(10000) width?: number; @IsOptional() @IsNumber() @Min(0) @Max(10000) height?: number; @IsOptional() @IsString() @MaxLength(2048) preview?: string; }
export class SearchFiltersDto { @IsOptional() @IsString() @MaxLength(50) from?: string; @IsOptional() @IsString() @MaxLength(100) has?: string; @IsOptional() @IsString() @MaxLength(40) before?: string; @IsOptional() @IsString() @MaxLength(40) after?: string; @IsOptional() @IsString() @MaxLength(50) mentions?: string; }
export class ProfileUpdatesDto {
  @IsOptional() @IsString() @MaxLength(100) displayName?: string;
  @IsOptional() @IsString() @MaxLength(500) bio?: string;
  @IsOptional() @IsString() @MaxLength(2048) avatar?: string;
  @IsOptional() @IsString() @MaxLength(2048) coverPhoto?: string;
  @IsOptional() @IsInt() @Min(13) @Max(120) age?: number | null;
  @IsOptional() @IsEnum(['online', 'offline', 'away', 'busy', 'dnd']) status?: 'online' | 'offline' | 'away' | 'busy' | 'dnd';
}

export class RoomDto { @IsString() @IsNotEmpty() @MaxLength(50) @Matches(ROOM) room: string; }
export class LoadRoomMessagesDto extends RoomDto { @IsOptional() @IsInt() @Min(0) @Max(100000) skip?: number; }
export class UsernameDto { @IsString() @IsNotEmpty() @MaxLength(50) @Matches(USER) username: string; }
export class ConversationDto { @IsString() @IsNotEmpty() @MaxLength(128) @Matches(ID) conversationId: string; }
export class MessageRefDto { @IsString() @IsNotEmpty() @MaxLength(128) @Matches(ID) messageId: string; }
export class JoinRoomDto { @IsString() @IsNotEmpty() @MaxLength(50) @Matches(ROOM) room: string; @IsOptional() @IsString() @MaxLength(50) @Matches(USER) username?: string; @IsOptional() @IsString() @MaxLength(50) country?: string; @IsOptional() @IsEnum(['male','female','other']) gender?: 'male'|'female'|'other'; @IsOptional() @IsString() @MaxLength(100) displayName?: string; @IsOptional() @IsString() @MaxLength(2048) avatar?: string; @IsOptional() @IsString() @MaxLength(128) @Matches(ID) guestId?: string; @IsOptional() @IsString() @MaxLength(256) guestToken?: string; }
export class RoomInfoDto extends RoomDto {}
export class RoomIdDto { @IsString() @IsNotEmpty() @MaxLength(128) @Matches(ID) roomId: string; }
export class SendMessageDto extends RoomDto { @IsString() @IsNotEmpty() @MaxLength(10000) message: string; @IsOptional() @IsString() @MaxLength(30) messageType?: string; @IsOptional() @IsArray() @IsString({ each: true }) @MaxLength(50, { each: true }) mentions?: string[]; @IsOptional() @IsString() @MaxLength(128) @Matches(ID) replyTo?: string; @IsOptional() @IsString() @Matches(CLIENT_MESSAGE_ID) messageId?: string; }
export class SendGifDto extends RoomDto { @IsString() @IsNotEmpty() @MaxLength(2048) gifUrl: string; @IsOptional() @ValidateNested() @Type(() => GifDataDto) gifData?: GifDataDto; @IsOptional() @IsString() @MaxLength(128) @Matches(ID) replyTo?: string; @IsOptional() @IsString() @Matches(CLIENT_MESSAGE_ID) messageId?: string; }
export class EditMessageDto extends RoomDto { @IsString() @IsNotEmpty() @MaxLength(128) @Matches(ID) messageId: string; @IsString() @IsNotEmpty() @MaxLength(10000) newMessage: string; }
export class RoomMessageDto extends RoomDto { @IsString() @IsNotEmpty() @MaxLength(128) @Matches(ID) messageId: string; }
export class ReactMessageDto extends RoomMessageDto { @IsString() @MaxLength(10) emoji: string; @IsEnum(['add','remove']) action: 'add'|'remove'; }
export class MarkAsReadDto extends RoomMessageDto {}
export class MarkRoomAsReadDto extends RoomDto {}
export class SearchMessagesDto extends RoomDto { @IsOptional() @IsString() @MaxLength(500) query?: string; @IsOptional() @ValidateNested() @Type(() => SearchFiltersDto) filters?: SearchFiltersDto; @IsOptional() @IsInt() @Min(0) @Max(100000) skip?: number; @IsOptional() @IsEnum(['room', 'all']) scope?: 'room' | 'all'; }
export class SearchDMMessagesDto extends ConversationDto { @IsOptional() @IsString() @MaxLength(500) query?: string; @IsOptional() @ValidateNested() @Type(() => SearchFiltersDto) filters?: SearchFiltersDto; @IsOptional() @IsInt() @Min(0) @Max(100000) skip?: number; }
export class UploadFileDto extends RoomDto { @ValidateNested() @Type(() => FileDataDto) fileData: FileDataDto; @IsOptional() @IsString() @Matches(CLIENT_MESSAGE_ID) messageId?: string; }
export class ReportMessageDto extends RoomMessageDto { @IsOptional() @IsString() @MaxLength(1000) reason?: string; }
export class TypingDto extends RoomDto { @IsBoolean() isTyping: boolean; }
export class DmTypingDto extends ConversationDto { @IsString() @IsNotEmpty() @MaxLength(50) @Matches(USER) receiverUsername: string; @IsBoolean() isTyping: boolean; }
export class UpdateProfileDto { @ValidateNested() @Type(() => ProfileUpdatesDto) updates: ProfileUpdatesDto; }
export class CreateRoomDto {
  @IsString() @IsNotEmpty() @MaxLength(50) @Matches(ROOM) name: string;
  @IsOptional() @IsString() @MaxLength(500) description?: string;
  @IsEnum(['public', 'private']) type: 'public' | 'private';
  @IsOptional() @IsBoolean() isPrivate?: boolean;
}
export class UpdateRoomDto {
  @IsString() @IsNotEmpty() @MaxLength(128) @Matches(ID) roomId: string;
  @IsOptional() @IsString() @MaxLength(50) @Matches(ROOM) displayName?: string;
  @IsOptional() @IsString() @MaxLength(500) description?: string;
  @IsOptional() @IsString() @MaxLength(2048) avatar?: string;
}
export class JoinRoomByIdDto extends RoomIdDto { @IsOptional() @IsString() @MaxLength(100) displayName?: string; @IsOptional() @IsString() @MaxLength(50) country?: string; @IsOptional() @IsEnum(['male','female','other']) gender?: 'male'|'female'|'other'; @IsOptional() @IsString() @MaxLength(2048) avatar?: string; }
export class TargetUserDto { @IsString() @IsNotEmpty() @MaxLength(50) @Matches(USER) usernameToBlock: string; }
export class TargetUnblockUserDto { @IsString() @IsNotEmpty() @MaxLength(50) @Matches(USER) usernameToUnblock: string; }
export class ReportUserDto { @IsString() @MaxLength(50) @Matches(USER) usernameToReport: string; @IsOptional() @IsString() @MaxLength(1000) reason?: string; }
export class InviteUserDto { @IsString() @MaxLength(50) @Matches(USER) targetUsername: string; @IsString() @MaxLength(128) @Matches(ID) roomId: string; }
export class DeleteRoomDto { @IsString() @MaxLength(128) @Matches(ID) roomId: string; }
export class ModerationDto extends RoomDto { @IsString() @MaxLength(50) @Matches(USER) username: string; @IsOptional() @IsString() @MaxLength(128) @Matches(ID) guestId?: string; @IsOptional() @IsString() @MaxLength(1000) reason?: string; @IsOptional() @IsInt() @Min(0) @Max(31536000) duration?: number; }
export class MuteUserDto extends RoomDto {
  @IsString() @IsNotEmpty() @MaxLength(50) @Matches(USER) username: string;
  @IsOptional() @IsString() @MaxLength(128) @Matches(ID) guestId?: string;
  @IsInt() @IsIn([0, 1, 5, 10, 60, 1440, 10080]) duration: number;
  @IsString() @IsNotEmpty() @MaxLength(1000) reason: string;
}
export class BanUserDto extends ModerationDto {}
export class PromoteUserDto extends RoomDto { @IsString() @MaxLength(50) @Matches(USER) username: string; @IsEnum(['moderator','member']) role: 'moderator'|'member'; }
export class SetGlobalRoleDto {
  @IsString() @IsNotEmpty() @MaxLength(50) @Matches(USER) username: string;
  @IsEnum(['user', 'global_mod', 'admin']) globalRole: 'user' | 'global_mod' | 'admin';
}
export class StartDmDto { @IsString() @MaxLength(50) @Matches(USER) targetUsername: string; }
export class SendDmMessageDto extends ConversationDto { @IsString() @IsNotEmpty() @MaxLength(10000) message: string; @IsString() @MaxLength(50) @Matches(USER) receiver: string; @IsOptional() @IsString() @MaxLength(30) messageType?: string; @IsOptional() @ValidateNested() @Type(() => FileDataDto) fileData?: FileDataDto; @IsOptional() @IsString() @MaxLength(128) @Matches(ID) replyTo?: string; @IsOptional() @IsString() @Matches(CLIENT_MESSAGE_ID) messageId?: string; }
export class LoadDmMessagesDto extends ConversationDto { @IsOptional() @IsInt() @Min(0) @Max(100000) skip?: number; }
export class DmMessageRefDto extends ConversationDto { @IsString() @MaxLength(128) @Matches(ID) messageId: string; }
export class ReactDmDto extends DmMessageRefDto { @IsString() @MaxLength(10) emoji: string; @IsEnum(['add','remove']) action: 'add'|'remove'; }
export class EditDmDto extends DmMessageRefDto { @IsString() @IsNotEmpty() @MaxLength(10000) newMessage: string; }
export class SendDmGifDto extends ConversationDto { @IsString() @MaxLength(50) @Matches(USER) receiver: string; @IsString() @IsNotEmpty() @MaxLength(2048) gifUrl: string; @IsOptional() @ValidateNested() @Type(() => GifDataDto) gifData?: GifDataDto; @IsOptional() @IsString() @MaxLength(128) @Matches(ID) replyTo?: string; @IsOptional() @IsString() @Matches(CLIENT_MESSAGE_ID) messageId?: string; }
export class UploadDmFileDto extends ConversationDto { @IsString() @MaxLength(50) @Matches(USER) receiver: string; @ValidateNested() @Type(() => FileDataDto) fileData: FileDataDto; @IsOptional() @IsString() @Matches(CLIENT_MESSAGE_ID) messageId?: string; }
export class SendStickerDto extends RoomDto { @IsString() @IsNotEmpty() @MaxLength(2048) stickerUrl: string; @IsOptional() @IsString() @MaxLength(128) @Matches(ID) replyTo?: string; @IsOptional() @IsString() @Matches(CLIENT_MESSAGE_ID) messageId?: string; }
export class SendDmStickerDto extends ConversationDto { @IsString() @MaxLength(50) @Matches(USER) receiver: string; @IsString() @IsNotEmpty() @MaxLength(2048) stickerUrl: string; @IsOptional() @IsString() @MaxLength(128) @Matches(ID) replyTo?: string; @IsOptional() @IsString() @Matches(CLIENT_MESSAGE_ID) messageId?: string; }
export class ForwardDestinationDto {
  @IsEnum(['room', 'dm']) type: 'room' | 'dm';
  @IsOptional() @IsString() @MaxLength(50) @Matches(ROOM) room?: string;
  @IsOptional() @IsString() @MaxLength(128) @Matches(ID) conversationId?: string;
}
export class ForwardMessageDto {
  @IsEnum(['room', 'dm']) sourceType: 'room' | 'dm';
  @IsOptional() @IsString() @MaxLength(50) @Matches(ROOM) sourceRoom?: string;
  @IsOptional() @IsString() @MaxLength(128) @Matches(ID) sourceConversationId?: string;
  @IsString() @IsNotEmpty() @MaxLength(128) @Matches(ID) messageId: string;
  @IsArray() @ArrayMaxSize(10) @ValidateNested({ each: true }) @Type(() => ForwardDestinationDto) destinations: ForwardDestinationDto[];
  @IsOptional() @IsString() @MaxLength(1000) caption?: string;
}
export class UserProfileDto { @IsString() @MaxLength(50) @Matches(USER) username: string; @IsOptional() @IsString() @MaxLength(128) @Matches(ID) guestId?: string; }
export class ImageUploadDto { @IsString() @IsNotEmpty() @MaxLength(14 * 1024 * 1024) imageData: string; @IsString() @MaxLength(255) filename: string; }
export class FriendRequestDto { @IsString() @MaxLength(50) @Matches(USER) targetUsername: string; }
export class RespondFriendRequestDto { @IsString() @MaxLength(128) @Matches(ID) requestId: string; @IsEnum(['accept','reject']) action: 'accept'|'reject'; }
export class RemoveFriendDto { @IsString() @MaxLength(50) @Matches(USER) friendUsername: string; }

export class PlatformBanDto extends UsernameDto { @IsOptional() @IsString() @MaxLength(128) @Matches(ID) guestId?: string; @IsOptional() @IsString() @MaxLength(1000) reason?: string; @IsOptional() @IsInt() @Min(0) @Max(31536000) duration?: number; }

export class ChatAppearanceDto {
  @IsIn(['room', 'dm']) kind: 'room' | 'dm';
  @IsString() @Matches(ROOM) id: string;
}

export class UpdateChatAppearanceDto extends ChatAppearanceDto {
  @IsString() @Matches(/^[a-z0-9-]{1,48}$/) backgroundId: string;
}
