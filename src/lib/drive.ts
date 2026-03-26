import { displayName } from "./normalize";

/** Extract Google Drive file id from common URL shapes. */
export function driveFileIdFromUrl(raw: string): string | null {
  const s = raw.trim();
  if (!s) return null;
  const mOpen = s.match(/[?&]id=([^&]+)/i);
  if (mOpen) return mOpen[1] ?? null;
  const mFile = s.match(/\/file\/d\/([^/]+)/i);
  if (mFile) return mFile[1] ?? null;
  const mShort = s.match(/\/d\/([^/]+)/i);
  if (mShort) return mShort[1] ?? null;
  return null;
}

export function photoUrlForDisplay(raw: string | null): string | null {
  if (!raw || typeof raw !== "string") return null;
  const t = raw.trim();
  if (!t) return null;
  const id = driveFileIdFromUrl(t);
  if (id) {
    return `https://drive.google.com/thumbnail?id=${encodeURIComponent(id)}&sz=w400`;
  }
  if (t.startsWith("http://") || t.startsWith("https://")) return t;
  return null;
}

export function initials(name: string): string {
  const d = displayName(name);
  const parts = d.split(" ").filter(Boolean);
  if (parts.length === 0) return "?";
  if (parts.length === 1) return parts[0]!.slice(0, 2).toUpperCase();
  return `${parts[0]![0] ?? ""}${parts[parts.length - 1]![0] ?? ""}`.toUpperCase();
}
