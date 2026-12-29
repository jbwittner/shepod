/** Images for the checks that run the real programs, which may decode what they are given. */
import { randomBytes } from "node:crypto";
import { crc32, deflateSync } from "node:zlib";

/** The first bytes of every PNG file. */
const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

/** The header's last fields: 8 bits for each of red, green and blue, and the only methods that exist. */
const COLOR_FIELDS = Buffer.from([8, 2, 0, 0, 0]);

/** Bytes of one pixel. */
const PIXEL_BYTES = 3;

/** A PNG file, and its dimensions. */
export type MadeUpPng = { content: Buffer; width: number; height: number };

/** A chunk of a PNG file: its length, its type, its data, then a checksum of the last two. */
function chunk(type: string, data: Buffer): Buffer {
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length);
  const typed = Buffer.concat([Buffer.from(type), data]);
  const checksum = Buffer.alloc(4);
  checksum.writeUInt32BE(crc32(typed));
  return Buffer.concat([length, typed, checksum]);
}

/** A valid PNG of these dimensions, all of one random color, so that no two are the same. */
export function madeUpPng(width = 640, height = 400): MadeUpPng {
  const header = Buffer.alloc(8);
  header.writeUInt32BE(width);
  header.writeUInt32BE(height, 4);
  // Each line starts with the number of its filter, 0 for none.
  const line = Buffer.concat([Buffer.from([0]), Buffer.alloc(width * PIXEL_BYTES, randomBytes(3))]);
  const lines = Buffer.concat(Array.from({ length: height }, () => line));
  const content = Buffer.concat([
    PNG_SIGNATURE,
    chunk("IHDR", Buffer.concat([header, COLOR_FIELDS])),
    chunk("IDAT", deflateSync(lines)),
    chunk("IEND", Buffer.alloc(0)),
  ]);
  return { content, width, height };
}
