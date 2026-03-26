export type SportEntry = {
  sport: string;
  level: string;
};

export type Player = {
  id: string;
  name: string;
  photoUrl: string | null;
  age: number | null;
  membershipNo: string | null;
  sports: SportEntry[];
  registrationLevelsText: string | null;
};

export type Team = {
  id: string;
  name: string;
  purse: number;
  startingPurse: number;
};

export type Sale = {
  playerId: string;
  teamId: string;
  amount: number;
  at: number;
};

export type SportLevelRow = {
  sport: string;
  level: string;
  slots: number;
};

/** Static rules for a (sport, level) bucket across the league. */
export type SlotConfig = {
  id: string;
  sport: string;
  levelKey: string;
  levelLabel: string;
  minPerTeam: number;
  maxPerTeam: number;
  /** Sum of roster counts across all teams must not exceed this. */
  leagueTotal: number;
};

/** Per-team counts per bucket id (sport|levelKey). */
export type TeamSlotCounts = Record<string, Record<string, number>>;
