/** Match auction sheet sport headers to configured bucket names. */
export function normalizeSportName(s: string): string {
  const t = s.trim().replace(/\s+/g, " ");
  const lower = t.toLowerCase();

  // Be tolerant of extra words in headers (e.g. "Badminton Singles", "Table Tennis (Men)").
  if (lower.includes("pickelball") || lower.includes("pickleball")) return "Pickleball";
  if (lower.includes("table tennis")) return "Table Tennis";
  if (lower.includes("badminton")) return "Badminton";
  if (lower.includes("snooker")) return "Snooker";
  if (lower.includes("tennis")) return "Tennis";

  return t;
}

/**
 * Map auction cell text (e.g. "Challenger Plus", "Yes") to a bucket level key.
 * Returns null when the cell does not represent a tier (e.g. Cricket "Yes").
 */
export function canonicalLevelFromAuction(level: string): string | null {
  const raw = level.trim();
  if (!raw) return null;
  const lower = raw.toLowerCase().replace(/\./g, "");
  if (
    lower === "yes" ||
    lower === "no" ||
    lower === "none" ||
    /^n\/?a$/i.test(raw)
  ) {
    return null;
  }

  const compact = lower.replace(/\s+/g, "");

  if (compact.includes("challenger") && compact.includes("plus"))
    return "challenger+";
  if (compact.includes("warrior") && compact.includes("plus")) return "warrior+";

  if (/\bchallenger\b/i.test(raw) && !/plus/i.test(raw)) return "challenger";
  if (/\bwarrior\b/i.test(raw) && !/plus/i.test(raw)) return "warrior";
  if (/\btitan\b/i.test(raw)) return "titan";

  return null;
}
