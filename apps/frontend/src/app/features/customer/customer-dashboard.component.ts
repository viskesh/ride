import { Component, OnInit, OnDestroy, inject, signal, computed } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { Subscription } from 'rxjs';
import { OrderService, Order, Restaurant, OrderState } from '../../../core/services/order.service';
import { WebSocketService } from '../../../core/services/websocket.service';
import { AuthService } from '../../../core/services/auth.service';
import { MapComponent } from '../../../shared/components/map/map.component';

interface LifecycleStep {
  state: OrderState;
  label: string;
  actor: 'Customer' | 'Restaurant' | 'System' | 'Rider';
  cancellationAllowed: boolean;
  note?: string;
}

@Component({
  selector: 'app-customer-dashboard',
  standalone: true,
  imports: [CommonModule, FormsModule, MapComponent],
  template: `
    <div class="min-h-screen bg-slate-900 text-slate-100 pb-12">
      <!-- Navbar -->
      <header class="bg-slate-800/80 backdrop-blur border-b border-slate-700 sticky top-0 z-40">
        <div class="max-w-7xl mx-auto px-4 h-16 flex items-center justify-between">
          <div class="flex items-center gap-3">
            <span class="text-2xl">🍔</span>
            <span class="font-bold text-xl tracking-tight text-white">The Ride &bull; Customer Food Portal</span>
          </div>
          <div class="flex items-center gap-4">
            <span class="text-sm text-slate-400">{{ currentUser()?.email }}</span>
            <button
              (click)="logout()"
              class="px-3 py-1.5 rounded-lg bg-rose-600/20 text-rose-400 hover:bg-rose-600/30 text-sm font-medium transition"
            >
              Sign Out
            </button>
          </div>
        </div>
      </header>

      <main class="max-w-7xl mx-auto px-4 py-8 grid grid-cols-1 lg:grid-cols-12 gap-8">
        <!-- Left: Order Lifecycle Tracker & Map -->
        <div class="lg:col-span-7 space-y-6">
          <div *ngIf="activeOrder() as order" class="bg-slate-800 border border-slate-700 rounded-2xl p-6 shadow-xl space-y-6">
            <div class="flex items-center justify-between border-b border-slate-700 pb-4">
              <div>
                <span class="text-xs font-semibold uppercase tracking-wider text-indigo-400">Live Order Status</span>
                <h2 class="text-2xl font-black text-white mt-0.5">{{ order.orderNumber }}</h2>
                <p class="text-sm text-slate-400 mt-1">From: <strong class="text-slate-200">{{ order.restaurant?.name || 'Restaurant' }}</strong></p>
              </div>

              <!-- Cancellation Badge & Action -->
              <div class="text-right">
                <div *ngIf="order.cancellationAllowed && order.state !== 'CANCELED' && order.state !== 'DELIVERED'" class="mb-2">
                  <span class="inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-medium bg-emerald-950 text-emerald-300 border border-emerald-800">
                    &bull; Cancellation Allowed
                  </span>
                </div>
                <div *ngIf="!order.cancellationAllowed && order.state !== 'CANCELED' && order.state !== 'DELIVERED'" class="mb-2">
                  <span class="inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-medium bg-amber-950 text-amber-300 border border-amber-800">
                    &bull; Cancellation Disabled (Ready/Dispatched)
                  </span>
                </div>

                <button
                  *ngIf="order.state !== 'CANCELED' && order.state !== 'DELIVERED'"
                  [disabled]="!order.cancellationAllowed || isCancelling()"
                  (click)="cancelActiveOrder()"
                  class="px-4 py-2 rounded-xl text-sm font-semibold transition disabled:opacity-40 disabled:cursor-not-allowed"
                  [ngClass]="order.cancellationAllowed ? 'bg-rose-600 hover:bg-rose-500 text-white shadow-lg shadow-rose-900/30' : 'bg-slate-700 text-slate-400'"
                >
                  <span *ngIf="isCancelling()">Cancelling...</span>
                  <span *ngIf="!isCancelling() && order.cancellationAllowed">Cancel Order</span>
                  <span *ngIf="!isCancelling() && !order.cancellationAllowed">Cannot Cancel</span>
                </button>
              </div>
            </div>

            <!-- CANCELED NOTICE -->
            <div *ngIf="order.state === 'CANCELED'" class="bg-rose-950/40 border border-rose-800 p-4 rounded-xl text-rose-300">
              <p class="font-bold">Order Canceled</p>
              <p class="text-sm text-rose-400 mt-1">Reason: {{ order.cancelReason || 'Customer requested' }}</p>
            </div>

            <!-- DELIVERED NOTICE -->
            <div *ngIf="order.state === 'DELIVERED'" class="bg-emerald-950/40 border border-emerald-800 p-4 rounded-xl text-emerald-300">
              <p class="font-bold">Order Successfully Delivered! Enjoy your meal!</p>
            </div>

            <!-- 9-STEP ORDER LIFECYCLE STEPPER (Matching the Architecture Diagram) -->
            <div class="space-y-3 pt-2">
              <h3 class="text-xs uppercase font-bold tracking-wider text-slate-400">Order Lifecycle State Machine</h3>

              <div class="relative border-l-2 border-slate-700 ml-4 space-y-6 py-2">
                <div *ngFor="let step of lifecycleSteps; let i = index" class="relative pl-6">
                  <!-- Step Indicator Dot -->
                  <div
                    class="absolute -left-[9px] top-1 w-4 h-4 rounded-full border-2 transition-all"
                    [ngClass]="getStepDotClass(step.state, order.state)"
                  ></div>

                  <div class="flex items-start justify-between">
                    <div>
                      <div class="flex items-center gap-2">
                        <span class="font-bold text-sm" [ngClass]="isStepActive(step.state, order.state) ? 'text-white' : 'text-slate-400'">
                          {{ step.label }}
                        </span>
                        <span class="text-[10px] uppercase px-1.5 py-0.5 rounded font-semibold" [ngClass]="getActorBadgeClass(step.actor)">
                          {{ step.actor }}
                        </span>
                      </div>
                      <p *ngIf="step.note" class="text-xs mt-0.5" [ngClass]="step.cancellationAllowed ? 'text-emerald-400' : 'text-amber-400'">
                        {{ step.note }}
                      </p>
                    </div>

                    <div *ngIf="order.state === step.state" class="animate-pulse">
                      <span class="px-2 py-0.5 rounded text-xs font-bold bg-indigo-500/20 text-indigo-400 border border-indigo-500/30">
                        Current Step
                      </span>
                    </div>
                  </div>
                </div>
              </div>
            </div>

            <!-- Live Map -->
            <div class="mt-4 border border-slate-700 rounded-xl overflow-hidden h-72">
              <app-map
                [pickup]="{ lat: order.originLat, lon: order.originLon }"
                [dropoff]="{ lat: order.destinationLat, lon: order.destinationLon }"
              ></app-map>
            </div>
          </div>

          <!-- Empty State -->
          <div *ngIf="!activeOrder()" class="bg-slate-800 border border-slate-700 rounded-2xl p-12 text-center text-slate-400">
            <span class="text-5xl block mb-3">🛵</span>
            <h3 class="text-lg font-bold text-slate-200">No Active Order</h3>
            <p class="text-sm mt-1">Select a restaurant on the right to place a delicious order!</p>
          </div>
        </div>

        <!-- Right: Restaurant Menu & Order Placement -->
        <div class="lg:col-span-5 space-y-6">
          <div class="bg-slate-800 border border-slate-700 rounded-2xl p-6 shadow-xl space-y-5">
            <h2 class="text-xl font-black text-white flex items-center gap-2">
              <span>🍽️</span> Select Restaurant
            </h2>

            <div class="space-y-3">
              <div
                *ngFor="let r of restaurants()"
                (click)="selectedRestaurant.set(r)"
                class="p-4 rounded-xl border transition cursor-pointer"
                [ngClass]="selectedRestaurant()?.id === r.id ? 'bg-indigo-950/40 border-indigo-500 text-white shadow-lg shadow-indigo-950/30' : 'bg-slate-900/60 border-slate-700 hover:border-slate-600 text-slate-300'"
              >
                <div class="flex items-center justify-between">
                  <h4 class="font-bold">{{ r.name }}</h4>
                  <span class="text-xs px-2 py-0.5 rounded bg-emerald-950 text-emerald-300 border border-emerald-800">Open</span>
                </div>
                <p class="text-xs text-slate-400 mt-1">{{ r.address }}</p>
              </div>
            </div>

            <!-- Items & Checkout -->
            <div *ngIf="selectedRestaurant() as rest" class="pt-4 border-t border-slate-700 space-y-4">
              <h3 class="text-sm font-bold uppercase tracking-wider text-slate-400">Order Items</h3>

              <div class="space-y-2">
                <div *ngFor="let item of sampleItems" class="flex items-center justify-between p-3 rounded-lg bg-slate-900 border border-slate-700">
                  <div>
                    <span class="font-medium text-sm text-slate-200">{{ item.name }}</span>
                    <span class="text-xs text-slate-400 block">\${{ item.price }}</span>
                  </div>
                  <button
                    (click)="addItem(item)"
                    class="px-2.5 py-1 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-xs font-semibold text-white transition"
                  >
                    + Add
                  </button>
                </div>
              </div>

              <!-- Cart Summary -->
              <div *ngIf="cart().length > 0" class="bg-slate-900/80 p-4 rounded-xl border border-slate-700 space-y-2">
                <div class="flex justify-between text-xs text-slate-400" *ngFor="let c of cart()">
                  <span>{{ c.name }} x {{ c.quantity }}</span>
                  <span>\${{ c.price * c.quantity }}</span>
                </div>
                <div class="flex justify-between font-bold text-sm text-white pt-2 border-t border-slate-800">
                  <span>Total</span>
                  <span>\${{ cartTotal() }}</span>
                </div>
              </div>

              <button
                [disabled]="cart().length === 0 || isPlacingOrder()"
                (click)="placeOrder()"
                class="w-full py-3 rounded-xl bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white font-bold transition shadow-lg shadow-emerald-950/50"
              >
                <span *ngIf="isPlacingOrder()">Placing Order...</span>
                <span *ngIf="!isPlacingOrder()">Place Order &bull; \${{ cartTotal() }}</span>
              </button>
            </div>
          </div>
        </div>
      </main>
    </div>
  `,
})
export class CustomerDashboardComponent implements OnInit, OnDestroy {
  private orderService = inject(OrderService);
  private wsService = inject(WebSocketService);
  private authService = inject(AuthService);

  readonly currentUser = this.authService.currentUser;
  readonly restaurants = signal<Restaurant[]>([]);
  readonly selectedRestaurant = signal<Restaurant | null>(null);
  readonly activeOrder = signal<Order | null>(null);
  readonly isCancelling = signal(false);
  readonly isPlacingOrder = signal(false);

  readonly cart = signal<{ name: string; quantity: number; price: number }[]>([]);
  readonly cartTotal = computed(() =>
    this.cart().reduce((sum, item) => sum + item.price * item.quantity, 0)
  );

  readonly sampleItems = [
    { name: 'Classic Cheeseburger & Fries', price: 12 },
    { name: 'Margherita Woodfired Pizza', price: 15 },
    { name: 'Fresh Avocado Green Bowl', price: 11 },
    { name: 'Cold Pressed Lemon Tea', price: 4 },
  ];

  // The Exact 9-Step Lifecycle depicted in the architecture diagram
  readonly lifecycleSteps: LifecycleStep[] = [
    {
      state: 'ORDER_PLACED',
      label: 'Order Placed',
      actor: 'Customer',
      cancellationAllowed: true,
      note: 'Waiting for restaurant confirmation',
    },
    {
      state: 'CONFIRMED',
      label: 'Confirmed',
      actor: 'Restaurant',
      cancellationAllowed: true,
      note: '← Customer cancellation allowed up to here',
    },
    {
      state: 'PREPARING_FOOD',
      label: 'Preparing Food',
      actor: 'Restaurant',
      cancellationAllowed: true,
      note: '← Customer cancellation allowed up to here',
    },
    {
      state: 'READY_FOR_PICKUP',
      label: 'Ready for Pickup',
      actor: 'Restaurant',
      cancellationAllowed: false,
      note: '← Customer cancellation disabled from here',
    },
    {
      state: 'WAITING_FOR_RIDER',
      label: 'Waiting for Rider',
      actor: 'System',
      cancellationAllowed: false,
      note: '(system: auto rider search, retries capped)',
    },
    {
      state: 'RIDER_ASSIGNED',
      label: 'Rider Assigned',
      actor: 'System',
      cancellationAllowed: false,
      note: '(rider accepts - no status change)',
    },
    {
      state: 'PICKED_UP',
      label: 'Picked Up',
      actor: 'Rider',
      cancellationAllowed: false,
      note: 'Rider has food from restaurant',
    },
    {
      state: 'OUT_FOR_DELIVERY',
      label: 'Out for Delivery',
      actor: 'Rider',
      cancellationAllowed: false,
      note: 'Rider is on the way to you',
    },
    {
      state: 'DELIVERED',
      label: 'Delivered',
      actor: 'Rider',
      cancellationAllowed: false,
      note: 'Order complete!',
    },
  ];

  private subs = new Subscription();

  ngOnInit(): void {
    this.wsService.connect();
    this.loadRestaurants();
    this.loadRecentOrders();

    // Listen to real-time status changes
    this.subs.add(
      this.wsService.orderStatus$.subscribe((event) => {
        const current = this.activeOrder();
        if (current && current.id === event.orderId) {
          this.activeOrder.update((prev) =>
            prev
              ? {
                  ...prev,
                  state: event.state as OrderState,
                  cancellationAllowed: event.cancellationAllowed ?? prev.cancellationAllowed,
                }
              : null
          );
        }
      })
    );
  }

  ngOnDestroy(): void {
    this.subs.unsubscribe();
  }

  loadRestaurants(): void {
    this.orderService.getRestaurants().subscribe({
      next: (data) => {
        this.restaurants.set(data);
        if (data.length > 0) this.selectedRestaurant.set(data[0]);
      },
      error: (err) => console.error('Failed to load restaurants', err),
    });
  }

  loadRecentOrders(): void {
    this.orderService.getUserOrders().subscribe({
      next: (orders) => {
        const active = orders.find(
          (o) => o.state !== 'DELIVERED' && o.state !== 'CANCELED'
        );
        if (active) {
          this.activeOrder.set(active);
          this.wsService.joinOrder(active.id);
        } else if (orders.length > 0) {
          this.activeOrder.set(orders[0]);
        }
      },
    });
  }

  addItem(item: { name: string; price: number }): void {
    const existing = this.cart().find((c) => c.name === item.name);
    if (existing) {
      existing.quantity += 1;
      this.cart.set([...this.cart()]);
    } else {
      this.cart.set([...this.cart(), { ...item, quantity: 1 }]);
    }
  }

  placeOrder(): void {
    const rest = this.selectedRestaurant();
    if (!rest || this.cart().length === 0) return;

    this.isPlacingOrder.set(true);
    this.orderService
      .createOrder({
        restaurantId: rest.id,
        items: this.cart(),
        totalAmount: this.cartTotal(),
        destination: { lat: -1.95, lon: 30.07 },
        deliveryAddress: 'Main Customer Address, Kigali',
      })
      .subscribe({
        next: (order) => {
          this.activeOrder.set(order);
          this.cart.set([]);
          this.isPlacingOrder.set(false);
          this.wsService.joinOrder(order.id);
        },
        error: (err) => {
          console.error('Order placement failed', err);
          this.isPlacingOrder.set(false);
        },
      });
  }

  cancelActiveOrder(): void {
    const order = this.activeOrder();
    if (!order) return;

    this.isCancelling.set(true);
    this.orderService.cancelOrder(order.id, 'Customer changed mind').subscribe({
      next: (updated) => {
        this.activeOrder.set(updated);
        this.isCancelling.set(false);
      },
      error: (err) => {
        alert(err.error?.message || 'Cannot cancel order');
        this.isCancelling.set(false);
      },
    });
  }

  logout(): void {
    this.authService.logout();
  }

  getStepIndex(state: OrderState): number {
    return this.lifecycleSteps.findIndex((s) => s.state === state);
  }

  isStepActive(stepState: OrderState, currentState: OrderState): boolean {
    const stepIdx = this.getStepIndex(stepState);
    const currentIdx = this.getStepIndex(currentState);
    return stepIdx <= currentIdx;
  }

  getStepDotClass(stepState: OrderState, currentState: OrderState): string {
    const stepIdx = this.getStepIndex(stepState);
    const currentIdx = this.getStepIndex(currentState);

    if (stepState === currentState) {
      return 'bg-indigo-500 border-indigo-300 ring-4 ring-indigo-500/20';
    } else if (stepIdx < currentIdx) {
      return 'bg-emerald-500 border-emerald-400';
    } else {
      return 'bg-slate-700 border-slate-600';
    }
  }

  getActorBadgeClass(actor: string): string {
    switch (actor) {
      case 'Customer':
        return 'bg-sky-950 text-sky-300 border border-sky-800';
      case 'Restaurant':
        return 'bg-amber-950 text-amber-300 border border-amber-800';
      case 'System':
        return 'bg-purple-950 text-purple-300 border border-purple-800';
      case 'Rider':
        return 'bg-emerald-950 text-emerald-300 border border-emerald-800';
      default:
        return 'bg-slate-800 text-slate-300';
    }
  }
}
