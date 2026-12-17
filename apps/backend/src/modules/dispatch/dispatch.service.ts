import {
  Injectable,
  Logger,
  Inject,
  forwardRef,
} from '@nestjs/common';
import { PrismaService } from '../../common/prisma/prisma.service';
import { LocationsService } from '../locations/locations.service';
import { OsrmService, Coordinates } from '../../common/osrm/osrm.service';
import { RedisService } from '../../common/redis/redis.service';
import { WsGateway } from '../../ws/ws.gateway';
import { DriverStatus, DriverApprovalStatus, OrderState } from '@prisma/client';

export interface RiderMatchCandidate {
  riderId: string;
  distance: number;
  coordinates: Coordinates;
  pickupEtaSec: number;
  deliveryEtaSec: number;
  score: number;
}

interface PendingDispatch {
  orderId: string;
  restaurantLocation: Coordinates;
  customerLocation: Coordinates;
  currentCandidate: RiderMatchCandidate | null;
  declinedRiders: string[];
  retryCount: number;
  maxRetries: number;
  timeoutHandle?: NodeJS.Timeout;
}

const RIDER_OFFER_TIMEOUT_MS = 30000; // 30 seconds to respond
const DEFAULT_MAX_RETRIES = 5;

@Injectable()
export class DispatchService {
  private readonly logger = new Logger(DispatchService.name);
  private readonly activeDispatches = new Map<string, PendingDispatch>();

  constructor(
    private readonly prisma: PrismaService,
    private readonly locationsService: LocationsService,
    private readonly osrmService: OsrmService,
    private readonly redis: RedisService,
    @Inject(forwardRef(() => WsGateway))
    private readonly wsGateway: WsGateway,
  ) {}

  /**
   * Automatically triggered when an order reaches READY_FOR_PICKUP.
   * Enters WAITING_FOR_RIDER and initiates candidate ranking & dispatch offers.
   */
  async startAutoRiderSearch(orderId: string) {
    this.logger.log(`[Auto Rider Search] Initiating dispatch for Order: ${orderId}`);

    const order = await this.prisma.order.findUnique({
      where: { id: orderId },
      include: { restaurant: true, customer: true },
    });

    if (!order) {
      this.logger.error(`Order ${orderId} not found for auto rider search`);
      return;
    }

    // Set order status to WAITING_FOR_RIDER
    await this.prisma.order.update({
      where: { id: orderId },
      data: {
        state: OrderState.WAITING_FOR_RIDER,
        cancellationAllowed: false, // Explicitly locked
      },
    });

    // Notify customer & restaurant of WAITING_FOR_RIDER status
    this.wsGateway.broadcastOrderStatus(orderId, {
      orderId,
      customerId: order.customerId,
      restaurantId: order.restaurantId,
      state: OrderState.WAITING_FOR_RIDER,
      cancellationAllowed: false,
      message: 'Searching for nearby riders...',
    });

    const pendingDispatch: PendingDispatch = {
      orderId,
      restaurantLocation: { lat: order.originLat, lon: order.originLon },
      customerLocation: { lat: order.destinationLat, lon: order.destinationLon },
      currentCandidate: null,
      declinedRiders: [],
      retryCount: order.retryCount || 0,
      maxRetries: order.maxRetries || DEFAULT_MAX_RETRIES,
    };

    this.activeDispatches.set(orderId, pendingDispatch);

    await this.dispatchNextRider(orderId);
  }

  /**
   * Dispatches the next best rider candidate with capped retries.
   */
  private async dispatchNextRider(orderId: string) {
    const dispatch = this.activeDispatches.get(orderId);
    if (!dispatch) return;

    // Check if retries capped
    if (dispatch.retryCount >= dispatch.maxRetries) {
      this.logger.warn(
        `[System Retries Capped] Order ${orderId} reached max retry limit (${dispatch.maxRetries}). Escalating to admin.`,
      );

      this.wsGateway.broadcastOrderStatus(orderId, {
        orderId,
        state: OrderState.WAITING_FOR_RIDER,
        message: 'High demand: Rider search capped. Retrying dispatch shortly.',
        retriesCapped: true,
      });

      return;
    }

    // Search for candidates via Redis GEO
    const candidates = await this.findNearbyRiderCandidates(
      dispatch.restaurantLocation,
      dispatch.customerLocation,
      dispatch.declinedRiders,
    );

    if (candidates.length === 0) {
      this.logger.log(
        `No available riders nearby for Order ${orderId} (attempt ${dispatch.retryCount + 1}/${dispatch.maxRetries})`,
      );
      dispatch.retryCount += 1;
      await this.prisma.order.update({
        where: { id: orderId },
        data: { retryCount: dispatch.retryCount },
      });

      // Retry after a short backoff if within cap
      if (dispatch.retryCount < dispatch.maxRetries) {
        dispatch.timeoutHandle = setTimeout(() => {
          this.dispatchNextRider(orderId);
        }, 5000);
      }
      return;
    }

    const candidate = candidates[0];
    dispatch.currentCandidate = candidate;

    // Send dispatch offer to rider via WebSocket
    const sent = this.wsGateway.sendOfferToRider(candidate.riderId, {
      type: 'rider.offer',
      orderId,
      pickup: dispatch.restaurantLocation,
      dropoff: dispatch.customerLocation,
      pickupEtaSec: candidate.pickupEtaSec,
      deliveryEtaSec: candidate.deliveryEtaSec,
      expiresInSec: RIDER_OFFER_TIMEOUT_MS / 1000,
    });

    if (!sent) {
      this.logger.warn(`Rider ${candidate.riderId} not connected. Skipping to next.`);
      dispatch.declinedRiders.push(candidate.riderId);
      await this.dispatchNextRider(orderId);
      return;
    }

    this.logger.log(
      `Offer dispatched to Rider ${candidate.riderId} for Order ${orderId}`,
    );

    // Timeout if rider doesn't respond
    dispatch.timeoutHandle = setTimeout(() => {
      this.handleRiderTimeout(orderId);
    }, RIDER_OFFER_TIMEOUT_MS);
  }

  /**
   * Handle Rider accepting the order offer.
   * Transitions order to RIDER_ASSIGNED.
   * Note: as specified in the diagram: (rider accepts - no status change afterwards until picked up).
   */
  async handleRiderAccept(orderId: string, riderId: string) {
    const dispatch = this.activeDispatches.get(orderId);
    if (!dispatch) {
      this.logger.warn(`Order ${orderId} dispatch not active or already accepted`);
      return null;
    }

    if (dispatch.currentCandidate?.riderId !== riderId) {
      this.logger.warn(`Rider ${riderId} cannot accept order ${orderId} - offer expired or mismatched`);
      return null;
    }

    if (dispatch.timeoutHandle) {
      clearTimeout(dispatch.timeoutHandle);
    }

    // Set rider status to BUSY
    await this.prisma.driver.update({
      where: { id: riderId },
      data: { status: DriverStatus.BUSY },
    });

    // Update order with riderId and state RIDER_ASSIGNED
    const updatedOrder = await this.prisma.order.update({
      where: { id: orderId },
      data: {
        riderId,
        state: OrderState.RIDER_ASSIGNED,
        assignedAt: new Date(),
        pickupEtaSec: dispatch.currentCandidate.pickupEtaSec,
        deliveryEtaSec: dispatch.currentCandidate.deliveryEtaSec,
      },
      include: {
        customer: { select: { id: true, email: true } },
        restaurant: true,
        rider: {
          include: {
            user: { select: { id: true, email: true } },
          },
        },
      },
    });

    // Broadcast RIDER_ASSIGNED status
    this.wsGateway.broadcastOrderStatus(orderId, {
      orderId,
      customerId: updatedOrder.customerId,
      restaurantId: updatedOrder.restaurantId,
      riderId,
      state: OrderState.RIDER_ASSIGNED,
      pickupEtaSec: dispatch.currentCandidate.pickupEtaSec,
      deliveryEtaSec: dispatch.currentCandidate.deliveryEtaSec,
      message: 'Rider assigned and en route to restaurant.',
    });

    this.activeDispatches.delete(orderId);
    this.logger.log(`Order ${orderId} successfully assigned to Rider ${riderId}`);
    return updatedOrder;
  }

  /**
   * Handle Rider declining the order offer.
   */
  async handleRiderDecline(orderId: string, riderId: string) {
    const dispatch = this.activeDispatches.get(orderId);
    if (!dispatch) return;

    if (dispatch.timeoutHandle) {
      clearTimeout(dispatch.timeoutHandle);
    }

    this.logger.log(`Rider ${riderId} declined Order ${orderId}`);
    dispatch.declinedRiders.push(riderId);
    dispatch.currentCandidate = null;
    dispatch.retryCount += 1;

    await this.prisma.order.update({
      where: { id: orderId },
      data: { retryCount: dispatch.retryCount },
    });

    await this.dispatchNextRider(orderId);
  }

  /**
   * Handle rider timeout (30 seconds no response).
   */
  private async handleRiderTimeout(orderId: string) {
    const dispatch = this.activeDispatches.get(orderId);
    if (!dispatch || !dispatch.currentCandidate) return;

    this.logger.log(`Rider ${dispatch.currentCandidate.riderId} offer timed out for Order ${orderId}`);
    dispatch.declinedRiders.push(dispatch.currentCandidate.riderId);
    dispatch.currentCandidate = null;
    dispatch.retryCount += 1;

    await this.prisma.order.update({
      where: { id: orderId },
      data: { retryCount: dispatch.retryCount },
    });

    await this.dispatchNextRider(orderId);
  }

  /**
   * Find nearby online riders, filter out declined ones, and score using OSRM.
   */
  private async findNearbyRiderCandidates(
    origin: Coordinates,
    destination: Coordinates,
    declinedRiderIds: string[],
  ): Promise<RiderMatchCandidate[]> {
    const radiusMeters = 10000; // 10km radius
    const nearby = await this.locationsService.getNearbyDrivers(
      origin.lat,
      origin.lon,
      radiusMeters,
      10,
    );

    if (nearby.length === 0) return [];

    const riderIds = nearby
      .map((n) => n.memberId)
      .filter((id) => !declinedRiderIds.includes(id));

    if (riderIds.length === 0) return [];

    const onlineRiders = await this.prisma.driver.findMany({
      where: {
        id: { in: riderIds },
        status: DriverStatus.ONLINE,
        approvalStatus: DriverApprovalStatus.APPROVED,
      },
    });

    const onlineIds = new Set(onlineRiders.map((r) => r.id));
    const activeNearby = nearby.filter((n) => onlineIds.has(n.memberId));

    const candidates: RiderMatchCandidate[] = [];

    for (const rider of activeNearby) {
      try {
        const { pickup, trip } = await this.osrmService.getFullRouteEta(
          { lat: rider.coordinates.lat, lon: rider.coordinates.lon },
          origin,
          destination,
        );

        const score = pickup.durationSec * 0.7 + trip.durationSec * 0.3;

        candidates.push({
          riderId: rider.memberId,
          distance: rider.distance,
          coordinates: rider.coordinates,
          pickupEtaSec: pickup.durationSec,
          deliveryEtaSec: trip.durationSec,
          score,
        });
      } catch (err) {
        this.logger.warn(`Failed OSRM ETA for rider ${rider.memberId}: ${err}`);
      }
    }

    candidates.sort((a, b) => a.score - b.score);
    return candidates;
  }
}
