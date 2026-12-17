# 🛵 The Ride — Real-Time Food Delivery & Order Dispatch Platform

<p align="center">
  <img src="https://img.shields.io/badge/NestJS-11.x-E0234E?logo=nestjs" alt="NestJS" />
  <img src="https://img.shields.io/badge/Angular-21.x-DD0031?logo=angular" alt="Angular" />
  <img src="https://img.shields.io/badge/TypeScript-5.x-3178C6?logo=typescript" alt="TypeScript" />
  <img src="https://img.shields.io/badge/Redis-GEO%20Indexing-DC382D?logo=redis" alt="Redis GEO" />
  <img src="https://img.shields.io/badge/PostgreSQL-PostGIS-4169E1?logo=postgresql" alt="PostgreSQL PostGIS" />
  <img src="https://img.shields.io/badge/Prisma-ORM-2D3748?logo=prisma" alt="Prisma" />
  <img src="https://img.shields.io/badge/OSRM-Routing%20Engine-008080" alt="OSRM" />
  <img src="https://img.shields.io/badge/Socket.io-WebSockets-010101?logo=socket.io" alt="Socket.io" />
  <img src="https://img.shields.io/badge/Docker-Compose-2496ED?logo=docker" alt="Docker" />
  <img src="https://img.shields.io/badge/License-MIT-yellow.svg" alt="License" />
</p>

A production-engineered **real-time food delivery and automated dispatch platform** architected for sub-second rider discovery, kitchen workflow coordination, turn-by-turn routing via OSRM, and deterministic order lifecycle state execution.

The platform coordinates the end-to-end multi-actor workflow:
**Order Placement → Kitchen Confirmation & Prep → Automated Spatial Rider Search → Capped Retries → Rider Pickup → Live Route Tracking → Delivery Confirmation**.

---

## 🔄 Order Lifecycle State Machine

The system executes the deterministic state machine specified below:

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

```mermaid
stateDiagram-v2
    [*] --> OrderPlaced: Customer places order
    OrderPlaced --> Confirmed: (restaurant)
    Confirmed --> PreparingFood: (restaurant)
    note right of Confirmed
        Customer cancellation allowed up to here
    end note
    PreparingFood --> ReadyForPickup: (restaurant)
    note right of ReadyForPickup
        Customer cancellation disabled from here
    end note
    ReadyForPickup --> WaitingForRider: (system: auto rider search)
    WaitingForRider --> WaitingForRider: (system retries, capped)
    WaitingForRider --> RiderAssigned: Rider matched & accepts offer
    note right of RiderAssigned
        (rider accepts - no status change)
    end note
    RiderAssigned --> PickedUp: (rider picks up food)
    PickedUp --> OutForDelivery: (rider en route)
    OutForDelivery --> Delivered: (rider delivers)
    Delivered --> [*]

    OrderPlaced --> Canceled: Cancelled
    Confirmed --> Canceled: Cancelled
    PreparingFood --> Canceled: Cancelled
```

### Key Business Rules:
1. **Cancellation Boundary**:
   - **Customer cancellation is ALLOWED** during `Order Placed`, `Confirmed`, and `Preparing Food`.
   - **Customer cancellation is DISABLED** once the restaurant marks `Ready for Pickup`.
2. **System Auto Rider Search**:
   - When the order transitions to `Ready for Pickup`, the dispatch engine automatically begins searching nearby online riders (`Waiting for Rider`).
3. **Capped Retries**:
   - If a candidate rider declines or times out (30s), the system retries next nearest candidates with a strictly **capped** retry limit (`maxRetries = 5`).
4. **Rider Acceptance**:
   - When the rider accepts the dispatch offer, the state remains `Rider Assigned` (no status change upon acceptance).

---

## 🏗️ System Architecture

```text
       ┌─────────────────────────────────────────────────────────────────────────┐
       │                            Client Interfaces                            │
       │    Customer Portal        Restaurant Console        Rider Mobile/Web    │
       │  (Angular 21 + Leaflet)  (Kitchen Queue Stepper)   (Turn-by-Turn GPS)   │
       └────────────────────────────────────┬────────────────────────────────────┘
                                            │ HTTP / REST & WebSocket (/ws)
                                            ▼
       ┌─────────────────────────────────────────────────────────────────────────┐
       │                         NestJS Core Backend API                         │
       │                                                                         │
       │  ├── Auth Module (JWT + Multi-Role Guards: Customer, Restaurant, Rider) │
       │  ├── Orders Module (Lifecycle State Machine & Cancellation Rules)       │
       │  ├── Dispatch Module (Auto Rider Search Engine & Capped Retries)        │
       │  ├── Restaurants Module (Catalog, Menu & Kitchen Handoffs)              │
       │  ├── Riders Module (Delivery Actions, GPS Telemetry & Status)           │
       │  └── WebSocket Gateway (Customer, Restaurant & Rider Event Channels)    │
       └──────────────┬─────────────────────┬─────────────────────┬──────────────┘
                      │                     │                     │
                      ▼                     ▼                     ▼
       ┌─────────────────────┐   ┌────────────────────┐  ┌───────────────────────┐
       │ PostgreSQL DB       │   │ Redis Store        │  │ OSRM Server           │
       │ (Prisma + PostGIS)  │   │ (GEO Spatial Index,│  │ (Road Network Routing,│
       │ Orders, Restaurants,│   │ Rider Presence TTL,│  │ Turn-by-Turn Paths,  │
       │ Riders, Profiles    │   │ Spatial Radiuses)  │  │ Real-time ETAs)       │
       └─────────────────────┘   └────────────────────┘  └───────────────────────┘
```

---

## 📁 Repository Structure

```text
The-Ride/
├── apps/
│   ├── backend/                      # NestJS REST & WebSocket API
│   │   ├── prisma/
│   │   │   └── schema.prisma         # Models: User, Restaurant, Driver, Order; Enums: OrderState, UserRole
│   │   ├── src/
│   │   │   ├── common/               # Shared Infrastructure Adapters
│   │   │   │   ├── osrm/             # OSRM road network routing client
│   │   │   │   ├── prisma/           # Database service (PostgreSQL PostGIS)
│   │   │   │   └── redis/            # Redis GEO spatial index & presence
│   │   │   ├── health/               # K8s liveness & readiness probes
│   │   │   ├── modules/              # Domain-Driven Feature Modules
│   │   │   │   ├── auth/             # Multi-role authentication & JWT guards
│   │   │   │   ├── orders/           # Order State Machine & Cancellation Boundary
│   │   │   │   ├── dispatch/         # System Auto Rider Search & Capped Retries
│   │   │   │   ├── restaurants/      # Restaurant management & kitchen actions
│   │   │   │   ├── riders/           # Rider delivery lifecycle & actions
│   │   │   │   ├── drivers/          # Driver onboarding, documents & approvals
│   │   │   │   ├── locations/        # Redis GEO spatial query handlers
│   │   │   │   ├── matching/         # Proximity & scoring algorithms
│   │   │   │   ├── rides/            # Point-to-point ride-hailing services
│   │   │   │   └── trips/            # Trip lifecycle state machine
│   │   │   ├── ws/                   # WebSocket gateway (rooms: customer, restaurant, rider)
│   │   │   ├── app.module.ts         # Root module coordinating domain modules
│   │   │   └── main.ts               # Swagger & global pipes
│   │   └── Dockerfile
│   └── frontend/                     # Modern Angular 21 Single Page App
│       └── src/
│           ├── app/
│           │   ├── core/             # Core guards, interceptors, and services
│           │   │   ├── guards/       # RoleGuard (Customer, Restaurant, Rider, Admin)
│           │   │   ├── interceptors/ # AuthInterceptor
│           │   │   └── services/     # OrderService, AuthService, WebSocketService
│           │   ├── features/         # Feature Dashboards by Actor
│           │   │   ├── customer/     # Order placement & 9-stage live tracker stepper
│           │   │   ├── restaurant/   # Kitchen queue: [Confirm] -> [Prepare] -> [Ready for Pickup]
│           │   │   ├── rider/        # Offer card, [Accept], [Picked Up], [Out for Delivery], [Delivered]
│           │   │   ├── driver/       # Driver vehicle telemetry & rides
│           │   │   ├── admin/        # Dispatch retry monitor, system stats, rider approvals
│           │   │   └── auth/         # Login & Registration for all roles
│           │   ├── shared/           # Leaflet interactive mapping & UI components
│           │   └── app.routes.ts     # Route definitions
├── docs/
│   └── ARCHITECTURE.md               # Detailed Architecture Blueprint & Flowcharts
├── infra/
│   ├── docker-compose.yml            # Multi-container orchestration (Postgres, Redis, OSRM)
│   └── osrm/                         # Open Source Routing Machine setup
└── README.md
```

---

## ⚡ Key Highlights & Core Capabilities

- **Strict State Machine Enforcement**: Guarantees valid sequential transitions from `ORDER_PLACED` down to `DELIVERED`.
- **Cancellation Boundary Rules**: Customer cancellation is automatically validated; permitted during `ORDER_PLACED`, `CONFIRMED`, and `PREPARING_FOOD`, but strictly rejected with HTTP `400 Bad Request` once reaching `READY_FOR_PICKUP`.
- **Automated Proximity Dispatch**: Transitioning to `READY_FOR_PICKUP` automatically fires a background dispatch query using **Redis GEO** (`GEORADIUS`) within a dynamic search radius.
- **Accurate Real-World Routing**: Integrates **OSRM** road networks to compute precise turn-by-turn routing, pickup ETAs, and delivery durations.
- **Capped Retries Engine**: Retries up to 5 candidates on decline or 30-second timeout with automated escalation to prevent unbounded dispatch loops.
- **Real-Time Bidirectional WebSockets**: Built on **Socket.io** with targeted rooms for `customer:<id>`, `restaurant:<id>`, and `rider:<id>`.

---

## 🚀 Quick Start

### 1. Start Infrastructure via Docker

```bash
cd infra
docker compose up -d redis postgres osrm
```

Spins up:
- **PostgreSQL (PostGIS)** on port `5432`
- **Redis** on port `6379`
- **OSRM Routing Engine** on port `5050`

### 2. Backend Setup (NestJS)

```bash
cd apps/backend
npm install

# Run database migrations and generate Prisma client
npx prisma generate
npx prisma migrate dev

# Start development server
npm run start:dev
```
- REST API: `http://localhost:3000/api/v1`
- Swagger API Docs: `http://localhost:3000/docs`

### 3. Frontend Setup (Angular 21)

```bash
cd apps/frontend
npm install
npm run start
```
- Application: `http://localhost:4200`
- Customer Portal: `http://localhost:4200/customer`
- Restaurant Console: `http://localhost:4200/restaurant`
- Rider Console: `http://localhost:4200/rider`

---

## 📡 API Endpoints

### 🔐 Authentication
| Method | Endpoint | Description |
|---|---|---|
| `POST` | `/api/v1/auth/register` | Register new account (`CUSTOMER`, `RESTAURANT`, `RIDER`, `ADMIN`) |
| `POST` | `/api/v1/auth/login` | Authenticate and obtain JWT bearer token |

### 🍔 Orders & Lifecycle
| Method | Endpoint | Description |
|---|---|---|
| `POST` | `/api/v1/orders` | Customer places order (`ORDER_PLACED`) |
| `GET` | `/api/v1/orders` | List orders for authenticated user |
| `GET` | `/api/v1/orders/:id` | Get single order status, items & live tracking |
| `PATCH`| `/api/v1/orders/:id/state` | Transition order state |
| `POST` | `/api/v1/orders/:id/cancel` | Cancel order (allowed during Placed, Confirmed, Preparing; disabled from Ready for Pickup) |

### 🍽️ Restaurant Kitchen Actions
| Method | Endpoint | Description |
|---|---|---|
| `GET` | `/api/v1/restaurants` | List active restaurants |
| `POST` | `/api/v1/restaurants/orders/:id/confirm` | Restaurant confirms order (`ORDER_PLACED` → `CONFIRMED`) |
| `POST` | `/api/v1/restaurants/orders/:id/prepare` | Kitchen begins cooking (`CONFIRMED` → `PREPARING_FOOD`) |
| `POST` | `/api/v1/restaurants/orders/:id/ready` | Kitchen marks food ready (`PREPARING_FOOD` → `READY_FOR_PICKUP`). Locks customer cancellation & triggers auto rider search |

### 🛵 Rider Delivery Actions
| Method | Endpoint | Description |
|---|---|---|
| `POST` | `/api/v1/riders/orders/:id/accept` | Rider accepts delivery offer (State remains `RIDER_ASSIGNED`) |
| `POST` | `/api/v1/riders/orders/:id/decline` | Rider declines offer (triggers next capped retry) |
| `POST` | `/api/v1/riders/orders/:id/pickup` | Rider collects food at restaurant (`RIDER_ASSIGNED` → `PICKED_UP`) |
| `POST` | `/api/v1/riders/orders/:id/out-for-delivery` | Rider starts transit to customer (`PICKED_UP` → `OUT_FOR_DELIVERY`) |
| `POST` | `/api/v1/riders/orders/:id/delivered` | Rider delivers food to customer (`OUT_FOR_DELIVERY` → `DELIVERED`) |

---

## 🔄 WebSocket Communication Protocol

Connect to `ws://localhost:3001/ws?token=<JWT>`

### Client Channels & Rooms
- `customer:<id>`: Receives `order.status_changed`, `rider.location_updated`
- `restaurant:<id>`: Receives `order.placed`, `order.status_changed`
- `rider:<id>`: Receives `rider.offer`, `order.status_changed`
- `order:<id>`: Receives live telemetry for specific orders

---

## 📄 License

Distributed under the MIT License. See [LICENSE](LICENSE) for details.

---

## 👨‍💻 Author

**Sai Goutham**
* GitHub: [@saigoutham17](https://github.com/saigoutham17)
* Project: [The Ride](https://github.com/saigoutham17/the-ride)
