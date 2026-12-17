import { Controller, Get, Post, Param, UseGuards } from '@nestjs/common';
import { ApiTags, ApiOperation, ApiBearerAuth } from '@nestjs/swagger';
import { RidersService } from './riders.service';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../auth/guards/roles.guard';
import { Roles } from '../auth/decorators/roles.decorator';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { UserRole } from '@prisma/client';

@ApiTags('Riders')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(UserRole.RIDER, UserRole.DRIVER)
@Controller('riders')
export class RidersController {
  constructor(private readonly ridersService: RidersService) {}

  @Get('me')
  @ApiOperation({ summary: 'Get current rider profile' })
  async getProfile(@CurrentUser('userId') userId: string) {
    return this.ridersService.getProfile(userId);
  }

  @Post('orders/:orderId/accept')
  @ApiOperation({ summary: 'Rider accepts delivery offer (State remains RIDER_ASSIGNED)' })
  async acceptOffer(
    @Param('orderId') orderId: string,
    @CurrentUser('userId') userId: string,
  ) {
    return this.ridersService.acceptOffer(orderId, userId);
  }

  @Post('orders/:orderId/decline')
  @ApiOperation({ summary: 'Rider declines delivery offer' })
  async declineOffer(
    @Param('orderId') orderId: string,
    @CurrentUser('userId') userId: string,
  ) {
    await this.ridersService.declineOffer(orderId, userId);
    return { success: true, message: 'Offer declined' };
  }

  @Post('orders/:orderId/pickup')
  @ApiOperation({ summary: 'Rider action: Picked Up food at restaurant (RIDER_ASSIGNED -> PICKED_UP)' })
  async markPickedUp(
    @Param('orderId') orderId: string,
    @CurrentUser('userId') userId: string,
  ) {
    return this.ridersService.markPickedUp(orderId, userId);
  }

  @Post('orders/:orderId/out-for-delivery')
  @ApiOperation({ summary: 'Rider action: Out for Delivery to customer (PICKED_UP -> OUT_FOR_DELIVERY)' })
  async markOutForDelivery(
    @Param('orderId') orderId: string,
    @CurrentUser('userId') userId: string,
  ) {
    return this.ridersService.markOutForDelivery(orderId, userId);
  }

  @Post('orders/:orderId/delivered')
  @ApiOperation({ summary: 'Rider action: Delivered food to customer (OUT_FOR_DELIVERY -> DELIVERED)' })
  async markDelivered(
    @Param('orderId') orderId: string,
    @CurrentUser('userId') userId: string,
  ) {
    return this.ridersService.markDelivered(orderId, userId);
  }
}
