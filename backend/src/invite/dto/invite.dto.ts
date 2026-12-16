import { IsIn, IsInt, IsNotEmpty, IsOptional, IsString, Max, MaxLength, Min } from 'class-validator';

export class CreateInviteDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(50)
  roomName: string;

  @IsIn(['24h', '7d', '30d'])
  duration: '24h' | '7d' | '30d';

  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(10000)
  maxUses?: number;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  description?: string;
}
