import { deflateSync } from "node:zlib";

function chunk(type, data) {
  const content = Buffer.concat([Buffer.from(type), data]);
  let crc = 0xffffffff;
  for (const byte of content) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit++) crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
  }
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length);
  const checksum = Buffer.alloc(4);
  checksum.writeUInt32BE((crc ^ 0xffffffff) >>> 0);
  return Buffer.concat([length, content, checksum]);
}

// Original geometric sprout artwork, kept inside the maskable icon's safe circle.
export function makeIcon(size) {
  const pixels = Buffer.alloc(size * (1 + size * 3));
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const v = y / size;
      const left = ((u - 0.41) / 0.12) ** 2 + ((v - 0.45) / 0.08) ** 2 < 1;
      const right = ((u - 0.59) / 0.12) ** 2 + ((v - 0.36) / 0.08) ** 2 < 1;
      const stem = Math.abs(u - 0.5) < 0.018 && v > 0.36 && v < 0.72;
      const color = left || right || stem ? [219, 231, 190] : [21, 63, 50];
      pixels.set(color, y * (size * 3 + 1) + 1 + x * 3);
    }
  }
  const header = Buffer.alloc(13);
  header.writeUInt32BE(size, 0);
  header.writeUInt32BE(size, 4);
  header[8] = 8;
  header[9] = 2;
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk("IHDR", header),
    chunk("IDAT", deflateSync(pixels)),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}
