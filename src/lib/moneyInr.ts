const CRORE = 1e7;
const LAKH = 1e5;

/** Indian digit grouping: 6,00,00,000 */
export function formatIndianGrouping(n: number): string {
  const x = Math.round(Math.abs(n));
  const s = x.toString();
  if (s.length <= 3) return (n < 0 ? "-" : "") + s;
  const last3 = s.slice(-3);
  let rest = s.slice(0, -3);
  const parts: string[] = [];
  while (rest.length > 0) {
    parts.unshift(rest.slice(-2));
    rest = rest.slice(0, -2);
  }
  return (n < 0 ? "-" : "") + [...parts, last3].filter(Boolean).join(",");
}

/** e.g. 6.0 Crores, 5.13 Crores */
export function formatCroresLabel(n: number): string {
  const cr = n / CRORE;
  if (!Number.isFinite(cr) || cr === 0) return "0 Crores";
  const s = cr % 1 === 0 ? cr.toFixed(1) : cr.toFixed(2);
  const trimmed = s.replace(/\.?0+$/, "").replace(/\.$/, "");
  return `${trimmed} Crores`;
}

/** e.g. 87 Lacs */
export function formatLakhsLabel(n: number): string {
  const L = n / LAKH;
  if (!Number.isFinite(L) || L === 0) return "0 Lacs";
  const t = L % 1 === 0 ? String(Math.round(L)) : L.toFixed(2).replace(/\.?0+$/, "");
  return `${t} Lacs`;
}

export type PurseLines = {
  originalGrouped: string;
  originalShort: string;
  usedGrouped: string;
  usedShort: string;
  remainingGrouped: string;
  remainingShort: string;
};

function shortDenomination(n: number): string {
  if (n >= CRORE) return formatCroresLabel(n);
  if (n >= LAKH) return formatLakhsLabel(n);
  return formatIndianGrouping(n);
}

export function formatPurseLines(team: {
  startingPurse: number;
  purse: number;
}): PurseLines {
  const original = team.startingPurse;
  const remaining = team.purse;
  const used = Math.max(0, original - remaining);
  return {
    originalGrouped: formatIndianGrouping(original),
    originalShort: shortDenomination(original),
    usedGrouped: formatIndianGrouping(used),
    usedShort: shortDenomination(used),
    remainingGrouped: formatIndianGrouping(remaining),
    remainingShort: shortDenomination(remaining),
  };
}

/** Compact INR label (Crores / Lacs where applicable). */
export function formatInrCompact(n: number): string {
  return shortDenomination(n);
}

export type ParseBidResult =
  | { ok: true; amount: number; needsConfirmation: false }
  | { ok: true; amount: number; needsConfirmation: true; summary: string }
  | { ok: false; error: string };

/**
 * Accepts: 6cr, 87L, 87 lakhs, 1.5 crores, 6,00,00,000, 8700000, etc.
 * Asks for confirmation when the amount is ambiguous (plain number without unit hint).
 */
export function parseBidInput(raw: string): ParseBidResult {
  const t = raw.trim();
  if (!t) return { ok: false, error: "Enter a bid amount." };

  const lower = t.toLowerCase().replace(/,/g, "");
  const hasIndianCommas =
    /,\d{2},/.test(raw) || /^\d{1,3}(,\d{2})+(,\d{3})?$/.test(raw.replace(/\s/g, ""));

  // Normalize patterns: 6cr, 5.13crore, 87lac
  let amount = 0;
  let matched = false;
  let plainDigitsOnly = false;

  const crMatch = lower.match(/^([\d.]+)\s*(cr|crore|crores)$/);
  if (crMatch) {
    const v = Number.parseFloat(crMatch[1]!);
    if (!Number.isFinite(v) || v < 0) return { ok: false, error: "Invalid number." };
    amount = v * CRORE;
    matched = true;
  }

  if (!matched) {
    const lMatch = lower.match(/^([\d.]+)\s*(lac|lacs|lakh|lakhs|l)$/);
    if (lMatch) {
      const v = Number.parseFloat(lMatch[1]!);
      if (!Number.isFinite(v) || v < 0) return { ok: false, error: "Invalid number." };
      amount = v * LAKH;
      matched = true;
    }
  }

  if (!matched) {
    const digitsOnly = raw.replace(/[\s,]/g, "");
    if (/^\d+$/.test(digitsOnly)) {
      amount = Number.parseInt(digitsOnly, 10);
      if (!Number.isFinite(amount) || amount < 0) return { ok: false, error: "Invalid number." };
      matched = true;
      plainDigitsOnly = true;
    } else if (/^\d+(\.\d+)?$/.test(digitsOnly)) {
      amount = Number.parseFloat(digitsOnly);
      if (!Number.isFinite(amount) || amount < 0) return { ok: false, error: "Invalid number." };
      matched = true;
      plainDigitsOnly = true;
    }
  }

  if (!matched) {
    return {
      ok: false,
      error:
        'Use Indian commas (e.g. 6,00,00,000), or add lac/lakh/cr (e.g. 87L, 1.5cr).',
    };
  }

  amount = Math.round(amount * 100) / 100;
  if (amount <= 0) return { ok: false, error: "Amount must be positive." };

  // Summary is shown in confirmation dialogs; keep it compact (no grouped+crores duplication).
  const summary = shortDenomination(amount);

  const needsConfirmation =
    plainDigitsOnly &&
    !hasIndianCommas &&
    amount >= 1e4 &&
    amount < 1e13;

  if (needsConfirmation) {
    return { ok: true, amount, needsConfirmation: true, summary };
  }

  return { ok: true, amount, needsConfirmation: false };
}
