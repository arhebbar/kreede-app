import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { Player, Sale, Team } from "./types";
import { TEAM_DEF } from "./constants/teams";
import { parseAuctionSheetBuffer } from "./lib/parseAuctionSheet";
import { parseRegistrationsBuffer, type RegistrationRow } from "./lib/parseRegistrations";
import { displayName } from "./lib/normalize";
import { initials, photoUrlForDisplay } from "./lib/drive";
import { getSlotConfigs, LEVEL_ROW_ORDER, SPORT_COL_ORDER } from "./data/kreede2026Slots";
import { matchesSportLevelFilter } from "./lib/playerFilter";
import { canonicalLevelFromAuction, normalizeSportName } from "./lib/sportSlotLogic";
import {
  currentCount,
  leagueSlotsRemaining,
  replaySlotCountsFromSales,
  tryAssignPlayerToTeam,
} from "./lib/slotEngine";
import {
  loadPersistedState,
  registrationsFromSerialized,
  savePersistedState,
  serializePersistedJson,
  type PersistPayload,
} from "./lib/persistence";
import {
  chooseAndStoreBackupFile,
  clearStoredBackupHandle,
  downloadJsonFile,
  fileSystemAccessSupported,
  getStoredBackupHandle,
  tryWriteLinkedBackupFile,
} from "./lib/fileBackup";
import {
  downloadConsolidatedUpdate,
  parseConsolidatedSalesFromBuffer,
  parseConsolidatedTotalPlayersFromBuffer,
  updateConsolidatedSheetBuffer,
} from "./lib/consolidatedSheet";
import {
  chooseAndStoreConsolidatedFile,
  clearStoredConsolidatedHandle,
  fileSystemAccessSupported as consolidatedFsaSupported,
  getStoredConsolidatedHandle,
  readLinkedConsolidatedFile,
  tryWriteLinkedConsolidatedFile,
} from "./lib/consolidatedSheetLink";
import { MinSlotsMatrix } from "./components/LeagueSlotTables";
import { formatInrCompact, parseBidInput } from "./lib/moneyInr";

const DEFAULT_STARTING_PURSE = 60_000_000;
const ACTIONS_PASSWORD = "kreede123";
const SESSION_UNLOCK_KEY = "kreede-actions-unlocked";

function roundMoney(n: number): number {
  return Math.round(n * 100) / 100;
}

function sameSale(a: Sale, b: Sale): boolean {
  return a.playerId === b.playerId && a.at === b.at;
}

function defaultTeams(purse: number): Team[] {
  return TEAM_DEF.map((t) => ({
    id: t.id,
    name: t.name,
    purse,
    startingPurse: purse,
  }));
}

function computeTeamsForSales(purse: number, salesList: Sale[]): Team[] {
  return defaultTeams(purse).map((t) => ({
    ...t,
    purse: roundMoney(
      t.purse -
        salesList
          .filter((s) => s.teamId === t.id)
          .reduce((a, x) => a + x.amount, 0),
    ),
  }));
}

function shortTeamLabel(team: Team): string {
  if (team.id.includes("flying-falcons")) return "Falcons";
  if (team.id.includes("royal-inspirers")) return "Inspirers";
  if (team.id.includes("rashtrakutas")) return "Rashtrakutas";
  if (team.id.includes("griffins")) return "Griffins";
  return team.name;
}

export function App() {
  const [refDate] = useState(() => new Date());
  const [hydrated, setHydrated] = useState(false);
  const [registrations, setRegistrations] = useState<Map<string, RegistrationRow> | null>(
    null,
  );
  const [auctionBuffer, setAuctionBuffer] = useState<ArrayBuffer | null>(null);
  const [players, setPlayers] = useState<Player[]>([]);

  const [startingPurse, setStartingPurse] = useState(DEFAULT_STARTING_PURSE);
  const [teams, setTeams] = useState<Team[]>(() => defaultTeams(DEFAULT_STARTING_PURSE));
  const [sales, setSales] = useState<Sale[]>([]);

  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [photoLightboxUrl, setPhotoLightboxUrl] = useState<string | null>(null);
  const [sportPlayersSport, setSportPlayersSport] = useState<string | null>(null);
  const [bidAmount, setBidAmount] = useState("");
  const [bidTeamId, setBidTeamId] = useState<string>("team-flying-falcons");
  const [filterSport, setFilterSport] = useState("");
  const [filterLevel, setFilterLevel] = useState("");
  const [filter, setFilter] = useState("");
  const [tab, setTab] = useState<"unsold" | "sold">("unsold");
  const [error, setError] = useState<string | null>(null);
  const [bidConfirm, setBidConfirm] = useState<{ amount: number; summary: string } | null>(
    null,
  );
  const [backupFileLinked, setBackupFileLinked] = useState(false);
  const [consolidatedFileLinked, setConsolidatedFileLinked] = useState(false);
  const [consolidatedBaseBuffer, setConsolidatedBaseBuffer] = useState<ArrayBuffer | null>(
    null,
  );
  const consolidatedWriteBusyRef = useRef(false);
  const baseSalesSourceBufferRef = useRef<ArrayBuffer | null>(null);
  const [baseSales, setBaseSales] = useState<Sale[] | null>(null);
  const [consolidatedTotalPlayers, setConsolidatedTotalPlayers] = useState<number>(0);
  const [editingSale, setEditingSale] = useState<Sale | null>(null);
  const [editTeamId, setEditTeamId] = useState("");
  const [editAmountText, setEditAmountText] = useState("");
  const [editConfirm, setEditConfirm] = useState<{ amount: number; summary: string } | null>(null);
  const [saleEditError, setSaleEditError] = useState<string | null>(null);
  const [page, setPage] = useState<"setup" | "dashboard" | "auction">("dashboard");
  const [showSlotRules, setShowSlotRules] = useState(false);
  const [actionsUnlocked, setActionsUnlocked] = useState<boolean>(() => {
    try {
      return window.sessionStorage.getItem(SESSION_UNLOCK_KEY) === "1";
    } catch {
      return false;
    }
  });
  const [authOpen, setAuthOpen] = useState(false);
  const [authPassword, setAuthPassword] = useState("");
  const [authError, setAuthError] = useState<string | null>(null);
  const [pendingProtectedPage, setPendingProtectedPage] = useState<"setup" | "auction">("setup");

  const resetAuctionStateFromWorkbook = useCallback(
    (buf: ArrayBuffer) => {
      setError(null);

      setAuctionBuffer(buf);
      setConsolidatedBaseBuffer(buf);

      const parsed = parseConsolidatedSalesFromBuffer({ buffer: buf, teams });
      const totalPlayersParsed = parseConsolidatedTotalPlayersFromBuffer({ buffer: buf });
      setConsolidatedTotalPlayers(totalPlayersParsed.totalPlayers);
      setBaseSales(parsed.hasConsolidatedColumns ? parsed.sales : null);
      baseSalesSourceBufferRef.current = parsed.hasConsolidatedColumns ? buf : null;

      if (parsed.hasConsolidatedColumns) {
        setSales(parsed.sales);
        setTeams(computeTeamsForSales(startingPurse, parsed.sales));
      } else {
        setSales([]);
        setTeams(defaultTeams(startingPurse));
      }

      setTab("unsold");
      setSelectedId(null);
      setBidAmount("");
      setBidConfirm(null);
      setEditingSale(null);
      setEditTeamId("");
      setEditAmountText("");
      setEditConfirm(null);
      setSaleEditError(null);
    },
    [startingPurse, teams],
  );

  const onResetSalesFromFile = useCallback(async () => {
    setError(null);
    try {
      if (consolidatedFileLinked) {
        const h = await getStoredConsolidatedHandle();
        if (!h) throw new Error("Consolidated sheet is not linked.");
        const buf = await readLinkedConsolidatedFile(h);
        resetAuctionStateFromWorkbook(buf);
        return;
      }

      if (!consolidatedBaseBuffer) {
        setError("Upload (or link) the consolidated sheet first.");
        return;
      }

      resetAuctionStateFromWorkbook(consolidatedBaseBuffer);
    } catch (e) {
      if (e instanceof DOMException && e.name === "AbortError") return;
      setError(e instanceof Error ? e.message : "Could not reset from workbook.");
    }
  }, [
    consolidatedBaseBuffer,
    consolidatedFileLinked,
    resetAuctionStateFromWorkbook,
  ]);

  useEffect(() => {
    const p = loadPersistedState();
    if (p) {
      if (p.players.length > 0) setPlayers(p.players);
      const regs = registrationsFromSerialized(p.registrations);
      if (regs && regs.size > 0) setRegistrations(regs);
      if (p.teams.length > 0) {
        setTeams(p.teams);
        setStartingPurse(p.teams[0]!.startingPurse);
      } else {
        setStartingPurse(p.startingPurse);
      }
      if (p.sales.length > 0) setSales(p.sales);
    }
    setHydrated(true);
    void getStoredBackupHandle().then((h) => setBackupFileLinked(h != null));
    void (async () => {
      const h = await getStoredConsolidatedHandle();
      if (!h) return;
      setConsolidatedFileLinked(true);
      const buf = await readLinkedConsolidatedFile(h);
      setConsolidatedBaseBuffer(buf);
      // Use the linked consolidated workbook as the auction input source.
      setAuctionBuffer(buf);
    })().catch((e) => {
      console.warn("Consolidated sheet link:", e);
      setConsolidatedFileLinked(false);
    });
  }, []);

  useEffect(() => {
    if (tab !== "sold") {
      setEditingSale(null);
      setEditConfirm(null);
      setSaleEditError(null);
    }
  }, [tab]);

  useEffect(() => {
    if (!photoLightboxUrl) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setPhotoLightboxUrl(null);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [photoLightboxUrl]);

  useEffect(() => {
    if (!sportPlayersSport) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setSportPlayersSport(null);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [sportPlayersSport]);

  // Parse the pre-auction "Sold/Unsold + Team + Amount" columns from the base XLSX.
  // We treat these as initial sales so Dashboard/Recent Sales reflect the workbook state.
  useEffect(() => {
    if (!consolidatedBaseBuffer) return;
    if (baseSalesSourceBufferRef.current === consolidatedBaseBuffer) return;

    try {
      const parsed = parseConsolidatedSalesFromBuffer({
        buffer: consolidatedBaseBuffer,
        teams,
      });
      const totalPlayersParsed = parseConsolidatedTotalPlayersFromBuffer({
        buffer: consolidatedBaseBuffer,
      });
      setConsolidatedTotalPlayers(totalPlayersParsed.totalPlayers);
      baseSalesSourceBufferRef.current = consolidatedBaseBuffer;
      setBaseSales(parsed.hasConsolidatedColumns ? parsed.sales : null);

      // Only auto-initialize when the app has no sales yet.
      // After user interactions, they can revert using the dedicated button.
      if (parsed.hasConsolidatedColumns && sales.length === 0) {
        setSales(parsed.sales);
        setTeams(computeTeamsForSales(startingPurse, parsed.sales));
      }
    } catch (e) {
      console.warn("Parse consolidated sales:", e);
      baseSalesSourceBufferRef.current = consolidatedBaseBuffer;
      setBaseSales(null);
    }
  }, [consolidatedBaseBuffer, teams, startingPurse, sales.length]);

  const persistPayload = useMemo(
    (): PersistPayload => ({
      players,
      registrations,
      teams,
      sales,
      startingPurse,
    }),
    [players, registrations, teams, sales, startingPurse],
  );

  useEffect(() => {
    if (!hydrated) return;
    const t = window.setTimeout(() => {
      savePersistedState(persistPayload);
      const json = serializePersistedJson(persistPayload, true);
      void tryWriteLinkedBackupFile(json).catch((err) => {
        console.warn("Disk backup:", err);
      });
    }, 450);
    return () => window.clearTimeout(t);
  }, [hydrated, persistPayload]);

  useEffect(() => {
    if (!hydrated) return;
    if (!consolidatedFileLinked) return;
    if (!consolidatedBaseBuffer) return;
    const t = window.setTimeout(async () => {
      if (consolidatedWriteBusyRef.current) return;
      consolidatedWriteBusyRef.current = true;
      try {
        const { updatedBuffer } = updateConsolidatedSheetBuffer({
          buffer: consolidatedBaseBuffer,
          sales,
          teams,
        });
        await tryWriteLinkedConsolidatedFile(updatedBuffer);
      } catch (err) {
        console.warn("Consolidated sheet update:", err);
      } finally {
        consolidatedWriteBusyRef.current = false;
      }
    }, 450);
    return () => window.clearTimeout(t);
  }, [hydrated, consolidatedFileLinked, consolidatedBaseBuffer, sales, teams]);

  const onChooseConsolidatedFile = useCallback(async () => {
    setError(null);
    try {
      const h = await chooseAndStoreConsolidatedFile();
      if (!h) return;
      setConsolidatedFileLinked(true);
      const buf = await readLinkedConsolidatedFile(h);
      setConsolidatedBaseBuffer(buf);
      // Use this workbook as the auction/player input source.
      setAuctionBuffer(buf);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not link consolidated sheet.");
    }
  }, []);

  const onDisconnectConsolidatedFile = useCallback(async () => {
    setError(null);
    try {
      await clearStoredConsolidatedHandle();
      setConsolidatedFileLinked(false);
      setConsolidatedBaseBuffer(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not unlink consolidated sheet.");
    }
  }, []);

  const onDownloadConsolidatedUpdate = useCallback(() => {
    if (!consolidatedBaseBuffer) return;
    const { updatedBuffer } = updateConsolidatedSheetBuffer({
      buffer: consolidatedBaseBuffer,
      sales,
      teams,
    });
    const stamp = new Date().toISOString().slice(0, 19).replace(/[:T]/g, "-");
    downloadConsolidatedUpdate(`kreede-consolidated-${stamp}.xlsx`, updatedBuffer);
  }, [consolidatedBaseBuffer, sales, teams]);

  const onRevertToBaseWorkbook = useCallback(async () => {
    if (!consolidatedBaseBuffer || !baseSales) return;

    setError(null);
    setPage("auction");

    // Reset app state to match the pre-auction workbook snapshot.
    setStartingPurse(DEFAULT_STARTING_PURSE);
    setTeams(computeTeamsForSales(DEFAULT_STARTING_PURSE, baseSales));
    setSales(baseSales);
    setAuctionBuffer(consolidatedBaseBuffer);

    setTab("unsold");
    setSelectedId(null);
    setBidAmount("");
    setBidConfirm(null);
    setEditingSale(null);
    setEditTeamId("");
    setEditAmountText("");
    setEditConfirm(null);
    setSaleEditError(null);

    // Also restore the linked workbook back to its original base snapshot.
    try {
      if (consolidatedFileLinked && consolidatedFsaSupported()) {
        await tryWriteLinkedConsolidatedFile(consolidatedBaseBuffer);
      }
    } catch (e) {
      console.warn("Revert consolidated workbook:", e);
    }
  }, [
    baseSales,
    consolidatedBaseBuffer,
    consolidatedFileLinked,
  ]);

  const onChooseBackupFile = useCallback(async () => {
    setError(null);
    try {
      const h = await chooseAndStoreBackupFile();
      if (h) {
        setBackupFileLinked(true);
        const json = serializePersistedJson(persistPayload, true);
        await tryWriteLinkedBackupFile(json);
      }
    } catch (e) {
      if (e instanceof DOMException && e.name === "AbortError") return;
      setError(e instanceof Error ? e.message : "Could not set backup file.");
    }
  }, [persistPayload]);

  const onDisconnectBackupFile = useCallback(async () => {
    setError(null);
    try {
      await clearStoredBackupHandle();
      setBackupFileLinked(false);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not unlink file.");
    }
  }, []);

  const onDownloadSnapshot = useCallback(() => {
    const json = serializePersistedJson(persistPayload, true);
    const stamp = new Date().toISOString().slice(0, 19).replace(/[:T]/g, "-");
    downloadJsonFile(`kreede-auction-${stamp}.json`, json);
  }, [persistPayload]);

  const slotConfigs = useMemo(() => getSlotConfigs(), []);

  const shortTeamLabelById = useMemo(() => {
    const m = new Map<string, string>();
    for (const t of teams) m.set(t.id, shortTeamLabel(t));
    return m;
  }, [teams]);

  const teamSlotCounts = useMemo(
    () => replaySlotCountsFromSales(sales, players, slotConfigs),
    [sales, players, slotConfigs],
  );

  const soldIds = useMemo(() => new Set(sales.map((s) => s.playerId)), [sales]);

  const unsoldPlayers = useMemo(
    () => players.filter((p) => !soldIds.has(p.id)),
    [players, soldIds],
  );

  const saleByPlayerId = useMemo(() => {
    const m = new Map<string, string>();
    for (const s of sales) m.set(s.playerId, s.teamId);
    return m;
  }, [sales]);

  const sportPlayersByLevel = useMemo(() => {
    if (!sportPlayersSport) return null;

    const sportNorm = normalizeSportName(sportPlayersSport);
    const relevantConfigs = slotConfigs.filter((c) => c.sport === sportPlayersSport);
    const relevantLevelKeys = new Set(relevantConfigs.map((c) => c.levelKey));

    type Bucket = { levelKey: string; label: string; picked: Player[]; pending: Player[] };

    const buckets: Bucket[] = LEVEL_ROW_ORDER.map(({ key, label }) => ({
      levelKey: key,
      label,
      picked: [],
      pending: [],
    }));

    const pickedSeen = new Set<string>(); // `${playerId}|${levelKey}`
    const pendingSeen = new Set<string>(); // `${playerId}|${levelKey}`

    for (const p of players) {
      for (const se of p.sports) {
        const seSportNorm = normalizeSportName(se.sport);
        if (seSportNorm !== sportNorm) continue;
        const canonLevel = canonicalLevelFromAuction(se.level);
        if (!canonLevel) continue;
        if (!relevantLevelKeys.has(canonLevel)) continue;

        const bucket = buckets.find((b) => b.levelKey === canonLevel);
        if (!bucket) continue;

        const composite = `${p.id}|${canonLevel}`;
        const teamId = saleByPlayerId.get(p.id);
        const isPicked = teamId != null;

        if (isPicked) {
          if (pickedSeen.has(composite)) continue;
          pickedSeen.add(composite);
          bucket.picked.push(p);
        } else {
          if (pendingSeen.has(composite)) continue;
          pendingSeen.add(composite);
          bucket.pending.push(p);
        }
      }
    }

    // Sort buckets' player lists for stable reading.
    for (const b of buckets) {
      const sorter = (a: Player, c: Player) =>
        displayName(a.name).localeCompare(displayName(c.name));
      b.picked.sort(sorter);
      b.pending.sort(sorter);
    }

    return buckets;
  }, [sportPlayersSport, players, saleByPlayerId, slotConfigs]);

  const leagueSlotsLeft = useMemo(
    () => leagueSlotsRemaining(slotConfigs, teamSlotCounts),
    [slotConfigs, teamSlotCounts],
  );

  const dashboardSportRows = useMemo(() => {
    const bySport = new Map<string, typeof slotConfigs>();
    for (const c of slotConfigs) {
      const arr = bySport.get(c.sport) ?? [];
      arr.push(c);
      bySport.set(c.sport, arr);
    }

    return SPORT_COL_ORDER.map((sport) => {
      const cfgs = bySport.get(sport) ?? [];
      const byTeam = teams.map((t) =>
        cfgs.reduce((sum, c) => sum + currentCount(t.id, c.id, teamSlotCounts), 0),
      );
      const minRequired = cfgs.reduce((sum, c) => sum + c.minPerTeam, 0);
      const total = byTeam.reduce((sum, n) => sum + n, 0);
      return { sport, byTeam, minRequired, total };
    });
  }, [slotConfigs, teamSlotCounts, teams]);

  const dashboardTotals = useMemo(() => {
    const totalPlayers = consolidatedTotalPlayers > 0 ? consolidatedTotalPlayers : players.length;
    const soldSet = new Set(sales.map((s) => s.playerId));
    const soldCount = soldSet.size;
    const totalCostSold = sales.reduce((a, s) => a + s.amount, 0);
    const totalStarting = startingPurse * teams.length;
    const purseLeft = totalStarting - totalCostSold;
    const pendingCount = Math.max(0, totalPlayers - soldCount);
    return { totalPlayers, soldCount, pendingCount, totalCostSold, totalStarting, purseLeft };
  }, [consolidatedTotalPlayers, players.length, sales, startingPurse, teams.length]);

  const totalPurseRemaining = useMemo(
    () => teams.reduce((a, t) => a + t.purse, 0),
    [teams],
  );

  const applyTeamSettings = useCallback(() => {
    const p = Math.max(0, Math.floor(startingPurse));
    setTeams(defaultTeams(p));
    setSales([]);
    setSelectedId(null);
    setError(null);
  }, [startingPurse]);

  const resetStartingPurseToDefault = useCallback(() => {
    const p = DEFAULT_STARTING_PURSE;
    setStartingPurse(p);
    // Keep current sales; only recompute team purses to match the new starting purse.
    setTeams(
      defaultTeams(p).map((t) => ({
        ...t,
        purse: roundMoney(
          t.purse -
            sales
              .filter((s) => s.teamId === t.id)
              .reduce((a, x) => a + x.amount, 0),
        ),
      })),
    );
    setSelectedId(null);
    setBidAmount("");
    setBidConfirm(null);
    setEditingSale(null);
    setSaleEditError(null);
    setEditConfirm(null);
    setEditTeamId("");
    setEditAmountText("");
    setError(null);
  }, [sales]);

  const onRegistrationsFile = async (f: File | null) => {
    setError(null);
    if (!f) {
      setRegistrations(null);
      return;
    }
    const buf = await f.arrayBuffer();
    const map = parseRegistrationsBuffer(buf, refDate);
    setRegistrations(map);
  };

  const onAuctionFile = async (f: File | null) => {
    setError(null);
    if (!f) {
      setAuctionBuffer(null);
      setPlayers([]);
      if (!consolidatedFileLinked) {
        setSales([]);
        setBaseSales(null);
        baseSalesSourceBufferRef.current = null;
      }
      setSelectedId(null);
      if (!consolidatedFileLinked) setConsolidatedBaseBuffer(null);
      return;
    }
    const buf = await f.arrayBuffer();
    resetAuctionStateFromWorkbook(buf);
    setSelectedId(null);
  };

  useEffect(() => {
    if (!auctionBuffer) {
      setPlayers([]);
      return;
    }
    const reg = registrations ?? new Map<string, RegistrationRow>();
    setPlayers(parseAuctionSheetBuffer(auctionBuffer, reg, refDate));
  }, [auctionBuffer, registrations, refDate]);

  const selected = useMemo(
    () => players.find((p) => p.id === selectedId) ?? null,
    [players, selectedId],
  );

  const filteredUnsold = useMemo(() => {
    let list = unsoldPlayers.filter((p) =>
      matchesSportLevelFilter(p, filterSport, filterLevel),
    );
    const q = filter.trim().toLowerCase();
    if (q) {
      list = list.filter((p) => p.name.toLowerCase().includes(q));
    }
    return list;
  }, [unsoldPlayers, filterSport, filterLevel, filter]);

  const executeSale = useCallback(
    (amt: number) => {
      if (!selected) return;
      const team = teams.find((t) => t.id === bidTeamId);
      if (!team) return;

      const counts = replaySlotCountsFromSales(sales, players, slotConfigs);
      const slotResult = tryAssignPlayerToTeam(selected, team.id, slotConfigs, counts);
      if (!slotResult.ok) {
        setError(slotResult.message);
        return;
      }

      setTeams((prev) =>
        prev.map((t) =>
          t.id === team.id ? { ...t, purse: roundMoney(t.purse - amt) } : t,
        ),
      );
      setSales((s) => [
        ...s,
        { playerId: selected.id, teamId: team.id, amount: amt, at: Date.now() },
      ]);
      setBidAmount("");
      setSelectedId(null);
      setBidConfirm(null);
    },
    [selected, bidTeamId, teams, sales, players, slotConfigs],
  );

  const sellSelected = () => {
    setError(null);
    setBidConfirm(null);
    if (!selected) {
      setError("Select a player.");
      return;
    }
    const team = teams.find((t) => t.id === bidTeamId);
    if (!team) {
      setError("Pick a team.");
      return;
    }
    if (soldIds.has(selected.id)) {
      setError("Player already sold.");
      return;
    }

    const parsed = parseBidInput(bidAmount);
    if (!parsed.ok) {
      setError(parsed.error);
      return;
    }
    if (parsed.amount > team.purse) {
      setError("Bid exceeds this team's remaining purse.");
      return;
    }

    if (parsed.needsConfirmation) {
      setBidConfirm({ amount: parsed.amount, summary: parsed.summary });
      return;
    }

    executeSale(parsed.amount);
  };

  const confirmBidAction = () => {
    if (!bidConfirm || !selected) return;
    const team = teams.find((t) => t.id === bidTeamId);
    if (!team) return;
    if (bidConfirm.amount > team.purse) {
      setError("Bid exceeds this team's remaining purse.");
      setBidConfirm(null);
      return;
    }
    executeSale(bidConfirm.amount);
  };

  const saleRows = useMemo(() => {
    return [...sales]
      .sort((a, b) => b.at - a.at)
      .map((s) => {
        const pl = players.find((p) => p.id === s.playerId);
        const tm = teams.find((t) => t.id === s.teamId);
        return {
          ...s,
          playerName: pl?.name ?? s.playerId,
          teamName: tm?.name ?? s.teamId,
        };
      });
  }, [sales, players, teams]);

  const beginEditSale = useCallback(
    (sale: Sale) => {
      setError(null);
      setEditConfirm(null);
      setEditingSale(sale);
      setEditTeamId(sale.teamId);
      setEditAmountText(String(roundMoney(sale.amount)));
    },
    [],
  );

  const cancelSale = useCallback(
    (sale: Sale) => {
      const pl = players.find((p) => p.id === sale.playerId);
      const label = pl?.name ?? sale.playerId;
      if (!window.confirm(`Cancel this sale and refund ${formatInrCompact(sale.amount)} to the team?\n\n${label}`)) {
        return;
      }
      setError(null);
      const index = sales.findIndex((s) => sameSale(s, sale));
      if (index < 0) return;
      setTeams((prev) =>
        prev.map((t) =>
          t.id === sale.teamId ? { ...t, purse: roundMoney(t.purse + sale.amount) } : t,
        ),
      );
      setSales((prev) => prev.filter((_, i) => i !== index));
      if (editingSale && sameSale(editingSale, sale)) {
        setEditingSale(null);
        setEditConfirm(null);
        setSaleEditError(null);
      }
    },
    [sales, players, editingSale],
  );

  const commitSaleEdit = useCallback(
    (newAmount: number) => {
      if (!editingSale) return;
      const newTeamId = editTeamId;
      const player = players.find((p) => p.id === editingSale.playerId);
      if (!player) {
        setSaleEditError("Player not found for this sale.");
        setEditConfirm(null);
        return;
      }

      const index = sales.findIndex((s) => sameSale(s, editingSale));
      if (index < 0) {
        setSaleEditError("Sale no longer exists.");
        setEditConfirm(null);
        setEditingSale(null);
        return;
      }

      const old = sales[index]!;
      if (old.teamId === newTeamId && roundMoney(old.amount) === roundMoney(newAmount)) {
        setEditingSale(null);
        setEditConfirm(null);
        setSaleEditError(null);
        return;
      }

      const salesWithout = sales.filter((_, i) => i !== index);
      const counts = replaySlotCountsFromSales(salesWithout, players, slotConfigs);
      const slotResult = tryAssignPlayerToTeam(player, newTeamId, slotConfigs, counts);
      if (!slotResult.ok) {
        setSaleEditError(slotResult.message);
        setEditConfirm(null);
        return;
      }

      const buyer = teams.find((t) => t.id === newTeamId);
      if (!buyer) {
        setSaleEditError("Pick a team.");
        setEditConfirm(null);
        return;
      }

      if (old.teamId === newTeamId) {
        const available = roundMoney(buyer.purse + old.amount);
        if (newAmount > available) {
          setSaleEditError("Amount exceeds this team's remaining purse (including this sale).");
          setEditConfirm(null);
          return;
        }
      } else if (newAmount > roundMoney(buyer.purse)) {
        setSaleEditError("Bid exceeds this team's remaining purse.");
        setEditConfirm(null);
        return;
      }

      setTeams((prev) =>
        prev.map((t) => {
          if (old.teamId === newTeamId) {
            if (t.id !== old.teamId) return t;
            return { ...t, purse: roundMoney(t.purse + old.amount - newAmount) };
          }
          if (t.id === old.teamId) return { ...t, purse: roundMoney(t.purse + old.amount) };
          if (t.id === newTeamId) return { ...t, purse: roundMoney(t.purse - newAmount) };
          return t;
        }),
      );

      setSales((prev) =>
        prev.map((s, i) =>
          i === index
            ? { ...s, teamId: newTeamId, amount: newAmount, at: Date.now() }
            : s,
        ),
      );

      setEditingSale(null);
      setEditConfirm(null);
      setError(null);
    },
    [editingSale, editTeamId, sales, players, slotConfigs, teams],
  );

  const saveSaleEdit = useCallback(() => {
    if (!editingSale) return;
    const parsed = parseBidInput(editAmountText);
    if (!parsed.ok) {
      setError(parsed.error);
      return;
    }
    if (parsed.needsConfirmation) {
      setEditConfirm({ amount: parsed.amount, summary: parsed.summary });
      setSaleEditError(null);
      return;
    }
    commitSaleEdit(parsed.amount);
  }, [editingSale, editAmountText, commitSaleEdit]);

  const confirmEditAmountAction = useCallback(() => {
    if (!editConfirm) return;
    commitSaleEdit(editConfirm.amount);
  }, [editConfirm, commitSaleEdit]);

  const unlockActions = useCallback(() => {
    if (authPassword !== ACTIONS_PASSWORD) {
      setAuthError("Incorrect password.");
      return;
    }
    try {
      window.sessionStorage.setItem(SESSION_UNLOCK_KEY, "1");
    } catch {
      // Ignore storage failures; state still unlocks for current runtime.
    }
    setActionsUnlocked(true);
    setAuthOpen(false);
    setAuthPassword("");
    setAuthError(null);
    setPage(pendingProtectedPage);
  }, [authPassword, pendingProtectedPage]);

  const navigatePage = useCallback(
    (next: "setup" | "dashboard" | "auction") => {
      if (next === "dashboard") {
        setPage("dashboard");
        return;
      }
      if (actionsUnlocked) {
        setPage(next);
        return;
      }
      setPendingProtectedPage(next);
      setAuthError(null);
      setAuthPassword("");
      setAuthOpen(true);
    },
    [actionsUnlocked],
  );

  return (
    <>
      <header>
        <h1>KREEDE 2026 — Player Auction</h1>
        <p className="sub">
          Workbook data and sales persist in this browser until you upload new files or use
          Reset. Slot caps use min/max per team and a league total; the effective max per team
          shrinks as others claim players above their minimum.
        </p>
        <div className="page-nav">
          <button
            type="button"
            className={page === "setup" ? "active" : "secondary"}
            onClick={() => navigatePage("setup")}
          >
            1. Setup
          </button>
          <button
            type="button"
            className={page === "dashboard" ? "active" : "secondary"}
            onClick={() => navigatePage("dashboard")}
          >
            2. Dashboard
          </button>
          <button
            type="button"
            className={page === "auction" ? "active" : "secondary"}
            onClick={() => navigatePage("auction")}
          >
            3. Auction
          </button>
        </div>
      </header>

      {page === "dashboard" && (
        <section className="grid-dash">
          <div className="card">
            <span className="label">Total purse left (all teams)</span>
            <strong>{formatInrCompact(totalPurseRemaining)}</strong>
          </div>
          <div className="card">
            <span className="label">League slot headroom (sum)</span>
            <strong>{leagueSlotsLeft}</strong>
          </div>
          <div className="card">
            <span className="label">Players unsold</span>
            <strong>{unsoldPlayers.length}</strong>
          </div>
          <div className="card">
            <span className="label">Players loaded</span>
            <strong>{players.length}</strong>
          </div>
        </section>
      )}

      {page === "setup" && (
        <section className="upload-row">
          <div className="upload-box">
          <label htmlFor="f-reg">1. Player registrations (KREEDE…Registrations.xlsx)</label>
          <input
            id="f-reg"
            type="file"
            accept=".xlsx,.xls"
            onChange={(e) => void onRegistrationsFile(e.target.files?.[0] ?? null)}
          />
          <p className="hint">
            Uses the <code>ALL SPORT</code> sheet: photo column (value or hyperlink), age,
            ratings.
          </p>
          </div>
          <div className="upload-box">
            <label htmlFor="f-auc">2. Consolidated auction sheet (KreedeAuctionSheet.xlsx)</label>
            <div style={{ display: "flex", gap: "0.5rem", flexWrap: "wrap" }}>
              <input
                id="f-auc"
                type="file"
                accept=".xlsx,.xls"
                onChange={(e) => void onAuctionFile(e.target.files?.[0] ?? null)}
                style={{ flex: 1, minWidth: 220 }}
              />
              <button type="button" className="secondary" onClick={() => void onResetSalesFromFile()}>
                Reset sales from file
              </button>
            </div>
          <p className="hint">
              Uploading (or linking) this file loads players and also seeds sales from the
              <code>Sold/Unsold</code>, <code>Team</code>, and <code>Amount</code> columns.
              Use “Reset sales from file” to revert the app to whatever the file currently has.
          </p>
          </div>
        </section>
      )}

      {page === "setup" && (
        <div className="card" style={{ marginBottom: "1.25rem" }}>
        <h2>League settings</h2>
        <div className="settings-grid">
          <label>
            Starting purse per team
            <input
              type="number"
              min={0}
              step={1000}
              value={startingPurse}
              onChange={(e) => setStartingPurse(Number(e.target.value))}
            />
          </label>
          <button
            type="button"
            className="secondary"
            onClick={resetStartingPurseToDefault}
          >
            Reset to 6,00,00,000
          </button>
          <button type="button" onClick={applyTeamSettings}>
            Apply purse &amp; clear sales
          </button>
        </div>
        <p className="hint" style={{ marginTop: "0.75rem" }}>
          Applies new purse to all four teams and clears sales. Slot counts are derived from
          sales history. After reset, the linked backup file (if any) is updated on the next
          save.
        </p>
        <div style={{ marginTop: "1rem" }}>
          <span className="label">Backup to file</span>
          <p className="hint" style={{ marginTop: "0.25rem" }}>
            {fileSystemAccessSupported()
              ? "Chrome/Edge: choose a JSON file once; it is rewritten when auction data changes (same as local save, debounced ~450ms)."
              : "This browser cannot auto-save to a chosen file. Use Download snapshot for a JSON copy."}
          </p>
          <div
            style={{
              display: "flex",
              flexWrap: "wrap",
              gap: "0.5rem",
              marginTop: "0.5rem",
            }}
          >
            {fileSystemAccessSupported() && (
              <>
                <button type="button" onClick={() => void onChooseBackupFile()}>
                  {backupFileLinked ? "Change backup file…" : "Choose backup file…"}
                </button>
                {backupFileLinked && (
                  <button type="button" onClick={() => void onDisconnectBackupFile()}>
                    Stop using file
                  </button>
                )}
              </>
            )}
            <button type="button" onClick={onDownloadSnapshot}>
              Download snapshot (JSON)
            </button>
          </div>
          {backupFileLinked && fileSystemAccessSupported() && (
            <p className="hint" style={{ marginTop: "0.5rem" }}>
              A backup file is linked; it receives the same snapshot as local storage.
            </p>
          )}
        </div>
        <div style={{ marginTop: "1rem" }}>
          <span className="label">Consolidated sheet updates</span>
          <p className="hint" style={{ marginTop: "0.25rem" }}>
            Link your <code>KreedeAuctionSheet.xlsx</code>; the app rewrites the
            <code>Sold/Unsold</code>, <code>Team</code>, and <code>Amount</code> columns
            whenever sales change (debounced ~450ms). You can also download the updated XLSX.
          </p>
          <div
            style={{
              display: "flex",
              flexWrap: "wrap",
              gap: "0.5rem",
              marginTop: "0.5rem",
            }}
          >
            {consolidatedFsaSupported() && (
              <>
                <button type="button" onClick={() => void onChooseConsolidatedFile()}>
                  {consolidatedFileLinked ? "Change consolidated file…" : "Choose consolidated sheet…"}
                </button>
                {consolidatedFileLinked && (
                  <button type="button" onClick={() => void onDisconnectConsolidatedFile()}>
                    Stop using file
                  </button>
                )}
              </>
            )}
            <button
              type="button"
              disabled={!consolidatedBaseBuffer}
              onClick={() => onDownloadConsolidatedUpdate()}
            >
              Download updated XLSX
            </button>
            <button
              type="button"
              className="secondary"
              disabled={!consolidatedFileLinked && !consolidatedBaseBuffer}
              onClick={() => void onResetSalesFromFile()}
            >
              Reset sales from file
            </button>
            <button
              type="button"
              disabled={!consolidatedBaseBuffer || !baseSales}
              className="secondary"
              onClick={() => void onRevertToBaseWorkbook()}
            >
              Revert to base workbook
            </button>
          </div>
          {consolidatedFileLinked && consolidatedFsaSupported() && (
            <p className="hint" style={{ marginTop: "0.5rem" }}>
              Linked workbook updates automatically while this tab is open.
            </p>
          )}
        </div>
        </div>
      )}

      {page === "setup" && (
        <div style={{ marginTop: "1rem" }}>
          <button
            type="button"
            className={showSlotRules ? "" : "secondary"}
            onClick={() => setShowSlotRules((v) => !v)}
          >
            {showSlotRules ? "Hide min slots matrix" : "Show min slots matrix"}
          </button>
          {showSlotRules && <MinSlotsMatrix configs={slotConfigs} />}
        </div>
      )}

      {page === "dashboard" && (
        <div className="card" style={{ marginBottom: "1.75rem" }}>
          <h2 className="team-matrices-title">Dashboard</h2>
          <p className="hint" style={{ marginTop: 0 }}>
            KPIs + team usage (used/remaining) derived from current Sales.
          </p>
          <section className="grid-dash">
            <div className="card">
              <span className="label">Purse Left</span>
              <strong>{formatInrCompact(dashboardTotals.purseLeft)}</strong>
              <p className="hint" style={{ marginTop: "0.35rem" }}>
                {formatInrCompact(dashboardTotals.totalStarting)} −{" "}
                {formatInrCompact(dashboardTotals.totalCostSold)}
              </p>
            </div>
            <div className="card">
              <span className="label">Total # of Players</span>
              <strong>{dashboardTotals.totalPlayers}</strong>
            </div>
            <div className="card">
              <span className="label">Number of Players Sold</span>
              <strong>{dashboardTotals.soldCount}</strong>
            </div>
            <div className="card">
              <span className="label">Number of Players Pending</span>
              <strong>{dashboardTotals.pendingCount}</strong>
            </div>
          </section>

          <div style={{ marginTop: "1rem" }}>
            <h2 style={{ fontSize: "1.0rem", margin: "0 0 0.5rem" }}>Team Stats</h2>
            <table className="matrix-table matrix-table-compact">
              <thead>
                <tr>
                  <th scope="col">Purse</th>
                  {teams.map((t) => (
                    <th key={t.id} scope="col">
                      {shortTeamLabel(t)}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                <tr>
                  <th scope="row" style={{ textAlign: "left" }}>
                    Total
                  </th>
                  {teams.map((t) => (
                    <td key={t.id}>{formatInrCompact(t.startingPurse)}</td>
                  ))}
                </tr>
                <tr>
                  <th scope="row" style={{ textAlign: "left" }}>
                    Used
                  </th>
                  {teams.map((t) => (
                    <td key={t.id}>{formatInrCompact(Math.max(0, t.startingPurse - t.purse))}</td>
                  ))}
                </tr>
                <tr>
                  <th scope="row" style={{ textAlign: "left" }}>
                    Remaining
                  </th>
                  {teams.map((t) => (
                    <td key={t.id}>{formatInrCompact(t.purse)}</td>
                  ))}
                </tr>
              </tbody>
            </table>
          </div>

          <div className="dashboard-teams-grid">
            <div className="card" style={{ gridColumn: "1 / -1" }}>
              <h2 style={{ fontSize: "1.0rem", margin: "0 0 0.5rem" }}>
                Slots by sport (with min requirement)
              </h2>
              <table className="matrix-table matrix-table-compact">
                <thead>
                  <tr>
                    <th scope="col">Sport</th>
                    {teams.map((t) => (
                      <th key={t.id} scope="col">
                        {shortTeamLabel(t)}
                      </th>
                    ))}
                    <th scope="col">Min Required</th>
                  </tr>
                </thead>
                <tbody>
                  {dashboardSportRows.map((row) => (
                    <tr key={row.sport}>
                      <th scope="row" style={{ textAlign: "left" }}>
                        <div className="sport-plus-cell">
                          <span>{row.sport}</span>
                          <button
                            type="button"
                            className="sport-plus-btn"
                            aria-label={`View players for ${row.sport}`}
                            onClick={() => setSportPlayersSport(row.sport)}
                          >
                            +
                          </button>
                        </div>
                      </th>
                      {row.byTeam.map((n, idx) => (
                        <td key={`${row.sport}-${idx}`}>{n}</td>
                      ))}
                      <td>{row.minRequired}</td>
                    </tr>
                  ))}
                  <tr>
                    <th scope="row" style={{ textAlign: "left" }}>
                      Total
                    </th>
                    {teams.map((_, idx) => (
                      <td key={`total-${idx}`}>
                        {dashboardSportRows.reduce((sum, row) => sum + (row.byTeam[idx] ?? 0), 0)}
                      </td>
                    ))}
                    <td>{dashboardSportRows.reduce((sum, row) => sum + row.minRequired, 0)}</td>
                  </tr>
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {page === "auction" && (
        <div className="layout">
        <div>
          <div className="tabs">
            <button
              type="button"
              className={tab === "unsold" ? "active" : ""}
              onClick={() => setTab("unsold")}
            >
              Unsold ({unsoldPlayers.length})
            </button>
            <button
              type="button"
              className={tab === "sold" ? "active" : ""}
              onClick={() => setTab("sold")}
            >
              Sold ({sales.length})
            </button>
          </div>

          {selected && (
            <div className="card selected-player-panel">
              <div style={{ display: "flex", gap: "0.85rem", alignItems: "flex-start" }}>
                <PlayerAvatar
                  player={selected}
                  size="xl"
                  onPhotoClick={() => {
                    const u = photoUrlForDisplay(selected.photoUrl);
                    if (u) setPhotoLightboxUrl(u);
                  }}
                />
                <div style={{ minWidth: 0 }}>
                  <h3 style={{ margin: "0 0 0.35rem", color: "var(--text)" }}>
                    {displayName(selected.name)}
                  </h3>
                  <p className="hint" style={{ margin: 0 }}>
                    {selected.age != null ? `Age ${selected.age}` : "Age —"}
                    {selected.membershipNo ? ` · ${selected.membershipNo}` : ""}
                  </p>
                </div>
              </div>
              <p className="hint" style={{ margin: "0.65rem 0 0.35rem" }}>
                Sports / levels:
              </p>
              <div className="tag-list" style={{ marginTop: 0 }}>
                {selected.sports.length === 0 ? (
                  <span className="tag">No sports in auction or registration text</span>
                ) : (
                  selected.sports.map((s) => (
                    <span key={`${selected.id}-${s.sport}-${s.level}`} className="tag">
                      {s.sport}: {s.level}
                    </span>
                  ))
                )}
              </div>
            </div>
          )}

          {tab === "unsold" && (
            <>
              <div className="toolbar toolbar-filters">
                <label className="filter-field">
                  <span>Sport</span>
                  <select
                    value={filterSport}
                    onChange={(e) => setFilterSport(e.target.value)}
                  >
                    <option value="">All sports</option>
                    {SPORT_COL_ORDER.map((s) => (
                      <option key={s} value={s}>
                        {s}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="filter-field">
                  <span>Level</span>
                  <select
                    value={filterLevel}
                    onChange={(e) => setFilterLevel(e.target.value)}
                  >
                    <option value="">All levels</option>
                    {LEVEL_ROW_ORDER.map(({ key, label }) => (
                      <option key={key} value={key}>
                        {label}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="filter-field filter-field-grow">
                  <span>Name</span>
                  <input
                    className="search"
                    type="search"
                    placeholder="Search by name…"
                    value={filter}
                    onChange={(e) => setFilter(e.target.value)}
                  />
                </label>
              </div>
              <div className="player-grid">
                {filteredUnsold.map((p) => (
                  <button
                    key={p.id}
                    type="button"
                    className={`player-card ${selectedId === p.id ? "selected" : ""}`}
                    onClick={() => setSelectedId(p.id === selectedId ? null : p.id)}
                  >
                    <span
                      className="player-card-photo"
                      onClick={(e) => {
                        e.stopPropagation();
                        const u = photoUrlForDisplay(p.photoUrl);
                        if (u) setPhotoLightboxUrl(u);
                      }}
                    >
                      <PlayerAvatar player={p} />
                    </span>
                    <div className="player-meta">
                      <div className="nm">{displayName(p.name)}</div>
                      <div className="small">
                        {p.age != null ? `Age ${p.age}` : "Age —"}
                        {p.membershipNo ? ` · ${p.membershipNo}` : ""}
                      </div>
                      <div className="tag-list">
                        {p.sports.slice(0, 6).map((s) => (
                          <span key={`${p.id}-${s.sport}-${s.level}`} className="tag">
                            {s.sport}: {s.level}
                          </span>
                        ))}
                        {p.sports.length > 6 && (
                          <span className="tag">+{p.sports.length - 6} more</span>
                        )}
                      </div>
                    </div>
                  </button>
                ))}
              </div>
              {players.length === 0 && (
                <p className="hint">Upload the auction workbook to list players.</p>
              )}
            </>
          )}

          {tab === "sold" && (
            <div className="card">
              {saleRows.length === 0 ? (
                <p className="hint">No sales yet.</p>
              ) : (
                <>
                  <p className="hint" style={{ marginBottom: "0.75rem" }}>
                    Cancel a sale to refund the team and return the player to Unsold. Edit to
                    change the winning team or price (slot rules and purses are re-checked).
                  </p>
                  <div className="sales-list sales-list-sold">
                    {saleRows.map((r) => (
                      <div key={`${r.playerId}-${r.at}`} className="sale-row">
                        <div className="sale-row-main">
                          <strong>{r.playerName}</strong> → {r.teamName}
                          <span className="sale-row-amount">{formatInrCompact(r.amount)}</span>
                        </div>
                        <div className="sale-row-actions">
                          <button type="button" className="secondary" onClick={() => beginEditSale(r)}>
                            Edit
                          </button>
                          <button type="button" className="danger" onClick={() => cancelSale(r)}>
                            Cancel sale
                          </button>
                        </div>
                        {editingSale && sameSale(editingSale, r) && (
                          <div className="sale-edit-panel">
                            <label
                              style={{
                                display: "block",
                                marginBottom: "0.5rem",
                                fontSize: "0.85rem",
                              }}
                            >
                              Team
                              <select
                                value={editTeamId}
                                onChange={(e) => setEditTeamId(e.target.value)}
                                style={{ width: "100%", marginTop: "0.35rem" }}
                              >
                                {teams.map((t) => (
                                  <option key={t.id} value={t.id}>
                                    {t.name} — {formatInrCompact(t.purse)} left
                                  </option>
                                ))}
                              </select>
                            </label>
                            <label
                              style={{
                                display: "block",
                                marginBottom: "0.65rem",
                                fontSize: "0.85rem",
                              }}
                            >
                              Amount (INR)
                              <input
                                type="text"
                                inputMode="decimal"
                                value={editAmountText}
                                onChange={(e) => setEditAmountText(e.target.value)}
                                placeholder="e.g. 87L · 1.5cr"
                                style={{ width: "100%", marginTop: "0.35rem" }}
                              />
                            </label>
                            <div style={{ display: "flex", gap: "0.5rem", flexWrap: "wrap" }}>
                              <button type="button" onClick={() => void saveSaleEdit()}>
                                Save changes
                              </button>
                              <button
                                type="button"
                                className="secondary"
                                onClick={() => {
                                  setEditingSale(null);
                                  setEditConfirm(null);
                                  setSaleEditError(null);
                                }}
                              >
                                Done
                              </button>
                            </div>
                            {saleEditError && editingSale && sameSale(editingSale, r) && (
                              <p className="error" style={{ marginTop: "0.5rem", marginBottom: 0 }}>
                                {saleEditError}
                              </p>
                            )}
                          </div>
                        )}
                      </div>
                    ))}
                  </div>
                </>
              )}
            </div>
          )}
        </div>

        <aside className="auction-panel card">
          <h2>Place bid</h2>
          {selected ? (
            <>
              <div
                style={{
                  display: "flex",
                  gap: "0.65rem",
                  alignItems: "center",
                  marginBottom: "0.5rem",
                }}
              >
                <PlayerAvatar
                  player={selected}
                  size="sm"
                  onPhotoClick={() => {
                    const u = photoUrlForDisplay(selected.photoUrl);
                    if (u) setPhotoLightboxUrl(u);
                  }}
                />
                <p style={{ margin: 0, fontSize: "0.92rem" }}>
                  <strong>{displayName(selected.name)}</strong>
                </p>
              </div>
              <div className="tag-list" style={{ marginBottom: "0.75rem" }}>
                {selected.sports.length === 0 ? (
                  <span className="tag">No sports listed</span>
                ) : (
                  selected.sports.map((s) => (
                    <span key={`${selected.id}-${s.sport}-${s.level}`} className="tag">
                      {s.sport}: {s.level}
                    </span>
                  ))
                )}
              </div>
              <label style={{ display: "block", marginBottom: "0.5rem", fontSize: "0.85rem" }}>
                Team
                <select
                  value={bidTeamId}
                  onChange={(e) => setBidTeamId(e.target.value)}
                  style={{ width: "100%", marginTop: "0.35rem" }}
                >
                  {teams.map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.name} — {formatInrCompact(t.purse)} left
                    </option>
                  ))}
                </select>
              </label>
              <label style={{ display: "block", marginBottom: "0.75rem", fontSize: "0.85rem" }}>
                Bid amount (INR)
                <input
                  type="text"
                  inputMode="decimal"
                  value={bidAmount}
                  onChange={(e) => setBidAmount(e.target.value)}
                  placeholder="e.g. 87L · 1.5cr · 6,00,00,000"
                  style={{ width: "100%", marginTop: "0.35rem" }}
                />
              </label>
              <button type="button" onClick={sellSelected} style={{ width: "100%" }}>
                Confirm sale
              </button>
              {error && <p className="error">{error}</p>}
            </>
          ) : (
            <p className="hint">Select an unsold player from the grid.</p>
          )}

          <h2 style={{ marginTop: "1.25rem" }}>Teams</h2>
          <div>
            {teams.map((t) => (
              <div
                key={t.id}
                style={{
                  display: "flex",
                  justifyContent: "space-between",
                  padding: "0.35rem 0",
                  borderBottom: "1px solid var(--border)",
                  fontSize: "0.88rem",
                }}
              >
                <span>{t.name}</span>
                <span>{formatInrCompact(t.purse)}</span>
              </div>
            ))}
          </div>

          <h2 style={{ marginTop: "1.25rem" }}>Recent sales</h2>
          <div className="sales-list sales-list-compact">
            {saleRows.slice(0, 8).map((r) => (
              <div key={`${r.playerId}-${r.at}`}>
                <span>{r.playerName}</span>
                <span>{formatInrCompact(r.amount)}</span>
              </div>
            ))}
          </div>
        </aside>
        </div>
      )}

      {bidConfirm && (
        <div
          className="bid-confirm-backdrop"
          role="dialog"
          aria-modal="true"
          aria-labelledby="bid-confirm-title"
        >
          <div className="bid-confirm-dialog card">
            <h3 id="bid-confirm-title">Confirm bid amount</h3>
            <p className="hint">
              Plain amounts are treated as <strong>rupees</strong>. Confirm this is what you
              meant:
            </p>
            <p className="bid-confirm-amount">{bidConfirm.summary}</p>
            <div className="bid-confirm-actions">
              <button type="button" onClick={confirmBidAction}>
                Yes, place bid
              </button>
              <button
                type="button"
                className="secondary"
                onClick={() => setBidConfirm(null)}
              >
                Cancel
              </button>
            </div>
          </div>
        </div>
      )}

      {editConfirm && (
        <div
          className="bid-confirm-backdrop"
          role="dialog"
          aria-modal="true"
          aria-labelledby="edit-confirm-title"
        >
          <div className="bid-confirm-dialog card">
            <h3 id="edit-confirm-title">Confirm sale amount</h3>
            <p className="hint">
              Plain amounts are treated as <strong>rupees</strong>. Confirm this is what you
              meant:
            </p>
            <p className="bid-confirm-amount">{editConfirm.summary}</p>
            <div className="bid-confirm-actions">
              <button type="button" onClick={confirmEditAmountAction}>
                Yes, save
              </button>
              <button type="button" className="secondary" onClick={() => setEditConfirm(null)}>
                Back
              </button>
            </div>
          </div>
        </div>
      )}

      {photoLightboxUrl && (
        <div
          className="photo-lightbox-backdrop"
          role="dialog"
          aria-modal="true"
          aria-label="Full photo"
          onClick={() => setPhotoLightboxUrl(null)}
        >
          <button
            type="button"
            className="photo-lightbox-close"
            onClick={(e) => {
              e.stopPropagation();
              setPhotoLightboxUrl(null);
            }}
          >
            Close
          </button>
          <img
            src={photoLightboxUrl}
            alt=""
            onClick={(e) => e.stopPropagation()}
          />
        </div>
      )}

      {sportPlayersSport && sportPlayersByLevel && (
        <div
          className="sport-players-backdrop"
          role="dialog"
          aria-modal="true"
          aria-label={`Players for ${sportPlayersSport}`}
          onClick={() => setSportPlayersSport(null)}
        >
          <div
            className="sport-players-dialog card"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="sport-players-dialog-header">
              <h3 style={{ margin: 0 }}>Players — {sportPlayersSport}</h3>
              <button
                type="button"
                className="photo-lightbox-close"
                style={{ position: "static", marginLeft: "0.75rem" }}
                onClick={() => setSportPlayersSport(null)}
              >
                Close
              </button>
            </div>

            <p className="hint" style={{ marginTop: "0.35rem" }}>
              Ordered Titan → Challenger. Shows players that match the configured levels for this
              sport.
            </p>

            <div className="sport-players-sections">
              {sportPlayersByLevel.map((b) => (
                <div key={b.levelKey} className="sport-players-level-block">
                  <h4 className="sport-players-level-title">{b.label}</h4>

                  <div className="sport-players-subtitle">Picked (sold)</div>
                  {b.picked.length === 0 ? (
                    <div className="hint" style={{ marginTop: "0.2rem" }}>
                      —
                    </div>
                  ) : (
                    <div className="sport-players-list">
                      {b.picked.map((p) => {
                        const teamId = saleByPlayerId.get(p.id);
                        const teamShort = teamId ? shortTeamLabelById.get(teamId) ?? teamId : "";
                        return (
                          <div key={`${p.id}-${b.levelKey}`} className="sport-player-row">
                            <span className="sport-player-name">{displayName(p.name)}</span>
                            {teamShort ? (
                              <span className="sport-player-team">· {teamShort}</span>
                            ) : null}
                          </div>
                        );
                      })}
                    </div>
                  )}

                  <div className="sport-players-subtitle" style={{ marginTop: "0.75rem" }}>
                    Available (pending)
                  </div>
                  {b.pending.length === 0 ? (
                    <div className="hint" style={{ marginTop: "0.2rem" }}>
                      —
                    </div>
                  ) : (
                    <div className="sport-players-list">
                      {b.pending.map((p) => (
                        <div key={`${p.id}-${b.levelKey}-pending`} className="sport-player-row">
                          <span className="sport-player-name">{displayName(p.name)}</span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {authOpen && (
        <div
          className="auth-backdrop"
          role="dialog"
          aria-modal="true"
          aria-label="Unlock actions"
          onClick={() => setAuthOpen(false)}
        >
          <div className="auth-dialog card" onClick={(e) => e.stopPropagation()}>
            <h3 style={{ margin: "0 0 0.4rem" }}>Password required</h3>
            <p className="hint" style={{ marginTop: 0 }}>
              Setup and Auction actions are protected. Dashboard stays open to everyone.
            </p>
            <label style={{ display: "block", fontSize: "0.85rem" }}>
              Password
              <input
                type="password"
                value={authPassword}
                onChange={(e) => setAuthPassword(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") unlockActions();
                }}
                style={{ width: "100%", marginTop: "0.35rem" }}
                autoFocus
              />
            </label>
            {authError && <p className="error" style={{ marginBottom: 0 }}>{authError}</p>}
            <div className="bid-confirm-actions">
              <button type="button" onClick={unlockActions}>
                Unlock
              </button>
              <button type="button" className="secondary" onClick={() => setAuthOpen(false)}>
                Cancel
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}

function PlayerAvatar({
  player,
  size = "sm",
  onPhotoClick,
}: {
  player: Player;
  size?: "sm" | "lg" | "xl";
  onPhotoClick?: () => void;
}) {
  const [failed, setFailed] = useState(false);
  const url = photoUrlForDisplay(player.photoUrl);
  const cls =
    size === "xl" ? "avatar avatar-xl" : size === "lg" ? "avatar avatar-lg" : "avatar";
  const canOpen = Boolean(onPhotoClick && url && !failed);
  if (url && !failed) {
    return (
      <img
        className={canOpen ? `${cls} avatar-clickable` : cls}
        src={url}
        alt=""
        loading="lazy"
        referrerPolicy="no-referrer"
        onError={() => setFailed(true)}
        onClick={canOpen ? (e) => { e.stopPropagation(); onPhotoClick!(); } : undefined}
      />
    );
  }
  return <div className={cls}>{initials(player.name)}</div>;
}
