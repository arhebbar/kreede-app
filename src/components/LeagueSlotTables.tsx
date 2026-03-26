import { useMemo } from "react";
import type { SlotConfig, Team, TeamSlotCounts } from "../types";
import { LEVEL_ROW_ORDER, SPORT_COL_ORDER } from "../data/kreede2026Slots";
import {
  currentCount,
  effectiveMaxForTeam,
  teamSlotsShortOfMin,
  teamTotalFilledSlots,
} from "../lib/slotEngine";
import { formatPurseLines } from "../lib/moneyInr";

function configMap(configs: SlotConfig[]): Map<string, SlotConfig> {
  const m = new Map<string, SlotConfig>();
  for (const c of configs) m.set(`${c.sport}|${c.levelKey}`, c);
  return m;
}

function MinSportTable({
  sport,
  m,
}: {
  sport: string;
  m: Map<string, SlotConfig>;
}) {
  return (
    <div className="sport-table-block">
      <h4 className="sport-table-title">{sport}</h4>
      <table className="matrix-table matrix-table-compact sport-one-table">
        <thead>
          <tr>
            <th scope="col">Level</th>
            <th scope="col">Min</th>
          </tr>
        </thead>
        <tbody>
          {LEVEL_ROW_ORDER.map(({ key, label }) => {
            const c = m.get(`${sport}|${key}`);
            return (
              <tr key={key}>
                <th scope="row">{label}</th>
                <td>{c != null ? c.minPerTeam : "—"}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

export function MinSlotsMatrix({ configs }: { configs: SlotConfig[] }) {
  const m = useMemo(() => configMap(configs), [configs]);

  return (
    <div className="card matrix-card">
      <h2>Min slots required (per team)</h2>
      <p className="hint" style={{ marginTop: 0 }}>
        One table per sport; all levels are listed in that sport&apos;s table.
      </p>
      <div className="sport-tables-wrap">
        {SPORT_COL_ORDER.map((sport) => (
          <MinSportTable key={sport} sport={sport} m={m} />
        ))}
      </div>
    </div>
  );
}

function TeamSportTable({
  team,
  sport,
  m,
  counts,
}: {
  team: Team;
  sport: string;
  m: Map<string, SlotConfig>;
  counts: TeamSlotCounts;
}) {
  return (
    <div className="sport-table-block">
      <h4 className="sport-table-title">{sport}</h4>
      <table className="matrix-table matrix-table-compact sport-one-table">
        <thead>
          <tr>
            <th scope="col">Level</th>
            <th scope="col">Filled / min</th>
          </tr>
        </thead>
        <tbody>
          {LEVEL_ROW_ORDER.map(({ key, label }) => {
            const c = m.get(`${sport}|${key}`);
            if (!c) {
              return (
                <tr key={key}>
                  <th scope="row">{label}</th>
                  <td>—</td>
                </tr>
              );
            }
            const cur = currentCount(team.id, c.id, counts);
            const effMax = effectiveMaxForTeam(team.id, c.id, c, counts);
            return (
              <tr key={key}>
                <th scope="row">{label}</th>
                <td
                  title={`${cur} filled of ${c.minPerTeam} min · league cap ${c.leagueTotal}, effective max ${effMax}`}
                >
                  {cur}/{c.minPerTeam}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

export function TeamSlotsMatrix({
  team,
  configs,
  counts,
}: {
  team: Team;
  configs: SlotConfig[];
  counts: TeamSlotCounts;
}) {
  const m = useMemo(() => configMap(configs), [configs]);
  const pl = useMemo(() => formatPurseLines(team), [team]);
  const rosterStats = useMemo(() => {
    const filled = teamTotalFilledSlots(team.id, configs, counts);
    const shortOfMin = teamSlotsShortOfMin(team.id, configs, counts);
    return { filled, shortOfMin };
  }, [team.id, configs, counts]);

  return (
    <div className="card matrix-card team-matrix-card">
      <h3>{team.name}</h3>
      <div className="team-purse-block">
        <p className="purse-line">
          Original Purse: <strong>{pl.originalShort}</strong>
        </p>
        <p className="purse-line">
          Used: <strong>{pl.usedShort}</strong>
        </p>
        <p className="purse-line">
          Remaining: <strong>{pl.remainingShort}</strong>
        </p>
      </div>
      <div className="team-roster-summary">
        <p>
          <strong>Slots filled</strong> (sold players × each sport/level slot):{" "}
          <span className="roster-stat-num">{rosterStats.filled}</span>
        </p>
        <p>
          <strong>To be filled</strong> (still short of bracket minimums):{" "}
          <span className="roster-stat-num">{rosterStats.shortOfMin}</span>
        </p>
      </div>
      <p className="hint roster-hint">
        Each cell is filled vs minimum for that bracket. One player can add several filled
        counts across sports.
      </p>
      <div className="sport-tables-wrap">
        {SPORT_COL_ORDER.map((sport) => (
          <TeamSportTable
            key={sport}
            team={team}
            sport={sport}
            m={m}
            counts={counts}
          />
        ))}
      </div>
    </div>
  );
}
