import * as XLSX from "xlsx";
import type { Player, SportEntry } from "../types";
import { displayName, normalizePlayerKey } from "./normalize";
import type { RegistrationRow } from "./parseRegistrations";
import { registrationAge } from "./parseRegistrations";
import { normalizeSportName } from "./sportSlotLogic";
import { SPORT_COL_ORDER } from "../data/kreede2026Slots";
import { inferSportsFromRegistration } from "./inferRegistrationSports";
function cellStr(v: unknown): string {
  if (v == null) return "";
  return String(v).trim();
}

function isKnownSportHeader(sportCanonical: string): boolean {
  return (SPORT_COL_ORDER as readonly string[]).includes(sportCanonical as any);
}

function scoreSheetForAuctionParsing(header: unknown[], name: string): number {
  if (!header || header.length < 2) return -1;
  let score = 0;
  const playerHeaderIdx = header.findIndex((x) => /^player\s*name$/i.test(cellStr(x)));
  if (playerHeaderIdx >= 0) score += 5;

  const otherHeaders = header
    .slice(1)
    .map((x) => normalizeSportName(cellStr(x)))
    .filter(Boolean);
  const knownSportCols = otherHeaders.filter((h) => isKnownSportHeader(h)).length;
  if (knownSportCols > 0) score += Math.min(knownSportCols, 8);

  // If the sheet name hints it's the auction tab, boost a bit.
  if (/auction/i.test(name)) score += 1;
  return score;
}

/** Parse the workbook's auction source sheet: PLAYER NAME + per-sport level columns. */
export function parseAuctionSheetBuffer(
  buffer: ArrayBuffer,
  registrations: Map<string, RegistrationRow>,
  refDate: Date,
): Player[] {
  const wb = XLSX.read(buffer, { type: "array", cellDates: true });
  let chosenSheetName: string | null = null;
  let bestScore = -1;
  for (const name of wb.SheetNames) {
    const ws = wb.Sheets[name];
    if (!ws) continue;
    const rows = XLSX.utils.sheet_to_json<(string | number | Date | null)[]>(ws, {
      header: 1,
      defval: "",
      raw: true,
    });
    const header = rows[0];
    const score = scoreSheetForAuctionParsing(header ?? [], name);
    if (score > bestScore) {
      bestScore = score;
      chosenSheetName = name;
    }
  }

  if (!chosenSheetName) return [];
  const ws = wb.Sheets[chosenSheetName];
  if (!ws) return [];

  const rows = XLSX.utils.sheet_to_json<(string | number | Date | null)[]>(ws, {
    header: 1,
    defval: "",
    raw: true,
  });

  const header = rows[0];
  if (!header || header.length < 2) return [];

  const nameCol = header.findIndex((x) => /^player\s*name$/i.test(cellStr(x)));
  const effectiveNameCol = nameCol >= 0 ? nameCol : 0;

  const sportColumns: { name: string; col: number }[] = [];
  for (let c = 0; c < header.length; c++) {
    if (c === effectiveNameCol) continue;
    const h = cellStr(header[c]);
    if (!h) continue;
    const sport = normalizeSportName(h);
    if (!isKnownSportHeader(sport)) continue;
    sportColumns.push({ name: sport, col: c });
  }

  const players: Player[] = [];

  for (let r = 1; r < rows.length; r++) {
    const row = rows[r];
    if (!row || !row.length) continue;
    const nameRaw = cellStr(row[effectiveNameCol]);
    const name = displayName(nameRaw);
    if (!name || /^player name$/i.test(name)) continue;

    const sportsFromSheet: SportEntry[] = [];
    for (const { name: sport, col } of sportColumns) {
      const lv = cellStr(row[col]);
      if (!lv) continue;
      sportsFromSheet.push({ sport, level: lv });
    }

    const key = normalizePlayerKey(name);
    const reg = registrations.get(key);
    const photoUrl = reg?.photoUrl ?? null;
    const membershipNo = reg?.membershipNo ?? null;
    const age = reg ? registrationAge(reg, refDate) : null;
    const sports =
      sportsFromSheet.length > 0
        ? sportsFromSheet
        : inferSportsFromRegistration(reg ?? undefined);

    players.push({
      id: key,
      name: reg?.name ?? name,
      photoUrl,
      age,
      membershipNo,
      sports,
      registrationLevelsText: reg?.levelsText ?? null,
    });
  }

  return players;
}
