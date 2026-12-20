export function revealDelta(containerTop: number, containerBottom: number, itemTop: number, itemBottom: number): number {
  if (itemTop < containerTop) return itemTop - containerTop;
  if (itemBottom > containerBottom) return itemBottom - containerBottom;
  return 0;
}

export function isSearchShortcut(event: Pick<KeyboardEvent, "key" | "ctrlKey" | "metaKey" | "altKey" | "shiftKey">): boolean {
  return event.key.toLowerCase() === "f" && (event.ctrlKey || event.metaKey) && !event.altKey && !event.shiftKey;
}

export function nearbySelection(previous: readonly string[], remaining: readonly string[], selected: string): string | null {
  const allowed = new Set(remaining);
  if (allowed.has(selected)) return selected;
  const index = previous.indexOf(selected);
  if (index >= 0) {
    for (let i=index+1;i<previous.length;i++) if (allowed.has(previous[i])) return previous[i];
    for (let i=index-1;i>=0;i--) if (allowed.has(previous[i])) return previous[i];
  }
  return remaining[0] ?? null;
}
