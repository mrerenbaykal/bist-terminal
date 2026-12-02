// EB Terminal - içe aktarma yardımcıları (ekrandan bağımsız; tests/test_veri.js ile sınanır)

// Türkçe/İngilizce sayı okur. Tamamı sayı değilse ya da anlamı belirsizse null döner; asla tahmin etmez.
//   "1.285,50" -> 1285.5   "285,50" -> 285.5   "285.50" -> 285.5   "1,285.50" -> 1285.5
//   "1.000": adet ise 1000; fiyat ise belirsiz (1000 mi, 1,000 mi?) -> null
function parseTrNum(text, { qty = false, dotDecimal = false } = {}) {
  const s = String(text ?? "").trim().replace(/[\s ]|₺|TL$/g, "");
  if (!/^\d[\d.,]*$/.test(s)) return null;
  const dot = s.includes("."), comma = s.includes(",");
  let n = null;
  if (dot && comma) {
    if (s.lastIndexOf(",") > s.lastIndexOf(".")) n = /^\d{1,3}(\.\d{3})+,\d+$/.test(s) ? s.replace(/\./g, "").replace(",", ".") : null;
    else n = /^\d{1,3}(,\d{3})+\.\d+$/.test(s) ? s.replace(/,/g, "") : null;
  } else if (comma) {
    if (dotDecimal && /^\d{1,3}(,\d{3})+$/.test(s)) n = s.replace(/,/g, "");
    else n = /^\d+,\d+$/.test(s) ? s.replace(",", ".") : /^\d{1,3}(,\d{3}){2,}$/.test(s) ? s.replace(/,/g, "") : null;
  } else if (dot) {
    if (dotDecimal) n = /^\d+\.\d+$/.test(s) ? s : null;
    else if (/^[1-9]\d{0,2}(\.\d{3})+$/.test(s)) n = qty || s.split(".").length > 2 ? s.replace(/\./g, "") : null;
    else n = /^\d+\.\d+$/.test(s) ? s : null;
  } else n = s;
  const v = n == null ? NaN : Number(n);
  return Number.isFinite(v) ? v : null;
}

// "5.11.2026", "05/11/2026" ya da "2026-11-05" -> "2026-11-05". Takvimde olmayan ya da belirsiz tarih null döner.
function parseTrDate(text) {
  const s = String(text ?? "").trim(), tr = /^(\d{1,2})[./](\d{1,2})[./](\d{4})$/.exec(s), iso = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
  if (!tr && !iso) return null;
  const [y, m, d] = (iso ? iso.slice(1) : [tr[3], tr[2], tr[1]]).map(Number), dt = new Date(Date.UTC(y, m - 1, d));
  if (y < 1900 || dt.getUTCFullYear() !== y || dt.getUTCMonth() !== m - 1 || dt.getUTCDate() !== d) return null;
  return `${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
}

// Tek CSV satırı: tırnak içindeki ayraçlar ve çift tırnaklar korunur
function splitCsvLine(line, sep) {
  const out = [];
  let cur = "", quoted = false;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (quoted) {
      if (c === '"' && line[i + 1] === '"') { cur += '"'; i++; } else if (c === '"') quoted = false; else cur += c;
    } else if (c === '"') quoted = true;
    else if (c === sep) { out.push(cur.trim()); cur = ""; } else cur += c;
  }
  out.push(cur.trim());
  return out;
}

const CSV_TYPES = { stock: "stock", hisse: "stock", fund: "fund", fon: "fund" };

// Portföy CSV'si -> { rows: [{symbol, qty, cost, type}], errors: ["3. satır: ..."] }. Hiçbir şeyi kaydetmez.
// Sütunlar: Sembol;Adet;BirimMaliyet[;Tür]  ya da uygulamanın dışa aktardığı Sembol;Tur;Miktar;BirimMaliyet;...
function parsePortfolioCsv(text) {
  const lines = String(text).replace(/^﻿/, "").split(/\r?\n/), rows = [], errors = [];
  let first = true;
  lines.forEach((raw, i) => {
    const line = raw.trim();
    if (!line) return;
    const sep = line.includes(";") ? ";" : line.includes("\t") ? "\t" : ",";
    const c = splitCsvLine(line, sep);
    const isFirst = first;
    first = false;
    // Başlık yalnızca ilk satırda ve birebir eşleşirse atlanır (FONET gibi hisseler başlık sanılmaz)
    if (isFirst && /^(sembol|symbol|kod|hisse|fon|fon kodu)$/i.test(c[0]) && c.slice(1).every((x) => !/^\d/.test(x))) return;
    const typed = Object.hasOwn(CSV_TYPES, (c[1] || "").toLowerCase());
    const [qT, pT, tT] = typed ? [c[2], c[3], c[1]] : [c[1], c[2], c[3]];
    const bad = (why) => errors.push(`${i + 1}. satır: ${why}`);
    const symbol = String(c[0] || "").toLocaleUpperCase("tr-TR").replace(/İ/g, "I").replace(/\.IS$/, "");
    if (!/^[A-Z0-9]{2,10}$/.test(symbol)) return bad(`geçersiz sembol "${c[0] || ""}"`);
    const type = tT ? (Object.hasOwn(CSV_TYPES, tT.toLowerCase()) ? CSV_TYPES[tT.toLowerCase()] : null) : "stock";
    if (!type) return bad(`${symbol} için tür "${tT}" anlaşılmadı (stock ya da fund yaz)`);
    const dotDecimal = sep === ","; // virgülle ayrılmış dosyada ondalık ayracı noktadır
    const qty = parseTrNum(qT, { qty: true, dotDecimal }), price = parseTrNum(pT, { dotDecimal });
    if (!(qty > 0)) return bad(`${symbol} için adet "${qT ?? ""}" okunamadı`);
    if (!(price > 0)) return bad(`${symbol} için birim maliyet "${pT ?? ""}" okunamadı ya da belirsiz (ör. 1234,00 ya da 1,234 yaz)`);
    rows.push({ symbol, qty, cost: qty * price, type });
  });
  return { rows: mergePositions([], rows), errors };
}

// Aynı varlıkları toplar; girdileri değiştirmez
function mergePositions(base, add) {
  const out = base.map((p) => ({ ...p }));
  add.forEach((r) => {
    const ex = out.find((p) => p.symbol === r.symbol && (p.type || "stock") === r.type);
    if (ex) { ex.qty += r.qty; ex.cost += r.cost; } else out.push({ ...r });
  });
  return out;
}

// İzleme listesi adı: Türkçe büyük/küçük harf farkı gözetmeden var olan listeyi bulur
const RESERVED_NAMES = ["__proto__", "constructor", "prototype"];
function findListName(lists, name) {
  const key = String(name).trim().toLocaleLowerCase("tr-TR");
  return Object.keys(lists || {}).find((n) => n.toLocaleLowerCase("tr-TR") === key) ?? null;
}
function cleanListName(name) {
  const s = String(name ?? "").trim().replace(/\s+/g, " ").slice(0, 28);
  return s && !RESERVED_NAMES.includes(s.toLowerCase()) ? s : null;
}

if (typeof module !== "undefined") module.exports = { parseTrNum, parseTrDate, splitCsvLine, parsePortfolioCsv, mergePositions, findListName, cleanListName };
