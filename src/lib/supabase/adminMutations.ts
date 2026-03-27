export async function upsertAdminPlayer(payload: {
  mode: "add" | "edit";
  playerId: string;
  name: string;
  membershipNo: string | null;
  sports: Array<{ sport: string; levelKey: string }>;
}): Promise<void> {
  const res = await fetch("/api/admin-player-upsert", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data?.error ?? "Could not save admin player");
}
