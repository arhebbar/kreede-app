import { SPORT_COL_ORDER } from "../data/kreede2026Slots";
import type { SportEntry } from "../types";
import type { RegistrationRow } from "./parseRegistrations";

/** Sports named in registration free text but not always present as auction columns. */
const EXTRA_REGISTRATION_SPORTS = [
  "Swimming",
  "Golf",
  "Gym",
  "Cricket",
  "Football",
  "Basketball",
  "Volleyball",
  "Squash",
  "Chess",
  "Carrom",
] as const;

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * When the auction sheet has no per-sport level cells for a player, infer sports from
 * the registration row: "select sport(s)" column and self-rating / handicap text.
 */
export function inferSportsFromRegistration(reg: RegistrationRow | undefined): SportEntry[] {
  if (!reg) return [];
  const combined = `${reg.sportsList ?? ""} ${reg.levelsText ?? ""}`.trim();
  if (!combined) return [];

  const out: SportEntry[] = [];
  const seen = new Set<string>();

  const add = (sport: string) => {
    const key = sport.toLowerCase();
    if (seen.has(key)) return;
    seen.add(key);
    out.push({ sport, level: "—" });
  };

  for (const sport of SPORT_COL_ORDER) {
    const re = new RegExp(`\\b${escapeRegExp(sport)}\\b`, "i");
    if (re.test(combined)) add(sport);
  }
  for (const sport of EXTRA_REGISTRATION_SPORTS) {
    const re = new RegExp(`\\b${escapeRegExp(sport)}\\b`, "i");
    if (re.test(combined)) add(sport);
  }
  return out;
}
