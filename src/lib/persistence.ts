import type { Player, Sale, Team } from "../types";
import type { RegistrationRow } from "./parseRegistrations";

const STORAGE_KEY = "kreede-auction-state-v4";

export type PersistedV4 = {
  version: 4;
  players: Player[];
  registrations: SerializedRegistration[];
  teams: Team[];
  sales: Sale[];
  startingPurse: number;
};

type SerializedRegistration = {
  key: string;
  name: string;
  membershipNo: string | null;
  dob: string | null;
  photoUrl: string | null;
  sportsList: string | null;
  levelsText: string | null;
};

function serializeRegistrations(m: Map<string, RegistrationRow>): SerializedRegistration[] {
  return [...m.entries()].map(([key, r]) => ({
    key,
    name: r.name,
    membershipNo: r.membershipNo,
    dob: r.dob ? r.dob.toISOString() : null,
    photoUrl: r.photoUrl,
    sportsList: r.sportsList,
    levelsText: r.levelsText,
  }));
}

function deserializeRegistrations(rows: SerializedRegistration[]): Map<string, RegistrationRow> {
  const m = new Map<string, RegistrationRow>();
  for (const r of rows) {
    m.set(r.key, {
      key: r.key,
      name: r.name,
      membershipNo: r.membershipNo,
      dob: r.dob ? new Date(r.dob) : null,
      photoUrl: r.photoUrl,
      sportsList: r.sportsList,
      levelsText: r.levelsText,
    });
  }
  return m;
}

export function loadPersistedState(): Omit<PersistedV4, "version"> | null {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const o = JSON.parse(raw) as PersistedV4;
    if (o.version !== 4) return null;
    return {
      players: o.players ?? [],
      registrations: o.registrations ?? [],
      teams: o.teams ?? [],
      sales: o.sales ?? [],
      startingPurse: o.startingPurse ?? 500_000,
    };
  } catch {
    return null;
  }
}

export type PersistPayload = {
  players: Player[];
  registrations: Map<string, RegistrationRow> | null;
  teams: Team[];
  sales: Sale[];
  startingPurse: number;
};

export function buildPersistedV4(payload: PersistPayload): PersistedV4 {
  return {
    version: 4,
    players: payload.players,
    registrations: payload.registrations
      ? serializeRegistrations(payload.registrations)
      : [],
    teams: payload.teams,
    sales: payload.sales,
    startingPurse: payload.startingPurse,
  };
}

export function serializePersistedJson(payload: PersistPayload, pretty = true): string {
  const data = buildPersistedV4(payload);
  return pretty ? JSON.stringify(data, null, 2) : JSON.stringify(data);
}

export function savePersistedState(payload: PersistPayload): void {
  try {
    const data = buildPersistedV4(payload);
    localStorage.setItem(STORAGE_KEY, JSON.stringify(data));
  } catch {
    /* quota or private mode */
  }
}

export function registrationsFromSerialized(
  rows: SerializedRegistration[] | undefined,
): Map<string, RegistrationRow> | null {
  if (!rows || rows.length === 0) return null;
  return deserializeRegistrations(rows);
}
