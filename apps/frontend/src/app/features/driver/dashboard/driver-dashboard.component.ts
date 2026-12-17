import { Component, OnInit, OnDestroy, ViewChild, signal, NgZone, inject } from '@angular/core';
import { CommonModule } from '@angular/common';
import { Subscription, interval } from 'rxjs';
import { MapComponent } from '../../../shared/components/map/map.component';
import { DriverService, Driver, Trip } from '../services/driver.service';
import { WebSocketService, RideOffer, DeliveryOffer } from '../../../core/services/websocket.service';
import { AuthService } from '../../../core/services/auth.service';
import { OrderService } from '../../../core/services/order.service';

type DriverState =
  | 'offline'
  | 'online'
  | 'ride_offer'
  | 'delivery_offer'
  | 'rider_assigned'
  | 'picked_up'
  | 'out_for_delivery'
  | 'en_route'
  | 'at_pickup'
  | 'in_trip';

@Component({
  selector: 'app-driver-dashboard',
  standalone: true,
  imports: [CommonModule, MapComponent],
  template: `
    <div class="h-screen flex flex-col bg-slate-900">
      <!-- Header -->
      <header
        class="bg-slate-800/80 backdrop-blur-xl border-b border-slate-700 px-4 py-3 flex items-center justify-between z-10"
      >
        <div class="flex items-center gap-3">
          <div class="w-10 h-10 bg-indigo-600 rounded-xl flex items-center justify-center text-xl">
            🛵
          </div>
          <div>
            <h1 class="text-white font-semibold">Rider / Delivery Console</h1>
            <p class="text-xs" [class]="isOnline() ? 'text-green-400' : 'text-slate-400'">
              {{ isOnline() ? 'Online & Available for Dispatch' : 'Offline' }}
            </p>
          </div>
        </div>
        <button (click)="logout()" class="text-slate-400 hover:text-white transition-colors">
          <svg class="w-6 h-6" fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path
              stroke-linecap="round"
              stroke-linejoin="round"
              stroke-width="2"
              d="M17 16l4-4m0 0l-4-4m4 4H7m6 4v1a3 3 0 01-3 3H6a3 3 0 01-3-3V7a3 3 0 013-3h4a3 3 0 013 3v1"
            />
          </svg>
        </button>
      </header>

      <!-- Map -->
      <div class="flex-1 relative">
        <app-map #map />
      </div>

      <!-- Food Delivery Offer Modal -->
      @if (state() === 'delivery_offer' && currentDeliveryOffer()) {
      <div class="fixed inset-0 z-[9999] bg-slate-900/80 backdrop-blur-sm flex items-end justify-center p-4">
        <div class="w-full max-w-md bg-slate-800 rounded-2xl border border-indigo-500 overflow-hidden shadow-2xl p-6 space-y-4">
          <div class="flex items-center justify-between border-b border-slate-700 pb-3">
            <div>
              <span class="text-xs font-bold text-indigo-400 uppercase tracking-wider">📦 Food Delivery Dispatch</span>
              <h3 class="text-lg font-black text-white">Incoming Order Assignment</h3>
            </div>
            <div class="text-right">
              <span class="text-2xl font-black text-amber-400">{{ offerTimeout() }}s</span>
            </div>
          </div>

          <div class="space-y-2 text-xs text-slate-300">
            <div class="p-2.5 rounded-lg bg-slate-900 border border-slate-700">
              <span class="text-slate-400 block">Restaurant Pickup:</span>
              <span class="font-bold text-white">{{ currentDeliveryOffer()!.pickup.lat.toFixed(4) }}, {{ currentDeliveryOffer()!.pickup.lon.toFixed(4) }}</span>
            </div>
            <div class="p-2.5 rounded-lg bg-slate-900 border border-slate-700">
              <span class="text-slate-400 block">Customer Destination:</span>
              <span class="font-bold text-white">{{ currentDeliveryOffer()!.dropoff.lat.toFixed(4) }}, {{ currentDeliveryOffer()!.dropoff.lon.toFixed(4) }}</span>
            </div>
          </div>

          <div class="grid grid-cols-2 gap-3 pt-2">
            <button
              (click)="declineDeliveryOffer()"
              class="py-3 bg-slate-700 hover:bg-slate-600 text-white font-semibold rounded-xl transition"
            >
              Decline
            </button>
            <button
              (click)="acceptDeliveryOffer()"
              class="py-3 bg-emerald-600 hover:bg-emerald-500 text-white font-bold rounded-xl transition shadow-lg shadow-emerald-950/50"
            >
              Accept Delivery
            </button>
          </div>
        </div>
      </div>
      }

      <!-- Ride Offer Modal -->
      @if (state() === 'ride_offer' && currentOffer()) {
      <div class="fixed inset-0 z-[9999] bg-slate-900/80 backdrop-blur-sm flex items-end justify-center p-4">
        <div class="w-full max-w-md bg-slate-800 rounded-2xl border border-slate-700 overflow-hidden p-6 space-y-4">
          <div class="flex items-center justify-between">
            <h3 class="text-xl font-semibold text-white">New Ride Request</h3>
            <div class="text-right">
              <p class="text-2xl font-bold text-white">{{ offerTimeout() }}s</p>
            </div>
          </div>
          <div class="grid grid-cols-2 gap-3">
            <button (click)="rejectOffer()" class="py-3 bg-slate-700 hover:bg-slate-600 text-white font-semibold rounded-xl">Decline</button>
            <button (click)="acceptOffer()" class="py-3 bg-green-600 hover:bg-green-500 text-white font-semibold rounded-xl">Accept</button>
          </div>
        </div>
      </div>
      }

      <!-- Bottom Panel Lifecycle Actions -->
      <div class="bg-slate-800 border-t border-slate-700 p-4">
        @switch (state()) {
          @case ('offline') {
            <button
              (click)="goOnline()"
              class="w-full py-4 bg-emerald-600 hover:bg-emerald-500 text-white font-bold rounded-xl transition shadow-lg shadow-emerald-950/40 flex items-center justify-center gap-3"
            >
              <div class="w-3 h-3 bg-white rounded-full"></div>
              Go Online & Accept Deliveries
            </button>
          }
          @case ('online') {
            <div class="space-y-3">
              <div class="flex items-center justify-center gap-3 py-2">
                <div class="w-3 h-3 bg-emerald-500 rounded-full animate-pulse"></div>
                <span class="text-white font-medium text-sm">Online & Listening for Delivery Dispatch...</span>
              </div>
              <button
                (click)="goOffline()"
                class="w-full py-2.5 bg-slate-700 hover:bg-slate-600 text-white font-semibold rounded-xl transition text-sm"
              >
                Go Offline
              </button>
            </div>
          }
          <!-- DELIVERY STEP 1: Rider Assigned (rider accepts - no status change) -->
          @case ('rider_assigned') {
            <div class="space-y-3">
              <div class="p-3 bg-indigo-950/40 border border-indigo-800 rounded-xl text-xs text-indigo-300">
                <span class="font-bold block text-white text-sm mb-1">State: Rider Assigned</span>
                You accepted the order. Head to restaurant to collect the order.
              </div>
              <button
                (click)="markPickedUp()"
                class="w-full py-3 bg-indigo-600 hover:bg-indigo-500 text-white font-bold rounded-xl transition shadow-lg shadow-indigo-950/40"
              >
                Mark Picked Up at Restaurant
              </button>
            </div>
          }
          <!-- DELIVERY STEP 2: Picked Up -> Out for Delivery -->
          @case ('picked_up') {
            <div class="space-y-3">
              <div class="p-3 bg-amber-950/40 border border-amber-800 rounded-xl text-xs text-amber-300">
                <span class="font-bold block text-white text-sm mb-1">State: Picked Up</span>
                Order collected from restaurant kitchen. Begin trip to customer address.
              </div>
              <button
                (click)="markOutForDelivery()"
                class="w-full py-3 bg-amber-600 hover:bg-amber-500 text-white font-bold rounded-xl transition shadow-lg shadow-amber-950/40"
              >
                Start Out for Delivery
              </button>
            </div>
          }
          <!-- DELIVERY STEP 3: Out for Delivery -> Delivered -->
          @case ('out_for_delivery') {
            <div class="space-y-3">
              <div class="p-3 bg-emerald-950/40 border border-emerald-800 rounded-xl text-xs text-emerald-300">
                <span class="font-bold block text-white text-sm mb-1">State: Out for Delivery</span>
                En route to customer delivery location. Deliver food and confirm completion.
              </div>
              <button
                (click)="markDelivered()"
                class="w-full py-3 bg-emerald-600 hover:bg-emerald-500 text-white font-bold rounded-xl transition shadow-lg shadow-emerald-950/40"
              >
                Confirm Delivered
              </button>
            </div>
          }
          @default {
            <div class="py-2 text-center text-xs text-slate-400">Rider active</div>
          }
        }
      </div>
    </div>
  `,
})
export class DriverDashboardComponent implements OnInit, OnDestroy {
  @ViewChild('map') mapComponent!: MapComponent;

  state = signal<DriverState>('offline');
  driver = signal<Driver | null>(null);
  isOnline = signal(false);
  currentOffer = signal<RideOffer | null>(null);
  currentDeliveryOffer = signal<DeliveryOffer | null>(null);
  activeDeliveryOrderId = signal<string | null>(null);
  offerTimeout = signal(30);

  private subscriptions: Subscription[] = [];
  private locationInterval: Subscription | null = null;
  private offerTimeoutInterval: Subscription | null = null;

  private driverService = inject(DriverService);
  private orderService = inject(OrderService);
  private wsService = inject(WebSocketService);
  private authService = inject(AuthService);
  private ngZone = inject(NgZone);

  ngOnInit(): void {
    this.loadProfile();
    this.wsService.connect();

    // Listen for food delivery offers (Auto Rider Search)
    this.subscriptions.push(
      this.wsService.deliveryOffer$.subscribe((offer) => {
        this.ngZone.run(() => this.handleDeliveryOffer(offer));
      })
    );

    // Listen for ride offers
    this.subscriptions.push(
      this.wsService.rideOffer$.subscribe((offer) => {
        this.ngZone.run(() => this.handleRideOffer(offer));
      })
    );
  }

  ngOnDestroy(): void {
    this.subscriptions.forEach((sub) => sub.unsubscribe());
    this.stopLocationUpdates();
    this.stopOfferTimeout();
    this.wsService.disconnect();
  }

  loadProfile(): void {
    this.driverService.getMyProfile().subscribe({
      next: (driver) => {
        this.driver.set(driver);
        if (driver.status === 'ONLINE') {
          this.isOnline.set(true);
          if (this.state() === 'offline') this.state.set('online');
          this.startLocationUpdates();
        }
      },
      error: (err) => console.error('Failed to load profile:', err),
    });
  }

  goOnline(): void {
    this.driverService.updateStatus('ONLINE').subscribe({
      next: (driver) => {
        this.driver.set(driver);
        this.isOnline.set(true);
        this.state.set('online');
        this.startLocationUpdates();
      },
    });
  }

  goOffline(): void {
    this.driverService.updateStatus('OFFLINE').subscribe({
      next: (driver) => {
        this.driver.set(driver);
        this.isOnline.set(false);
        this.state.set('offline');
        this.stopLocationUpdates();
      },
    });
  }

  private startLocationUpdates(): void {
    this.locationInterval = interval(5000).subscribe(() => this.sendLocationUpdate());
    this.sendLocationUpdate();
  }

  private stopLocationUpdates(): void {
    this.locationInterval?.unsubscribe();
    this.locationInterval = null;
  }

  private async sendLocationUpdate(): Promise<void> {
    try {
      const position = await this.mapComponent.getCurrentLocation();
      this.wsService.updateLocation(position.coords.latitude, position.coords.longitude);
    } catch {
      this.wsService.updateLocation(-1.9403, 29.8739);
    }
  }

  private handleDeliveryOffer(offer: DeliveryOffer): void {
    this.currentDeliveryOffer.set(offer);
    this.state.set('delivery_offer');
    this.offerTimeout.set(30);

    this.mapComponent?.setMarker({
      id: 'pickup',
      lat: offer.pickup.lat,
      lon: offer.pickup.lon,
      type: 'pickup',
      label: 'Restaurant',
    });

    this.mapComponent?.setMarker({
      id: 'dropoff',
      lat: offer.dropoff.lat,
      lon: offer.dropoff.lon,
      type: 'dropoff',
      label: 'Customer',
    });

    this.offerTimeoutInterval = interval(1000).subscribe(() => {
      const current = this.offerTimeout();
      if (current <= 1) {
        this.declineDeliveryOffer();
      } else {
        this.offerTimeout.set(current - 1);
      }
    });
  }

  acceptDeliveryOffer(): void {
    const offer = this.currentDeliveryOffer();
    if (!offer) return;

    this.stopOfferTimeout();
    this.activeDeliveryOrderId.set(offer.orderId);
    this.orderService.acceptDelivery(offer.orderId).subscribe({
      next: () => {
        // As in the diagram: (rider accepts - no status change) -> state stays Rider Assigned
        this.state.set('rider_assigned');
      },
      error: () => {
        this.state.set('online');
      },
    });
  }

  declineDeliveryOffer(): void {
    const offer = this.currentDeliveryOffer();
    if (offer) {
      this.orderService.declineDelivery(offer.orderId).subscribe();
    }
    this.stopOfferTimeout();
    this.currentDeliveryOffer.set(null);
    this.state.set('online');
  }

  markPickedUp(): void {
    const orderId = this.activeDeliveryOrderId();
    if (!orderId) return;

    this.orderService.markPickedUp(orderId).subscribe({
      next: () => {
        this.state.set('picked_up');
      },
    });
  }

  markOutForDelivery(): void {
    const orderId = this.activeDeliveryOrderId();
    if (!orderId) return;

    this.orderService.markOutForDelivery(orderId).subscribe({
      next: () => {
        this.state.set('out_for_delivery');
      },
    });
  }

  markDelivered(): void {
    const orderId = this.activeDeliveryOrderId();
    if (!orderId) return;

    this.orderService.markDelivered(orderId).subscribe({
      next: () => {
        this.activeDeliveryOrderId.set(null);
        this.state.set('online');
        this.mapComponent?.clearMarkers();
      },
    });
  }

  private handleRideOffer(offer: RideOffer): void {
    this.currentOffer.set(offer);
    this.state.set('ride_offer');
  }

  acceptOffer(): void {
    const offer = this.currentOffer();
    if (offer) this.wsService.acceptRide(offer.requestId);
    this.state.set('online');
  }

  rejectOffer(): void {
    const offer = this.currentOffer();
    if (offer) this.wsService.rejectRide(offer.requestId);
    this.state.set('online');
  }

  private stopOfferTimeout(): void {
    this.offerTimeoutInterval?.unsubscribe();
    this.offerTimeoutInterval = null;
  }

  logout(): void {
    if (this.isOnline()) this.goOffline();
    this.authService.logout();
  }
}
