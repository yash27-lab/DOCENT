export function revealDelta(containerTop: number, containerBottom: number, itemTop: number, itemBottom: number): number {
  if (itemTop < containerTop) return itemTop - containerTop;
  if (itemBottom > containerBottom) return itemBottom - containerBottom;
  return 0;
}
