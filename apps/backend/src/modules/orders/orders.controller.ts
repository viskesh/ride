import {
  Controller,
  Get,
  Post,
  Patch,
  Param,
  Body,
  UseGuards,
} from '@nestjs/common';
import { ApiTags, ApiOperation, ApiBearerAuth } from '@nestjs/swagger';
import { OrdersService } from './orders.service';
import { DispatchService } from '../dispatch/dispatch.service';
import { CreateOrderDto } from './dto/create-order.dto';
import { UpdateOrderStateDto } from './dto/update-order-state.dto';
import { CancelOrderDto } from './dto/cancel-order.dto';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { CurrentUser } from '../auth/decorators/current-user.decorator';

@ApiTags('Orders')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard)
@Controller('orders')
export class OrdersController {
  constructor(
    private readonly ordersService: OrdersService,
    private readonly dispatchService: DispatchService,
  ) {}

  @Post()
  @ApiOperation({ summary: 'Customer places a new order (State: ORDER_PLACED)' })
  async create(
    @CurrentUser('userId') userId: string,
    @Body() dto: CreateOrderDto,
  ) {
    return this.ordersService.createOrder(userId, dto);
  }

  @Get()
  @ApiOperation({ summary: 'Get orders for authenticated user (Customer, Restaurant, or Rider)' })
  async findAll(
    @CurrentUser('userId') userId: string,
    @CurrentUser('role') role: string,
  ) {
    return this.ordersService.findUserOrders(userId, role);
  }

  @Get(':id')
  @ApiOperation({ summary: 'Get single order details and live status' })
  async findOne(@Param('id') id: string) {
    return this.ordersService.getOrder(id);
  }

  @Patch(':id/state')
  @ApiOperation({
    summary: 'Update order state (Restaurant: CONFIRMED, PREPARING_FOOD, READY_FOR_PICKUP; Rider: PICKED_UP, OUT_FOR_DELIVERY, DELIVERED)',
  })
  async updateState(
    @Param('id') id: string,
    @CurrentUser('userId') userId: string,
    @CurrentUser('role') role: string,
    @Body() dto: UpdateOrderStateDto,
  ) {
    return this.ordersService.updateState(id, userId, role, dto);
  }

  @Post(':id/cancel')
  @ApiOperation({
    summary: 'Cancel order (Allowed for Customer during Placed, Confirmed, Preparing; Disabled once Ready for Pickup)',
  })
  async cancel(
    @Param('id') id: string,
    @CurrentUser('userId') userId: string,
    @CurrentUser('role') role: string,
    @Body() dto: CancelOrderDto,
  ) {
    return this.ordersService.cancelOrder(id, userId, role, dto);
  }

  @Post(':id/rider-accept')
  @ApiOperation({ summary: 'Rider accepts dispatch offer (State remains RIDER_ASSIGNED)' })
  async riderAccept(
    @Param('id') id: string,
    @CurrentUser('driverId') driverId: string,
  ) {
    return this.dispatchService.handleRiderAccept(id, driverId);
  }

  @Post(':id/rider-decline')
  @ApiOperation({ summary: 'Rider declines dispatch offer (triggers next capped retry)' })
  async riderDecline(
    @Param('id') id: string,
    @CurrentUser('driverId') driverId: string,
  ) {
    await this.dispatchService.handleRiderDecline(id, driverId);
    return { success: true, message: 'Declined' };
  }
}
