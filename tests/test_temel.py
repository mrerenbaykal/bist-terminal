"""BIST Terminal temel birim testleri (python3 -m unittest discover -s tests)."""

import os
import sys
import tempfile
import threading
import time
import types
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))

_TMP = tempfile.TemporaryDirectory()
os.environ["BIST_DATA_DIR"] = _TMP.name

# borsapy / pandas / fastapi kurulu olmayan ortamlarda bile temel işlevler test edilebilsin
try:
    import borsapy  # noqa: F401
except ImportError:
    bp_stub = types.ModuleType("borsapy")
    bp_idx = types.ModuleType("borsapy.index")
    bp_idx.INDICES = {}
    sys.modules["borsapy"] = bp_stub
    sys.modules["borsapy.index"] = bp_idx
try:
    import pandas  # noqa: F401
except ImportError:
    pd_stub = types.ModuleType("pandas")
    pd_stub.DataFrame = object
    pd_stub.Series = object
    sys.modules["pandas"] = pd_stub
try:
    import fastapi  # noqa: F401
except ImportError:
    fa_stub = types.ModuleType("fastapi")
    fa_stub.FastAPI = object
    fa_stub.HTTPException = Exception
    sys.modules["fastapi"] = fa_stub
try:
    import pydantic  # noqa: F401
except ImportError:
    pyd_stub = types.ModuleType("pydantic")
    pyd_stub.BaseModel = object
    sys.modules["pydantic"] = pyd_stub

import core  # noqa: E402
import ekler  # noqa: E402


class CacheTests(unittest.TestCase):
    def setUp(self) -> None:
        core.clear_cache()

    def test_coalescing_and_inflight_cleanup(self) -> None:
        calls = 0
        barrier = threading.Barrier(6)

        def slow_fn() -> int:
            nonlocal calls
            calls += 1
            time.sleep(0.05)
            return 42

        results: list[int] = []

        def worker() -> None:
            barrier.wait()
            results.append(core.cached("ayni_anahtar", 60, slow_fn))

        threads = [threading.Thread(target=worker) for _ in range(6)]
        for t in threads:
            t.start()
        for t in threads:
            t.join()

        self.assertEqual(calls, 1)
        self.assertEqual(results, [42] * 6)
        self.assertEqual(len(core._inflight), 0)

    def test_inflight_cleaned_on_error(self) -> None:
        def broken() -> None:
            raise RuntimeError("kaynak hatası")

        with self.assertRaises(RuntimeError):
            core.cached("hatali_anahtar", 60, broken)

        self.assertNotIn("hatali_anahtar", core._cache)
        self.assertEqual(len(core._inflight), 0)

    def test_stale_fallback_on_error(self) -> None:
        state = {"ok": True}

        def flaky() -> str:
            if not state["ok"]:
                raise RuntimeError("geçici kesinti")
            return "eski_veri"

        self.assertEqual(core.cached("yedekli", 0.01, flaky), "eski_veri")
        time.sleep(0.02)
        state["ok"] = False
        self.assertEqual(core.cached("yedekli", 0.01, flaky), "eski_veri")
        self.assertEqual(len(core._inflight), 0)

    def test_disk_persist(self) -> None:
        self.assertEqual(core.cached("kalici", 60, lambda: {"a": 1}, persist=True), {"a": 1})
        core.clear_cache()
        # Bellek temizlense bile diskten okur, fn yeniden çağrılmaz
        self.assertEqual(core.cached("kalici", 60, lambda: {"a": 2}, persist=True), {"a": 1})


class HelperTests(unittest.TestCase):
    def test_num(self) -> None:
        self.assertEqual(core.num("12.5"), 12.5)
        self.assertIsNone(core.num(float("nan")))
        self.assertIsNone(core.num(float("inf")))
        self.assertIsNone(core.num("abc"))

    def test_period_end_and_deaccumulate(self) -> None:
        self.assertEqual(ekler._period_end_date("2026/9"), "2026-09-30")
        self.assertEqual(ekler._period_end_date("2024/2"), "2024-02-29")
        self.assertEqual(ekler._period_end_date("2025"), "2025-12-31")
        # Kümülatif 3-6-9-12 aylık gelir tablosunu tekil çeyreklere ayırma
        periods = ["2025/3", "2025/6", "2025/9", "2025/12"]
        cum_sales = [100.0, 250.0, 420.0, 620.0]
        self.assertEqual(ekler._deaccumulate_quarters(periods, cum_sales), [100.0, 150.0, 170.0, 200.0])

    def test_financial_ratios_and_peer_median(self) -> None:
        inc = {
            "periods": ["2025/6", "2025/3"],  # yeniden eskiye (gerçek API gibi)
            "rows": [
                {"item": "Satış Gelirleri", "values": [300.0, 100.0]},
                {"item": "Brüt Kar (Zarar)", "values": [90.0, 30.0]},
                {"item": "Esas Faaliyet Karı (Zararı)", "values": [60.0, 20.0]},
                {"item": "Dönem Net Karı", "values": [45.0, 15.0]},
            ],
        }
        bal = {
            "periods": ["2025/6", "2025/3"],
            "rows": [
                {"item": "Dönen Varlıklar", "values": [400.0, 360.0]},
                {"item": "Kısa Vadeli Yükümlülükler", "values": [200.0, 180.0]},
                {"item": "Ana Ortaklığa Ait Özkaynaklar", "values": [500.0, 450.0]},
            ],
        }
        res = ekler.compute_financial_ratios(inc, bal, quarterly=True)
        by_key = {s["key"]: s["values"] for s in res["series"]}
        # 2025/6 tekil çeyrek satış: 300-100=200, brüt kar: 90-30=60 -> %30 marj
        self.assertEqual(by_key["gross_margin"], [30.0, 30.0])
        self.assertEqual(by_key["net_margin"], [15.0, 15.0])
        self.assertEqual(by_key["current_ratio"], [2.0, 2.0])
        # Negatif F/K medyan hesabına katılmaz
        self.assertEqual(ekler._pos_median([-5.0, 6.0, 8.0, 10.0, 999.0]), 8.0)


if __name__ == "__main__":
    unittest.main()
