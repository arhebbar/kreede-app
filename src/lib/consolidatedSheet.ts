import * as XLSX from "xlsx";
import type { Sale, Team } from "../types";
import { normalizePlayerKey } from "./normalize";
import { parseBidInput } from "./moneyInr";

type ConsolidatedUpdate = {
  updatedBuffer: ArrayBuffer;
};

function cellToString(v: unknown): string {
  if (v == null) return "";
  // xlsx may provide numbers/booleans as well.
  return String(v).trim();
}

function findHeaderCol(headers: unknown[], tests: RegExp[]): number | null {
  for (let c = 0; c < headers.length; c++) {
    const h = cellToString(headers[c]).replace(/\s+/g, " ");
    if (!h) continue;
    const lower = h.toLowerCase();
    if (tests.some((re) => re.test(lower))) return c;
  }
  return null;
}

function getOrAppendHeaderCol(
  sheetRows: unknown[][],
  headerRowIdx: number,
  desiredHeader: string,
  findTests: RegExp[],
): { col: number; headerUpdated: boolean } {
  const headerRow = sheetRows[headerRowIdx] ?? [];
  const found = findHeaderCol(headerRow, findTests);
  if (found != null) return { col: found, headerUpdated: false };

  // Append at end.
  const nextIdx = headerRow.length;
  for (let r = 0; r < sheetRows.length; r++) {
    if (!sheetRows[r]) continue;
    if (typeof sheetRows[r][nextIdx] === "undefined") sheetRows[r][nextIdx] = "";
  }
  headerRow[nextIdx] = desiredHeader;
  sheetRows[headerRowIdx] = headerRow;
  return { col: nextIdx, headerUpdated: true };
}

function headerHasConsolidatedColumns(header: unknown[]): boolean {
  const norm = header.map((x) => cellToString(x).toLowerCase());
  const hasSold = norm.some((h) => /^sold\s*\/\s*unsold$/.test(h) || /sold\s*\/\s*unsold/.test(h));
  const hasTeam = norm.some((h) => /^team$/.test(h) || /team/.test(h) || /bought.*team/.test(h));
  const hasAmount = norm.some((h) => /^amount$/.test(h) || /amount/.test(h) || /bought.*amount/.test(h));
  return hasSold && hasTeam && hasAmount;
}

function pickSheetName(wb: XLSX.WorkBook): string | null {
  const names = wb.SheetNames ?? [];
  if (names.length === 0) return null;

  // Prefer the sheet that already contains the 3 consolidated columns.
  for (const name of names) {
    const ws = wb.Sheets[name];
    if (!ws) continue;
    const rows = XLSX.utils.sheet_to_json<(string | number | Date | null)[]>(ws, {
      header: 1,
      defval: "",
      raw: true,
    });
    const header = rows[0] ?? [];
    if (headerHasConsolidatedColumns(header)) return name;
  }

  // Fallbacks for older workbook structures.
  const preferred =
    names.find((n) => /consolidated/i.test(n)) ??
    names.find((n) => /auction sheet/i.test(n)) ??
    names[0];
  return preferred ?? null;
}

function computeLatestSaleByPlayer(sales: Sale[]): Map<string, { teamId: string; amount: number }> {
  const latest = new Map<string, { teamId: string; amount: number; at: number }>();
  for (const s of sales) {
    const cur = latest.get(s.playerId);
    if (!cur || s.at >= cur.at) {
      latest.set(s.playerId, { teamId: s.teamId, amount: s.amount, at: s.at });
    }
  }

  const out = new Map<string, { teamId: string; amount: number }>();
  for (const [playerId, v] of latest.entries()) {
    out.set(playerId, { teamId: v.teamId, amount: v.amount });
  }
  return out;
}

export function updateConsolidatedSheetBuffer(options: {
  buffer: ArrayBuffer;
  sales: Sale[];
  teams: Team[];
}): ConsolidatedUpdate {
  const wb = XLSX.read(options.buffer, { type: "array", cellDates: true });
  const sheetName = pickSheetName(wb);
  if (!sheetName) return { updatedBuffer: options.buffer };

  const ws = wb.Sheets[sheetName];
  if (!ws) return { updatedBuffer: options.buffer };

  const sheetRows = XLSX.utils.sheet_to_json<(string | number | Date | null | undefined)[]>(
    ws,
    { header: 1, defval: "", raw: true },
  );
  if (!sheetRows || sheetRows.length === 0) return { updatedBuffer: options.buffer };

  const headerRowIdx = 0;
  const headerRow = sheetRows[headerRowIdx] ?? [];

  // Find name column.
  const nameCol =
    findHeaderCol(headerRow, [/^player name$/i, /^name$/i, /player/i]) ?? 0;

  const soldCol = getOrAppendHeaderCol(sheetRows, headerRowIdx, "Sold/Unsold", [
    /sold\s*\/\s*unsold/i,
    /^sold$/i,
    /sold/i,
    /status/i,
  ]).col;
  const teamCol = getOrAppendHeaderCol(sheetRows, headerRowIdx, "Team", [
    /team/i,
    /bought/i,
    /team bought/i,
  ]).col;
  const amountCol = getOrAppendHeaderCol(sheetRows, headerRowIdx, "Amount", [
    /amount/i,
    /amount\s*\/\s*price/i,
    /bought.*amount/i,
    /price/i,
  ]).col;

  const teamNameById = new Map(options.teams.map((t) => [t.id, t.name] as const));
  const latest = computeLatestSaleByPlayer(options.sales);

  for (let r = 1; r < sheetRows.length; r++) {
    const row = sheetRows[r] ?? [];
    const rawName = cellToString(row[nameCol]);
    if (!rawName) continue;
    const key = normalizePlayerKey(rawName);
    const upd = latest.get(key);

    const soldAddr = XLSX.utils.encode_cell({ r, c: soldCol });
    const teamAddr = XLSX.utils.encode_cell({ r, c: teamCol });
    const amountAddr = XLSX.utils.encode_cell({ r, c: amountCol });

    if (upd) {
      const teamName = teamNameById.get(upd.teamId) ?? "";
      ws[soldAddr] = { t: "s", v: "Sold" };
      ws[teamAddr] = { t: "s", v: teamName };
      ws[amountAddr] = { t: "n", v: upd.amount };
    } else {
      ws[soldAddr] = { t: "s", v: "Unsold" };
      ws[teamAddr] = { t: "s", v: "" };
      ws[amountAddr] = { t: "s", v: "" };
    }
  }

  // Ensure updated header row values are set.
  const headerUpdates: Array<[number, string]> = [
    [soldCol, cellToString(sheetRows[headerRowIdx]?.[soldCol]) || "Sold/Unsold"],
    [teamCol, cellToString(sheetRows[headerRowIdx]?.[teamCol]) || "Team"],
    [amountCol, cellToString(sheetRows[headerRowIdx]?.[amountCol]) || "Amount"],
  ];
  for (const [c, v] of headerUpdates) {
    const addr = XLSX.utils.encode_cell({ r: headerRowIdx, c });
    ws[addr] = { t: "s", v };
  }

  const out = XLSX.write(wb, { bookType: "xlsx", type: "array" });
  return { updatedBuffer: out };
}

export function downloadConsolidatedUpdate(filename: string, buffer: ArrayBuffer): void {
  const blob = new Blob([buffer], {
    type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

function parseSoldStatus(raw: unknown): boolean {
  const sRaw = cellToString(raw);
  const s = sRaw.toLowerCase().trim();
  if (!s) return false;

  // Common explicit flags.
  if (s === "1" || s === "y" || s === "yes" || s === "true") return true;
  if (s === "0" || s === "n" || s === "no" || s === "false") return false;

  // Accept "Sold" / "SOLD" and similar, but never treat "Unsold" as sold.
  return s.includes("sold") && !s.includes("unsold");
}

function normalizeTeamToken(s: string): string {
  return s
    .toLowerCase()
    .trim()
    .replace(/\s+/g, " ")
    .replace(/[^a-z0-9 ]/g, "");
}

function resolveTeamIdFromCell(rawTeam: string, teams: Team[]): string | null {
  const norm = normalizeTeamToken(rawTeam);
  if (!norm) return null;

  // Direct match on id or name.
  for (const t of teams) {
    if (normalizeTeamToken(t.id) === norm) return t.id;
    if (normalizeTeamToken(t.name) === norm) return t.id;
  }

  // Substring / keyword matching for common abbreviations.
  const has = (kw: string) => norm.includes(kw);
  if (has("falcon")) return teams.find((t) => t.id.includes("flying-falcons"))?.id ?? null;
  if (has("inspir")) return teams.find((t) => t.id.includes("royal-inspirers"))?.id ?? null;
  if (has("rash")) return teams.find((t) => t.id.includes("rashtrakutas"))?.id ?? null;
  if (has("griff")) return teams.find((t) => t.id.includes("griffins"))?.id ?? null;

  // Very short codes sometimes used in sheets.
  if (norm === "ff") return teams.find((t) => t.id.includes("flying-falcons"))?.id ?? null;
  if (norm === "ri") return teams.find((t) => t.id.includes("royal-inspirers"))?.id ?? null;
  if (norm === "rk") return teams.find((t) => t.id.includes("rashtrakutas"))?.id ?? null;
  if (norm === "g") return teams.find((t) => t.id.includes("griffins"))?.id ?? null;

  return null;
}

export function parseConsolidatedTotalPlayersFromBuffer(options: {
  buffer: ArrayBuffer;
}): { totalPlayers: number; hasConsolidatedColumns: boolean } {
  const wb = XLSX.read(options.buffer, { type: "array", cellDates: true });
  const sheetName = pickSheetName(wb);
  if (!sheetName) return { totalPlayers: 0, hasConsolidatedColumns: false };

  const ws = wb.Sheets[sheetName];
  if (!ws) return { totalPlayers: 0, hasConsolidatedColumns: false };

  const sheetRows = XLSX.utils.sheet_to_json<(string | number | Date | null | undefined)[]>(
    ws,
    { header: 1, defval: "", raw: true },
  );
  if (!sheetRows || sheetRows.length === 0) {
    return { totalPlayers: 0, hasConsolidatedColumns: false };
  }

  const headerRow = sheetRows[0] ?? [];
  const nameCol = findHeaderCol(headerRow, [/^player\s*name$/i, /^name$/i, /player/i]) ?? 0;

  // Detect whether workbook has consolidated columns (so we don't accidentally use the wrong file).
  const soldCol = findHeaderCol(headerRow, [
    /sold\s*\/\s*unsold/i,
    /^sold$/i,
    /^sold\s*\/\s*unsold$/i,
    /status/i,
  ]);
  const teamCol = findHeaderCol(headerRow, [/team/i, /bought/i]);
  const amountCol = findHeaderCol(headerRow, [/amount/i, /price/i]);
  const hasConsolidatedColumns = soldCol != null && teamCol != null && amountCol != null;

  let count = 0;
  for (let r = 1; r < sheetRows.length; r++) {
    const row = sheetRows[r] ?? [];
    const rawName = cellToString(row[nameCol]);
    if (!rawName) continue;
    if (/^player\s*name$/i.test(rawName.trim())) continue;
    count += 1;
  }

  return { totalPlayers: count, hasConsolidatedColumns };
}

export function parseConsolidatedSalesFromBuffer(options: {
  buffer: ArrayBuffer;
  teams: Team[];
}): { sales: Sale[]; hasConsolidatedColumns: boolean } {
  const wb = XLSX.read(options.buffer, { type: "array", cellDates: true });
  const sheetName = pickSheetName(wb);
  if (!sheetName) return { sales: [], hasConsolidatedColumns: false };

  const ws = wb.Sheets[sheetName];
  if (!ws) return { sales: [], hasConsolidatedColumns: false };

  const sheetRows = XLSX.utils.sheet_to_json<(string | number | Date | null | undefined)[]>(
    ws,
    { header: 1, defval: "", raw: true },
  );
  if (!sheetRows || sheetRows.length === 0) {
    return { sales: [], hasConsolidatedColumns: false };
  }

  const headerRowIdx = 0;
  const headerRow = sheetRows[headerRowIdx] ?? [];

  const nameCol =
    findHeaderCol(headerRow, [/^player\s*name$/i, /^name$/i, /player/i]) ?? 0;

  const soldCol = findHeaderCol(headerRow, [
    /sold\s*\/\s*unsold/i,
    /^sold$/i,
    /^sold\s*\/\s*unsold$/i,
    /status/i,
  ]);
  const teamCol = findHeaderCol(headerRow, [/team/i, /bought/i]);
  const amountCol = findHeaderCol(headerRow, [/amount/i, /price/i]);

  if (soldCol == null || teamCol == null || amountCol == null) {
    return { sales: [], hasConsolidatedColumns: false };
  }

  const atBase = Date.now();
  const latestByPlayer = new Map<string, Sale>();

  for (let r = 1; r < sheetRows.length; r++) {
    const row = sheetRows[r] ?? [];
    const rawName = cellToString(row[nameCol]);
    if (!rawName) continue;
    const playerId = normalizePlayerKey(rawName);

    if (!parseSoldStatus(row[soldCol])) continue;

    const rawTeam = cellToString(row[teamCol]);
    const teamId = resolveTeamIdFromCell(rawTeam, options.teams);
    if (!teamId) continue;

    const rawAmountCell = row[amountCol];
    if (rawAmountCell == null || rawAmountCell === "") continue;
    const rawAmount = typeof rawAmountCell === "number" ? String(rawAmountCell) : cellToString(rawAmountCell);
    const parsed = parseBidInput(rawAmount);
    if (!parsed.ok) continue;

    // Use descending sort by `at`: pre-auction sales should come below new sales.
    const at = atBase - (sheetRows.length - r);
    const sale: Sale = { playerId, teamId, amount: parsed.amount, at };

    const cur = latestByPlayer.get(playerId);
    if (!cur || sale.at >= cur.at) latestByPlayer.set(playerId, sale);
  }

  const sales = [...latestByPlayer.values()].sort((a, b) => b.at - a.at);
  return { sales, hasConsolidatedColumns: true };
}

