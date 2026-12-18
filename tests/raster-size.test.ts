import assert from "node:assert/strict";
import { test } from "node:test";
import { boundedRasterScale, maxRasterEdge, maxRasterPixels, rasterSize } from "../electron/raster-size";

test("large and unusually shaped pages cannot allocate oversized canvases", () => {
  for (const [width, height] of [[1, 1], [10000, 8000], [100, 200000], [123456, 12], [4000, 4000]]) {
    const scale = boundedRasterScale(width, height, 1.8);
    const dims = rasterSize(width * scale, height * scale);
    assert.ok(dims.width <= maxRasterEdge && dims.height <= maxRasterEdge);
    assert.ok(dims.width * dims.height <= maxRasterPixels);
  }
  assert.throws(() => rasterSize(30000, 2), /limit/);
  assert.throws(() => boundedRasterScale(0, 90, 1), /dimensions/);
});
