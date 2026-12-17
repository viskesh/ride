import { Test, TestingModule } from '@nestjs/testing';
import { OrdersService } from './orders.service';
import { PrismaService } from '../../common/prisma/prisma.service';
import { DispatchService } from '../dispatch/dispatch.service';
import { WsGateway } from '../../ws/ws.gateway';
import { OrderState, UserRole } from '@prisma/client';
import { BadRequestException } from '@nestjs/common';

describe('OrdersService - State Machine & Cancellation Rules', () => {
  let service: OrdersService;
  let prisma: any;
  let dispatchService: any;
  let wsGateway: any;

  const mockOrder = {
    id: 'ord-123',
    orderNumber: 'ORD-001',
    customerId: 'cust-1',
    restaurantId: 'rest-1',
    riderId: null,
    state: OrderState.ORDER_PLACED,
    cancellationAllowed: true,
    originLat: -1.94,
    originLon: 30.06,
    destinationLat: -1.95,
    destinationLon: 30.07,
    restaurant: { id: 'rest-1', userId: 'rest-user-1', name: 'Tasty Bistro' },
    customer: { id: 'cust-1', email: 'customer@test.com' },
    rider: null,
  };

  beforeEach(async () => {
    prisma = {
      order: {
        create: jest.fn().mockResolvedValue(mockOrder),
        findUnique: jest.fn().mockResolvedValue(mockOrder),
        update: jest.fn().mockImplementation(({ data }) =>
          Promise.resolve({ ...mockOrder, ...data }),
        ),
        count: jest.fn().mockResolvedValue(1),
      },
      restaurant: {
        findUnique: jest.fn().mockResolvedValue({
          id: 'rest-1',
          userId: 'rest-user-1',
          lat: -1.94,
          lon: 30.06,
        }),
      },
      driver: {
        update: jest.fn().mockResolvedValue({}),
      },
    };

    dispatchService = {
      startAutoRiderSearch: jest.fn().mockResolvedValue(undefined),
    };

    wsGateway = {
      sendOrderToRestaurant: jest.fn(),
      broadcastOrderStatus: jest.fn(),
    };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        OrdersService,
        { provide: PrismaService, useValue: prisma },
        { provide: DispatchService, useValue: dispatchService },
        { provide: WsGateway, useValue: wsGateway },
      ],
    }).compile();

    service = module.get<OrdersService>(OrdersService);
  });

  describe('Order Creation', () => {
    it('should create order in ORDER_PLACED state with cancellationAllowed = true', async () => {
      const order = await service.createOrder('cust-1', {
        restaurantId: 'rest-1',
        items: [{ name: 'Burger', quantity: 2, price: 10 }],
        totalAmount: 20,
        destination: { lat: -1.95, lon: 30.07 },
      });

      expect(order.state).toBe(OrderState.ORDER_PLACED);
      expect(order.cancellationAllowed).toBe(true);
      expect(wsGateway.sendOrderToRestaurant).toHaveBeenCalled();
    });
  });

  describe('Order Lifecycle Transitions', () => {
    it('restaurant confirms order: ORDER_PLACED -> CONFIRMED (cancellation still allowed)', async () => {
      prisma.order.findUnique.mockResolvedValue({
        ...mockOrder,
        state: OrderState.ORDER_PLACED,
      });

      const updated = await service.updateState(
        'ord-123',
        'rest-user-1',
        UserRole.RESTAURANT,
        { state: OrderState.CONFIRMED },
      );

      expect(updated.state).toBe(OrderState.CONFIRMED);
      expect(updated.cancellationAllowed).toBe(true);
      expect(dispatchService.startAutoRiderSearch).not.toHaveBeenCalled();
    });

    it('restaurant starts preparing food: CONFIRMED -> PREPARING_FOOD (cancellation still allowed)', async () => {
      prisma.order.findUnique.mockResolvedValue({
        ...mockOrder,
        state: OrderState.CONFIRMED,
      });

      const updated = await service.updateState(
        'ord-123',
        'rest-user-1',
        UserRole.RESTAURANT,
        { state: OrderState.PREPARING_FOOD },
      );

      expect(updated.state).toBe(OrderState.PREPARING_FOOD);
      expect(updated.cancellationAllowed).toBe(true);
    });

    it('restaurant marks ready: PREPARING_FOOD -> READY_FOR_PICKUP (disables cancellation & triggers auto rider search)', async () => {
      prisma.order.findUnique.mockResolvedValue({
        ...mockOrder,
        state: OrderState.PREPARING_FOOD,
      });

      const updated = await service.updateState(
        'ord-123',
        'rest-user-1',
        UserRole.RESTAURANT,
        { state: OrderState.READY_FOR_PICKUP },
      );

      expect(updated.state).toBe(OrderState.READY_FOR_PICKUP);
      expect(updated.cancellationAllowed).toBe(false);
      expect(dispatchService.startAutoRiderSearch).toHaveBeenCalledWith('ord-123');
    });

    it('rejects invalid transitions (e.g. jumping ORDER_PLACED -> DELIVERED)', async () => {
      prisma.order.findUnique.mockResolvedValue({
        ...mockOrder,
        state: OrderState.ORDER_PLACED,
      });

      await expect(
        service.updateState('ord-123', 'rest-user-1', UserRole.RESTAURANT, {
          state: OrderState.DELIVERED,
        }),
      ).rejects.toThrow(BadRequestException);
    });
  });

  describe('Customer Cancellation Boundary Rule', () => {
    it('allows customer cancellation during ORDER_PLACED', async () => {
      prisma.order.findUnique.mockResolvedValue({
        ...mockOrder,
        state: OrderState.ORDER_PLACED,
      });

      const res = await service.cancelOrder('ord-123', 'cust-1', 'CUSTOMER', {
        reason: 'Changed mind',
      });

      expect(res.state).toBe(OrderState.CANCELED);
    });

    it('allows customer cancellation during CONFIRMED', async () => {
      prisma.order.findUnique.mockResolvedValue({
        ...mockOrder,
        state: OrderState.CONFIRMED,
      });

      const res = await service.cancelOrder('ord-123', 'cust-1', 'CUSTOMER', {
        reason: 'Order taking too long',
      });

      expect(res.state).toBe(OrderState.CANCELED);
    });

    it('allows customer cancellation during PREPARING_FOOD', async () => {
      prisma.order.findUnique.mockResolvedValue({
        ...mockOrder,
        state: OrderState.PREPARING_FOOD,
      });

      const res = await service.cancelOrder('ord-123', 'cust-1', 'CUSTOMER', {
        reason: 'Emergency cancellation',
      });

      expect(res.state).toBe(OrderState.CANCELED);
    });

    it('strictly blocks customer cancellation once READY_FOR_PICKUP is reached', async () => {
      prisma.order.findUnique.mockResolvedValue({
        ...mockOrder,
        state: OrderState.READY_FOR_PICKUP,
        cancellationAllowed: false,
      });

      await expect(
        service.cancelOrder('ord-123', 'cust-1', 'CUSTOMER', {
          reason: 'Too late',
        }),
      ).rejects.toThrow(
        /Customer cancellation is disabled from 'Ready for Pickup' onwards/,
      );
    });

    it('strictly blocks customer cancellation when WAITING_FOR_RIDER or OUT_FOR_DELIVERY', async () => {
      prisma.order.findUnique.mockResolvedValue({
        ...mockOrder,
        state: OrderState.OUT_FOR_DELIVERY,
        cancellationAllowed: false,
      });

      await expect(
        service.cancelOrder('ord-123', 'cust-1', 'CUSTOMER', {}),
      ).rejects.toThrow(BadRequestException);
    });
  });
});
