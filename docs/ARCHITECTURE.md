# 🏛️ The Ride — Architecture & Order Lifecycle Specification

This document provides the definitive architectural blueprint and state machine specification for **The Ride** platform, modeling multi-actor order fulfillment, real-time spatial dispatch, and delivery lifecycle management.

---

## 1. 🔄 Order Lifecycle State Machine

The core domain workflow reflects the 4-actor order delivery and dispatch lifecycle:

```mermaid
stateDiagram-v2
    [*] --> OrderPlaced: Customer places order

    OrderPlaced --> Confirmed: Restaurant confirms order
    note right of Confirmed
        Customer cancellation allowed up to here
    end note

    Confirmed --> PreparingFood: Restaurant starts cooking
    note right of PreparingFood
        Customer cancellation allowed up to here
    end note

    PreparingFood --> ReadyForPickup: Food preparation completed
    note right of ReadyForPickup
        Customer cancellation DISABLED from here
    end note

    ReadyForPickup --> WaitingForRider: System triggers auto rider search
    
    state WaitingForRider {
        [*] --> Searching
        Searching --> DispatchOffer: Best online rider found (Redis GEO + OSRM)
        DispatchOffer --> Searching: Decline or 30s Timeout (Retry counter incremented, capped at 5)
    }

    WaitingForRider --> RiderAssigned: Rider accepts offer
    note right of RiderAssigned
        Rider accepts - No status change
    end note

    RiderAssigned --> PickedUp: Rider collects food from restaurant
    PickedUp --> OutForDelivery: Rider begins journey to customer
    OutForDelivery --> Delivered: Rider hands over food to customer
    Delivered --> [*]

    OrderPlaced --> Canceled: Customer/Restaurant cancels
    Confirmed --> Canceled: Customer/Restaurant cancels
    PreparingFood --> Canceled: Customer cancels
```

### ASCII Lifecycle Diagram (Specification Matching)

```text
Order Placed
  ↓ (restaurant)
Confirmed
  ↓ (restaurant)   ← Customer cancellation allowed up to here
Preparing Food
  ↓ (restaurant)
Ready for Pickup   ← Customer cancellation disabled from here
  ↓ (system: auto rider search)
Waiting for Rider ┐
  ↓               | (system retries, capped)
Rider Assigned   ←┘
  ↓ (rider accepts - no status change)
Picked Up
  ↓ (rider)
Out for Delivery
  ↓ (rider)
Delivered
```

---

## 2. 👥 Multi-Actor Domain Roles

| Actor | Role Key | Primary Responsibilities | Lifecycle Actions |
|---|---|---|---|
| **Customer** | `CUSTOMER` | Places order, tracks live status on map, exercises cancellation rights | `POST /orders` (Place), `POST /orders/:id/cancel` (Cancel up to `PREPARING_FOOD`) |
| **Restaurant** | `RESTAURANT` | Acknowledges incoming orders, cooks items, signals readiness | `POST /restaurants/orders/:id/confirm`, `POST /restaurants/orders/:id/prepare`, `POST /restaurants/orders/:id/ready` |
| **System Dispatch Engine** | `SYSTEM` | Automatically initiates spatial proximity search, calculates ETAs via OSRM, handles capped retries | Triggered on `READY_FOR_PICKUP` → `WAITING_FOR_RIDER` → `RIDER_ASSIGNED` |
| **Rider (Delivery Partner)** | `RIDER` / `DRIVER` | Receives dispatch offers, accepts, collects package, delivers to customer | `POST /riders/orders/:id/accept`, `POST /riders/orders/:id/pickup`, `POST /riders/orders/:id/out-for-delivery`, `POST /riders/orders/:id/delivered` |
| **Administrator** | `ADMIN` | Monitors dispatch health, reviews capped retry alerts, approves rider applications | System audit, driver verification, telemetry dashboard |

---

## 3. 🛡️ Business Rules & Boundary Enforcements

### Rule 1: Customer Cancellation Boundary
- **Allowed States**: `ORDER_PLACED`, `CONFIRMED`, `PREPARING_FOOD`.
  - The customer can cancel without penalty while food is not yet packaged.
- **Disabled States**: `READY_FOR_PICKUP`, `WAITING_FOR_RIDER`, `RIDER_ASSIGNED`, `PICKED_UP`, `OUT_FOR_DELIVERY`, `DELIVERED`.
  - As soon as the restaurant transitions the order to `READY_FOR_PICKUP`, `cancellationAllowed` is set to `false`.
  - Any cancellation request from the customer will be rejected with HTTP `400 Bad Request`:
    `"Customer cancellation is disabled from 'Ready for Pickup' onwards."`

### Rule 2: Automated Rider Search Trigger
- Transitioning to `READY_FOR_PICKUP` automatically fires `DispatchService.startAutoRiderSearch(orderId)`.
- The order state instantly transitions to `WAITING_FOR_RIDER`.
- Nearby riders with status `ONLINE` and approval status `APPROVED` within a 10km radius are discovered via **Redis GEO** (`GEORADIUS`).
- Candidate routes from rider location → restaurant → customer are scored in real time via **OSRM**:
  $$\text{Score} = (\text{Pickup ETA} \times 0.7) + (\text{Trip ETA} \times 0.3)$$
- Offers are sent via WebSockets with a 30-second response window.

### Rule 3: Capped Dispatch Retries
- If a candidate rider declines or the 30-second timer expires, `retryCount` increments.
- Retries are strictly **capped** at `maxRetries` (default: 5 retries).
- When retries reach the cap without an acceptance, the system escalates the order to the operator console and alerts administrators to prevent infinite loops.

### Rule 4: Rider Acceptance Idempotency
- When a rider accepts a dispatch offer, the order enters `RIDER_ASSIGNED`.
- As specified in the lifecycle diagram, rider acceptance confirms the driver assignment without changing the status away from `RIDER_ASSIGNED`.
- Subsequent status changes occur when the rider physically arrives and picks up food (`PICKED_UP`).

---

## 4. 🗂️ Clean Repository & Directory Architecture

```text
The-Ride/
├── apps/
│   ├── backend/                      # NestJS REST API & WebSocket Gateway
│   │   ├── prisma/
│   │   │   └── schema.prisma         # Models: User, Restaurant, Driver, Order; Enums: OrderState, UserRole
│   │   ├── src/
│   │   │   ├── common/               # Infrastructure Adapters
│   │   │   │   ├── osrm/             # OSRM road network routing client
│   │   │   │   ├── prisma/           # Database service (PostgreSQL PostGIS)
│   │   │   │   └── redis/            # Redis GEO spatial index & driver presence
│   │   │   ├── health/               # K8s liveness & readiness probes
│   │   │   ├── modules/              # Domain Modules
│   │   │   │   ├── auth/             # JWT auth & role guards (CUSTOMER, RESTAURANT, RIDER, ADMIN)
│   │   │   │   ├── orders/           # Order state machine & cancellation boundary enforcement
│   │   │   │   ├── dispatch/         # Auto rider search engine, candidate ranking & capped retries
│   │   │   │   ├── restaurants/      # Restaurant management, catalog & kitchen actions
│   │   │   │   ├── riders/           # Rider delivery lifecycle (accept, pickup, out-for-delivery, delivered)
│   │   │   │   ├── drivers/          # Driver onboarding, documents & approvals
│   │   │   │   ├── locations/        # Redis GEO spatial query handlers
│   │   │   │   ├── matching/         # Distance calculation & scoring algorithms
│   │   │   │   ├── rides/            # Point-to-point ride-hailing services
│   │   │   │   └── trips/            # Trip lifecycle state machine
│   │   │   ├── ws/                   # Real-time WebSocket Gateway (rooms: customer, restaurant, rider)
│   │   │   ├── app.module.ts         # Root module coordinating domain modules
│   │   │   └── main.ts               # Swagger & global pipes
│   │   └── Dockerfile
│   └── frontend/                     # Angular 21 Single Page Application
│       └── src/
│           ├── app/
│           │   ├── core/             # Core guards, interceptors, and services
│           │   │   ├── guards/       # RoleGuard & AuthGuard
│           │   │   ├── interceptors/ # AuthInterceptor
│           │   │   └── services/     # OrderService, AuthService, WebSocketService
│           │   ├── features/         # Feature Dashboards by Actor
│           │   │   ├── customer/     # Order placement & 9-stage live tracker stepper
│           │   │   ├── restaurant/   # Kitchen queue: [Confirm] -> [Prepare] -> [Ready for Pickup]
│           │   │   ├── rider/        # Offer card, [Accept], [Picked Up], [Out for Delivery], [Delivered]
│           │   │   ├── driver/       # Driver vehicle telemetry & rides
│           │   │   ├── admin/        # Dispatch retry monitor, system stats, rider approvals
│           │   │   └── auth/         # Login & Registration
│           │   ├── shared/           # Leaflet interactive mapping & UI components
│           │   └── app.routes.ts     # Route definitions
├── docs/
│   └── ARCHITECTURE.md               # This Architecture Specification
├── infra/
│   ├── docker-compose.yml            # PostgreSQL + PostGIS, Redis, OSRM
│   └── osrm/
└── README.md                         # Unified platform overview & setup
```

---

## 5. 🔁 End-to-End Sequence Diagram

```mermaid
sequenceDiagram
    autonumber
    actor Customer
    actor Restaurant
    participant Backend as NestJS API & OrdersModule
    participant Dispatch as DispatchEngine
    participant Redis as Redis GEO
    participant OSRM as OSRM Engine
    actor Rider

    Customer->>Backend: POST /orders (Create Order)
    Backend-->>Customer: Order Created (State: ORDER_PLACED)
    Backend-->>Restaurant: WebSocket (order.placed)

    Restaurant->>Backend: POST /restaurants/orders/:id/confirm
    Backend-->>Customer: WebSocket (State: CONFIRMED - Can Cancel: YES)

    Restaurant->>Backend: POST /restaurants/orders/:id/prepare
    Backend-->>Customer: WebSocket (State: PREPARING_FOOD - Can Cancel: YES)

    Restaurant->>Backend: POST /restaurants/orders/:id/ready
    Note over Backend,Customer: Customer cancellation is now DISABLED
    Backend-->>Customer: WebSocket (State: READY_FOR_PICKUP - Can Cancel: NO)
    Backend->>Dispatch: startAutoRiderSearch(orderId)

    Dispatch->>Redis: GEORADIUS nearby online riders
    Redis-->>Dispatch: List of rider coordinates
    Dispatch->>OSRM: Calculate ETAs (rider -> rest -> customer)
    OSRM-->>Dispatch: ETAs & Turn-by-Turn routes
    Dispatch-->>Rider: WebSocket (rider.offer) [30s countdown]

    Rider->>Dispatch: POST /riders/orders/:id/accept
    Note over Rider,Backend: Status remains RIDER_ASSIGNED
    Dispatch-->>Customer: WebSocket (State: RIDER_ASSIGNED)

    Rider->>Backend: POST /riders/orders/:id/pickup
    Backend-->>Customer: WebSocket (State: PICKED_UP)

    Rider->>Backend: POST /riders/orders/:id/out-for-delivery
    Backend-->>Customer: WebSocket (State: OUT_FOR_DELIVERY)

    Rider->>Backend: POST /riders/orders/:id/delivered
    Backend-->>Customer: WebSocket (State: DELIVERED)
    Backend-->>Rider: Set Rider Status back to ONLINE
```

---

## 6. 🌐 Real-Time WebSocket Event Protocol

Connecting endpoint: `ws://localhost:3001/ws?token=<JWT>`

### Client Subscriptions
- `customer:<customerId>`: Receives `order.status_changed`, `rider.location_updated`
- `restaurant:<restaurantId>`: Receives `order.placed`, `order.status_changed`
- `rider:<riderId>`: Receives `rider.offer`, `order.status_changed`
- `order:<orderId>`: Receives live telemetry and state changes for the specific order

### Key Events
| Event | Direction | Description |
|---|---|---|
| `order.placed` | Server → Restaurant | Emitted to kitchen when a customer submits a new order |
| `order.status_changed` | Server → All Parties | Broadcasts order state transition, cancellation boundary status, and ETAs |
| `rider.offer` | Server → Rider | Dispatches delivery offer with 30s expiration and route ETAs |
| `rider.order_accept` | Rider → Server | Rider accepts delivery assignment (state: `RIDER_ASSIGNED`) |
| `rider.order_decline` | Rider → Server | Rider declines offer; triggers next capped retry |
| `driver.location` | Rider/Driver → Server | Live GPS telemetry ping stored in Redis GEO |
