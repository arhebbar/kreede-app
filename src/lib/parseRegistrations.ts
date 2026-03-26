import * as XLSX from "xlsx";
import type { CellObject } from "xlsx";
import { displayName, normalizePlayerKey } from "./normalize";
import { photoUrlForDisplay } from "./drive";

export type RegistrationRow = {
  key: string;
  name: string;
  membershipNo: string | null;
  dob: Date | null;
  photoUrl: string | null;
  sportsList: string | null;
  levelsText: string | null;
};

function rowAge(dob: Date | null, refDate: Date): number | null {
  if (!dob) return null;
  let age = refDate.getFullYear() - dob.getFullYear();
  const m = refDate.getMonth() - dob.getMonth();
  if (m < 0 || (m === 0 && refDate.getDate() < dob.getDate())) age -= 1;
  return age >= 0 ? age : null;
}

function cellStr(v: unknown): string {
  if (v == null) return "";
  if (v instanceof Date) return v.toISOString();
  return String(v).trim();
}

function parseDob(v: unknown): Date | null {
  if (v == null || v === "") return null;
  if (v instanceof Date && !Number.isNaN(v.getTime())) return v;
  const s = String(v).trim();
  const d = new Date(s);
  return Number.isNaN(d.getTime()) ? null : d;
}

function headerText(h: unknown): string {
  return cellStr(h).replace(/\s+/g, " ").trim();
}

function findCol(
  headers: (string | number | Date | null | undefined)[],
  tests: ((h: string) => boolean)[],
  fallback: number,
): number {
  for (let c = 0; c < headers.length; c++) {
    const h = headerText(headers[c]);
    if (!h) continue;
    for (const t of tests) {
      if (t(h)) return c;
    }
  }
  return fallback;
}

/** URL from cell text or Excel hyperlink (common for Google Drive links). */
function readPhotoRaw(ws: XLSX.WorkSheet, row: number, col: number): string | null {
  const addr = XLSX.utils.encode_cell({ r: row, c: col });
  const cell = ws[addr] as CellObject | undefined;
  if (!cell) return null;

  const link = cell.l;
  if (link && typeof link === "object" && "Target" in link) {
    const target = (link as { Target?: string }).Target;
    if (typeof target === "string" && target.trim()) return target.trim();
  }

  const v = cell.w ?? cell.v;
  if (v === null || v === undefined) return null;
  if (typeof v === "number" && v !== 0) return String(v);
  if (v instanceof Date) return null;
  const s = String(v).trim();
  return s || null;
}

/** Parse KREEDE registrations workbook — uses "ALL SPORT" sheet when present. */
export function parseRegistrationsBuffer(
  buffer: ArrayBuffer,
  refDate = new Date(),
): Map<string, RegistrationRow> {
  const wb = XLSX.read(buffer, { type: "array", cellDates: true });
  const sheetName =
    wb.SheetNames.find((n) => n.trim().toUpperCase() === "ALL SPORT") ??
    wb.SheetNames[0];
  if (!sheetName) return new Map();

  const ws = wb.Sheets[sheetName];
  if (!ws) return new Map();

  const rows = XLSX.utils.sheet_to_json<(string | number | Date | null)[]>(ws, {
    header: 1,
    defval: null,
    raw: true,
  });

  const header = rows[0] ?? [];
  const colName = findCol(
    header,
    [(h) => /^name$/i.test(h), (h) => h.toLowerCase() === "name"],
    0,
  );
  const colMember = findCol(
    header,
    [(h) => /membership/i.test(h)],
    1,
  );
  const colDob = findCol(
    header,
    [(h) => /date of birth|dob/i.test(h)],
    2,
  );
  const colPhoto = findCol(
    header,
    [
      (h) => /upload.*photo|latest photo/i.test(h),
      (h) => /photo|picture|image/i.test(h) && !/sport/i.test(h),
    ],
    6,
  );
  const colSports = findCol(
    header,
    [
      (h) => /select the sport|sport you wish|participate/i.test(h),
      (h) => /all\s*sports?|sport\(s\)|which\s*sports?/i.test(h),
      (h) => /^sports?$/i.test(h) && !/level|rate|handicap/i.test(h),
    ],
    7,
  );
  const colLevels = findCol(
    header,
    [(h) => /rate yourself|scale of 1-10|handicap|dupr/i.test(h)],
    8,
  );

  const out = new Map<string, RegistrationRow>();

  for (let i = 1; i < rows.length; i++) {
    const row = rows[i];
    if (!row || !row.length) continue;
    const name = displayName(cellStr(row[colName]));
    if (!name || /^name$/i.test(name)) continue;

    const key = normalizePlayerKey(name);
    const membershipNo = cellStr(row[colMember]) || null;
    const dob = parseDob(row[colDob]);
    const photoRaw = readPhotoRaw(ws, i, colPhoto) ?? cellStr(row[colPhoto]);
    const photoUrl = photoUrlForDisplay(photoRaw || null);
    const sportsList = cellStr(row[colSports]) || null;
    const levelsText = cellStr(row[colLevels]) || null;

    const existing = out.get(key);
    if (!existing || (existing.photoUrl == null && photoUrl != null)) {
      out.set(key, {
        key,
        name,
        membershipNo,
        dob,
        photoUrl,
        sportsList,
        levelsText,
      });
    }
  }

  void refDate;
  return out;
}

export function registrationAge(r: RegistrationRow, refDate: Date): number | null {
  return rowAge(r.dob, refDate);
}
