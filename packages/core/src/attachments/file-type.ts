import { type Attachment, AttachmentSchema, AttachmentType } from "@jbwittner/shepod-common";

/** The type of a file, with the dimensions of an image when its header gives them. */
export type FileType = Pick<Attachment, "mediaType" | "width" | "height">;

/** The two sides of an image, in pixels. */
type Sides = { width: number; height: number };

/** First bytes of a PNG, and length of the header that ends with its sides. */
const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const PNG_HEADER_LENGTH = 24;
const PNG_WIDTH_OFFSET = 16;
const PNG_HEIGHT_OFFSET = 20;

/** First bytes of the two versions of GIF, and length of the header that ends with its sides. */
const GIF_SIGNATURES = [Buffer.from("GIF87a"), Buffer.from("GIF89a")];
const GIF_HEADER_LENGTH = 10;
const GIF_WIDTH_OFFSET = 6;
const GIF_HEIGHT_OFFSET = 8;

/** First bytes of a JPEG: its start, then the first byte of a marker. */
const JPEG_SIGNATURE = Buffer.from([0xff, 0xd8, 0xff]);
const JPEG_FIRST_MARKER_OFFSET = 2;

/** Starts each marker of a JPEG, and may be repeated before its code. */
const JPEG_MARKER = 0xff;

/** Codes of the markers of a JPEG that start a frame, which holds the sides, but for three of them. */
const JPEG_FIRST_FRAME = 0xc0;
const JPEG_LAST_FRAME = 0xcf;
const JPEG_NOT_FRAMES = [0xc4, 0xc8, 0xcc];

/** Where a frame of a JPEG holds its sides, from its marker, and the bytes that it needs for them. */
const JPEG_HEIGHT_OFFSET = 5;
const JPEG_WIDTH_OFFSET = 7;
const JPEG_FRAME_LENGTH = 9;

/** Bytes of the marker of a JPEG, which the length of its segment does not count. */
const JPEG_MARKER_LENGTH = 2;

/** Shortest length that a segment of a JPEG may announce: the length itself. */
const JPEG_SEGMENT_LENGTH_MIN = 2;

/** First bytes of a WebP: a RIFF file, whose size comes between the two names. */
const RIFF_SIGNATURE = Buffer.from("RIFF");
const WEBP_SIGNATURE = Buffer.from("WEBP");
const WEBP_SIGNATURE_OFFSET = 8;
const WEBP_KIND_OFFSET = 12;

/** The sides of a simple WebP: 14 bits each, after a start code. */
const WEBP_SIMPLE_KIND = "VP8 ";
const WEBP_SIMPLE_START = Buffer.from([0x9d, 0x01, 0x2a]);
const WEBP_SIMPLE_START_OFFSET = 23;
const WEBP_SIMPLE_WIDTH_OFFSET = 26;
const WEBP_SIMPLE_HEIGHT_OFFSET = 28;
const WEBP_SIMPLE_LENGTH = 30;

/** The sides of a lossless WebP, less one: 14 bits each, one after the other. */
const WEBP_LOSSLESS_KIND = "VP8L";
const WEBP_LOSSLESS_SIDES_OFFSET = 21;
const WEBP_LOSSLESS_LENGTH = 25;

/** The sides of an extended WebP, less one: 3 bytes each. */
const WEBP_EXTENDED_KIND = "VP8X";
const WEBP_EXTENDED_WIDTH_OFFSET = 24;
const WEBP_EXTENDED_HEIGHT_OFFSET = 27;
const WEBP_EXTENDED_SIDE_BYTES = 3;
const WEBP_EXTENDED_LENGTH = 30;

/** The bits of a side in a simple or lossless WebP. */
const WEBP_SIDE_BITS = 14;
const WEBP_SIDE_MASK = 2 ** WEBP_SIDE_BITS - 1;

/** The type of this file from its first bytes, whatever its name says; the image is never decoded. */
export function readFileType(content: Buffer): FileType {
  let type: FileType = { mediaType: AttachmentType.other };
  let sides: Sides | undefined;
  if (startsWith(content, PNG_SIGNATURE)) {
    type = { mediaType: AttachmentType.png };
    sides = pngSides(content);
  } else if (startsWith(content, JPEG_SIGNATURE)) {
    type = { mediaType: AttachmentType.jpeg };
    sides = jpegSides(content);
  } else if (GIF_SIGNATURES.some((signature) => startsWith(content, signature))) {
    type = { mediaType: AttachmentType.gif };
    sides = gifSides(content);
  } else if (isWebp(content)) {
    type = { mediaType: AttachmentType.webp };
    sides = webpSides(content);
  }
  if (sides !== undefined && isPossible(sides)) {
    type = { ...type, ...sides };
  }
  return type;
}

/** Whether these bytes are in this file at this place, the start unless given. */
function startsWith(content: Buffer, bytes: Buffer, offset = 0): boolean {
  return content.subarray(offset, offset + bytes.length).equals(bytes);
}

/** Whether the contract accepts these sides: a header may announce anything. */
function isPossible({ width, height }: Sides): boolean {
  const { shape } = AttachmentSchema;
  return shape.width.safeParse(width).success && shape.height.safeParse(height).success;
}

/** Whether this file starts as a WebP. */
function isWebp(content: Buffer): boolean {
  return (
    startsWith(content, RIFF_SIGNATURE) &&
    startsWith(content, WEBP_SIGNATURE, WEBP_SIGNATURE_OFFSET)
  );
}

/** The sides of this PNG; undefined when its header is cut. */
function pngSides(content: Buffer): Sides | undefined {
  let sides: Sides | undefined;
  if (content.length >= PNG_HEADER_LENGTH) {
    sides = {
      width: content.readUInt32BE(PNG_WIDTH_OFFSET),
      height: content.readUInt32BE(PNG_HEIGHT_OFFSET),
    };
  }
  return sides;
}

/** The sides of this GIF; undefined when its header is cut. */
function gifSides(content: Buffer): Sides | undefined {
  let sides: Sides | undefined;
  if (content.length >= GIF_HEADER_LENGTH) {
    sides = {
      width: content.readUInt16LE(GIF_WIDTH_OFFSET),
      height: content.readUInt16LE(GIF_HEIGHT_OFFSET),
    };
  }
  return sides;
}

/** The sides of this JPEG, in the first of its segments that starts a frame; undefined when there is none. */
function jpegSides(content: Buffer): Sides | undefined {
  let sides: Sides | undefined;
  let offset = JPEG_FIRST_MARKER_OFFSET;
  while (sides === undefined && offset + JPEG_FRAME_LENGTH <= content.length) {
    const code = content.readUInt8(offset + 1);
    if (content.readUInt8(offset) !== JPEG_MARKER) {
      // Not a segment: nothing that follows can be read.
      offset = content.length;
    } else if (code === JPEG_MARKER) {
      offset += 1;
    } else if (isJpegFrame(code)) {
      sides = {
        width: content.readUInt16BE(offset + JPEG_WIDTH_OFFSET),
        height: content.readUInt16BE(offset + JPEG_HEIGHT_OFFSET),
      };
    } else {
      const length = content.readUInt16BE(offset + JPEG_MARKER_LENGTH);
      offset += JPEG_MARKER_LENGTH + Math.max(length, JPEG_SEGMENT_LENGTH_MIN);
    }
  }
  return sides;
}

/** Whether the marker of this code starts a frame. */
function isJpegFrame(code: number): boolean {
  const isInRange = code >= JPEG_FIRST_FRAME && code <= JPEG_LAST_FRAME;
  return isInRange && !JPEG_NOT_FRAMES.includes(code);
}

/** The sides of this WebP, which depend on the kind of its first chunk; undefined when it is cut. */
function webpSides(content: Buffer): Sides | undefined {
  let sides: Sides | undefined;
  const kind = content.toString(
    "latin1",
    WEBP_KIND_OFFSET,
    WEBP_KIND_OFFSET + WEBP_SIMPLE_KIND.length,
  );
  const isSimple =
    kind === WEBP_SIMPLE_KIND && startsWith(content, WEBP_SIMPLE_START, WEBP_SIMPLE_START_OFFSET);
  if (isSimple && content.length >= WEBP_SIMPLE_LENGTH) {
    sides = {
      width: content.readUInt16LE(WEBP_SIMPLE_WIDTH_OFFSET) & WEBP_SIDE_MASK,
      height: content.readUInt16LE(WEBP_SIMPLE_HEIGHT_OFFSET) & WEBP_SIDE_MASK,
    };
  } else if (kind === WEBP_LOSSLESS_KIND && content.length >= WEBP_LOSSLESS_LENGTH) {
    const bits = content.readUInt32LE(WEBP_LOSSLESS_SIDES_OFFSET);
    sides = {
      width: (bits & WEBP_SIDE_MASK) + 1,
      height: ((bits >>> WEBP_SIDE_BITS) & WEBP_SIDE_MASK) + 1,
    };
  } else if (kind === WEBP_EXTENDED_KIND && content.length >= WEBP_EXTENDED_LENGTH) {
    sides = {
      width: content.readUIntLE(WEBP_EXTENDED_WIDTH_OFFSET, WEBP_EXTENDED_SIDE_BYTES) + 1,
      height: content.readUIntLE(WEBP_EXTENDED_HEIGHT_OFFSET, WEBP_EXTENDED_SIDE_BYTES) + 1,
    };
  }
  return sides;
}
