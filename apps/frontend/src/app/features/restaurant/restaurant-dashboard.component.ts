import { Component, OnInit, OnDestroy, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { Subscription } from 'rxjs';
import { OrderService, Order } from '../../../core/services/order.service';
import { WebSocketService } from '../../../core/services/websocket.service';
import { AuthService } from '../../../core/services/auth.service';

@Component({
  selector: 'app-restaurant-dashboard',
  standalone: true,
  imports: [CommonModule],
  template: `
    <div class="min-h-screen bg-slate-900 text-slate-100 pb-12">
      <!-- Header -->
      <header class="bg-slate-800/80 backdrop-blur border-b border-slate-700 sticky top-0 z-40">
        <div class="max-w-7xl mx-auto px-4 h-16 flex items-center justify-between">
          <div class="flex items-center gap-3">
            <span class="text-2xl">👨‍🍳</span>
            <span class="font-bold text-xl tracking-tight text-white">Restaurant Kitchen & Order Console</span>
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

      <main class="max-w-7xl mx-auto px-4 py-8 space-y-6">
        <div class="flex items-center justify-between">
          <div>
            <h1 class="text-2xl font-black text-white">Incoming & Active Orders</h1>
            <p class="text-slate-400 text-sm mt-0.5">Manage food preparation and dispatch handoffs</p>
          </div>
          <button
            (click)="loadOrders()"
            class="px-3.5 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 border border-slate-700 text-sm font-semibold transition"
          >
            🔄 Refresh
          </button>
        </div>

        <!-- Orders Grid -->
        <div class="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
          <div
            *ngFor="let order of orders()"
            class="bg-slate-800 border rounded-2xl p-5 shadow-xl transition flex flex-col justify-between"
            [ngClass]="order.state === 'ORDER_PLACED' ? 'border-amber-500/60 ring-2 ring-amber-500/10' : 'border-slate-700'"
          >
            <div class="space-y-4">
              <!-- Top Row -->
              <div class="flex items-start justify-between">
                <div>
                  <span class="text-xs font-mono text-indigo-400 font-semibold">{{ order.orderNumber }}</span>
                  <h3 class="font-bold text-lg text-white mt-0.5">\${{ order.totalAmount }}</h3>
                </div>
                <span
                  class="text-xs px-2.5 py-1 rounded-full font-bold uppercase tracking-wider"
                  [ngClass]="getStatusBadgeClass(order.state)"
                >
                  {{ formatStatus(order.state) }}
                </span>
              </div>

              <!-- Customer info -->
              <div class="text-xs text-slate-400">
                <span>Customer: {{ order.customerId.slice(0, 8) }}...</span>
              </div>

              <!-- Items list -->
              <div class="bg-slate-900/80 p-3 rounded-xl border border-slate-700/60 space-y-1.5">
                <div *ngFor="let item of order.items" class="flex justify-between text-xs text-slate-300">
                  <span>{{ item.name }} x {{ item.quantity }}</span>
                  <span class="font-medium">\${{ item.price * item.quantity }}</span>
                </div>
              </div>

              <!-- Lifecycle status message / hint -->
              <div class="text-xs p-2.5 rounded-lg" [ngClass]="getNoticeClass(order.state)">
                <span *ngIf="order.state === 'ORDER_PLACED'">New order waiting for confirmation. Customer can cancel.</span>
                <span *ngIf="order.state === 'CONFIRMED'">Order confirmed. Click 'Start Preparing Food'. Customer can cancel.</span>
                <span *ngIf="order.state === 'PREPARING_FOOD'">Kitchen is cooking. Click 'Ready for Pickup' when done.</span>
                <span *ngIf="order.state === 'READY_FOR_PICKUP'">Food ready! Auto-dispatching rider (customer cancellation locked).</span>
                <span *ngIf="order.state === 'WAITING_FOR_RIDER'">System auto rider search active (attempt {{ order.retryCount + 1 }}/{{ order.maxRetries }}).</span>
                <span *ngIf="order.state === 'RIDER_ASSIGNED'">Rider assigned and heading to kitchen.</span>
                <span *ngIf="order.state === 'PICKED_UP'">Rider collected package. Out for delivery.</span>
                <span *ngIf="order.state === 'DELIVERED'">Order fulfilled.</span>
              </div>
            </div>

            <!-- Action Buttons corresponding to Restaurant steps in the diagram -->
            <div class="pt-4 mt-4 border-t border-slate-700/60 flex items-center gap-2">
              <!-- Step 2: Confirm Order -->
              <button
                *ngIf="order.state === 'ORDER_PLACED'"
                (click)="confirm(order.id)"
                class="w-full py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-500 font-bold text-sm text-white transition shadow-lg shadow-indigo-900/30"
              >
                Confirm Order
              </button>

              <!-- Step 3: Start Preparing Food -->
              <button
                *ngIf="order.state === 'CONFIRMED'"
                (click)="prepare(order.id)"
                class="w-full py-2.5 rounded-xl bg-amber-600 hover:bg-amber-500 font-bold text-sm text-white transition shadow-lg shadow-amber-900/30"
              >
                Start Preparing Food
              </button>

              <!-- Step 4: Ready for Pickup (Disables cancellation & triggers auto rider search) -->
              <button
                *ngIf="order.state === 'PREPARING_FOOD'"
                (click)="markReady(order.id)"
                class="w-full py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 font-bold text-sm text-white transition shadow-lg shadow-emerald-900/30"
              >
                Mark Ready for Pickup
              </button>

              <div
                *ngIf="order.state !== 'ORDER_PLACED' && order.state !== 'CONFIRMED' && order.state !== 'PREPARING_FOOD'"
                class="text-xs text-slate-400 italic text-center w-full py-1"
              >
                Handoff in progress: Rider & System Dispatch
              </div>
            </div>
          </div>
        </div>

        <div *ngIf="orders().length === 0" class="bg-slate-800 border border-slate-700 rounded-2xl p-12 text-center text-slate-400">
          <span class="text-4xl block mb-2">📦</span>
          <h3 class="font-bold text-slate-200">No Orders in Queue</h3>
          <p class="text-sm mt-1">New incoming customer orders will appear here automatically in real time.</p>
        </div>
      </main>
    </div>
  `,
})
export class RestaurantDashboardComponent implements OnInit, OnDestroy {
  private orderService = inject(OrderService);
  private wsService = inject(WebSocketService);
  private authService = inject(AuthService);

  readonly currentUser = this.authService.currentUser;
  readonly orders = signal<Order[]>([]);
  private subs = new Subscription();

  ngOnInit(): void {
    this.wsService.connect();
    this.loadOrders();

    // Listen for new orders and order status changes
    this.subs.add(
      this.wsService.newOrder$.subscribe(() => {
        this.loadOrders();
      })
    );

    this.subs.add(
      this.wsService.orderStatus$.subscribe((data) => {
        this.orders.update((list) =>
          list.map((o) =>
            o.id === data.orderId
              ? { ...o, state: data.state as any, cancellationAllowed: data.cancellationAllowed ?? o.cancellationAllowed }
              : o
          )
        );
      })
    );
  }

  ngOnDestroy(): void {
    this.subs.unsubscribe();
  }

  loadOrders(): void {
    this.orderService.getUserOrders().subscribe({
      next: (data) => this.orders.set(data),
      error: (err) => console.error('Failed to load restaurant orders', err),
    });
  }

  confirm(orderId: string): void {
    this.orderService.confirmOrder(orderId).subscribe({
      next: () => this.loadOrders(),
    });
  }

  prepare(orderId: string): void {
    this.orderService.prepareOrder(orderId).subscribe({
      next: () => this.loadOrders(),
    });
  }

  markReady(orderId: string): void {
    this.orderService.markReadyForPickup(orderId).subscribe({
      next: () => this.loadOrders(),
    });
  }

  logout(): void {
    this.authService.logout();
  }

  formatStatus(status: string): string {
    return status.replace(/_/g, ' ');
  }

  getStatusBadgeClass(status: string): string {
    switch (status) {
      case 'ORDER_PLACED':
        return 'bg-amber-950 text-amber-300 border border-amber-800';
      case 'CONFIRMED':
        return 'bg-blue-950 text-blue-300 border border-blue-800';
      case 'PREPARING_FOOD':
        return 'bg-purple-950 text-purple-300 border border-purple-800';
      case 'READY_FOR_PICKUP':
        return 'bg-emerald-950 text-emerald-300 border border-emerald-800';
      case 'WAITING_FOR_RIDER':
        return 'bg-cyan-950 text-cyan-300 border border-cyan-800';
      case 'RIDER_ASSIGNED':
        return 'bg-indigo-950 text-indigo-300 border border-indigo-800';
      case 'DELIVERED':
        return 'bg-green-950 text-green-300 border border-green-800';
      default:
        return 'bg-slate-800 text-slate-400';
    }
  }

  getNoticeClass(status: string): string {
    if (status === 'READY_FOR_PICKUP' || status === 'WAITING_FOR_RIDER') {
      return 'bg-indigo-950/40 text-indigo-300 border border-indigo-800/60';
    }
    return 'bg-slate-900/60 text-slate-400 border border-slate-800';
  }
}
