import type { Player, Sale, Team } from "../../types";
import { canonicalLevelFromAuction, normalizeSportName } from "../sportSlotLogic";
import { getSupabaseBrowserClient } from "./client";

export type SupabaseSnapshot = {
  teams: Team[];
  players: Player[];
  sales: Sale[];
};

export async function loadSnapshotFromSupabase(): Promise<SupabaseSnapshot | null> {
  const sb = getSupabaseBrowserClient();
  if (!sb) return null;

  const [teamsRes, playersRes, levelsRes, relRes, salesRes] = await Promise.all([
    sb.from("teams").select("id,name").order("name"),
    sb
      .from("players")
      .select("id,name,membership_no,photo_url,buy_price,status,team_id,dob")
      .order("name"),
    sb
      .from("sport_levels")
      .select("id,level_key,level_label,sports(name)")
      .returns<Array<{ id: string; level_key: string; level_label: string; sports: { name: string } | null }>>(),
    sb
      .from("player_sport_levels")
      .select("player_id,sport_level_id")
      .returns<Array<{ player_id: string; sport_level_id: string }>>(),
    sb
      .from("sales")
      .select("id,player_id,team_id,amount,sold_at")
      .order("sold_at", { ascending: true })
      .returns<Array<{ id: string; player_id: string; team_id: string; amount: number; sold_at: string }>>(),
  ]);

  if (teamsRes.error || playersRes.error || levelsRes.error || relRes.error || salesRes.error) {
    throw new Error(
      teamsRes.error?.message ??
        playersRes.error?.message ??
        levelsRes.error?.message ??
        relRes.error?.message ??
        salesRes.error?.message ??
        "Could not load Supabase snapshot",
    );
  }

  const teams: Team[] = (teamsRes.data ?? []).map((t) => ({
    id: t.id,
    name: t.name,
    purse: 0,
    startingPurse: 0,
  }));

  const levelById = new Map<
    string,
    { sport: string; levelLabel: string; levelKey: string }
  >();
  for (const l of levelsRes.data ?? []) {
    const sport = normalizeSportName(l.sports?.name ?? "");
    if (!sport) continue;
    levelById.set(l.id, {
      sport,
      levelLabel: l.level_label,
      levelKey: l.level_key,
    });
  }

  const playerSports = new Map<string, Array<{ sport: string; level: string }>>();
  for (const rel of relRes.data ?? []) {
    const level = levelById.get(rel.sport_level_id);
    if (!level) continue;
    const arr = playerSports.get(rel.player_id) ?? [];
    arr.push({ sport: level.sport, level: level.levelLabel });
    playerSports.set(rel.player_id, arr);
  }

  const players: Player[] = (playersRes.data ?? []).map((p) => ({
    id: p.id,
    name: p.name,
    age: p.dob ? Math.max(0, Math.floor((Date.now() - new Date(p.dob).getTime()) / (365.25 * 86400000))) : null,
    membershipNo: p.membership_no ?? null,
    photoUrl: p.photo_url ?? null,
    sports: playerSports.get(p.id) ?? [],
    registrationLevelsText: null,
  }));

  const sales: Sale[] = (salesRes.data ?? []).map((s) => ({
    playerId: s.player_id,
    teamId: s.team_id,
    amount: s.amount,
    at: new Date(s.sold_at).getTime(),
  }));

  // recompute team purse/starting from sales where possible based on players.buy_price.
  const spentByTeam = new Map<string, number>();
  for (const s of sales) {
    spentByTeam.set(s.teamId, (spentByTeam.get(s.teamId) ?? 0) + s.amount);
  }
  const starting = 60_000_000;
  for (const t of teams) {
    t.startingPurse = starting;
    t.purse = starting - (spentByTeam.get(t.id) ?? 0);
  }

  // Cleanup any unexpected invalid levels
  for (const p of players) {
    p.sports = p.sports.filter((x) => canonicalLevelFromAuction(x.level) != null);
  }

  return { teams, players, sales };
}

