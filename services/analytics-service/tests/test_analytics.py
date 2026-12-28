from fastapi.testclient import TestClient

from app.main import app

client = TestClient(app)


def test_health():
    assert client.get("/health").status_code == 200
    assert client.get("/ready").json()["status"] == "ready"


def test_supplier_performance_scoring():
    payload = [
        {"supplier_code": "SUP-A", "supplier_name": "Apex", "promised_date": "2026-01-10", "delivered_date": "2026-01-09", "ordered_qty": 100, "received_qty": 100, "defective_qty": 0},
        {"supplier_code": "SUP-B", "supplier_name": "LateCo", "promised_date": "2026-01-10", "delivered_date": "2026-01-18", "ordered_qty": 100, "received_qty": 80, "defective_qty": 8},
    ]
    res = client.post("/api/v1/analytics/supplier-performance", json=payload)
    assert res.status_code == 200
    sup = res.json()["suppliers"]
    assert sup[0]["supplier_code"] == "SUP-A"
    assert sup[0]["tier"] == "preferred"
    assert sup[1]["tier"] == "at_risk"


def test_supplier_performance_rejects_empty():
    assert client.post("/api/v1/analytics/supplier-performance", json=[]).status_code == 422


def test_inventory_aging_buckets():
    payload = [
        {"sku": "RM-1", "batch_code": "B1", "received_date": "2026-04-20", "remaining_qty": 10, "unit_cost": 5.0},
        {"sku": "RM-2", "batch_code": "B2", "received_date": "2026-01-01", "remaining_qty": 20, "unit_cost": 10.0},
    ]
    res = client.post("/api/v1/analytics/inventory-aging?as_of=2026-05-01", json=payload)
    assert res.status_code == 200
    body = res.json()
    assert body["buckets"]["0_30_days"]["value_usd"] == 50.0
    assert body["buckets"]["over_90_days"]["value_usd"] == 200.0
    assert len(body["slow_moving_alerts"]) == 1


def test_production_yield():
    res = client.post("/api/v1/analytics/production-yield", json=[
        {"wo_number": "WO-1", "finished_sku": "FG-1", "planned_qty": 100, "good_qty": 92, "rework_qty": 5, "scrap_qty": 3, "unit_cost": 20.0}
    ])
    assert res.status_code == 200
    body = res.json()
    assert body["first_pass_yield_pct"] == 92.0
    assert body["total_scrap_cost_usd"] == 60.0


def test_order_fulfillment_otif():
    res = client.post("/api/v1/analytics/order-fulfillment?as_of=2026-05-10", json=[
        {"order_id": "O1", "customer_name": "Acme", "promised_date": "2026-05-05", "shipped_date": "2026-05-04", "ordered_qty": 10, "shipped_qty": 10},
        {"order_id": "O2", "customer_name": "Beta", "promised_date": "2026-05-05", "shipped_date": "2026-05-08", "ordered_qty": 10, "shipped_qty": 7},
    ])
    assert res.status_code == 200
    body = res.json()
    assert body["otif_pct"] == 50.0
    assert body["open_backlog_count"] == 1


def test_downtime_and_oee():
    res = client.post("/api/v1/analytics/downtime", json={
        "total_scheduled_minutes": 480,
        "ideal_cycle_output_units": 100,
        "actual_output_units": 90,
        "good_units": 86,
        "events": [
            {"work_center_code": "WC-1", "category": "mechanical", "duration_minutes": 45, "planned": False},
            {"work_center_code": "WC-1", "category": "changeover", "duration_minutes": 15, "planned": False},
            {"work_center_code": "WC-1", "category": "planned_pm", "duration_minutes": 20, "planned": True},
        ],
    })
    assert res.status_code == 200
    body = res.json()
    assert body["mtbf_minutes"] == 200.0
    assert body["mttr_minutes"] == 30.0
    assert body["pareto_by_category"][0]["category"] == "mechanical"
    assert 0 < body["oee"]["oee_pct"] < 100
