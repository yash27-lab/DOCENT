import assert from "node:assert/strict";
import { test } from "node:test";
import { assertDecodableImage } from "../electron/image-header";

function pngHeader(width: number, height: number) {
  const buffer = Buffer.alloc(24);
  Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]).copy(buffer);
  buffer.writeUInt32BE(13, 8);
  buffer.write("IHDR", 12);
  buffer.writeUInt32BE(width, 16);
  buffer.writeUInt32BE(height, 20);
  return buffer;
}

test("reads bounded PNG and JPEG dimensions before native decoding", () => {
  assert.deepEqual(assertDecodableImage(pngHeader(1200, 800)), {width: 1200, height: 800});
  const jpeg = Buffer.from([0xff,0xd8,0xff,0xe0,0,2,0xff,0xc0,0,8,8,0,20,0,30,1]);
  assert.deepEqual(assertDecodableImage(jpeg), {width: 30, height: 20});
  assert.throws(() => assertDecodableImage(pngHeader(100000, 100000)), /too large/);
  assert.throws(() => assertDecodableImage(pngHeader(0, 10)), /image header/);
  assert.throws(() => assertDecodableImage(jpeg.subarray(0, 10)), /image header/);
});
