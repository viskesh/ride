import {
  Injectable,
  NotFoundException,
  ForbiddenException,
} from '@nestjs/common';
import { PrismaService } from '../../common/prisma/prisma.service';
import { OrdersService } from '../orders/orders.service';
import { DispatchService } from '../dispatch/dispatch.service';
import { DriversService } from '../drivers/drivers.service';
import { OrderState, UserRole } from '@prisma/client';

@Injectable()
export class RidersService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly ordersService: OrdersService,
    private readonly dispatchService: DispatchService,
    private readonly driversService: DriversService,
  ) {}

  async getProfile(userId: string) {
    return this.driversService.findByUserId(userId);
  }

  /**
   * Rider accepts dispatch offer
   * State: RIDER_ASSIGNED (no status change)
   */
  async acceptOffer(orderId: string, userId: string) {
    const rider = await this.driversService.findByUserId(userId);
    return this.dispatchService.handleRiderAccept(orderId, rider.id);
  }

  /**
   * Rider declines dispatch offer
   */
  async declineOffer(orderId: string, userId: string) {
    const rider = await this.driversService.findByUserId(userId);
    return this.dispatchService.handleRiderDecline(orderId, rider.id);
  }

  /**
   * Rider Action: Picked Up food from restaurant
   * Lifecycle step 6: RIDER_ASSIGNED -> PICKED_UP
   */
  async markPickedUp(orderId: string, userId: string) {
    return this.ordersService.updateState(orderId, userId, UserRole.RIDER, {
      state: OrderState.PICKED_UP,
    });
  }

  /**
   * Rider Action: Out for Delivery to customer
   * Lifecycle step 7: PICKED_UP -> OUT_FOR_DELIVERY
   */
  async markOutForDelivery(orderId: string, userId: string) {
    return this.ordersService.updateState(orderId, userId, UserRole.RIDER, {
      state: OrderState.OUT_FOR_DELIVERY,
    });
  }

  /**
   * Rider Action: Delivered order to customer
   * Lifecycle step 8: OUT_FOR_DELIVERY -> DELIVERED
   */
  async markDelivered(orderId: string, userId: string) {
    return this.ordersService.updateState(orderId, userId, UserRole.RIDER, {
      state: OrderState.DELIVERED,
    });
  }
}
