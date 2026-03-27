function arrayBufferToBase64(buf: ArrayBuffer): string {
  const bytes = new Uint8Array(buf);
  let binary = "";
  for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i]!);
  return btoa(binary);
}

export async function uploadWorkbooksToDb(options: {
  auctionBuffer: ArrayBuffer;
}): Promise<{ players: number; sales: number }> {
  const res = await fetch("/api/import-workbooks", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      auctionBase64: arrayBufferToBase64(options.auctionBuffer),
    }),
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data?.error ?? "DB import failed");
  return { players: data.players ?? 0, sales: data.sales ?? 0 };
}
