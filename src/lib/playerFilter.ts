import type { Player } from "../types";
import { canonicalLevelFromAuction, normalizeSportName } from "./sportSlotLogic";

/**
 * True if the player has at least one auction row matching the selected sport and/or
 * level. When both are set, the same row must match (e.g. Tennis + Titan only).
 */
export function matchesSportLevelFilter(
  p: Player,
  sportSel: string,
  levelKeySel: string,
): boolean {
  if (!sportSel && !levelKeySel) return true;
  const sportNorm = sportSel ? normalizeSportName(sportSel) : "";
  for (const se of p.sports) {
    const ns = normalizeSportName(se.sport);
    const canon = canonicalLevelFromAuction(se.level);
    const sportOk = !sportSel || ns === sportNorm;
    const levelOk = !levelKeySel || (canon != null && canon === levelKeySel);
    if (sportOk && levelOk) return true;
  }
  return false;
}
