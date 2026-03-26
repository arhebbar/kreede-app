import type { SlotConfig } from "../types";

function cfg(
  sport: string,
  levelLabel: string,
  levelKey: string,
  minPerTeam: number,
  maxPerTeam: number,
  leagueTotal: number,
): SlotConfig {
  return {
    id: `${sport}|${levelKey}`,
    sport,
    levelKey,
    levelLabel,
    minPerTeam,
    maxPerTeam,
    leagueTotal,
  };
}

/**
 * Per-team min/max and league-wide cap (sum of roster counts across teams for that bucket).
 * League totals follow KREEDE 2026 sheet; Challenger max per team capped at 24 as in rules.
 */
export function getSlotConfigs(): SlotConfig[] {
  return [
    cfg("Badminton", "Titan", "titan", 2, 2, 8),
    cfg("Badminton", "Warrior +", "warrior+", 1, 2, 5),
    cfg("Badminton", "Warrior", "warrior", 2, 3, 10),
    cfg("Badminton", "Challenger +", "challenger+", 3, 4, 13),
    cfg("Badminton", "Challenger", "challenger", 5, 24, 39),

    cfg("Table Tennis", "Titan", "titan", 2, 2, 8),
    cfg("Table Tennis", "Warrior +", "warrior+", 2, 2, 8),
    cfg("Table Tennis", "Warrior", "warrior", 2, 2, 8),
    cfg("Table Tennis", "Challenger +", "challenger+", 2, 2, 8),
    cfg("Table Tennis", "Challenger", "challenger", 2, 24, 30),

    cfg("Tennis", "Titan", "titan", 2, 2, 8),
    cfg("Tennis", "Warrior", "warrior", 2, 2, 8),
    cfg("Tennis", "Challenger +", "challenger+", 2, 2, 8),
    cfg("Tennis", "Challenger", "challenger", 1, 3, 9),

    cfg("Snooker", "Titan", "titan", 1, 1, 4),
    cfg("Snooker", "Warrior +", "warrior+", 2, 3, 9),
    cfg("Snooker", "Warrior", "warrior", 1, 2, 6),
    cfg("Snooker", "Challenger", "challenger", 1, 4, 13),

    cfg("Pickleball", "Titan", "titan", 2, 3, 9),
    cfg("Pickleball", "Challenger", "challenger", 10, 24, 65),
  ];
}

/** Row order for matrix tables (only levels that exist in at least one sport). */
export const LEVEL_ROW_ORDER: { key: string; label: string }[] = [
  { key: "titan", label: "Titan" },
  { key: "warrior+", label: "Warrior +" },
  { key: "warrior", label: "Warrior" },
  { key: "challenger+", label: "Challenger +" },
  { key: "challenger", label: "Challenger" },
];

export const SPORT_COL_ORDER = [
  "Badminton",
  "Table Tennis",
  "Tennis",
  "Snooker",
  "Pickleball",
] as const;
