"""
SupplySphere Operations Analytics Service (Assessment 06)
FastAPI + Pydantic v2 microservice providing:
  - Supplier performance scorecard (OTD%, defect rate%, lead-time variance, composite score)
  - Inventory aging buckets (0-30, 31-60, 61-90, 90+ days) & slow-moving value
  - Production yield, First Pass Yield (FPY%), and scrap cost analysis
  - Order fulfillment (OTIF%, fill rate%, backlog aging)
  - Equipment downtime Pareto, MTBF, MTTR, and OEE metrics
"""
from __future__ import annotations

import time
import uuid
from collections import defaultdict
from datetime import date, datetime
from typing import Dict, List, Optional

from fastapi import FastAPI, HTTPException, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from pydantic import BaseModel, Field

app = FastAPI(
    title="SupplySphere Operations Analytics Service",
    version="1.0.0",
    description="Supplier Scorecards, Inventory Aging, Production Yield, Fulfillment & Downtime Analytics",
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=False,
    allow_methods=["*"],
    allow_headers=["*"],
)


@app.middleware("http")
async def request_tracking(request: Request, call_next):
    req_id = request.headers.get("x-request-id") or str(uuid.uuid4())
    t0 = time.perf_counter()
    res = await call_next(request)
    res.headers["X-Request-ID"] = req_id
    res.headers["X-Process-Time-Ms"] = f"{(time.perf_counter() - t0) * 1000:.2f}"
    return res


# ---- Schemas ----

class SupplierReceiptMetric(BaseModel):
    supplier_code: str
    supplier_name: str
    promised_date: date
    delivered_date: date
    ordered_qty: float = Field(..., gt=0)
    received_qty: float = Field(..., ge=0)
    defective_qty: float = Field(default=0.0, ge=0)


class BatchAgeRecord(BaseModel):
    sku: str
    batch_code: str
    received_date: date
    remaining_qty: float = Field(..., ge=0)
    unit_cost: float = Field(..., ge=0)
    last_movement_date: Optional[date] = None


class ProductionRunRecord(BaseModel):
    wo_number: str
    finished_sku: str
    planned_qty: float = Field(..., gt=0)
    good_qty: float = Field(..., ge=0)
    rework_qty: float = Field(default=0.0, ge=0)
    scrap_qty: float = Field(default=0.0, ge=0)
    unit_cost: float = Field(default=0.0, ge=0)


class FulfillmentOrder(BaseModel):
    order_id: str
    customer_name: str
    promised_date: date
    shipped_date: Optional[date] = None
    ordered_qty: float = Field(..., gt=0)
    shipped_qty: float = Field(..., ge=0)


class DowntimeRecord(BaseModel):
    work_center_code: str
    category: str
    duration_minutes: int = Field(..., ge=0)
    planned: bool = False


class DowntimeRequest(BaseModel):
    total_scheduled_minutes: int = Field(..., gt=0)
    ideal_cycle_output_units: int = Field(..., gt=0)
    actual_output_units: int = Field(..., ge=0)
    good_units: int = Field(..., ge=0)
    events: List[DowntimeRecord]


# ---- Endpoints ----

@app.get("/")
def root():
    return {
        "service": "supplysphere-analytics-service",
        "version": "1.0.0",
        "status": "ok",
        "docs": "/docs",
        "health": "/health",
        "ready": "/ready",
    }


@app.get("/health")
def health():
    return {"status": "ok", "service": "supplysphere-analytics-service", "version": "1.0.0"}


@app.get("/ready")
def ready():
    return {"status": "ready", "engine": "analytics-v1"}


@app.post("/api/v1/analytics/supplier-performance")
def supplier_performance(records: List[SupplierReceiptMetric]):
    if not records:
        raise HTTPException(status_code=422, detail="At least one supplier receipt record is required")

    grouped: Dict[str, List[SupplierReceiptMetric]] = defaultdict(list)
    for r in records:
        grouped[r.supplier_code].append(r)

    scorecard = []
    for code, recs in sorted(grouped.items()):
        n = len(recs)
        on_time = sum(1 for r in recs if r.delivered_date <= r.promised_date)
        otd_pct = round(on_time / n * 100.0, 2)
        total_recv = sum(r.received_qty for r in recs)
        total_def = sum(r.defective_qty for r in recs)
        defect_pct = round((total_def / total_recv * 100.0) if total_recv > 0 else 0.0, 2)
        total_ord = sum(r.ordered_qty for r in recs)
        fill_rate = round(min(100.0, (total_recv / total_ord * 100.0) if total_ord > 0 else 0.0), 2)
        avg_delay = round(sum((r.delivered_date - r.promised_date).days for r in recs) / n, 2)
        # Composite score: 45% OTD + 35% Quality + 20% Fill Rate
        composite = round(0.45 * otd_pct + 0.35 * max(0.0, 100.0 - defect_pct * 5) + 0.20 * fill_rate, 2)
        tier = "preferred" if composite >= 90 else "approved" if composite >= 75 else "at_risk"
        scorecard.append({
            "supplier_code": code,
            "supplier_name": recs[0].supplier_name,
            "deliveries_evaluated": n,
            "on_time_delivery_pct": otd_pct,
            "defect_rate_pct": defect_pct,
            "fill_rate_pct": fill_rate,
            "avg_lead_time_variance_days": avg_delay,
            "composite_score": composite,
            "tier": tier,
        })

    scorecard.sort(key=lambda x: x["composite_score"], reverse=True)
    return {"suppliers": scorecard, "count": len(scorecard)}


@app.post("/api/v1/analytics/inventory-aging")
def inventory_aging(batches: List[BatchAgeRecord], as_of: Optional[date] = None):
    ref_date = as_of or date.today()
    buckets = {
        "0_30_days": {"batches": 0, "qty": 0.0, "value_usd": 0.0},
        "31_60_days": {"batches": 0, "qty": 0.0, "value_usd": 0.0},
        "61_90_days": {"batches": 0, "qty": 0.0, "value_usd": 0.0},
        "over_90_days": {"batches": 0, "qty": 0.0, "value_usd": 0.0},
    }
    slow_moving = []
    total_val = 0.0

    for b in batches:
        age = max(0, (ref_date - b.received_date).days)
        val = round(b.remaining_qty * b.unit_cost, 2)
        total_val += val
        key = "0_30_days" if age <= 30 else "31_60_days" if age <= 60 else "61_90_days" if age <= 90 else "over_90_days"
        buckets[key]["batches"] += 1
        buckets[key]["qty"] = round(buckets[key]["qty"] + b.remaining_qty, 4)
        buckets[key]["value_usd"] = round(buckets[key]["value_usd"] + val, 2)
        if age > 90 and b.remaining_qty > 0:
            slow_moving.append({"sku": b.sku, "batch_code": b.batch_code, "age_days": age, "value_usd": val})

    return {
        "as_of": str(ref_date),
        "total_inventory_value_usd": round(total_val, 2),
        "buckets": buckets,
        "slow_moving_alerts": slow_moving,
    }


@app.post("/api/v1/analytics/production-yield")
def production_yield(runs: List[ProductionRunRecord]):
    if not runs:
        raise HTTPException(status_code=422, detail="At least one production run is required")
    total_good = sum(r.good_qty for r in runs)
    total_rework = sum(r.rework_qty for r in runs)
    total_scrap = sum(r.scrap_qty for r in runs)
    total_attempted = total_good + total_rework + total_scrap
    total_planned = sum(r.planned_qty for r in runs)
    scrap_cost = round(sum(r.scrap_qty * r.unit_cost for r in runs), 2)

    fpy = round((total_good / total_attempted * 100.0) if total_attempted > 0 else 0.0, 2)
    scrap_pct = round((total_scrap / total_attempted * 100.0) if total_attempted > 0 else 0.0, 2)
    attainment = round((total_good / total_planned * 100.0) if total_planned > 0 else 0.0, 2)

    return {
        "runs_analyzed": len(runs),
        "first_pass_yield_pct": fpy,
        "scrap_rate_pct": scrap_pct,
        "plan_attainment_pct": attainment,
        "total_good_qty": round(total_good, 2),
        "total_rework_qty": round(total_rework, 2),
        "total_scrap_qty": round(total_scrap, 2),
        "total_scrap_cost_usd": scrap_cost,
    }


@app.post("/api/v1/analytics/order-fulfillment")
def order_fulfillment(orders: List[FulfillmentOrder], as_of: Optional[date] = None):
    if not orders:
        raise HTTPException(status_code=422, detail="At least one order is required")
    ref_date = as_of or date.today()
    otif_count = 0
    on_time_count = 0
    in_full_count = 0
    backlog = []

    for o in orders:
        on_time = o.shipped_date is not None and o.shipped_date <= o.promised_date
        in_full = o.shipped_qty >= o.ordered_qty - 1e-6
        if on_time:
            on_time_count += 1
        if in_full:
            in_full_count += 1
        if on_time and in_full:
            otif_count += 1
        if o.shipped_qty < o.ordered_qty:
            backlog.append({
                "order_id": o.order_id,
                "open_qty": round(o.ordered_qty - o.shipped_qty, 4),
                "overdue_days": max(0, (ref_date - o.promised_date).days),
            })

    n = len(orders)
    return {
        "orders_evaluated": n,
        "otif_pct": round(otif_count / n * 100.0, 2),
        "on_time_pct": round(on_time_count / n * 100.0, 2),
        "in_full_pct": round(in_full_count / n * 100.0, 2),
        "fill_rate_pct": round(min(100.0, sum(o.shipped_qty for o in orders) / sum(o.ordered_qty for o in orders) * 100.0), 2),
        "open_backlog_count": len(backlog),
        "backlog": backlog,
    }


@app.post("/api/v1/analytics/downtime")
def downtime_report(payload: DowntimeRequest):
    unplanned_events = [e for e in payload.events if not e.planned]
    unplanned_min = sum(e.duration_minutes for e in unplanned_events)
    planned_min = sum(e.duration_minutes for e in payload.events if e.planned)
    operating_min = max(0, payload.total_scheduled_minutes - unplanned_min - planned_min)
    planned_prod_min = max(1, payload.total_scheduled_minutes - planned_min)

    availability = round(operating_min / planned_prod_min, 4)
    performance = round(min(1.0, payload.actual_output_units / payload.ideal_cycle_output_units), 4)
    quality = round((payload.good_units / payload.actual_output_units) if payload.actual_output_units > 0 else 0.0, 4)
    oee_pct = round(availability * performance * quality * 100.0, 2)

    failures = len(unplanned_events)
    mtbf = round(operating_min / failures, 2) if failures > 0 else float(operating_min)
    mttr = round(unplanned_min / failures, 2) if failures > 0 else 0.0

    by_cat: Dict[str, int] = defaultdict(int)
    for e in payload.events:
        by_cat[e.category] += e.duration_minutes
    pareto = sorted(
        [{"category": k, "minutes": v, "share_pct": round(v / max(1, unplanned_min + planned_min) * 100.0, 2)} for k, v in by_cat.items()],
        key=lambda x: x["minutes"],
        reverse=True,
    )

    return {
        "operating_minutes": operating_min,
        "unplanned_downtime_minutes": unplanned_min,
        "planned_downtime_minutes": planned_min,
        "mtbf_minutes": mtbf,
        "mttr_minutes": mttr,
        "oee": {
            "availability_pct": round(availability * 100.0, 2),
            "performance_pct": round(performance * 100.0, 2),
            "quality_pct": round(quality * 100.0, 2),
            "oee_pct": oee_pct,
        },
        "pareto_by_category": pareto,
    }


@app.exception_handler(Exception)
async def safe_handler(_request: Request, _exc: Exception):
    return JSONResponse(status_code=500, content={"detail": "Internal analytics service error"})
