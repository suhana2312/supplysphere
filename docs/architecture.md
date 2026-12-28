# SupplySphere Architecture, ER & Data-Flow Diagrams

## 1. System Architecture Diagram

```mermaid
flowchart LR
    Browser["Next.js App Router UI (apps/web :3000)"]
    Proxy["Nginx TLS Reverse Proxy (:443)"]
    API["Core Business API - Express/Node.js (:4000)"]
    MRP["MRP & Planning Service - FastAPI (:8001)"]
    Analytics["Operations Analytics - FastAPI (:8002)"]
    Worker["Async Job Worker - BullMQ/Queue (:4010)"]
    PG[("PostgreSQL 16 (System of Record)")]
    Redis[("Redis 7 (Cache & Job Queue)")]
    Ext["Supplier Webhook / Mock Carrier / EDI"]
    Prom["Prometheus Monitoring (:9090)"]

    Browser --> Proxy
    Proxy --> API
    Proxy --> MRP
    Proxy --> Analytics
    API --> PG
    API --> Redis
    API --> MRP
    API --> Analytics
    API --> Ext
    Worker --> Redis
    Worker --> PG
    Prom --> API
```

## 2. Service Boundaries & Data Ownership

| Entity / Responsibility | Authoritative Owner | Storage |
|---|---|---|
| Plants, Departments, Users, Roles, Scopes, Refresh Tokens | `services/api` (Auth module) | PostgreSQL |
| Suppliers, Purchase Orders, Goods Receipts | `services/api` (Procurement module) | PostgreSQL |
| Warehouses, Bins, Items, Units, Batches, Stock Balances, Inventory Ledger | `services/api` (Inventory module) | PostgreSQL |
| BOMs, Work Centers, Work Orders, Reservations, Batch Genealogy | `services/api` (Production module) | PostgreSQL |
| Quality Inspections & Batch Hold/Release | `services/api` (Quality module) | PostgreSQL |
| Dispatches & Carrier Labels | `services/api` (Dispatch & Integrations) | PostgreSQL |
| MRP Explosion, ROP/EOQ, Demand Forecasting, Capacity | `services/planning-service` | Stateless compute |
| Supplier Scorecards, Aging, Yield, OTIF, Downtime/OEE | `services/analytics-service` | Stateless compute |
| Async Jobs, Retries, Dead-Letter Queue | `services/worker` | Redis + `job_queue` table |

## 3. Core Database ER Diagram

```mermaid
erDiagram
    PLANTS ||--o{ WAREHOUSES : owns
    WAREHOUSES ||--o{ STORAGE_BINS : contains
    SUPPLIERS ||--o{ PURCHASE_ORDERS : receives
    PURCHASE_ORDERS ||--o{ PURCHASE_ORDER_LINES : has
    PURCHASE_ORDERS ||--o{ GOODS_RECEIPTS : fulfilled_by
    GOODS_RECEIPTS ||--o{ GOODS_RECEIPT_LINES : records
    ITEMS ||--o{ BATCHES : tracked_in
    BATCHES ||--o{ STOCK_BALANCES : balance_at
    BATCHES ||--o{ INVENTORY_LEDGER : immutable_history
    ITEMS ||--o{ BOMS : produced_via
    BOMS ||--o{ BOM_LINES : requires
    WORK_ORDERS ||--o{ MATERIAL_RESERVATIONS : locks
    STOCK_BALANCES ||--o{ MATERIAL_RESERVATIONS : reserved_from
    BATCHES ||--o{ BATCH_GENEALOGY : parent_or_child
    BATCHES ||--o{ QUALITY_INSPECTIONS : inspected_by
    DISPATCHES ||--o{ DISPATCH_LINES : ships
    BATCHES ||--o{ DISPATCH_LINES : shipped_from
```

## 4. Production Reservation & Traceability Flow

```mermaid
sequenceDiagram
    participant Planner
    participant API as Express Core API
    participant DB as PostgreSQL (Tx)
    participant QC as Quality Inspector
    participant Dispatch

    Planner->>API: POST /work-orders/:id/reserve
    API->>DB: BEGIN + lock stock_balances (sorted order)
    DB-->>API: Released FIFO batches only
    alt Sufficient Released Stock
        API->>DB: Increment reserved_qty + insert reservation + append ledger
        API->>DB: COMMIT (status = reserved)
        API-->>Planner: 200 OK
    else Insufficient Stock
        API->>DB: ROLLBACK
        API-->>Planner: 409 CONFLICT (zero over-allocation)
    end
    Planner->>API: POST /work-orders/:id/release & /complete
    API->>DB: Consume raw batches + create FG batch (pending QC) + insert batch_genealogy
    QC->>API: POST /quality/inspections (disposition=passed)
    API->>DB: Update FG batch quality_status = released
    Dispatch->>API: POST /dispatches
    API->>DB: Verify quality_status == released + deduct balance + append ledger
```
