"""Alım-satım geçmişi testleri; internet gerektirmez."""

import json
import math
import unittest
from unittest import mock

from fastapi.testclient import TestClient

import test_temel  # noqa: F401  (geçici veri klasörünü ve yolu ayarlar; önce içe aktarılmalı)
import core
import islemler
import semboller
import server

N = iter(range(10**6))


def tr(type_, symbol, date, qty, price=0.0, fee=0.0, kind="stock"):
    return {"id": f"t{next(N)}", "type": type_, "kind": kind, "symbol": symbol, "date": date, "qty": qty, "price": price, "fee": fee}


class PositionTests(unittest.TestCase):
    def pos(self, trades):
        return {p["symbol"]: (p["qty"], p["cost"]) for p in islemler.compute(trades)["positions"]}

    def test_average_cost_fees_and_realized_gain(self) -> None:
        ts = [tr("al", "A", "2026-01-05", 100, 10, 5), tr("al", "A", "2026-02-05", 100, 20, 5), tr("sat", "A", "2026-03-05", 50, 30, 2)]
        out = islemler.compute(ts)
        s = out["sales"][0]
        self.assertAlmostEqual(s["avg"], 3010 / 200)
        self.assertAlmostEqual(s["gain"], 50 * 30 - 2 - 50 * 15.05)
        self.assertAlmostEqual(s["pct"], s["gain"] / 752.5 * 100)
        self.assertEqual(self.pos(ts), {"A": (150, 2257.5)})

    def test_bonus_lowers_average_but_not_total_cost(self) -> None:
        ts = [tr("al", "A", "2026-01-05", 100, 10), tr("bedelsiz", "A", "2026-02-05", 100)]
        self.assertEqual(self.pos(ts), {"A": (200, 1000)})
        self.assertAlmostEqual(islemler.compute([*ts, tr("sat", "A", "2026-03-01", 200, 6)])["sales"][0]["gain"], 200)

    def test_selling_everything_and_buying_again_resets_cost(self) -> None:
        ts = [tr("al", "A", "2026-01-05", 0.1, 10), tr("al", "A", "2026-01-06", 0.2, 10), tr("sat", "A", "2026-01-07", 0.3, 12),
              tr("al", "A", "2026-02-01", 5, 50)]
        self.assertEqual(self.pos(ts), {"A": (5, 250)})
        self.assertEqual(self.pos(ts[:3]), {})  # 0,1 + 0,2 - 0,3 kalıntı bırakmaz

    def test_order_is_by_date_not_entry(self) -> None:
        ts = [tr("sat", "A", "2026-03-01", 10, 20), tr("al", "A", "2026-01-01", 10, 10)]
        self.assertEqual(self.pos(ts), {})
        self.assertEqual(islemler.compute(ts)["sales"][0]["gain"], 100)

    def test_cannot_sell_more_than_held_at_that_date(self) -> None:
        for ts in ([tr("sat", "A", "2026-01-01", 1, 10)],
                   [tr("al", "A", "2026-02-01", 10, 10), tr("sat", "A", "2026-01-01", 5, 10)],  # alıştan önce satış
                   [tr("al", "A", "2026-01-01", 10, 10), tr("sat", "A", "2026-01-02", 10.1, 10)],
                   [tr("al", "A", "2026-01-01", 10, 10, kind="fund"), tr("sat", "A", "2026-01-02", 5, 10)],  # fon ve hisse ayrı
                   [tr("bedelsiz", "A", "2026-01-01", 10)]):
            with self.assertRaises(islemler.TradeError):
                islemler.compute(ts)

    def test_old_portfolio_becomes_undated_opening_without_changing(self) -> None:
        pf = [{"symbol": "TUPRS", "qty": 3, "cost": 1000.1, "type": "stock"}, {"symbol": "AFA", "qty": 7.5, "cost": 9.3, "type": "fund"},
              {"symbol": "HEDIYE", "qty": 4, "cost": 0, "type": "stock"}]
        ts = islemler.openings(pf)
        self.assertEqual([t["date"] for t in ts], [None] * 3)
        self.assertEqual(islemler.compute(ts)["positions"], pf)
        self.assertEqual(ts, islemler.openings(pf))  # kimlikler her okumada aynı
        sold = [*ts, tr("sat", "TUPRS", "2020-01-01", 3, 500)]  # tarihsiz açılış her tarihten öncedir
        self.assertAlmostEqual(islemler.compute(sold)["sales"][0]["gain"], 1500 - 1000.1)


class PerformanceTests(unittest.TestCase):
    A, B = ("stock", "A"), ("stock", "B")

    def perf(self, trades, prices, bench=None, today="2026-12-31"):
        return islemler.performance(trades, prices, bench or {}, today)

    def test_price_return_and_benchmark_over_same_days(self) -> None:
        px = {"2026-01-01": 10, "2026-01-02": 11, "2026-01-05": 12}
        r = self.perf([tr("al", "A", "2026-01-01", 100, 10)], {self.A: px}, {"2026-01-01": 1000, "2026-01-02": 1010, "2026-01-05": 1050})
        self.assertAlmostEqual(r["portfolio"][-1], 20)
        self.assertAlmostEqual(r["xu100"][-1], 5)
        self.assertAlmostEqual(r["gain"], 200)

    def test_adding_money_does_not_change_return(self) -> None:
        px = {"2026-01-01": 10, "2026-01-02": 20, "2026-01-05": 20, "2026-01-06": 10}
        small = self.perf([tr("al", "A", "2026-01-01", 1, 10)], {self.A: px})
        big = self.perf([tr("al", "A", "2026-01-01", 1, 10), tr("al", "A", "2026-01-05", 1000, 20)], {self.A: px})
        self.assertAlmostEqual(small["portfolio"][-1], 0)
        self.assertAlmostEqual(big["portfolio"][-1], 0)
        self.assertAlmostEqual(big["gain"], -10000)  # para kazancı ise gerçekten farklıdır

    def test_adding_money_on_a_moving_day_does_not_dilute_return(self) -> None:
        # Gerçek fiyatlarla yapılan bağımsız hesap bu hatayı yakaladı (%24,70 yerine %26,12 çıkıyordu)
        px = {"2026-01-01": 10, "2026-01-02": 20, "2026-01-05": 30}
        pb = {"2026-01-01": 5, "2026-01-02": 5, "2026-01-05": 5}
        ts = [tr("al", "A", "2026-01-01", 100, 10), tr("al", "B", "2026-01-02", 400, 5)]
        r = self.perf(ts, {self.A: px, self.B: pb})
        self.assertAlmostEqual(r["portfolio"][1], 100)
        self.assertAlmostEqual(r["portfolio"][2], (2 * (3000 + 2000) / (2000 + 2000) - 1) * 100)
        # Yeni alınanın aynı gün kapanışa kadarki kazancı toplam paraya oranla eklenir: 20 -> 2000 + 2000 (kapanışta 2500)
        pb2 = {**pb, "2026-01-02": 6.25}
        self.assertAlmostEqual(self.perf(ts, {self.A: px, self.B: pb2})["portfolio"][1], (2 * 4500 / 4000 - 1) * 100)

    def test_matches_period_by_period_calculation(self) -> None:
        # Rastgele fiyat ve kapanıştan işlemlerle: sonuç, işlem günleri arasındaki getirilerin çarpımına eşit olmalı
        import random
        for seed in range(30):
            rnd = random.Random(seed)
            days = [f"2026-{m:02d}-{d:02d}" for m in range(1, 5) for d in range(1, 29)]
            px = {}
            for k in (self.A, self.B):
                p, px[k] = 10.0, {}
                for d in days:
                    p *= 1 + rnd.uniform(-0.06, 0.065)
                    px[k][d] = p
            ts, hold = [tr("al", "A", days[0], 50, px[self.A][days[0]])], {self.A: 50.0, self.B: 0.0}
            idx, at = 1.0, days[0]
            for d in sorted(rnd.sample(days[1:-1], 12)):
                worth = lambda day: sum(q * px[k][day] for k, q in hold.items())  # noqa: E731
                if worth(at) > 1e-9:
                    idx *= worth(d) / worth(at)
                k = rnd.choice([self.A, self.B])
                if hold[k] > 1 and rnd.random() < 0.5:
                    q = hold[k] * rnd.choice([0.3, 1])
                    ts.append(tr("sat", k[1], d, q, px[k][d]))
                    hold[k] -= q
                else:
                    q = rnd.uniform(1, 500)
                    ts.append(tr("al", k[1], d, q, px[k][d]))
                    hold[k] += q
                at = d
            if worth(at) > 1e-9:
                idx *= worth(days[-1]) / worth(at)
            r = self.perf(ts, px)
            self.assertAlmostEqual(r["portfolio"][-1], (idx - 1) * 100, places=6, msg=f"seed {seed}")

    def test_partial_sale_does_not_change_return_and_fees_do(self) -> None:
        px = {"2026-01-01": 10, "2026-01-02": 12, "2026-01-05": 15}
        base = [tr("al", "A", "2026-01-01", 100, 10)]
        self.assertAlmostEqual(self.perf([*base, tr("sat", "A", "2026-01-02", 60, 12)], {self.A: px})["portfolio"][-1], 50)
        fee = self.perf([tr("al", "A", "2026-01-01", 100, 10, 100)], {self.A: px})
        self.assertAlmostEqual(fee["portfolio"][-1], (1500 / 1100 - 1) * 100)

    def test_same_day_trade_and_days_in_cash(self) -> None:
        px = {"2026-01-01": 10, "2026-01-02": 11, "2026-01-05": 20, "2026-01-06": 20, "2026-01-07": 22}
        ts = [tr("al", "A", "2026-01-01", 10, 10), tr("sat", "A", "2026-01-02", 10, 11), tr("al", "A", "2026-01-06", 10, 20)]
        bench = {"2026-01-01": 100, "2026-01-02": 110, "2026-01-05": 500, "2026-01-06": 500, "2026-01-07": 550}
        r = self.perf(ts, {self.A: px}, bench)
        self.assertAlmostEqual(r["portfolio"][2], r["portfolio"][1])  # nakitteyken sabit
        self.assertAlmostEqual(r["portfolio"][-1], 21)
        self.assertAlmostEqual(r["xu100"][-1], 21)  # endeksin nakitteki 5 katlık artışı sayılmaz
        day = self.perf([tr("al", "A", "2026-01-01", 10, 10), tr("sat", "A", "2026-01-01", 10, 11)], {self.A: px})
        self.assertAlmostEqual(day["portfolio"][-1], 10)
        self.assertEqual(day["value"], 0)

    def test_bonus_issue_with_adjusted_prices(self) -> None:
        # 20 TL'den alınan hisse %100 bedelsiz verdi. Kaynak eski fiyatı 10 olarak düzeltilmiş gönderir.
        px = {"2026-01-01": 10, "2026-01-02": 10, "2026-01-05": 10, "2026-01-06": 11}
        ts = [tr("al", "A", "2026-01-01", 100, 20), tr("bedelsiz", "A", "2026-01-05", 100), tr("al", "A", "2026-01-06", 10, 11)]
        r = self.perf(ts, {self.A: px})
        self.assertEqual(r["excluded"], [])
        self.assertTrue(all(abs(v) < 1e-9 for v in r["portfolio"][:3]))
        self.assertAlmostEqual(r["portfolio"][-1], 10)  # o gün 11'den eklenen para, eldeki payların %10'unu sulandırmaz
        self.assertAlmostEqual(r["value"], 210 * 11)
        # Bedelsiz kaydı unutulursa yanlış getiri yerine neden gösterilir
        miss = self.perf([ts[0]], {self.A: px})
        self.assertIn("çok farklı", miss["excluded"][0]["reason"])
        self.assertEqual(miss["days"], [])

    def test_unknown_parts_are_excluded_not_guessed(self) -> None:
        px = {"2026-01-01": 10, "2026-01-02": 11}
        ts = [tr("al", "A", "2026-01-01", 1, 10), tr("acilis", "B", None, 1000, 1), tr("al", "B", "2026-01-01", 1, 10),
              tr("al", "C", "2026-01-01", 1, 10), tr("al", "D", "2025-01-01", 1, 10)]
        r = self.perf(ts, {self.A: px, self.B: px, ("stock", "D"): px})
        self.assertAlmostEqual(r["portfolio"][-1], 10)
        self.assertEqual({x["symbol"] for x in r["excluded"]}, {"B", "C", "D"})
        self.assertEqual(r["start"], "2026-01-01")
        self.assertEqual(self.perf([], {})["days"], [])

    def test_weekend_trade_and_missing_benchmark(self) -> None:
        px = {"2026-01-05": 10, "2026-01-06": 12}
        r = self.perf([tr("al", "A", "2026-01-03", 1, 10)], {self.A: px})
        self.assertAlmostEqual(r["portfolio"][-1], 20)
        self.assertTrue(all(v is None for v in r["xu100"]))
        self.assertTrue(all(math.isfinite(v) for v in r["portfolio"]))


class TradeApiTests(unittest.TestCase):
    OLD = {"watchlist": ["THYAO"], "portfolio": [{"symbol": "TUPRS", "qty": 100.0, "cost": 25000.0, "type": "stock"}], "notes": {"THYAO": "not"}}

    def setUp(self) -> None:
        self.c = TestClient(server.app)
        server.write_json(server.STATE_FILE, self.OLD)
        server.write_json(server.ALERT_FILE, {"alerts": [], "events": []})
        for f in server.BACKUP_DIR.glob("*.json"):
            f.unlink()
        p = mock.patch.object(semboller, "check", lambda s, k, f: "missing" if s == "YOKBO" else "ok")
        p.start()
        self.addCleanup(p.stop)
        self.addCleanup(server.write_json, server.STATE_FILE, self.OLD)

    def disk(self):
        return json.loads(server.STATE_FILE.read_text("utf-8"))

    def add(self, **kw):
        return self.c.post("/api/trades", json={"type": "al", "symbol": "THYAO", "date": "2026-01-05", "qty": 10, "price": 300, **kw})

    def test_reading_does_not_migrate_and_first_change_makes_a_copy(self) -> None:
        st = self.c.get("/api/state").json()
        self.assertEqual((st["portfolio"], st["transactions"][0]["date"]), (self.OLD["portfolio"], None))
        self.assertEqual(self.disk(), self.OLD)
        self.assertEqual(self.add(symbol="thyao", fee=5).status_code, 200)
        d = self.disk()
        self.assertEqual([(p["symbol"], p["qty"], p["cost"]) for p in d["portfolio"]], [("TUPRS", 100, 25000), ("THYAO", 10, 3005)])
        self.assertEqual(d["notes"], {"THYAO": "not"})
        copies = list(server.BACKUP_DIR.glob("onceki-*.json"))
        self.assertEqual(len(copies), 1)
        self.assertEqual(json.loads(copies[0].read_text("utf-8"))["state"]["portfolio"], self.OLD["portfolio"])

    def test_stale_window_cannot_overwrite_trades(self) -> None:
        stale = self.c.get("/api/state").json()
        self.add()
        before = self.disk()
        r = self.c.put("/api/state", json={**stale, "portfolio": [], "transactions": [], "notes": {"A": "yeni"}})
        self.assertEqual(r.status_code, 200)
        after = self.disk()
        self.assertEqual((after["portfolio"], after["transactions"]), (before["portfolio"], before["transactions"]))
        self.assertEqual(after["notes"], {"A": "yeni"})

    def test_settings_save_before_first_trade_keeps_old_positions(self) -> None:
        st = self.c.get("/api/state").json()
        self.assertEqual(self.c.put("/api/state", json=st).status_code, 200)
        d = self.disk()
        self.assertEqual(d["portfolio"], self.OLD["portfolio"])
        self.assertIsNone(d.get("transactions"))

    def test_invalid_trades_change_nothing(self) -> None:
        self.add()
        before = self.disk()
        for kw, code in (({"type": "sat", "qty": 11}, 400), ({"date": "2999-01-01"}, 400), ({"date": None}, 422), ({"date": "2026-02-31"}, 422),
                         ({"price": 0}, 422), ({"qty": 0}, 422), ({"fee": -1}, 422), ({"type": "bedelsiz"}, 422), ({"type": "x"}, 422),
                         ({"type": "bedelsiz", "price": 0, "kind": "fund"}, 422), ({"symbol": "YOKBO"}, 404)):
            self.assertEqual(self.add(**kw).status_code, code, kw)
        self.assertEqual(self.disk(), before)

    def test_edit_and_delete_cannot_break_later_sales(self) -> None:
        buy = self.add().json()["transactions"][-1]
        sale = self.add(type="sat", date="2026-02-01", qty=4, price=350).json()
        self.assertEqual(sale["sales"][0]["gain"], 200)
        before = self.disk()
        self.assertEqual(self.c.delete(f"/api/trades/{buy['id']}").status_code, 400)
        small = {**{k: v for k, v in buy.items() if k != "id"}, "qty": 3}
        self.assertEqual(self.c.put(f"/api/trades/{buy['id']}", json=small).status_code, 400)
        self.assertEqual(self.disk(), before)
        self.assertEqual(self.c.put(f"/api/trades/{buy['id']}", json={**small, "qty": 20}).json()["portfolio"][1]["qty"], 16)
        self.assertEqual(self.c.delete("/api/trades/yok").status_code, 404)
        self.assertEqual(self.c.put("/api/trades/yok", json=small).status_code, 404)

    def test_opening_date_can_be_added_later(self) -> None:
        t = self.c.get("/api/state").json()["transactions"][0]
        body = {**{k: v for k, v in t.items() if k != "id"}, "date": "2026-01-02"}
        r = self.c.put(f"/api/trades/{t['id']}", json=body)
        self.assertEqual((r.status_code, r.json()["transactions"][0]["date"]), (200, "2026-01-02"))
        self.assertEqual(self.disk()["portfolio"], self.OLD["portfolio"])

    def test_delete_position_is_not_a_sale(self) -> None:
        self.add()
        r = self.c.delete("/api/positions/stock/TUPRS").json()
        self.assertEqual(([p["symbol"] for p in r["portfolio"]], r["sales"]), (["THYAO"], []))
        self.assertEqual(self.c.delete("/api/positions/fund/THYAO").status_code, 404)

    def test_csv_import(self) -> None:
        rows = [{"symbol": "TUPRS", "qty": 50, "cost": 5000}, {"symbol": "AFA", "qty": 10, "cost": 12, "type": "fund"}]
        r = self.c.post("/api/portfolio/import", json={"mode": "ekle", "rows": rows}).json()
        self.assertEqual([(p["symbol"], p["qty"], p["cost"]) for p in r["portfolio"]], [("TUPRS", 150, 30000), ("AFA", 10, 12)])
        ids = [t["id"] for t in r["transactions"]]
        self.assertEqual(len(ids), len(set(ids)))
        r = self.c.post("/api/portfolio/import", json={"mode": "degistir", "rows": rows}).json()
        self.assertEqual([(p["symbol"], p["qty"]) for p in r["portfolio"]], [("TUPRS", 50), ("AFA", 10)])

    def test_backup_roundtrip_and_old_or_broken_backups(self) -> None:
        self.add()
        self.add(type="sat", date="2026-02-01", qty=4, price=350)
        full, backup = self.disk(), self.c.get("/api/backup").json()
        server.write_json(server.STATE_FILE, {"watchlist": [], "portfolio": []})
        self.assertEqual(self.c.post("/api/backup/restore", json=backup).status_code, 200)
        self.assertEqual((self.disk()["portfolio"], self.disk()["transactions"]), (full["portfolio"], full["transactions"]))
        bad = json.loads(json.dumps(backup))
        bad["state"]["transactions"] = [t for t in bad["state"]["transactions"] if t["type"] != "al"]  # karşılıksız satış
        dup = json.loads(json.dumps(backup))
        dup["state"]["transactions"].append(dup["state"]["transactions"][0])
        for b in (bad, dup):
            self.assertEqual(self.c.post("/api/backup/restore", json=b).status_code, 400)
        self.assertEqual(self.disk()["transactions"], full["transactions"])
        self.assertEqual(self.c.post("/api/backup/restore", json=self.OLD).status_code, 200)  # işlem geçmişi olmayan eski yedek
        st = self.c.get("/api/state").json()
        self.assertEqual((st["portfolio"], [t["type"] for t in st["transactions"]]), (self.OLD["portfolio"], ["acilis"]))

    def test_unreadable_file_is_never_overwritten_but_can_be_recovered(self) -> None:
        backup = self.c.get("/api/backup").json()
        server.STATE_FILE.write_text("{bozuk", encoding="utf-8")
        self.assertEqual(self.c.get("/api/state").status_code, 500)
        self.assertEqual(self.c.put("/api/state", json={"watchlist": []}).status_code, 500)
        self.assertEqual(self.add().status_code, 500)
        self.assertEqual(server.STATE_FILE.read_text("utf-8"), "{bozuk")
        self.assertEqual(self.c.post("/api/backup/restore", json=backup).status_code, 200)
        self.assertEqual(self.disk()["portfolio"], self.OLD["portfolio"])
        self.assertEqual([f.read_text("utf-8") for f in server.BACKUP_DIR.glob("okunamayan-*.json")], ["{bozuk"])

    def test_real_performance_endpoint_reports_undated(self) -> None:
        self.add()
        px = {"2026-01-05": 300.0, "2026-01-06": 330.0}
        with mock.patch.object(server, "_daily_prices", lambda kind, sym, first: px):
            r = self.c.get("/api/portfolio/real").json()
        self.assertAlmostEqual(r["portfolio"][-1], 10)
        self.assertEqual([(x["symbol"], x["reason"]) for x in r["excluded"]], [("TUPRS", "alış tarihi bilinmiyor")])
        with mock.patch.object(server, "_daily_prices", side_effect=core.NoData("yok")):
            r = self.c.get("/api/portfolio/real").json()
        self.assertEqual((r["days"], len(r["excluded"])), ([], 2))



if __name__ == "__main__":
    unittest.main()
