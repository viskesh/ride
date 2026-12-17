import { Injectable } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { Observable } from 'rxjs';
import { environment } from '../../../environments/environment';

export type OrderState =
  | 'ORDER_PLACED'
  | 'CONFIRMED'
  | 'PREPARING_FOOD'
  | 'READY_FOR_PICKUP'
  | 'WAITING_FOR_RIDER'
  | 'RIDER_ASSIGNED'
  | 'PICKED_UP'
  | 'OUT_FOR_DELIVERY'
  | 'DELIVERED'
  | 'CANCELED';

export interface OrderItem {
  name: string;
  quantity: number;
  price: number;
}

export interface Order {
  id: string;
  orderNumber: string;
  customerId: string;
  restaurantId: string;
  riderId?: string;
  state: OrderState;
  items: OrderItem[];
  totalAmount: number;
  originLat: number;
  originLon: number;
  destinationLat: number;
  destinationLon: number;
  deliveryAddress?: string;
  retryCount: number;
  maxRetries: number;
  cancellationAllowed: boolean;
  pickupEtaSec?: number;
  deliveryEtaSec?: number;
  restaurant?: {
    id: string;
    name: string;
    address: string;
  };
  rider?: {
    id: string;
    vehicleInfo?: any;
    user?: {
      email: string;
    };
  };
  placedAt: string;
  confirmedAt?: string;
  preparingAt?: string;
  readyAt?: string;
  assignedAt?: string;
  pickedUpAt?: string;
  outForDeliveryAt?: string;
  deliveredAt?: string;
  canceledAt?: string;
  cancelReason?: string;
}

export interface CreateOrderPayload {
  restaurantId: string;
  items: OrderItem[];
  totalAmount: number;
  destination: { lat: number; lon: number };
  deliveryAddress?: string;
}

export interface Restaurant {
  id: string;
  name: string;
  address: string;
  lat: number;
  lon: number;
  phone?: string;
}

@Injectable({
  providedIn: 'root',
})
export class OrderService {
  constructor(private http: HttpClient) {}

  getRestaurants(): Observable<Restaurant[]> {
    return this.http.get<Restaurant[]>(`${environment.apiUrl}/restaurants`);
  }

  createOrder(payload: CreateOrderPayload): Observable<Order> {
    return this.http.post<Order>(`${environment.apiUrl}/orders`, payload);
  }

  getUserOrders(): Observable<Order[]> {
    return this.http.get<Order[]>(`${environment.apiUrl}/orders`);
  }

  getOrder(id: string): Observable<Order> {
    return this.http.get<Order>(`${environment.apiUrl}/orders/${id}`);
  }

  cancelOrder(id: string, reason?: string): Observable<Order> {
    return this.http.post<Order>(`${environment.apiUrl}/orders/${id}/cancel`, { reason });
  }

  // Restaurant actions
  confirmOrder(orderId: string): Observable<Order> {
    return this.http.post<Order>(`${environment.apiUrl}/restaurants/orders/${orderId}/confirm`, {});
  }

  prepareOrder(orderId: string): Observable<Order> {
    return this.http.post<Order>(`${environment.apiUrl}/restaurants/orders/${orderId}/prepare`, {});
  }

  markReadyForPickup(orderId: string): Observable<Order> {
    return this.http.post<Order>(`${environment.apiUrl}/restaurants/orders/${orderId}/ready`, {});
  }

  // Rider actions
  acceptDelivery(orderId: string): Observable<Order> {
    return this.http.post<Order>(`${environment.apiUrl}/riders/orders/${orderId}/accept`, {});
  }

  declineDelivery(orderId: string): Observable<any> {
    return this.http.post(`${environment.apiUrl}/riders/orders/${orderId}/decline`, {});
  }

  markPickedUp(orderId: string): Observable<Order> {
    return this.http.post<Order>(`${environment.apiUrl}/riders/orders/${orderId}/pickup`, {});
  }

  markOutForDelivery(orderId: string): Observable<Order> {
    return this.http.post<Order>(`${environment.apiUrl}/riders/orders/${orderId}/out-for-delivery`, {});
  }

  markDelivered(orderId: string): Observable<Order> {
    return this.http.post<Order>(`${environment.apiUrl}/riders/orders/${orderId}/delivered`, {});
  }
}
