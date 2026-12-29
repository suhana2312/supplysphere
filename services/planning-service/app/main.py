"""
SupplySphere MRP & Production Planning Service (Assessment 05)
FastAPI + Pydantic v2 microservice providing:
  - Multi-level Material Requirement Planning (MRP) explosion with scrap factors & UOM conversions
  - Reorder Point (ROP), Safety Stock, and EOQ calculations
  - Demand forecast baseline (SMA, WMA, Exponential Smoothing) with MAE / MAPE metrics
  - Production work-center capacity & bottleneck detection
  - Shortage reports with explainable assumptions
"""
from __future__ import annotations

import math
import time
import uuid
from typing import Dict, List, Literal, Optional

from fastapi import FastAPI, Header, HTTPException, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from pydantic import BaseModel, Field, model_validator

app = FastAPI(
    title="SupplySphere MRP & Planning Service",
    version="1.0.0",
    description="Material Requirement Planning, Reorder Points, Forecasting, Capacity & Shortage Engine",
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=False,
    allow_methods=["*"],
    allow_headers=["*"],
)

UOM_TO_BASE = {
    ("kg", "kg"): 1.0, ("g", "kg"): 0.001, ("kg", "g"): 1000.0,
    ("L", "L"): 1.0, ("mL", "L"): 0.001, ("L", "mL"): 1000.0,
    ("ea", "ea"): 1.0, ("box", "ea"): 10.0, ("ea", "box"): 0.1,
    ("m", "m"): 1.0, ("g", "g"): 1.0, ("mL", "mL"): 1.0, ("box", "box"): 1.0,
}

Z_SCORES = {0.90: 1.2816, 0.95: 1.6449, 0.97: 1.8808, 0.98: 2.0537, 0.99: 2.3263}


@app.middleware("http")
async def add_request_id(request: Request, call_next):
    req_id = request.headers.get("x-request-id") or str(uuid.uuid4())
    start = time.perf_counter()
    response = await call_next(request)
    response.headers["X-Request-ID"] = req_id
    response.headers["X-Process-Time-Ms"] = f"{(time.perf_counter() - start) * 1000:.2f}"
    return response


# ---- Pydantic Schemas ----

class BomComponent(BaseModel):
    sku: str = Field(..., min_length=2, max_length=48)
    qty_per_parent: float = Field(..., gt=0)
    uom: str = Field(default="ea")
    base_uom: str = Field(default="ea")
    scrap_factor_pct: float = Field(default=0.0, ge=0.0, lt=100.0)


class DemandOrder(BaseModel):
    order_id: str
    finished_sku: str
    quantity: float = Field(..., gt=0)
    due_in_days: int = Field(..., ge=0, le=365)


class InventorySnapshot(BaseModel):
    sku: str
    on_hand_qty: float = Field(..., ge=0)
    reserved_qty: float = Field(default=0.0, ge=0)
    on_order_qty: float = Field(default=0.0, ge=0)
    lead_time_days: int = Field(default=7, ge=0)
    safety_stock: float = Field(default=0.0, ge=0)
    unit_cost: float = Field(default=1.0, ge=0)

    @model_validator(mode="after")
    def check_reserved(self):
        if self.reserved_qty > self.on_hand_qty + 1e-6:
            raise ValueError(f"reserved_qty ({self.reserved_qty}) cannot exceed on_hand_qty ({self.on_hand_qty}) for {self.sku}")
        return self


class MrpRequest(BaseModel):
    demand_orders: List[DemandOrder] = Field(..., min_length=1)
    bom_map: Dict[str, List[BomComponent]]
    inventory: List[InventorySnapshot]
    horizon_days: int = Field(default=30, ge=1, le=365)


class ReorderRequest(BaseModel):
    sku: str
    avg_daily_demand: float = Field(..., gt=0)
    demand_std_dev: float = Field(default=0.0, ge=0)
    lead_time_days: int = Field(..., ge=1)
    lead_time_std_dev: float = Field(default=0.0, ge=0)
    service_level: float = Field(default=0.95, ge=0.80, le=0.999)
    ordering_cost: float = Field(default=50.0, gt=0)
    annual_holding_cost_per_unit: float = Field(default=2.0, gt=0)


class ForecastRequest(BaseModel):
    sku: str
    historical_demand: List[float] = Field(..., min_length=3)
    horizon_periods: int = Field(default=4, ge=1, le=24)
    method: Literal["sma", "wma", "exp_smoothing"] = "exp_smoothing"
    window: int = Field(default=3, ge=2, le=12)
    alpha: float = Field(default=0.35, gt=0.0, lt=1.0)


class WorkCenterCap(BaseModel):
    work_center_code: str
    daily_capacity_hours: float = Field(..., gt=0)
    efficiency_pct: float = Field(default=85.0, gt=0, le=100)
    required_hours: float = Field(..., ge=0)


class CapacityRequest(BaseModel):
    planning_days: int = Field(..., ge=1, le=90)
    work_centers: List[WorkCenterCap] = Field(..., min_length=1)


# ---- Endpoints ----

@app.get("/")
def root():
    return {
        "service": "supplysphere-planning-service",
        "version": "1.0.0",
        "status": "ok",
        "docs": "/docs",
        "health": "/health",
        "ready": "/ready",
    }


@app.get("/health")
def health():
    return {"status": "ok", "service": "supplysphere-planning-service", "version": "1.0.0"}


@app.get("/ready")
def ready():
    return {"status": "ready", "engine": "mrp-v1"}


def _explode(sku: str, qty: float, bom_map: Dict[str, List[BomComponent]], gross: Dict[str, float],
             trace: List[str], depth: int = 0, visited: Optional[set] = None):
    if depth > 10:
        raise HTTPException(status_code=422, detail=f"BOM nesting exceeded max depth (10) at {sku}")
    visited = visited or set()
    if sku in visited:
        raise HTTPException(status_code=422, detail=f"Circular BOM cycle detected involving SKU '{sku}'")
    if sku not in bom_map:
        gross[sku] = gross.get(sku, 0.0) + qty
        return
    next_visited = visited | {sku}
    for comp in bom_map[sku]:
        factor = UOM_TO_BASE.get((comp.uom, comp.base_uom))
        if factor is None:
            raise HTTPException(status_code=422, detail=f"Missing UOM conversion {comp.uom} -> {comp.base_uom} for {comp.sku}")
        raw_need = qty * comp.qty_per_parent
        with_scrap = raw_need * (1.0 + comp.scrap_factor_pct / 100.0)
        base_need = round(with_scrap * factor, 4)
        trace.append(
            f"{sku} ({qty}) -> {comp.sku}: {raw_need:.2f} {comp.uom} * (1+{comp.scrap_factor_pct}% scrap) * {factor} = {base_need} {comp.base_uom}"
        )
        _explode(comp.sku, base_need, bom_map, gross, trace, depth + 1, next_visited)


@app.post("/api/v1/mrp/run")
def run_mrp(payload: MrpRequest):
    gross: Dict[str, float] = {}
    assumptions: List[str] = [
        f"Planning horizon set to {payload.horizon_days} days; demand orders beyond horizon are excluded.",
        "Net requirement = max(0, gross_requirement + safety_stock - available_on_hand - on_order_qty).",
        "Planned order release date = earliest_due_day - supplier_lead_time_days.",
    ]
    trace: List[str] = []
    earliest_due: Dict[str, int] = {}

    inv_map = {i.sku: i for i in payload.inventory}

    for order in payload.demand_orders:
        if order.due_in_days > payload.horizon_days:
            assumptions.append(f"Excluded order {order.order_id} (due in {order.due_in_days}d > horizon {payload.horizon_days}d).")
            continue
        if order.finished_sku not in payload.bom_map:
            raise HTTPException(status_code=422, detail=f"No BOM definition supplied for finished SKU '{order.finished_sku}'")
        order_gross: Dict[str, float] = {}
        _explode(order.finished_sku, order.quantity, payload.bom_map, order_gross, trace)
        for sku, qty in order_gross.items():
            gross[sku] = round(gross.get(sku, 0.0) + qty, 4)
            earliest_due[sku] = min(earliest_due.get(sku, order.due_in_days), order.due_in_days)

    results = []
    shortages = []
    total_procurement_value = 0.0

    for sku, g_req in sorted(gross.items()):
        snap = inv_map.get(sku)
        if snap is None:
            on_hand = reserved = on_order = safety = 0.0
            lead_time = 7
            unit_cost = 0.0
        else:
            on_hand, reserved, on_order, safety = snap.on_hand_qty, snap.reserved_qty, snap.on_order_qty, snap.safety_stock
            lead_time, unit_cost = snap.lead_time_days, snap.unit_cost

        available = round(max(0.0, on_hand - reserved), 4)
        net_req = round(max(0.0, g_req + safety - available - on_order), 4)
        due_day = earliest_due.get(sku, 0)
        release_in_days = due_day - lead_time
        expedite = net_req > 0 and release_in_days < 0
        est_cost = round(net_req * unit_cost, 2)
        total_procurement_value += est_cost

        entry = {
            "sku": sku,
            "gross_requirement": g_req,
            "safety_stock": safety,
            "on_hand_qty": on_hand,
            "reserved_qty": reserved,
            "available_qty": available,
            "on_order_qty": on_order,
            "net_requirement": net_req,
            "lead_time_days": lead_time,
            "earliest_due_day": due_day,
            "planned_order_release_day": release_in_days,
            "expedite_required": expedite,
            "estimated_order_cost_usd": est_cost,
            "status": "shortage" if net_req > 0 else "covered",
        }
        results.append(entry)
        if net_req > 0:
            shortages.append({
                "sku": sku,
                "shortage_qty": net_req,
                "action": "EXPEDITE_PO" if expedite else "CREATE_PO",
                "reason": (
                    f"Net requirement {net_req} exceeds available ({available}) + on-order ({on_order}) "
                    f"including safety stock ({safety}); release offset is {release_in_days} day(s)."
                ),
            })

    return {
        "summary": {
            "skus_planned": len(results),
            "shortage_count": len(shortages),
            "expedite_count": sum(1 for r in results if r["expedite_required"]),
            "estimated_procurement_cost_usd": round(total_procurement_value, 2),
        },
        "material_plan": results,
        "shortage_report": shortages,
        "explosion_trace": trace,
        "assumptions": assumptions,
    }


@app.post("/api/v1/planning/reorder-point")
def compute_reorder_point(payload: ReorderRequest):
    z = min(Z_SCORES.items(), key=lambda kv: abs(kv[0] - payload.service_level))[1]
    # Combined demand + lead-time uncertainty safety stock formula
    sigma_lt = math.sqrt(
        payload.lead_time_days * (payload.demand_std_dev ** 2)
        + (payload.avg_daily_demand ** 2) * (payload.lead_time_std_dev ** 2)
    )
    safety_stock = round(z * sigma_lt, 2)
    rop = round(payload.avg_daily_demand * payload.lead_time_days + safety_stock, 2)
    annual_demand = payload.avg_daily_demand * 365
    eoq = round(math.sqrt((2 * annual_demand * payload.ordering_cost) / payload.annual_holding_cost_per_unit), 2)

    return {
        "sku": payload.sku,
        "service_level": payload.service_level,
        "z_score_used": z,
        "safety_stock": safety_stock,
        "reorder_point": rop,
        "economic_order_quantity": eoq,
        "assumptions": [
            "Assumes 365 operating days/year for annualized demand.",
            "Normal approximation used for combined lead-time demand variability.",
            f"Nearest standard z-score {z} applied for service level {payload.service_level}.",
        ],
    }


@app.post("/api/v1/planning/forecast")
def compute_forecast(payload: ForecastRequest):
    data = payload.historical_demand
    if any(x < 0 for x in data):
        raise HTTPException(status_code=422, detail="Historical demand values must be non-negative")

    fitted: List[float] = []
    if payload.method == "sma":
        w = min(payload.window, len(data))
        for i in range(w, len(data)):
            fitted.append(sum(data[i - w : i]) / w)
        actuals = data[w:]
        last_val = sum(data[-w:]) / w
        forecast = [round(last_val, 2)] * payload.horizon_periods
        desc = f"Simple Moving Average (window={w})"
    elif payload.method == "wma":
        w = min(payload.window, len(data))
        weights = list(range(1, w + 1))
        wsum = sum(weights)
        for i in range(w, len(data)):
            fitted.append(sum(d * wt for d, wt in zip(data[i - w : i], weights)) / wsum)
        actuals = data[w:]
        last_val = sum(d * wt for d, wt in zip(data[-w:], weights)) / wsum
        forecast = [round(last_val, 2)] * payload.horizon_periods
        desc = f"Linearly Weighted Moving Average (window={w})"
    else:
        level = data[0]
        fitted_all = [level]
        for val in data[1:]:
            level = payload.alpha * val + (1 - payload.alpha) * level
            fitted_all.append(level)
        fitted = fitted_all[:-1]
        actuals = data[1:]
        forecast = [round(level, 2)] * payload.horizon_periods
        desc = f"Single Exponential Smoothing (alpha={payload.alpha})"

    errors = [abs(a - f) for a, f in zip(actuals, fitted)] if actuals else [0.0]
    mae = round(sum(errors) / max(1, len(errors)), 2)
    pct_errors = [abs(a - f) / a * 100.0 for a, f in zip(actuals, fitted) if a > 0]
    mape = round(sum(pct_errors) / max(1, len(pct_errors)), 2) if pct_errors else None

    return {
        "sku": payload.sku,
        "method": payload.method,
        "model_description": desc,
        "horizon_periods": payload.horizon_periods,
        "forecast": forecast,
        "metrics": {"mae": mae, "mape_pct": mape},
        "assumptions": [
            "Stationary baseline forecast; excludes promotional spikes or seasonal decomposition.",
            "MAPE skips zero-demand periods to prevent division by zero.",
        ],
    }


@app.post("/api/v1/planning/capacity")
def evaluate_capacity(payload: CapacityRequest):
    rows = []
    bottlenecks = []
    for wc in payload.work_centers:
        effective_available = round(wc.daily_capacity_hours * payload.planning_days * (wc.efficiency_pct / 100.0), 2)
        utilization_pct = round((wc.required_hours / effective_available) * 100.0, 2) if effective_available > 0 else 999.0
        overload = round(max(0.0, wc.required_hours - effective_available), 2)
        status = "overloaded" if overload > 0 else "near_capacity" if utilization_pct >= 85 else "healthy"
        row = {
            "work_center_code": wc.work_center_code,
            "effective_capacity_hours": effective_available,
            "required_hours": wc.required_hours,
            "utilization_pct": utilization_pct,
            "overload_hours": overload,
            "status": status,
        }
        rows.append(row)
        if status == "overloaded":
            bottlenecks.append({
                "work_center_code": wc.work_center_code,
                "overload_hours": overload,
                "recommendation": f"Add overtime, shift {overload:.1f}h to alternate work center, or reschedule lower-priority WOs.",
            })

    return {
        "planning_days": payload.planning_days,
        "work_centers": rows,
        "bottlenecks": bottlenecks,
        "overall_feasible": len(bottlenecks) == 0,
    }


@app.exception_handler(Exception)
async def safe_error_handler(_request: Request, exc: Exception):
    return JSONResponse(status_code=500, content={"detail": "Internal planning engine error"})
