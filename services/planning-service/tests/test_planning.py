import pytest
from fastapi.testclient import TestClient

from app.main import app

client = TestClient(app)


def test_health_and_ready():
    assert client.get("/health").status_code == 200
    assert client.get("/ready").json()["status"] == "ready"


def test_mrp_explosion_with_scrap_and_uom_conversion():
    payload = {
        "horizon_days": 30,
        "demand_orders": [{"order_id": "SO-1", "finished_sku": "FG-GBX-100", "quantity": 10, "due_in_days": 10}],
        "bom_map": {
            "FG-GBX-100": [
                {"sku": "RM-STL-001", "qty_per_parent": 10, "uom": "kg", "base_uom": "kg", "scrap_factor_pct": 5},
                {"sku": "RM-LUB-003", "qty_per_parent": 500, "uom": "mL", "base_uom": "L", "scrap_factor_pct": 0},
            ]
        },
        "inventory": [
            {"sku": "RM-STL-001", "on_hand_qty": 80, "reserved_qty": 20, "on_order_qty": 10, "lead_time_days": 12, "safety_stock": 15, "unit_cost": 4.5},
            {"sku": "RM-LUB-003", "on_hand_qty": 40, "reserved_qty": 0, "on_order_qty": 0, "lead_time_days": 4, "safety_stock": 5, "unit_cost": 12.0},
        ],
    }
    res = client.post("/api/v1/mrp/run", json=payload)
    assert res.status_code == 200
    data = res.json()
    steel = next(r for r in data["material_plan"] if r["sku"] == "RM-STL-001")
    # 10 * 10 * 1.05 = 105 gross; net = 105 + 15 - (80-20) - 10 = 50; due 10 - lead 12 = -2 -> expedite!
    assert steel["gross_requirement"] == 105.0
    assert steel["net_requirement"] == 50.0
    assert steel["expedite_required"] is True

    lube = next(r for r in data["material_plan"] if r["sku"] == "RM-LUB-003")
    # 10 * 500 mL = 5000 mL = 5.0 L; fully covered by 40 L
    assert lube["gross_requirement"] == 5.0
    assert lube["net_requirement"] == 0.0
    assert lube["status"] == "covered"


def test_mrp_rejects_circular_bom():
    res = client.post("/api/v1/mrp/run", json={
        "demand_orders": [{"order_id": "SO-X", "finished_sku": "SKU-A", "quantity": 1, "due_in_days": 5}],
        "bom_map": {"SKU-A": [{"sku": "SKU-B", "qty_per_parent": 1}], "SKU-B": [{"sku": "SKU-A", "qty_per_parent": 1}]},
        "inventory": [],
    })
    assert res.status_code == 422
    assert "Circular BOM" in res.json()["detail"]


def test_mrp_rejects_reserved_gt_on_hand():
    res = client.post("/api/v1/mrp/run", json={
        "demand_orders": [{"order_id": "SO-1", "finished_sku": "FG", "quantity": 1, "due_in_days": 5}],
        "bom_map": {"FG": [{"sku": "RM", "qty_per_parent": 1}]},
        "inventory": [{"sku": "RM", "on_hand_qty": 5, "reserved_qty": 10}],
    })
    assert res.status_code == 422


def test_reorder_point_and_eoq():
    res = client.post("/api/v1/planning/reorder-point", json={
        "sku": "RM-STL-001", "avg_daily_demand": 20, "demand_std_dev": 4,
        "lead_time_days": 9, "lead_time_std_dev": 1, "service_level": 0.95,
        "ordering_cost": 100, "annual_holding_cost_per_unit": 2.5,
    })
    assert res.status_code == 200
    body = res.json()
    assert body["safety_stock"] > 0
    assert body["reorder_point"] > 180
    assert body["economic_order_quantity"] > 0


@pytest.mark.parametrize("method", ["sma", "wma", "exp_smoothing"])
def test_forecast_methods(method):
    res = client.post("/api/v1/planning/forecast", json={
        "sku": "FG-GBX-100", "historical_demand": [100, 110, 108, 120, 115, 130],
        "horizon_periods": 3, "method": method, "window": 3, "alpha": 0.4,
    })
    assert res.status_code == 200
    body = res.json()
    assert len(body["forecast"]) == 3
    assert body["metrics"]["mae"] >= 0


def test_capacity_bottleneck_detection():
    res = client.post("/api/v1/planning/capacity", json={
        "planning_days": 5,
        "work_centers": [
            {"work_center_code": "WC-CNC-01", "daily_capacity_hours": 16, "efficiency_pct": 85, "required_hours": 80},
            {"work_center_code": "WC-ASM-01", "daily_capacity_hours": 16, "efficiency_pct": 90, "required_hours": 40},
        ],
    })
    assert res.status_code == 200
    body = res.json()
    assert body["overall_feasible"] is False
    assert body["bottlenecks"][0]["work_center_code"] == "WC-CNC-01"
