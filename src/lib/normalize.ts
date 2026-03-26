export function normalizePlayerKey(name: string): string {
  return name
    .trim()
    .replace(/\s+/g, " ")
    .toLowerCase();
}

export function displayName(name: string): string {
  return name.trim().replace(/\s+/g, " ");
}
