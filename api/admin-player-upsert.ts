import { createClient } from "@supabase/supabase-js";

type PlayerSportInput = {
  sport: string;
  levelKey: string;
};

type Body = {
  mode: "add" | "edit";
  playerId: string;
  name: string;
  membershipNo: string | null;
  sports: PlayerSportInput[];
};

export default async function handler(req: any, res: any) {
  if (req.method !== "POST") {
    res.status(405).json({ error: "Method not allowed" });
    return;
  }

  const url = process.env.SUPABASE_URL;
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !serviceKey) {
    res.status(500).json({ error: "Supabase env vars missing" });
    return;
  }

  const body = (req.body ?? {}) as Body;
  if (!body.playerId || !body.name || !Array.isArray(body.sports)) {
    res.status(400).json({ error: "Invalid payload" });
    return;
  }

  const sb = createClient(url, serviceKey, { auth: { persistSession: false } });

  try {
    const levelsResp = await sb
      .from("sport_levels")
      .select("id,level_key,sports(name)")
      .returns<Array<{ id: string; level_key: string; sports: { name: string } | null }>>();
    if (levelsResp.error) throw levelsResp.error;

    const levelIdBySportLevel = new Map<string, string>();
    for (const row of levelsResp.data ?? []) {
      const sport = row.sports?.name?.trim() ?? "";
      if (!sport) continue;
      levelIdBySportLevel.set(`${sport}|${row.level_key}`, row.id);
    }

    const relRows: Array<{ player_id: string; sport_level_id: string }> = [];
    for (const s of body.sports) {
      const levelId = levelIdBySportLevel.get(`${s.sport}|${s.levelKey}`);
      if (!levelId) continue;
      relRows.push({ player_id: body.playerId, sport_level_id: levelId });
    }
    if (relRows.length === 0) {
      res.status(400).json({ error: "At least one valid sport-level is required" });
      return;
    }

    if (body.mode === "add") {
      const ins = await sb.from("players").insert({
        id: body.playerId,
        name: body.name,
        membership_no: body.membershipNo,
        status: "unsold",
        buy_price: null,
        team_id: null,
      });
      if (ins.error) throw ins.error;
    } else {
      const upd = await sb
        .from("players")
        .update({
          name: body.name,
          membership_no: body.membershipNo,
        })
        .eq("id", body.playerId);
      if (upd.error) throw upd.error;
    }

    const del = await sb.from("player_sport_levels").delete().eq("player_id", body.playerId);
    if (del.error) throw del.error;

    const insRel = await sb.from("player_sport_levels").insert(relRows);
    if (insRel.error) throw insRel.error;

    res.status(200).json({ ok: true });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : String(err) });
  }
}
