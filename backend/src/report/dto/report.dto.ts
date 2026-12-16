import {
  IsBoolean,
  IsIn,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
} from 'class-validator';

const USERNAME = /^[a-zA-Z0-9_-]{3,30}$/;
const OBJECT_ID = /^[a-f0-9]{24}$/i;

export const PROFILE_REPORT_REASONS = [
  'impersonation',
  'offensive_content',
  'harassment',
  'hate_speech',
  'threats',
  'sexual_content',
  'scam',
  'spam',
  'inappropriate_profile',
  'other',
] as const;

export const MESSAGE_REPORT_REASONS = [
  'harassment',
  'hate_speech',
  'threats',
  'spam',
  'sexual_content',
  'scam',
  'impersonation',
  'other',
] as const;

export class SubmitProfileReportDto {
  @IsString()
  @Matches(USERNAME, { message: 'Enter a valid username to report.' })
  @MaxLength(50)
  username: string;

  @IsIn(PROFILE_REPORT_REASONS)
  reason: (typeof PROFILE_REPORT_REASONS)[number];

  @IsOptional()
  @IsString()
  @MaxLength(2000)
  details?: string;
}

export class SubmitMessageReportDto {
  @IsString()
  @Matches(OBJECT_ID, { message: 'Enter a valid message to report.' })
  messageId: string;

  @IsIn(MESSAGE_REPORT_REASONS)
  reason: (typeof MESSAGE_REPORT_REASONS)[number];

  @IsOptional()
  @IsString()
  @MaxLength(2000)
  details?: string;
}

export class LiftPlatformBlockDto {
  @IsOptional()
  @IsString()
  @MaxLength(1000)
  note?: string;
}

export class ResolveReportDto {
  @IsIn(['warn', 'suspend', 'ban', 'dismiss'])
  action: 'warn' | 'suspend' | 'ban' | 'dismiss';

  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(30)
  durationDays?: number;

  @IsOptional()
  @IsString()
  @MaxLength(1000)
  note?: string;

  @IsOptional()
  @IsBoolean()
  notifyReporter?: boolean;
}
