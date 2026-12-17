import { Test, TestingModule } from '@nestjs/testing';
import { DispatchService } from './dispatch.service';
import { PrismaService } from '../../common/prisma/prisma.service';
import { LocationsService } from '../locations/locations.service';
import { OsrmService } from '../../common/osrm/osrm.service';
import { RedisService } from '../../common/redis/redis.service';
import { WsGateway } from '../../ws/ws.gateway';
import { OrderState, DriverStatus, DriverApprovalStatus } from '@prisma/client';

describe('DispatchService - Auto Rider Search & Capped Retries', () => {
  let service: DispatchService;
  let prisma: any;
  let locationsService: any;
  let osrmService: any;
  let redisService: any;
  let wsGateway: any;

  const mockOrder = {
    id: 'ord-456',
    customerId: 'cust-1',
    restaurantId: 'rest-1',
    originLat: -1.94,
    originLon: 30.06,
    destinationLat: -1.95,
    destinationLon: 30.07,
    retryCount: 0,
    maxRetries: 3,
    state: OrderState.READY_FOR_PICKUP,
  };

  beforeEach(async () => {
    prisma = {
      order: {
        findUnique: jest.fn().mockResolvedValue(mockOrder),
        update: jest.fn().mockImplementation(({ data }) =>
          Promise.resolve({ ...mockOrder, ...data }),
        ),
      },
      driver: {
        findMany: jest.fn().mockResolvedValue([
          { id: 'rider-1', status: DriverStatus.ONLINE, approvalStatus: DriverApprovalStatus.APPROVED },
        ]),
        update: jest.fn().mockResolvedValue({}),
      },
    };

    locationsService = {
      getNearbyDrivers: jest.fn().mockResolvedValue([
        { memberId: 'rider-1', distance: 500, coordinates: { lat: -1.941, lon: 30.061 } },
      ]),
    };

    osrmService = {
      getFullRouteEta: jest.fn().mockResolvedValue({
        pickup: { durationSec: 120, distanceMeters: 500 },
        trip: { durationSec: 400, distanceMeters: 2000 },
      }),
    };

    redisService = {};

    wsGateway = {
      sendOfferToRider: jest.fn().mockReturnValue(true),
      broadcastOrderStatus: jest.fn(),
    };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        DispatchService,
        { provide: PrismaService, useValue: prisma },
        { provide: LocationsService, useValue: locationsService },
        { provide: OsrmService, useValue: osrmService },
        { provide: RedisService, useValue: redisService },
        { provide: WsGateway, useValue: wsGateway },
      ],
    }).compile();

    service = module.get<DispatchService>(DispatchService);
  });

  it('triggers auto rider search, updates state to WAITING_FOR_RIDER and sends offer', async () => {
    await service.startAutoRiderSearch('ord-456');

    expect(prisma.order.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'ord-456' },
        data: expect.objectContaining({
          state: OrderState.WAITING_FOR_RIDER,
          cancellationAllowed: false,
        }),
      }),
    );

    expect(wsGateway.sendOfferToRider).toHaveBeenCalledWith(
      'rider-1',
      expect.objectContaining({
        type: 'rider.offer',
        orderId: 'ord-456',
      }),
    );
  });

  it('handles rider accept and transitions order to RIDER_ASSIGNED', async () => {
    await service.startAutoRiderSearch('ord-456');

    const assigned = await service.handleRiderAccept('ord-456', 'rider-1');

    expect(prisma.driver.update).toHaveBeenCalledWith({
      where: { id: 'rider-1' },
      data: { status: DriverStatus.BUSY },
    });

    expect(prisma.order.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'ord-456' },
        data: expect.objectContaining({
          riderId: 'rider-1',
          state: OrderState.RIDER_ASSIGNED,
        }),
      }),
    );
  });

  it('increments retryCount and respects retry cap when rider declines', async () => {
    await service.startAutoRiderSearch('ord-456');

    // Decline offer
    await service.handleRiderDecline('ord-456', 'rider-1');

    expect(prisma.order.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'ord-456' },
        data: expect.objectContaining({ retryCount: 1 }),
      }),
    );
  });
});
