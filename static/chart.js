// BIST Terminal - gelişmiş grafik: mum grafik, indikatörler ve çizim araçları
// TradingView Lightweight Charts (Apache 2.0) üzerine kuruludur.
(function () {
  const LWC = window.LightweightCharts;
  // Renkler tema değişkenlerinden okunur (tokens.css). "tema" olayında grafik yeniden boyanır.
  let C = {};
  function readColors() {
    C = {
      up: renk("up"), down: renk("down"), accent: renk("accent"), blue: renk("blue"), orange: renk("orange"), gray: renk("gray"),
      text: renk("text"), text3: renk("text3"), line: renk("line"), line2: renk("line2"), grid: renk("grid"), panel: renk("panel"),
      upVol: renkA("up", 0.35), downVol: renkA("down", 0.35), blueTop: renkA("blue", 0.22), blueBot: renkA("blue", 0),
    };
    return C;
  }

  const INDICATORS = [
    { id: "sma20", label: "SMA 20", tok: "blue" },
    { id: "sma50", label: "SMA 50", tok: "orange" },
    { id: "sma200", label: "SMA 200", tok: "gray" },
    { id: "ema20", label: "EMA 20", tok: "blue", dashed: true },
    { id: "bb", label: "Bollinger", tok: "gray" },
    { id: "vol", label: "Hacim" },
    { id: "rsi", label: "RSI" },
    { id: "macd", label: "MACD" },
  ];
  const PERIODS = { "1d": "1G", "5d": "1H", "1mo": "1A", "3mo": "3A", "6mo": "6A", "1y": "1Y", "5y": "5Y" };
  const PERIOD_NAME = { "1d": "Gün içi · 5 dk", "5d": "1 hafta · 30 dk", "1mo": "Günlük", "3mo": "Günlük", "6mo": "Günlük", "1y": "Günlük", "5y": "Haftalık" };
  // Çip örnek çizgisi: tasarımdaki gibi renk + çizgi tipi
  const SWATCH = { sma20: ["blue", "solid"], sma50: ["orange", "solid"], sma200: ["gray", "solid"], ema20: ["blue", "dashed"], bb: ["gray", "dotted"] };
  const ICON = {
    h: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true"><path d="M3 12h18"/><circle cx="7" cy="12" r="1.6"/><circle cx="17" cy="12" r="1.6"/></svg>',
    t: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true"><path d="M4 19L20 5"/><circle cx="6" cy="17" r="1.6"/><circle cx="18" cy="7" r="1.6"/></svg>',
    undo: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 7L4 12l5 5"/><path d="M4 12h10a6 6 0 0 1 0 12h-2" transform="translate(0 -6)"/></svg>',
    clear: '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13"/></svg>',
  };
  const PERIOD_MONTHS = { "1mo": 1, "3mo": 3, "6mo": 6, "1y": 12 };

  function loadPrefs() {
    const def = { sma20: true, sma50: true, sma200: false, ema20: false, bb: false, vol: true, rsi: false, macd: false, type: "candle", period: "6mo" };
    try { return Object.assign(def, JSON.parse(localStorage.getItem("bist-chart-prefs") || "{}")); } catch { return def; }
  }
  function savePrefs(p) { try { localStorage.setItem("bist-chart-prefs", JSON.stringify(p)); } catch {} }

  // ------------------------------------------------------------ hesaplamalar
  function sma(vals, n) {
    const out = new Array(vals.length).fill(null);
    let sum = 0;
    for (let i = 0; i < vals.length; i++) {
      sum += vals[i];
      if (i >= n) sum -= vals[i - n];
      if (i >= n - 1) out[i] = sum / n;
    }
    return out;
  }
  function ema(vals, n) {
    const out = new Array(vals.length).fill(null);
    if (vals.length < n) return out;
    const k = 2 / (n + 1);
    let prev = vals.slice(0, n).reduce((a, b) => a + b, 0) / n;
    out[n - 1] = prev;
    for (let i = n; i < vals.length; i++) { prev = vals[i] * k + prev * (1 - k); out[i] = prev; }
    return out;
  }
  function bollinger(vals, n = 20, mult = 2) {
    const mid = sma(vals, n), up = [], lo = [];
    for (let i = 0; i < vals.length; i++) {
      if (mid[i] == null) { up.push(null); lo.push(null); continue; }
      let s = 0;
      for (let j = i - n + 1; j <= i; j++) s += (vals[j] - mid[i]) ** 2;
      const sd = Math.sqrt(s / n);
      up.push(mid[i] + mult * sd); lo.push(mid[i] - mult * sd);
    }
    return { mid, up, lo };
  }
  function rsi(vals, n = 14) {
    const out = new Array(vals.length).fill(null);
    if (vals.length <= n) return out;
    let g = 0, l = 0;
    for (let i = 1; i <= n; i++) { const d = vals[i] - vals[i - 1]; if (d > 0) g += d; else l -= d; }
    g /= n; l /= n;
    out[n] = l === 0 ? 100 : 100 - 100 / (1 + g / l);
    for (let i = n + 1; i < vals.length; i++) {
      const d = vals[i] - vals[i - 1];
      g = (g * (n - 1) + Math.max(d, 0)) / n;
      l = (l * (n - 1) + Math.max(-d, 0)) / n;
      out[i] = l === 0 ? 100 : 100 - 100 / (1 + g / l);
    }
    return out;
  }
  function macd(vals, f = 12, s = 26, sig = 9) {
    const ef = ema(vals, f), es = ema(vals, s);
    const line = vals.map((_, i) => (ef[i] != null && es[i] != null ? ef[i] - es[i] : null));
    const start = line.findIndex((v) => v != null);
    const sigArr = new Array(vals.length).fill(null);
    if (start >= 0) {
      const e = ema(line.slice(start), sig);
      e.forEach((v, i) => (sigArr[start + i] = v));
    }
    const hist = line.map((v, i) => (v != null && sigArr[i] != null ? v - sigArr[i] : null));
    return { line, signal: sigArr, hist };
  }
  const toLine = (bars, arr) => bars.map((b, i) => (arr[i] == null ? { time: b.time } : { time: b.time, value: arr[i] }));

  // ------------------------------------------------------------ bileşen
  function mount(root, kind, symbol, title) {
    const prefs = loadPrefs();
    let data = null, chart = null, main = null, mode = null, trendStart = null, clearArmed = false;
    const lineRefs = []; // lejant için {label, series, color}

    root.innerHTML = `
      <div class="ctool">
        <div class="seg" role="group" aria-label="Grafik türü" data-r="type"></div>
        <div class="seg sm" role="group" aria-label="Dönem" data-r="per"></div>
        <span class="csep" aria-hidden="true"></span>
        <div class="cchips" role="group" aria-label="İndikatörler" data-r="ind"></div>
        <span class="fl"></span>
        <div class="ctools" role="group" aria-label="Çizim araçları" data-r="draw"></div>
      </div>
      <div class="cwrap"><div class="clegend" data-r="leg"></div><div class="cbox" data-r="box"></div><div class="chint" data-r="hint" hidden></div></div>`;
    const $r = (n) => root.querySelector(`[data-r="${n}"]`);

    function btn(box, label, on, fn, titleTxt, cls) {
      const b = document.createElement("button");
      b.type = "button";
      b.innerHTML = label;
      b.className = (cls || "") + (on ? " on" : "");
      b.setAttribute("aria-pressed", on ? "true" : "false");
      if (titleTxt) { b.title = titleTxt; b.setAttribute("aria-label", titleTxt); }
      b.onclick = fn;
      box.appendChild(b);
      return b;
    }
    function drawToolbar() {
      const ty = $r("type"); ty.innerHTML = "";
      btn(ty, "Mum", prefs.type === "candle", () => { prefs.type = "candle"; savePrefs(prefs); build(); drawToolbar(); });
      btn(ty, "Çizgi", prefs.type === "line", () => { prefs.type = "line"; savePrefs(prefs); build(); drawToolbar(); });
      const per = $r("per"); per.innerHTML = "";
      for (const [k, l] of Object.entries(PERIODS)) btn(per, l, prefs.period === k, () => { prefs.period = k; savePrefs(prefs); load(); });
      const ind = $r("ind"); ind.innerHTML = "";
      for (const it of INDICATORS) {
        const sw = SWATCH[it.id];
        btn(ind, (sw ? `<span class="sw" aria-hidden="true" style="border-top:2px ${sw[1]} var(--${sw[0]})"></span>` : "") + it.label, prefs[it.id],
          () => { prefs[it.id] = !prefs[it.id]; savePrefs(prefs); build(); drawToolbar(); }, null, "chip");
      }
      const dr = $r("draw"); dr.innerHTML = "";
      btn(dr, ICON.h, mode === "h", () => setMode(mode === "h" ? null : "h"), "Yatay çizgi: bir fiyata tıkla", "tb");
      btn(dr, ICON.t, mode === "t", () => setMode(mode === "t" ? null : "t"), "Trend: iki noktaya sırayla tıkla", "tb");
      btn(dr, ICON.undo, false, () => { const d = drawings(); if (d.length) { d.pop(); persist(); build(); } }, "Son çizimi geri al", "tb");
      const c = btn(dr, ICON.clear + (clearArmed ? "Emin misin?" : ""), false, () => {
        if (!clearArmed) { clearArmed = true; drawToolbar(); setTimeout(() => { clearArmed = false; if (root.isConnected) drawToolbar(); }, 3000); return; }
        clearArmed = false; state.drawings[key()] = []; persist(); build(); drawToolbar();
      }, "Tüm çizimleri temizle", "tb" + (clearArmed ? " warn" : ""));
      c.removeAttribute("aria-pressed");
    }
    function setMode(m) {
      mode = m; trendStart = null;
      $r("box").style.cursor = m ? "crosshair" : "";
      const h = $r("hint");
      h.hidden = !m;
      h.textContent = m === "h" ? "Yatay çizgi: grafikte bir fiyata tıkla · Esc iptal" : m === "t" ? "Trend çizgisi: başlangıç noktasına tıkla · Esc iptal" : "";
      drawToolbar();
    }
    const key = () => `${kind}:${symbol}`;
    function drawings() { state.drawings = state.drawings || {}; return (state.drawings[key()] = state.drawings[key()] || []); }
    function persist() { saveState().catch(() => toast("Çizim kaydedilemedi")); }

    async function load() {
      drawToolbar();
      $r("box").innerHTML = '<div class="empty">Grafik yükleniyor…</div>';
      try {
        data = await api(`/api/ohlc/${kind}/${encodeURIComponent(symbol)}?period=${prefs.period}`);
      } catch (e) { data = { bars: [] }; }
      if (!root.isConnected) return;
      root.dispatchEvent(new CustomEvent("bars", { detail: data }));
      build();
    }

    function build() {
      if (chart) { chart.remove(); chart = null; }
      lineRefs.length = 0;
      const box = $r("box");
      box.innerHTML = "";
      const bars = (data && data.bars) || [];
      if (bars.length < 2) { box.innerHTML = '<div class="empty">Grafik verisi yok</div>'; return; }
      const extraPanes = (prefs.rsi ? 1 : 0) + (prefs.macd ? 1 : 0);
      box.style.height = 470 + extraPanes * 110 + "px";
      readColors();
      chart = LWC.createChart(box, {
        autoSize: true,
        layout: { background: { type: "solid", color: C.panel }, textColor: C.text3, fontFamily: renk("font-num") || "monospace", fontSize: 11, panes: { separatorColor: C.line } },
        grid: { vertLines: { color: C.grid }, horzLines: { color: C.grid } },
        rightPriceScale: { borderColor: C.line },
        timeScale: { borderColor: C.line, timeVisible: data.intraday, secondsVisible: false },
        crosshair: { mode: 0 },
        localization: { locale: "tr-TR", priceFormatter: (p) => fmt(p, 2) },
      });
      const closes = bars.map((b) => b.close);

      main = prefs.type === "candle"
        ? chart.addSeries(LWC.CandlestickSeries, { upColor: C.up, downColor: C.down, wickUpColor: C.up, wickDownColor: C.down, borderUpColor: C.up, borderDownColor: C.down, borderVisible: true })
        : chart.addSeries(LWC.AreaSeries, { lineColor: C.blue, topColor: C.blueTop, bottomColor: C.blueBot, lineWidth: 2 });
      main.setData(prefs.type === "candle" ? bars.map(({ time, open, high, low, close }) => ({ time, open, high, low, close })) : bars.map((b) => ({ time: b.time, value: b.close })));

      const addLine = (label, arr, color, pane = 0, extra = {}) => {
        const s = chart.addSeries(LWC.LineSeries, { color, lineWidth: 1.5, priceLineVisible: false, lastValueVisible: false, crosshairMarkerVisible: false, ...extra }, pane);
        s.setData(toLine(bars, arr));
        lineRefs.push({ label, series: s, color, arr, dash: extra.lineStyle === 2 ? "dashed" : extra.lineStyle === 1 ? "dotted" : "solid" });
        return s;
      };
      if (prefs.sma20) addLine("SMA 20", sma(closes, 20), C.blue);
      if (prefs.sma50) addLine("SMA 50", sma(closes, 50), C.orange);
      if (prefs.sma200) addLine("SMA 200", sma(closes, 200), C.gray);
      if (prefs.ema20) addLine("EMA 20", ema(closes, 20), C.blue, 0, { lineStyle: 2 });
      if (prefs.bb) {
        const b = bollinger(closes);
        addLine("BB üst", b.up, C.gray, 0, { lineWidth: 1 });
        addLine("BB orta", b.mid, C.gray, 0, { lineWidth: 1, lineStyle: 2 });
        addLine("BB alt", b.lo, C.gray, 0, { lineWidth: 1 });
      }
      if (prefs.vol && bars.some((b) => b.volume)) {
        const v = chart.addSeries(LWC.HistogramSeries, { priceScaleId: "vol", priceFormat: { type: "volume" }, lastValueVisible: false, priceLineVisible: false });
        v.priceScale().applyOptions({ scaleMargins: { top: 0.82, bottom: 0 } });
        v.setData(bars.map((b) => ({ time: b.time, value: b.volume || 0, color: b.close >= b.open ? C.upVol : C.downVol })));
      }
      let pane = 1;
      if (prefs.rsi) {
        const s = addLine("RSI 14", rsi(closes), C.blue, pane, { lastValueVisible: true });
        s.createPriceLine({ price: 70, color: C.line2, lineWidth: 1, lineStyle: 2, axisLabelVisible: false });
        s.createPriceLine({ price: 30, color: C.line2, lineWidth: 1, lineStyle: 2, axisLabelVisible: false });
        pane++;
      }
      if (prefs.macd) {
        const m = macd(closes);
        const h = chart.addSeries(LWC.HistogramSeries, { priceLineVisible: false, lastValueVisible: false }, pane);
        h.setData(bars.map((b, i) => (m.hist[i] == null ? { time: b.time } : { time: b.time, value: m.hist[i], color: m.hist[i] >= 0 ? C.up : C.down })));
        addLine("MACD", m.line, C.blue, pane);
        addLine("Sinyal", m.signal, C.orange, pane);
        pane++;
      }
      const panes = chart.panes();
      if (panes.length > 1) { panes[0].setStretchFactor(3); for (let i = 1; i < panes.length; i++) panes[i].setStretchFactor(1); }

      renderDrawings();
      setRange(bars);
      legend(null);
      chart.subscribeCrosshairMove(legend);
      chart.subscribeClick(onClick);
    }

    function setRange(bars) {
      const months = PERIOD_MONTHS[prefs.period];
      if (!months || data.intraday) { chart.timeScale().fitContent(); return; }
      const last = bars[bars.length - 1].time;
      const d = new Date(last + "T00:00:00Z");
      d.setUTCMonth(d.getUTCMonth() - months);
      const from = d.toISOString().slice(0, 10);
      try { chart.timeScale().setVisibleRange({ from, to: last }); } catch { chart.timeScale().fitContent(); }
    }

    function legend(param) {
      const bars = data.bars;
      let bar = bars[bars.length - 1], idx = bars.length - 1;
      if (param && param.time !== undefined) {
        const i = bars.findIndex((b) => b.time === param.time);
        if (i >= 0) { bar = bars[i]; idx = i; }
      }
      const prev = idx > 0 ? bars[idx - 1].close : null;
      const ch = prev ? (bar.close / prev - 1) * 100 : null;
      const when = typeof bar.time === "number"
        ? new Date(bar.time * 1000).toLocaleString("tr-TR", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", timeZone: "UTC" })
        : new Date(bar.time + "T00:00:00Z").toLocaleDateString("tr-TR", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
      let html = `<div class="lr"><b>${esc(title || symbol)} · ${PERIOD_NAME[prefs.period] || ""}</b><span>${esc(when)}</span>
        <span>A <i>${fmt(bar.open)}</i></span><span>Y <i>${fmt(bar.high)}</i></span><span>D <i>${fmt(bar.low)}</i></span><span>K <i>${fmt(bar.close)}</i></span>
        <span class="m ${cls(ch)}">${pct(ch)}</span>${bar.volume ? `<span>Hcm <i>${big(bar.volume)}</i></span>` : ""}</div>`;
      const vals = lineRefs.map((r) => {
        const d = param && param.seriesData ? param.seriesData.get(r.series) : null;
        const v = d && d.value != null ? d.value : r.arr[idx];
        return v == null ? "" : `<span><span class="sw" aria-hidden="true" style="border-top:2px ${r.dash || "solid"} ${r.color}"></span>${esc(r.label)} <i>${fmt(v)}</i></span>`;
      }).filter(Boolean);
      if (vals.length) html += `<div class="lr">${vals.join("")}</div>`;
      $r("leg").innerHTML = html;
    }

    function renderDrawings() {
      for (const d of drawings()) {
        if (d.type === "h") {
          main.createPriceLine({ price: d.price, color: C.accent, lineWidth: 1, lineStyle: 2, axisLabelVisible: true, title: "" });
        } else if (d.type === "t" && d.intraday === data.intraday) {
          const s = chart.addSeries(LWC.LineSeries, { color: C.accent, lineWidth: 2, priceLineVisible: false, lastValueVisible: false, crosshairMarkerVisible: false });
          const pts = [{ time: d.t1, value: d.p1 }, { time: d.t2, value: d.p2 }].sort((a, b) => (a.time > b.time ? 1 : -1));
          if (pts[0].time !== pts[1].time) s.setData(pts);
        }
      }
    }

    function onClick(param) {
      if (!mode || !param.point) return;
      const price = main.coordinateToPrice(param.point.y);
      if (price == null) return;
      if (mode === "h") {
        drawings().push({ type: "h", price: +price.toFixed(4) });
        persist(); setMode(null); build();
      } else if (mode === "t") {
        if (param.time === undefined) { toast("Veri olan bir noktaya tıkla"); return; }
        if (!trendStart) {
          trendStart = { time: param.time, price };
          $r("hint").textContent = "Trend çizgisi: bitiş noktasına tıkla · Esc iptal";
        } else {
          if (trendStart.time === param.time) { toast("Farklı bir güne tıkla"); return; }
          drawings().push({ type: "t", t1: trendStart.time, p1: +trendStart.price.toFixed(4), t2: param.time, p2: +price.toFixed(4), intraday: data.intraday });
          persist(); setMode(null); build();
        }
      }
    }

    const onKey = (e) => { if (e.key === "Escape" && mode) { e.stopPropagation(); setMode(null); } };
    document.addEventListener("keydown", onKey, true);
    // Tema değişince aynı görünür aralıkla yeniden boya
    const onTema = () => {
      if (!chart || !data) return;
      const r = chart.timeScale().getVisibleLogicalRange();
      build();
      if (r && chart) try { chart.timeScale().setVisibleLogicalRange(r); } catch {}
    };
    window.addEventListener("tema", onTema);
    const obs = new MutationObserver(() => { if (!root.isConnected) { document.removeEventListener("keydown", onKey, true); window.removeEventListener("tema", onTema); obs.disconnect(); if (chart) chart.remove(); } });
    obs.observe(document.body, { childList: true, subtree: true });

    load();
  }

  window.ProChart = { mount };
})();
