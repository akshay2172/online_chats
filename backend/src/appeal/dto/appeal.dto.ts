import { IsIn, IsNotEmpty, IsOptional, IsString, MaxLength } from 'class-validator';

export class SubmitAppealDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(2000)
  reason: string;

  @IsOptional()
  @IsIn(['platform', 'room'])
  banType?: 'platform' | 'room';

  @IsOptional()
  @IsString()
  @MaxLength(50)
  roomName?: string;
}

export class ReviewAppealDto {
  @IsIn(['approved', 'rejected'])
  decision: 'approved' | 'rejected';

  @IsOptional()
  @IsString()
  @MaxLength(2000)
  adminNote?: string;
}
