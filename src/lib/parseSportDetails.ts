import * as XLSX from "xlsx";
import type { SportLevelRow } from "../types";

function cellStr(v: unknown): string {
  if (v == null) return "";
  return String(v).trim();
}

function parseIntLoose(v: unknown): number | null {
  if (v == null || v === "") return null;
  if (typeof v === "number" && Number.isFinite(v)) return Math.round(v);
  const s = cellStr(v).replace(/,/g, "");
  const n = Number.parseInt(s, 10);
  return Number.isFinite(n) ? n : null;
}

/**
 * Optional workbook with a sheet named "Sport Details" (or containing "Sport" + "Detail").
 * Columns: Sport | Level (optional) | Slots / Count / Number of Players.
 */
export function parseSportDetailsBuffer(buffer: ArrayBuffer): {
  rows: SportLevelRow[];
  totalSlots: number;
} | null {
  const wb = XLSX.read(buffer, { type: "array", cellDates: true });
  const sheetName =
    wb.SheetNames.find((n) => /^sport details$/i.test(n.trim())) ??
    wb.SheetNames.find((n) => /sport/i.test(n) && /detail/i.test(n));
  if (!sheetName) return null;

  const ws = wb.Sheets[sheetName];
  if (!ws) return null;

  const data = XLSX.utils.sheet_to_json<Record<string, unknown>>(ws, { defval: "" });
  if (!data.length) return null;

  const keys = Object.keys(data[0] ?? {});
  const sportKey =
    keys.find((k) => /^sport$/i.test(k.trim())) ??
    keys.find((k) => /sport/i.test(k.trim()));
  const levelKey = keys.find((k) => /^(level|category|tier)$/i.test(k.trim()));
  const slotsKey = keys.find((k) =>
    /(slots|count|players|number\s+of|qty|quantity)/i.test(k.trim()),
  );

  if (!sportKey || !slotsKey) return null;

  const rows: SportLevelRow[] = [];
  for (const rec of data) {
    const sport = cellStr(rec[sportKey]);
    const level = levelKey ? cellStr(rec[levelKey]) : "";
    const slots = parseIntLoose(rec[slotsKey]);
    if (!sport || slots == null || slots <= 0) continue;
    rows.push({ sport, level, slots });
  }

  if (!rows.length) return null;

  const totalSlots = rows.reduce((a, b) => a + b.slots, 0);
  return { rows, totalSlots };
}
