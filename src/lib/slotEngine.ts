import { TEAM_IDS } from "../constants/teams";
import type { Player, Sale, SlotConfig, TeamSlotCounts } from "../types";
import { canonicalLevelFromAuction, normalizeSportName } from "./sportSlotLogic";

export function emptyTeamSlotCounts(): TeamSlotCounts {
  const o: TeamSlotCounts = {};
  for (const id of TEAM_IDS) o[id] = {};
  return o;
}

export function bucketIdFor(sport: string, levelKey: string): string {
  return `${normalizeSportName(sport)}|${levelKey}`;
}

/**
 * Max roster count team T may have for this bucket after reserving others' max(min, count).
 * effectiveMax = min(static max per team, leagueTotal - Σ_{j≠T} max(min, count_j)).
 */
export function effectiveMaxForTeam(
  teamId: string,
  bucketId: string,
  c: SlotConfig,
  counts: TeamSlotCounts,
): number {
  let others = 0;
  for (const tid of TEAM_IDS) {
    if (tid === teamId) continue;
    const cnt = counts[tid]?.[bucketId] ?? 0;
    others += Math.max(c.minPerTeam, cnt);
  }
  const dynamic = c.leagueTotal - others;
  return Math.min(c.maxPerTeam, Math.max(0, dynamic));
}

export function currentCount(teamId: string, bucketId: string, counts: TeamSlotCounts): number {
  return counts[teamId]?.[bucketId] ?? 0;
}

function configsTouchedByPlayer(player: Player, configs: SlotConfig[]): SlotConfig[] {
  const seen = new Map<string, SlotConfig>();
  for (const se of player.sports) {
    const canon = canonicalLevelFromAuction(se.level);
    if (canon == null) continue;
    const bid = bucketIdFor(se.sport, canon);
    const cfg = configs.find((x) => x.id === bid);
    if (cfg) seen.set(bid, cfg);
  }
  return [...seen.values()].sort((a, b) => a.id.localeCompare(b.id));
}

export function tryAssignPlayerToTeam(
  player: Player,
  teamId: string,
  configs: SlotConfig[],
  counts: TeamSlotCounts,
):
  | { ok: true; next: TeamSlotCounts }
  | { ok: false; message: string } {
  const next: TeamSlotCounts = {};
  for (const id of TEAM_IDS) {
    next[id] = { ...(counts[id] ?? {}) };
  }

  const touched = configsTouchedByPlayer(player, configs);
  if (touched.length === 0) {
    return { ok: true, next };
  }

  for (const c of touched) {
    const bid = c.id;
    const cur = currentCount(teamId, bid, next);
    const allowed = effectiveMaxForTeam(teamId, bid, c, next);
    if (cur + 1 > allowed) {
      return {
        ok: false,
        message: `Cannot add ${player.name} to this team for ${c.sport} ${c.levelLabel}: would be ${cur + 1}/${allowed} (min ${c.minPerTeam}, static max ${c.maxPerTeam}, league cap ${c.leagueTotal}).`,
      };
    }
    const row = next[teamId] ?? {};
    next[teamId] = {
      ...row,
      [bid]: cur + 1,
    };
  }

  return { ok: true, next };
}

export function replaySlotCountsFromSales(
  sales: Sale[],
  players: Player[],
  configs: SlotConfig[],
): TeamSlotCounts {
  const counts = emptyTeamSlotCounts();
  const configIds = new Set(configs.map((c) => c.id));

  for (const sale of sales) {
    const p = players.find((x) => x.id === sale.playerId);
    if (!p) continue;
    const seen = new Set<string>();
    for (const se of p.sports) {
      const canon = canonicalLevelFromAuction(se.level);
      if (canon == null) continue;
      const bid = bucketIdFor(se.sport, canon);
      if (!configIds.has(bid) || seen.has(bid)) continue;
      seen.add(bid);
      const row = counts[sale.teamId] ?? {};
      counts[sale.teamId] = {
        ...row,
        [bid]: (row[bid] ?? 0) + 1,
      };
    }
  }

  return counts;
}

/** Sum of (effective max − current) for a team across all configured buckets (rough headroom). */
export function teamSlotsRemainingSummary(
  teamId: string,
  configs: SlotConfig[],
  counts: TeamSlotCounts,
): number {
  let sum = 0;
  for (const c of configs) {
    const cur = currentCount(teamId, c.id, counts);
    const max = effectiveMaxForTeam(teamId, c.id, c, counts);
    sum += Math.max(0, max - cur);
  }
  return sum;
}

export function leagueSlotsRemaining(configs: SlotConfig[], counts: TeamSlotCounts): number {
  let s = 0;
  for (const c of configs) {
    let total = 0;
    for (const tid of TEAM_IDS) {
      total += currentCount(tid, c.id, counts);
    }
    s += Math.max(0, c.leagueTotal - total);
  }
  return s;
}

/** Sum of bracket counts for this team (one player can add several across sports). */
export function teamTotalFilledSlots(
  teamId: string,
  configs: SlotConfig[],
  counts: TeamSlotCounts,
): number {
  let s = 0;
  for (const c of configs) {
    s += currentCount(teamId, c.id, counts);
  }
  return s;
}

/** Slots still needed to reach each bracket’s minimum (sum of shortfalls). */
export function teamSlotsShortOfMin(
  teamId: string,
  configs: SlotConfig[],
  counts: TeamSlotCounts,
): number {
  let s = 0;
  for (const c of configs) {
    const cur = currentCount(teamId, c.id, counts);
    s += Math.max(0, c.minPerTeam - cur);
  }
  return s;
}
