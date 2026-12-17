import {
  Injectable,
  NotFoundException,
  ForbiddenException,
} from '@nestjs/common';
import { PrismaService } from '../../common/prisma/prisma.service';
import { OrdersService } from '../orders/orders.service';
import { CreateRestaurantDto } from './dto/create-restaurant.dto';
import { OrderState, UserRole } from '@prisma/client';

@Injectable()
export class RestaurantsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly ordersService: OrdersService,
  ) {}

  async findAll() {
    return this.prisma.restaurant.findMany({
      where: { isActive: true },
      include: {
        user: { select: { id: true, email: true } },
      },
    });
  }

  async findOne(id: string) {
    const restaurant = await this.prisma.restaurant.findUnique({
      where: { id },
      include: {
        user: { select: { id: true, email: true } },
      },
    });

    if (!restaurant) {
      throw new NotFoundException(`Restaurant with ID ${id} not found`);
    }

    return restaurant;
  }

  async findByUserId(userId: string) {
    const restaurant = await this.prisma.restaurant.findUnique({
      where: { userId },
    });

    if (!restaurant) {
      throw new NotFoundException(`No restaurant profile found for user ${userId}`);
    }

    return restaurant;
  }

  async create(userId: string, dto: CreateRestaurantDto) {
    return this.prisma.restaurant.create({
      data: {
        userId,
        name: dto.name,
        address: dto.address,
        lat: dto.lat,
        lon: dto.lon,
        phone: dto.phone,
      },
    });
  }

  /**
   * Restaurant Action: Confirm Order
   * Lifecycle step 2: Order Placed -> Confirmed
   */
  async confirmOrder(orderId: string, userId: string) {
    return this.ordersService.updateState(orderId, userId, UserRole.RESTAURANT, {
      state: OrderState.CONFIRMED,
    });
  }

  /**
   * Restaurant Action: Preparing Food
   * Lifecycle step 3: Confirmed -> Preparing Food
   */
  async prepareFood(orderId: string, userId: string) {
    return this.ordersService.updateState(orderId, userId, UserRole.RESTAURANT, {
      state: OrderState.PREPARING_FOOD,
    });
  }

  /**
   * Restaurant Action: Ready for Pickup
   * Lifecycle step 4: Preparing Food -> Ready for Pickup
   * Customer cancellation is disabled and System auto rider search is triggered!
   */
  async markReadyForPickup(orderId: string, userId: string) {
    return this.ordersService.updateState(orderId, userId, UserRole.RESTAURANT, {
      state: OrderState.READY_FOR_PICKUP,
    });
  }

  async getRestaurantOrders(restaurantId: string) {
    return this.prisma.order.findMany({
      where: { restaurantId },
      orderBy: { createdAt: 'desc' },
      include: {
        customer: { select: { id: true, email: true } },
        rider: { include: { user: { select: { id: true, email: true } } } },
      },
    });
  }
}
