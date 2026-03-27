import { createClient } from "@supabase/supabase-js";
import { TEAM_DEF } from "../src/constants/teams";
import { getSlotConfigs } from "../src/data/kreede2026Slots";
import { parseAuctionSheetBuffer } from "../src/lib/parseAuctionSheet";
import { parseConsolidatedSalesFromBuffer } from "../src/lib/consolidatedSheet";
import { displayName, normalizePlayerKey } from "../src/lib/normalize";
import { parseRegistrationsBuffer, registrationAge } from "../src/lib/parseRegistrations";
import { canonicalLevelFromAuction, normalizeSportName } from "../src/lib/sportSlotLogic";

type ReqBody = {
  auctionBase64?: string;
};

function decodeBase64ToArrayBuffer(base64: string): ArrayBuffer {
  const b = Buffer.from(base64, "base64");
  return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength);
}

function extFromContentType(ct: string | null): string {
  const v = (ct ?? "").toLowerCase();
  if (v.includes("png")) return "png";
  if (v.includes("webp")) return "webp";
  if (v.includes("gif")) return "gif";
  return "jpg";
}

async function fetchPhotoBytes(url: string): Promise<{ bytes: Uint8Array; contentType: string | null }> {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`photo fetch failed (${res.status})`);
  const arr = new Uint8Array(await res.arrayBuffer());
  return { bytes: arr, contentType: res.headers.get("content-type") };
}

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

  const body = (req.body ?? {}) as ReqBody;
  if (!body.auctionBase64) {
    res.status(400).json({ error: "Consolidated workbook is required" });
    return;
  }

  const sb = createClient(url, serviceKey, { auth: { persistSession: false } });
  const refDate = new Date();
  const teams = TEAM_DEF.map((t) => ({
    id: t.id,
    name: t.name,
    owner_name: null as string | null,
  }));

  const importRun = await sb
    .from("import_runs")
    .insert({ status: "running", source: "setup-upload" })
    .select("id")
    .single();
  const runId = importRun.data?.id ?? null;

  try {
    const auctionBuf = decodeBase64ToArrayBuffer(body.auctionBase64);

    await sb.from("teams").upsert(teams, { onConflict: "id" });

    const slotConfigs = getSlotConfigs();
    const sportNames = [...new Set(slotConfigs.map((x) => normalizeSportName(x.sport)))];
    await sb.from("sports").upsert(sportNames.map((name) => ({ name })), { onConflict: "name" });

    const sportsRowsResp = await sb.from("sports").select("id,name");
    if (sportsRowsResp.error) throw sportsRowsResp.error;
    const sportIdByName = new Map(
      (sportsRowsResp.data ?? []).map((r) => [normalizeSportName(r.name), r.id] as const),
    );

    const sportLevelRows = slotConfigs
      .map((c) => {
        const sportId = sportIdByName.get(normalizeSportName(c.sport));
        if (!sportId) return null;
        return {
          sport_id: sportId,
          level_key: c.levelKey,
          level_label: c.levelLabel,
          min_requirement: c.minPerTeam,
          max_per_team: c.maxPerTeam,
          league_total: c.leagueTotal,
        };
      })
      .filter((x): x is NonNullable<typeof x> => x != null);
    await sb.from("sport_levels").upsert(sportLevelRows, { onConflict: "sport_id,level_key" });

    const levelResp = await sb
      .from("sport_levels")
      .select("id,level_key,sports(name)")
      .returns<Array<{ id: string; level_key: string; sports: { name: string } | null }>>();
    if (levelResp.error) throw levelResp.error;
    const levelIdBySportLevel = new Map<string, string>();
    for (const row of levelResp.data ?? []) {
      const sportName = normalizeSportName(row.sports?.name ?? "");
      if (!sportName) continue;
      levelIdBySportLevel.set(`${sportName}|${row.level_key}`, row.id);
    }

    // Single-file mode: parse registrations details from the same consolidated workbook.
    const regMap = parseRegistrationsBuffer(auctionBuf, refDate);
    const players = parseAuctionSheetBuffer(auctionBuf, regMap, refDate);
    const parsedSales = parseConsolidatedSalesFromBuffer({
      buffer: auctionBuf,
      teams: TEAM_DEF.map((t) => ({ id: t.id, name: t.name, purse: 0, startingPurse: 0 })),
    }).sales;

    const latestSaleByPlayer = new Map<string, { teamId: string; amount: number }>();
    for (const s of parsedSales.sort((a, b) => a.at - b.at)) {
      latestSaleByPlayer.set(s.playerId, { teamId: s.teamId, amount: s.amount });
    }

    const playerRows: Array<{
      id: string;
      name: string;
      dob: string | null;
      membership_no: string | null;
      photo_path: string | null;
      photo_url: string | null;
      status: "sold" | "unsold";
      buy_price: number | null;
      team_id: string | null;
    }> = [];

    for (const p of players) {
      const reg = regMap.get(p.id);
      const sale = latestSaleByPlayer.get(p.id);
      let photoPath: string | null = null;
      let photoUrl: string | null = p.photoUrl ?? null;

      if (p.photoUrl) {
        try {
          const { bytes, contentType } = await fetchPhotoBytes(p.photoUrl);
          const ext = extFromContentType(contentType);
          photoPath = `players/${p.id}.${ext}`;
          const up = await sb.storage
            .from("player-photos")
            .upload(photoPath, bytes, { upsert: true, contentType: contentType ?? undefined });
          if (!up.error) {
            photoUrl = sb.storage.from("player-photos").getPublicUrl(photoPath).data.publicUrl;
          }
        } catch {
          // Keep existing URL when mirroring fails.
        }
      }

      playerRows.push({
        id: p.id,
        name: displayName(p.name),
        dob: reg?.dob ? reg.dob.toISOString().slice(0, 10) : null,
        membership_no: p.membershipNo ?? null,
        photo_path: photoPath,
        photo_url: photoUrl,
        status: sale ? "sold" : "unsold",
        buy_price: sale?.amount ?? null,
        team_id: sale?.teamId ?? null,
      });
    }

    await sb.from("players").upsert(playerRows, { onConflict: "id" });

    const playerIds = playerRows.map((p) => p.id);
    if (playerIds.length > 0) {
      await sb.from("player_sport_levels").delete().in("player_id", playerIds);
      const relRows: Array<{ player_id: string; sport_level_id: string }> = [];
      for (const p of players) {
        const seen = new Set<string>();
        for (const se of p.sports) {
          const levelKey = canonicalLevelFromAuction(se.level);
          if (!levelKey) continue;
          const k = `${normalizeSportName(se.sport)}|${levelKey}`;
          const levelId = levelIdBySportLevel.get(k);
          if (!levelId || seen.has(levelId)) continue;
          seen.add(levelId);
          relRows.push({ player_id: p.id, sport_level_id: levelId });
        }
      }
      if (relRows.length > 0) {
        await sb.from("player_sport_levels").insert(relRows);
      }
    }

    await sb.from("sales").delete().neq("id", "00000000-0000-0000-0000-000000000000");
    if (parsedSales.length > 0) {
      await sb.from("sales").insert(
        parsedSales.map((s) => ({
          player_id: normalizePlayerKey(s.playerId),
          team_id: s.teamId,
          amount: s.amount,
          sold_at: new Date(s.at).toISOString(),
        })),
      );
    }

    if (runId) {
      await sb
        .from("import_runs")
        .update({ status: "completed", rows_processed: playerRows.length, finished_at: new Date().toISOString() })
        .eq("id", runId);
    }
    res.status(200).json({
      ok: true,
      players: playerRows.length,
      sales: parsedSales.length,
      timestamp: new Date().toISOString(),
    });
  } catch (err) {
    if (runId) {
      await sb
        .from("import_runs")
        .update({
          status: "failed",
          error_text: err instanceof Error ? err.message : String(err),
          finished_at: new Date().toISOString(),
        })
        .eq("id", runId);
    }
    res.status(500).json({ error: err instanceof Error ? err.message : String(err) });
  }
}
