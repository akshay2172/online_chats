import { IsNotEmpty, IsOptional, IsString, MaxLength } from 'class-validator';

export class SubmitProblemReportDto {
  @IsString()
  @MaxLength(50)
  category: string;

  @IsString()
  @MaxLength(150)
  title: string;

  @IsString()
  @MaxLength(5000)
  description: string;

  @IsOptional()
  @IsString()
  @MaxLength(5000)
  stepsToReproduce?: string;

  @IsOptional()
  @IsString()
  @MaxLength(3000)
  expectedBehaviour?: string;

  @IsOptional()
  @IsString()
  @MaxLength(3000)
  actualBehaviour?: string;

  @IsOptional()
  @IsString()
  @MaxLength(10000)
  diagnostics?: string;
}

export class AdminUpdateProblemReportDto {
  @IsOptional()
  @IsString()
  @MaxLength(40)
  status?: string;

  @IsOptional()
  @IsString()
  @MaxLength(64)
  assignedTo?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(2000)
  internalNote?: string;

  @IsOptional()
  @IsString()
  @MaxLength(2000)
  publicResponse?: string;

  @IsOptional()
  @IsString()
  @MaxLength(64)
  duplicateOf?: string | null;
}
