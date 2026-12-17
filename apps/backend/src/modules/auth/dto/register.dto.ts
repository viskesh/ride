import {
  IsEmail,
  IsString,
  MinLength,
  IsEnum,
  IsOptional,
  IsObject,
} from 'class-validator';
import { UserRole } from '@prisma/client';

export interface RestaurantRegisterInfo {
  name: string;
  address: string;
  lat: number;
  lon: number;
  phone?: string;
}

export class RegisterDto {
  @IsEmail()
  email: string;

  @IsString()
  @MinLength(6)
  password: string;

  @IsEnum(UserRole)
  role: UserRole;

  @IsOptional()
  @IsObject()
  vehicleInfo?: Record<string, unknown>;

  @IsOptional()
  @IsObject()
  restaurantInfo?: RestaurantRegisterInfo;
}
