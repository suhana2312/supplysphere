"""Performance & correctness benchmark for MRP explosion engine (Assessment 05)."""
import json
import sys
import time
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
from fastapi.testclient import TestClient
from app.main import app

client = TestClient(app)


def run_benchmark():
    # Generate 200 finished SKUs x 5 components = 1,000 explosion nodes
    bom_map = {
        f"FG-{i:04d}": [
            {"sku": f"RM-{j:04d}", "qty_per_parent": 2.5, "uom": "kg", "base_uom": "kg", "scrap_factor_pct": 3.0}
            for j in range(5)
        ]
        for i in range(200)
    }
    demand = [{"order_id": f"SO-{i}", "finished_sku": f"FG-{i:04d}", "quantity": 10 + (i % 5), "due_in_days": 15} for i in range(200)]
    inv = [{"sku": f"RM-{j:04d}", "on_hand_qty": 500, "reserved_qty": 50, "on_order_qty": 100, "lead_time_days": 7, "safety_stock": 40, "unit_cost": 5.0} for j in range(5)]

    t0 = time.perf_counter()
    res = client.post("/api/v1/mrp/run", json={"demand_orders": demand, "bom_map": bom_map, "inventory": inv, "horizon_days": 30})
    elapsed_ms = (time.perf_counter() - t0) * 1000
    assert res.status_code == 200
    body = res.json()
    report = {
        "benchmark": "mrp_200_orders_1000_bom_lines",
        "elapsed_ms": round(elapsed_ms, 2),
        "skus_planned": body["summary"]["skus_planned"],
        "shortage_count": body["summary"]["shortage_count"],
        "target_ms": 250,
        "passed": elapsed_ms < 250,
    }
    print(json.dumps(report, indent=2))
    out = Path(__file__).resolve().parents[3] / "docs" / "evidence" / "benchmark-planning.json"
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_text(json.dumps(report, indent=2))


if __name__ == "__main__":
    run_benchmark()
