export const maxRasterPixels = 14_000_000;
export const maxRasterEdge = 4096;

export function boundedRasterScale(width: number, height: number, desiredScale: number): number {
  if (![width, height, desiredScale].every((value) => Number.isFinite(value) && value > 0)) {
    throw new Error("Invalid image or page dimensions.");
  }
  // Leave room for rounding the scaled dimensions up to whole pixels.
  const budget = maxRasterPixels - 2 * maxRasterEdge - 1;
  const scale = Math.min(desiredScale, maxRasterEdge / width, maxRasterEdge / height, Math.sqrt(budget / width / height));
  if (!Number.isFinite(scale) || scale <= 0) throw new Error("Page cannot be rasterized within the local limit.");
  return scale;
}

export function rasterSize(width: number, height: number) {
  if (![width, height].every((value) => Number.isFinite(value) && value > 0)) throw new Error("Invalid raster bounds.");
  const w = Math.ceil(width);
  const h = Math.ceil(height);
  if (w > maxRasterEdge || h > maxRasterEdge || w * h > maxRasterPixels) {
    throw new Error("Raster exceeds the local image limit.");
  }
  return { width: w, height: h };
}
