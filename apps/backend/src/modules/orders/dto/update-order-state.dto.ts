import { IsEnum, IsNotEmpty, IsOptional, IsString } from 'class-validator';
import { OrderState } from '@prisma/client';

export class UpdateOrderStateDto {
  @IsEnum(OrderState)
  @IsNotEmpty()
  state: OrderState;

  @IsString()
  @IsOptional()
  reason?: string;
}
