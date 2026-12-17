import {
  WebSocketGateway,
  WebSocketServer,
  SubscribeMessage,
  OnGatewayInit,
  OnGatewayConnection,
  OnGatewayDisconnect,
  MessageBody,
  ConnectedSocket,
} from '@nestjs/websockets';
import { Server, Socket } from 'socket.io';
import {
  Logger,
  UnauthorizedException,
  Inject,
  forwardRef,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { AuthService } from '../modules/auth/auth.service';
import { LocationsService } from '../modules/locations/locations.service';
import { DriversService } from '../modules/drivers/drivers.service';
import { RidesService } from '../modules/rides/rides.service';
import { DispatchService } from '../modules/dispatch/dispatch.service';
import { UserRole } from '@prisma/client';

// Message types
export interface DriverLocationMessage {
  type: 'driver.location';
  driverId: string;
  lat: number;
  lon: number;
  ts: number;
}

export interface DriverOfferMessage {
  type: 'driver.offer';
  requestId: string;
  origin: { lat: number; lon: number };
  destination: { lat: number; lon: number };
  pickupEtaSec: number;
  tripEtaSec: number;
}

export interface RiderOfferMessage {
  type: 'rider.offer';
  orderId: string;
  pickup: { lat: number; lon: number };
  dropoff: { lat: number; lon: number };
  pickupEtaSec: number;
  deliveryEtaSec: number;
  expiresInSec: number;
}

export interface DriverAcceptMessage {
  type: 'driver.accept';
  requestId: string;
  driverId: string;
}

export interface DriverDeclineMessage {
  type: 'driver.decline';
  requestId: string;
  driverId: string;
}

export interface RiderStatusMessage {
  type: 'rider.status';
  requestId: string;
  status:
    | 'matching'
    | 'matched'
    | 'no_drivers'
    | 'driver_declined'
    | 'trip_started'
    | 'trip_completed';
  tripId?: string;
  driverId?: string;
  pickupEtaSec?: number;
  message?: string;
}

interface AuthenticatedSocket extends Socket {
  user?: {
    userId: string;
    email: string;
    role: UserRole;
    driverId?: string;
    restaurantId?: string;
  };
}

@WebSocketGateway({
  cors: {
    origin: '*',
  },
  namespace: '/ws',
})
export class WsGateway
  implements OnGatewayInit, OnGatewayConnection, OnGatewayDisconnect
{
  @WebSocketServer()
  server: Server;

  private readonly logger = new Logger(WsGateway.name);
  private readonly connectedClients = new Map<string, AuthenticatedSocket>();
  private readonly driverSockets = new Map<string, string>(); // driverId -> socketId
  private readonly riderSockets = new Map<string, string>(); // userId -> socketId
  private readonly restaurantSockets = new Map<string, string>(); // restaurantId -> socketId

  constructor(
    private readonly configService: ConfigService,
    private readonly authService: AuthService,
    private readonly locationsService: LocationsService,
    private readonly driversService: DriversService,
    @Inject(forwardRef(() => RidesService))
    private readonly ridesService: RidesService,
    @Inject(forwardRef(() => DispatchService))
    private readonly dispatchService: DispatchService,
  ) {}

  afterInit() {
    this.logger.log('WebSocket Gateway initialized');
  }

  async handleConnection(client: AuthenticatedSocket) {
    try {
      const token =
        (client.handshake.query.token as string) ||
        client.handshake.auth?.token ||
        client.handshake.headers.authorization?.replace('Bearer ', '');

      if (!token) {
        throw new UnauthorizedException('No token provided');
      }

      const payload = this.authService.verifyToken(token);
      const user = await this.authService.validateUser(payload.sub);

      if (!user) {
        throw new UnauthorizedException('User not found');
      }

      client.user = {
        userId: user.id,
        email: user.email,
        role: user.role,
        driverId: user.driver?.id,
        restaurantId: user.restaurant?.id,
      };

      this.connectedClients.set(client.id, client);

      // Join actor-specific rooms
      if ((user.role === UserRole.DRIVER || user.role === UserRole.RIDER) && user.driver) {
        this.driverSockets.set(user.driver.id, client.id);
        client.join(`driver:${user.driver.id}`);
        client.join(`rider:${user.driver.id}`);
        this.logger.log(`Driver/Rider ${user.driver.id} connected to room rider:${user.driver.id}`);
      } else if (user.role === UserRole.RESTAURANT && user.restaurant) {
        this.restaurantSockets.set(user.restaurant.id, client.id);
        client.join(`restaurant:${user.restaurant.id}`);
        this.logger.log(`Restaurant ${user.restaurant.id} connected`);
      } else {
        this.riderSockets.set(user.id, client.id);
        client.join(`customer:${user.id}`);
        client.join(`rider:${user.id}`);
        this.logger.log(`Customer ${user.id} connected`);
      }

      client.emit('connected', { userId: user.id, role: user.role });
    } catch (error) {
      this.logger.error(`Connection failed: ${error}`);
      client.emit('error', { message: 'Authentication failed' });
      client.disconnect();
    }
  }

  handleDisconnect(client: AuthenticatedSocket) {
    if (client.user) {
      if ((client.user.role === UserRole.DRIVER || client.user.role === UserRole.RIDER) && client.user.driverId) {
        this.driverSockets.delete(client.user.driverId);
        this.locationsService.removeDriverLocation(client.user.driverId);
        this.logger.log(`Rider/Driver ${client.user.driverId} disconnected`);
      } else if (client.user.role === UserRole.RESTAURANT && client.user.restaurantId) {
        this.restaurantSockets.delete(client.user.restaurantId);
        this.logger.log(`Restaurant ${client.user.restaurantId} disconnected`);
      } else {
        this.riderSockets.delete(client.user.userId);
        this.logger.log(`Customer ${client.user.userId} disconnected`);
      }
    }
    this.connectedClients.delete(client.id);
  }

  @SubscribeMessage('order.join')
  handleJoinOrder(
    @ConnectedSocket() client: AuthenticatedSocket,
    @MessageBody() data: { orderId: string },
  ) {
    if (data?.orderId) {
      client.join(`order:${data.orderId}`);
      this.logger.debug(`Client joined order room order:${data.orderId}`);
      return { success: true };
    }
    return { error: 'No orderId provided' };
  }

  @SubscribeMessage('driver.location')
  async handleDriverLocation(
    @ConnectedSocket() client: AuthenticatedSocket,
    @MessageBody() data: DriverLocationMessage,
  ) {
    const driverId = client.user?.driverId;
    if (!driverId) {
      return { error: 'Driver profile not found' };
    }

    await this.locationsService.updateDriverLocation({
      driverId,
      lat: data.lat,
      lon: data.lon,
      ts: data.ts || Date.now(),
    });

    // Broadcast location to any clients subscribed
    this.server.emit('rider.location_updated', {
      riderId: driverId,
      lat: data.lat,
      lon: data.lon,
    });

    return { success: true };
  }

  @SubscribeMessage('driver.accept')
  async handleDriverAccept(
    @ConnectedSocket() client: AuthenticatedSocket,
    @MessageBody() data: DriverAcceptMessage,
  ) {
    const driverId = client.user?.driverId;
    if (!driverId) {
      return { error: 'Driver profile not found' };
    }

    this.logger.log(`Driver ${driverId} accepted request ${data.requestId}`);
    const result = await this.ridesService.handleDriverAccept(
      data.requestId,
      driverId,
    );

    return { success: true, requestId: data.requestId, tripId: result?.id };
  }

  @SubscribeMessage('driver.decline')
  async handleDriverDecline(
    @ConnectedSocket() client: AuthenticatedSocket,
    @MessageBody() data: DriverDeclineMessage,
  ) {
    const driverId = client.user?.driverId;
    if (!driverId) {
      return { error: 'Driver profile not found' };
    }

    await this.ridesService.handleDriverDecline(data.requestId, driverId);
    return { success: true };
  }

  @SubscribeMessage('rider.order_accept')
  async handleRiderOrderAccept(
    @ConnectedSocket() client: AuthenticatedSocket,
    @MessageBody() data: { orderId: string },
  ) {
    const riderId = client.user?.driverId;
    if (!riderId) return { error: 'Rider profile not found' };

    const result = await this.dispatchService.handleRiderAccept(data.orderId, riderId);
    return { success: !!result, orderId: data.orderId };
  }

  @SubscribeMessage('rider.order_decline')
  async handleRiderOrderDecline(
    @ConnectedSocket() client: AuthenticatedSocket,
    @MessageBody() data: { orderId: string },
  ) {
    const riderId = client.user?.driverId;
    if (!riderId) return { error: 'Rider profile not found' };

    await this.dispatchService.handleRiderDecline(data.orderId, riderId);
    return { success: true };
  }

  // ==================== Outbound Messages ====================

  sendOfferToDriver(driverId: string, offer: DriverOfferMessage): boolean {
    const socketId = this.driverSockets.get(driverId);
    if (socketId) {
      this.server.to(socketId).emit('driver.offer', offer);
      return true;
    }
    return false;
  }

  sendOfferToRider(riderId: string, offer: RiderOfferMessage): boolean {
    const socketId = this.driverSockets.get(riderId);
    if (socketId) {
      this.server.to(socketId).emit('rider.offer', offer);
      this.logger.debug(`Dispatched rider.offer to Rider ${riderId}`);
      return true;
    }
    return false;
  }

  sendStatusToRider(riderId: string, status: RiderStatusMessage): boolean {
    const socketId = this.riderSockets.get(riderId);
    if (socketId) {
      this.server.to(socketId).emit('rider.status', status);
      return true;
    }
    return false;
  }

  sendOrderToRestaurant(restaurantId: string, payload: any): boolean {
    const socketId = this.restaurantSockets.get(restaurantId);
    if (socketId) {
      this.server.to(socketId).emit('order.placed', payload);
      this.logger.debug(`Sent order.placed to restaurant ${restaurantId}`);
      return true;
    }
    // Also emit to restaurant room
    this.server.to(`restaurant:${restaurantId}`).emit('order.placed', payload);
    return true;
  }

  sendStatusToCustomer(customerId: string, payload: any): boolean {
    this.server.to(`customer:${customerId}`).emit('order.status_changed', payload);
    return true;
  }

  broadcastOrderStatus(orderId: string, payload: any) {
    // Broadcast to the order room, customer room, and restaurant room
    this.server.to(`order:${orderId}`).emit('order.status_changed', payload);
    if (payload.customerId) {
      this.server.to(`customer:${payload.customerId}`).emit('order.status_changed', payload);
    }
    if (payload.restaurantId) {
      this.server.to(`restaurant:${payload.restaurantId}`).emit('order.status_changed', payload);
    }
    if (payload.riderId) {
      this.server.to(`rider:${payload.riderId}`).emit('order.status_changed', payload);
    }
    // Global broadcast for general watchers
    this.server.emit('order.status_changed', payload);
    this.logger.debug(`Broadcasted status for Order ${orderId}: ${payload.state}`);
  }

  isDriverConnected(driverId: string): boolean {
    return this.driverSockets.has(driverId);
  }

  isRiderConnected(riderId: string): boolean {
    return this.driverSockets.has(riderId) || this.riderSockets.has(riderId);
  }

  getConnectionStats() {
    return {
      total: this.connectedClients.size,
      drivers: this.driverSockets.size,
      riders: this.riderSockets.size,
      restaurants: this.restaurantSockets.size,
    };
  }
}
