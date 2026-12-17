import {
  Injectable,
  NotFoundException,
  BadRequestException,
  ForbiddenException,
  Logger,
  Inject,
  forwardRef,
} from '@nestjs/common';
import { PrismaService } from '../../common/prisma/prisma.service';
import { DispatchService } from '../dispatch/dispatch.service';
import { WsGateway } from '../../ws/ws.gateway';
import { OrderState, UserRole, DriverStatus } from '@prisma/client';
import { CreateOrderDto } from './dto/create-order.dto';
import { UpdateOrderStateDto } from './dto/update-order-state.dto';
import { CancelOrderDto } from './dto/cancel-order.dto';

// Valid sequential order transitions as defined in the lifecycle specification:
// Order Placed -> (restaurant) Confirmed -> (restaurant) Preparing Food -> (restaurant) Ready for Pickup ->
// (system) Waiting for Rider -> (system) Rider Assigned -> (rider) Picked Up -> (rider) Out for Delivery -> Delivered
const VALID_ORDER_TRANSITIONS: Record<OrderState, OrderState[]> = {
  [OrderState.ORDER_PLACED]: [OrderState.CONFIRMED, OrderState.CANCELED],
  [OrderState.CONFIRMED]: [OrderState.PREPARING_FOOD, OrderState.CANCELED],
  [OrderState.PREPARING_FOOD]: [OrderState.READY_FOR_PICKUP, OrderState.CANCELED],
  [OrderState.READY_FOR_PICKUP]: [OrderState.WAITING_FOR_RIDER, OrderState.CANCELED],
  [OrderState.WAITING_FOR_RIDER]: [OrderState.RIDER_ASSIGNED, OrderState.CANCELED],
  [OrderState.RIDER_ASSIGNED]: [OrderState.PICKED_UP, OrderState.CANCELED],
  [OrderState.PICKED_UP]: [OrderState.OUT_FOR_DELIVERY, OrderState.CANCELED],
  [OrderState.OUT_FOR_DELIVERY]: [OrderState.DELIVERED, OrderState.CANCELED],
  [OrderState.DELIVERED]: [],
  [OrderState.CANCELED]: [],
};

// Customer is permitted to cancel only up to PREPARING_FOOD.
// Strictly disabled starting at READY_FOR_PICKUP.
const CUSTOMER_CANCELLABLE_STATES = [
  OrderState.ORDER_PLACED,
  OrderState.CONFIRMED,
  OrderState.PREPARING_FOOD,
];

@Injectable()
export class OrdersService {
  private readonly logger = new Logger(OrdersService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly dispatchService: DispatchService,
    @Inject(forwardRef(() => WsGateway))
    private readonly wsGateway: WsGateway,
  ) {}

  /**
   * Customer places a new order
   * State: ORDER_PLACED
   */
  async createOrder(customerId: string, dto: CreateOrderDto) {
    const restaurant = await this.prisma.restaurant.findUnique({
      where: { id: dto.restaurantId },
    });

    if (!restaurant) {
      throw new NotFoundException(`Restaurant ${dto.restaurantId} not found`);
    }

    const orderCount = await this.prisma.order.count();
    const orderNumber = `ORD-${Date.now().toString().slice(-6)}-${orderCount + 1}`;

    const order = await this.prisma.order.create({
      data: {
        orderNumber,
        customerId,
        restaurantId: dto.restaurantId,
        items: dto.items as any,
        totalAmount: dto.totalAmount,
        originLat: restaurant.lat,
        originLon: restaurant.lon,
        destinationLat: dto.destination.lat,
        destinationLon: dto.destination.lon,
        deliveryAddress: dto.deliveryAddress || 'Customer Location',
        state: OrderState.ORDER_PLACED,
        cancellationAllowed: true, // Customer cancellation allowed up to Confirmed / Preparing Food
      },
      include: {
        restaurant: true,
        customer: { select: { id: true, email: true } },
      },
    });

    this.logger.log(`Order ${order.id} placed by Customer ${customerId}`);

    // Notify restaurant via WebSocket
    this.wsGateway.sendOrderToRestaurant(restaurant.id, {
      type: 'order.placed',
      orderId: order.id,
      orderNumber: order.orderNumber,
      items: order.items,
      totalAmount: order.totalAmount,
      customerEmail: order.customer.email,
    });

    return order;
  }

  /**
   * Transition order state according to actor role and lifecycle specification
   */
  async updateState(
    orderId: string,
    userId: string,
    role: UserRole | string,
    dto: UpdateOrderStateDto,
  ) {
    const order = await this.prisma.order.findUnique({
      where: { id: orderId },
      include: {
        restaurant: true,
        customer: { select: { id: true, email: true } },
        rider: { include: { user: { select: { id: true, email: true } } } },
      },
    });

    if (!order) {
      throw new NotFoundException(`Order ${orderId} not found`);
    }

    // Role authorization check
    if (role === UserRole.RESTAURANT) {
      if (order.restaurant.userId !== userId) {
        throw new ForbiddenException('You do not own this restaurant');
      }
      // Restaurant can only update to CONFIRMED, PREPARING_FOOD, READY_FOR_PICKUP, or CANCELED
      const allowedRestaurantStates = [
        OrderState.CONFIRMED,
        OrderState.PREPARING_FOOD,
        OrderState.READY_FOR_PICKUP,
        OrderState.CANCELED,
      ];
      if (!allowedRestaurantStates.includes(dto.state)) {
        throw new BadRequestException(`Restaurant cannot transition order to ${dto.state}`);
      }
    } else if (role === UserRole.RIDER || role === UserRole.DRIVER) {
      if (order.rider?.userId !== userId) {
        throw new ForbiddenException('You are not the assigned rider for this order');
      }
      // Rider can transition to PICKED_UP, OUT_FOR_DELIVERY, DELIVERED
      const allowedRiderStates = [
        OrderState.PICKED_UP,
        OrderState.OUT_FOR_DELIVERY,
        OrderState.DELIVERED,
      ];
      if (!allowedRiderStates.includes(dto.state)) {
        throw new BadRequestException(`Rider cannot transition order to ${dto.state}`);
      }
    }

    // Validate state machine sequence
    const allowedNext = VALID_ORDER_TRANSITIONS[order.state];
    if (!allowedNext.includes(dto.state)) {
      throw new BadRequestException(
        `Invalid lifecycle transition: Cannot move from ${order.state} to ${dto.state}`,
      );
    }

    // Prepare update data and timestamps
    const updateData: any = {
      state: dto.state,
    };

    if (dto.state === OrderState.CONFIRMED) {
      updateData.confirmedAt = new Date();
      updateData.cancellationAllowed = true;
    } else if (dto.state === OrderState.PREPARING_FOOD) {
      updateData.preparingAt = new Date();
      updateData.cancellationAllowed = true;
    } else if (dto.state === OrderState.READY_FOR_PICKUP) {
      updateData.readyAt = new Date();
      // CRITICAL RULE: Customer cancellation is disabled from here!
      updateData.cancellationAllowed = false;
    } else if (dto.state === OrderState.PICKED_UP) {
      updateData.pickedUpAt = new Date();
    } else if (dto.state === OrderState.OUT_FOR_DELIVERY) {
      updateData.outForDeliveryAt = new Date();
    } else if (dto.state === OrderState.DELIVERED) {
      updateData.deliveredAt = new Date();
      // Free up rider back to ONLINE
      if (order.riderId) {
        await this.prisma.driver.update({
          where: { id: order.riderId },
          data: { status: DriverStatus.ONLINE },
        });
      }
    }

    const updatedOrder = await this.prisma.order.update({
      where: { id: orderId },
      data: updateData,
      include: {
        restaurant: true,
        customer: { select: { id: true, email: true } },
        rider: { include: { user: { select: { id: true, email: true } } } },
      },
    });

    this.logger.log(`Order ${orderId} transitioned: ${order.state} -> ${dto.state}`);

    // Broadcast status change to Customer, Restaurant, and Rider
    this.wsGateway.broadcastOrderStatus(orderId, {
      orderId,
      orderNumber: updatedOrder.orderNumber,
      customerId: updatedOrder.customerId,
      restaurantId: updatedOrder.restaurantId,
      riderId: updatedOrder.riderId || undefined,
      state: dto.state,
      cancellationAllowed: updatedOrder.cancellationAllowed,
      message: `Order is now ${dto.state.replace(/_/g, ' ')}`,
    });

    // AUTO-TRIGGER: When food is READY_FOR_PICKUP, trigger system auto rider search!
    if (dto.state === OrderState.READY_FOR_PICKUP) {
      this.logger.log(
        `[Auto Dispatch Trigger] Order ${orderId} is READY_FOR_PICKUP. Triggering system auto rider search.`,
      );
      // Asynchronously trigger auto rider search
      this.dispatchService.startAutoRiderSearch(orderId).catch((err) => {
        this.logger.error(`Error in auto rider search for order ${orderId}: ${err}`);
      });
    }

    return updatedOrder;
  }

  /**
   * Cancel an order with strict customer cancellation boundary enforcement
   * "Customer cancellation allowed up to here" (CONFIRMED / PREPARING_FOOD)
   * "Customer cancellation disabled from here" (READY_FOR_PICKUP onwards)
   */
  async cancelOrder(orderId: string, userId: string, role: string, dto: CancelOrderDto) {
    const order = await this.prisma.order.findUnique({
      where: { id: orderId },
      include: { restaurant: true },
    });

    if (!order) {
      throw new NotFoundException(`Order ${orderId} not found`);
    }

    // Customer cancellation validation
    if (role === UserRole.CUSTOMER || role === 'CUSTOMER') {
      if (order.customerId !== userId) {
        throw new ForbiddenException('You can only cancel your own orders');
      }

      // Check boundary rule: Customer cancellation is disabled once READY_FOR_PICKUP is reached
      if (!CUSTOMER_CANCELLABLE_STATES.includes(order.state)) {
        throw new BadRequestException(
          `Customer cancellation is disabled from 'Ready for Pickup' onwards. Current status: ${order.state}`,
        );
      }
    }

    // Free rider if assigned
    if (order.riderId) {
      await this.prisma.driver.update({
        where: { id: order.riderId },
        data: { status: DriverStatus.ONLINE },
      });
    }

    const updatedOrder = await this.prisma.order.update({
      where: { id: orderId },
      data: {
        state: OrderState.CANCELED,
        cancellationAllowed: false,
        canceledAt: new Date(),
        canceledBy: `${role}:${userId}`,
        cancelReason: dto.reason || 'User requested cancellation',
      },
      include: {
        restaurant: true,
        customer: { select: { id: true, email: true } },
      },
    });

    this.logger.log(`Order ${orderId} CANCELED by ${role} (Reason: ${dto.reason})`);

    // Broadcast cancellation
    this.wsGateway.broadcastOrderStatus(orderId, {
      orderId,
      customerId: order.customerId,
      restaurantId: order.restaurantId,
      state: OrderState.CANCELED,
      cancellationAllowed: false,
      message: `Order canceled: ${dto.reason || 'No reason provided'}`,
    });

    return updatedOrder;
  }

  async getOrder(orderId: string) {
    const order = await this.prisma.order.findUnique({
      where: { id: orderId },
      include: {
        restaurant: true,
        customer: { select: { id: true, email: true } },
        rider: {
          include: {
            user: { select: { id: true, email: true } },
          },
        },
      },
    });

    if (!order) {
      throw new NotFoundException(`Order ${orderId} not found`);
    }

    return order;
  }

  async findUserOrders(userId: string, role: string) {
    if (role === UserRole.CUSTOMER || role === 'CUSTOMER') {
      return this.prisma.order.findMany({
        where: { customerId: userId },
        orderBy: { createdAt: 'desc' },
        include: {
          restaurant: true,
          rider: { include: { user: { select: { id: true, email: true } } } },
        },
      });
    } else if (role === UserRole.RESTAURANT || role === 'RESTAURANT') {
      const rest = await this.prisma.restaurant.findUnique({
        where: { userId },
      });
      if (!rest) return [];
      return this.prisma.order.findMany({
        where: { restaurantId: rest.id },
        orderBy: { createdAt: 'desc' },
        include: {
          customer: { select: { id: true, email: true } },
          rider: { include: { user: { select: { id: true, email: true } } } },
        },
      });
    } else if (role === UserRole.RIDER || role === UserRole.DRIVER || role === 'RIDER' || role === 'DRIVER') {
      const driver = await this.prisma.driver.findUnique({
        where: { userId },
      });
      if (!driver) return [];
      return this.prisma.order.findMany({
        where: { riderId: driver.id },
        orderBy: { createdAt: 'desc' },
        include: {
          restaurant: true,
          customer: { select: { id: true, email: true } },
        },
      });
    }

    return this.prisma.order.findMany({
      orderBy: { createdAt: 'desc' },
      include: {
        restaurant: true,
        customer: { select: { id: true, email: true } },
        rider: { include: { user: { select: { id: true, email: true } } } },
      },
    });
  }
}
