import { IsEmail, IsNotEmpty, IsString, MaxLength } from 'class-validator';

// A typed body stops NoSQL operators (for example { $gt: '' }) from reaching
// the database query and turns them into a 400 validation error.
export class LoginDto {
  @IsString()
  @IsNotEmpty()
  @IsEmail()
  @MaxLength(254)
  email: string;

  @IsString()
  @IsNotEmpty()
  @MaxLength(200)
  password: string;
}
