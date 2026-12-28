"""Performance & correctness benchmark for Analytics Service (Assessment 06)."""
import json
import sys
import time
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
from fastapi.testclient import TestClient
from app.main import app

client = TestClient(app)


def run_benchmark():
    batches = [
        {"sku": f"RM-{i%25:03d}", "batch_code": f"LOT-{i:05d}", "received_date": "2026-01-15" if i % 4 == 0 else "2026-04-20", "remaining_qty": 100, "unit_cost": 4.5}
        for i in range(1000)
    ]
    t0 = time.perf_counter()
    res = client.post("/api/v1/analytics/inventory-aging?as_of=2026-05-01", json=batches)
    elapsed_ms = (time.perf_counter() - t0) * 1000
    assert res.status_code == 200
    body = res.json()
    report = {
        "benchmark": "inventory_aging_1000_batches",
        "elapsed_ms": round(elapsed_ms, 2),
        "total_inventory_value_usd": body["total_inventory_value_usd"],
        "slow_moving_alerts": len(body["slow_moving_alerts"]),
        "target_ms": 200,
        "passed": elapsed_ms < 200,
    }
    print(json.dumps(report, indent=2))
    out = Path(__file__).resolve().parents[3] / "docs" / "evidence" / "benchmark-analytics.json"
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_text(json.dumps(report, indent=2))


if __name__ == "__main__":
    run_benchmark()
