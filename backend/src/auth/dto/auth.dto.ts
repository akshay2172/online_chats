import {
  IsBoolean,
  IsEmail,
  IsIn,
  IsNotEmpty,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
  MinLength,
} from 'class-validator';

const OBJECT_ID = /^[a-f0-9]{24}$/i;
const OTP_CODE = /^\d{6}$/;

export class DevOwnerLoginDto {
  @IsOptional()
  @IsString()
  @MaxLength(512)
  secret?: string;
}

export class RefreshTokenDto {
  @IsOptional()
  @IsString()
  @MaxLength(2048)
  refreshToken?: string;
}

export class LogoutDto {
  @IsOptional()
  @IsString()
  @MaxLength(100)
  userId?: string;
}

export class ChangePasswordDto {
  @IsOptional()
  @IsString()
  @MaxLength(200)
  oldPassword?: string;

  @IsOptional()
  @IsString()
  @MaxLength(200)
  currentPassword?: string;

  @IsString()
  @MinLength(12)
  @MaxLength(72)
  newPassword: string;
}

export class UpdateAccountDto {
  @IsOptional()
  @IsString()
  @MaxLength(50)
  displayName?: string;

  @IsOptional()
  @IsString()
  @MaxLength(30)
  username?: string;

  @IsOptional()
  @IsString()
  @MaxLength(254)
  email?: string;

  @IsOptional()
  @IsString()
  @MaxLength(200)
  currentPassword?: string;
}

export class UpdatePrivacySettingsDto {
  @IsOptional()
  @IsIn(['everyone', 'nobody'])
  lastSeenVisibility?: 'everyone' | 'nobody';

  @IsOptional()
  @IsBoolean()
  showOnlineStatus?: boolean;

  @IsOptional()
  @IsIn(['everyone', 'friends', 'nobody'])
  dmPrivacy?: 'everyone' | 'friends' | 'nobody';

  @IsOptional()
  @IsIn(['everyone', 'friends'])
  roomInvitePrivacy?: 'everyone' | 'friends';
}

export class UpdateNotificationSettingsDto {
  @IsIn(['all', 'mentions_and_dms', 'nothing'])
  notificationMode: 'all' | 'mentions_and_dms' | 'nothing';
}

export class UpdateLanguageRegionSettingsDto {
  @IsIn(['en', 'es', 'fr', 'de', 'hi', 'ar', 'zh', 'ja'])
  language: 'en' | 'es' | 'fr' | 'de' | 'hi' | 'ar' | 'zh' | 'ja';

  @IsIn(['DD/MM/YYYY', 'MM/DD/YYYY'])
  dateFormat: 'DD/MM/YYYY' | 'MM/DD/YYYY';

  @IsIn(['12h', '24h'])
  timeFormat: '12h' | '24h';

  @IsIn(['automatic', 'manual'])
  timeZoneMode: 'automatic' | 'manual';

  @IsString()
  @IsNotEmpty()
  @MaxLength(100)
  manualTimeZone: string;
}

export class DeleteAccountDto {
  @IsOptional()
  @IsString()
  @MaxLength(200)
  password?: string;
}

export class SendOtpDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(64)
  @Matches(OBJECT_ID, { message: 'userId must be a valid identifier.' })
  userId: string;
}

export class VerifyOtpDto extends SendOtpDto {
  @IsString()
  @Matches(OTP_CODE, { message: 'otp must be a 6 digit code.' })
  otp: string;
}

export class ResendOtpDto extends SendOtpDto {}

export class ForgotPasswordDto {
  @IsString()
  @IsNotEmpty()
  @IsEmail()
  @MaxLength(254)
  email: string;
}

export class ResetPasswordDto {
  @IsString()
  @IsNotEmpty()
  @IsEmail()
  @MaxLength(254)
  email: string;

  @IsString()
  @Matches(OTP_CODE, { message: 'otp must be a 6 digit code.' })
  otp: string;

  @IsString()
  @MinLength(12)
  @MaxLength(72)
  newPassword: string;
}

export class VerifyAuthenticatedOtpDto {
  @IsString()
  @Matches(OTP_CODE, { message: 'otp must be a 6 digit code.' })
  otp: string;
}
