export function revealDelta(containerTop: number, containerBottom: number, itemTop: number, itemBottom: number): number {
  if (itemTop < containerTop) return itemTop - containerTop;
  if (itemBottom > containerBottom) return itemBottom - containerBottom;
  return 0;
}

export function isSearchShortcut(event: Pick<KeyboardEvent, "key" | "ctrlKey" | "metaKey" | "altKey" | "shiftKey">): boolean {
  return event.key.toLowerCase() === "f" && (event.ctrlKey || event.metaKey) && !event.altKey && !event.shiftKey;
}
