import {
  Controller,
  Get,
  Post,
  Param,
  Body,
  UseGuards,
} from '@nestjs/common';
import { ApiTags, ApiOperation, ApiBearerAuth } from '@nestjs/swagger';
import { RestaurantsService } from './restaurants.service';
import { CreateRestaurantDto } from './dto/create-restaurant.dto';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../auth/guards/roles.guard';
import { Roles } from '../auth/decorators/roles.decorator';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { Public } from '../auth/decorators/public.decorator';
import { UserRole } from '@prisma/client';

@ApiTags('Restaurants')
@Controller('restaurants')
export class RestaurantsController {
  constructor(private readonly restaurantsService: RestaurantsService) {}

  @Public()
  @Get()
  @ApiOperation({ summary: 'List all active restaurants' })
  async findAll() {
    return this.restaurantsService.findAll();
  }

  @Public()
  @Get(':id')
  @ApiOperation({ summary: 'Get restaurant by ID' })
  async findOne(@Param('id') id: string) {
    return this.restaurantsService.findOne(id);
  }

  @ApiBearerAuth()
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(UserRole.RESTAURANT, UserRole.ADMIN)
  @Post()
  @ApiOperation({ summary: 'Register/create a new restaurant' })
  async create(
    @CurrentUser('userId') userId: string,
    @Body() dto: CreateRestaurantDto,
  ) {
    return this.restaurantsService.create(userId, dto);
  }

  @ApiBearerAuth()
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(UserRole.RESTAURANT)
  @Get('me/orders')
  @ApiOperation({ summary: 'Get current restaurant incoming and active orders' })
  async getMyOrders(@CurrentUser('userId') userId: string) {
    const rest = await this.restaurantsService.findByUserId(userId);
    return this.restaurantsService.getRestaurantOrders(rest.id);
  }

  @ApiBearerAuth()
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(UserRole.RESTAURANT)
  @Post('orders/:orderId/confirm')
  @ApiOperation({ summary: 'Restaurant action: Confirm Order (ORDER_PLACED -> CONFIRMED)' })
  async confirmOrder(
    @Param('orderId') orderId: string,
    @CurrentUser('userId') userId: string,
  ) {
    return this.restaurantsService.confirmOrder(orderId, userId);
  }

  @ApiBearerAuth()
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(UserRole.RESTAURANT)
  @Post('orders/:orderId/prepare')
  @ApiOperation({ summary: 'Restaurant action: Start Preparing Food (CONFIRMED -> PREPARING_FOOD)' })
  async prepareFood(
    @Param('orderId') orderId: string,
    @CurrentUser('userId') userId: string,
  ) {
    return this.restaurantsService.prepareFood(orderId, userId);
  }

  @ApiBearerAuth()
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(UserRole.RESTAURANT)
  @Post('orders/:orderId/ready')
  @ApiOperation({
    summary:
      'Restaurant action: Mark Ready for Pickup (PREPARING_FOOD -> READY_FOR_PICKUP). Locks customer cancellation & triggers auto rider search.',
  })
  async readyForPickup(
    @Param('orderId') orderId: string,
    @CurrentUser('userId') userId: string,
  ) {
    return this.restaurantsService.markReadyForPickup(orderId, userId);
  }
}
