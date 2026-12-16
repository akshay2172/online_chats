import { ArrayMaxSize, ArrayMinSize, IsArray, IsInt, IsOptional, IsString, Matches, MaxLength, Min, Max } from 'class-validator';

const BADGE_CODE = /^[a-z0-9_]{2,64}$/;

export class FeaturedBadgesDto {
  @IsArray()
  @ArrayMaxSize(4)
  @IsString({ each: true })
  @Matches(BADGE_CODE, { each: true })
  badgeCodes: string[];
}

export class AwardBadgeDto {
  @IsString()
  @Matches(BADGE_CODE)
  badgeCode: string;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  reason?: string;
}

export class CompleteChallengeDto {
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(10)
  @IsInt({ each: true })
  @Min(0, { each: true })
  @Max(5, { each: true })
  answers: number[];
}
