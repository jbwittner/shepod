/** Bytes in a kilobyte, and kilobytes in a megabyte, as the systems' file managers count them. */
const UNIT = 1024;

/** Writes a size for a human: "512 bytes", "84 kB", "1.3 MB". */
export function formatSize(bytes: number): string {
  const kilobytes = Math.round(bytes / UNIT);
  let text: string;
  if (bytes === 1) {
    text = "1 byte";
  } else if (bytes < UNIT) {
    text = `${bytes} bytes`;
  } else if (kilobytes < UNIT) {
    text = `${kilobytes} kB`;
  } else {
    // Number() drops a decimal that is zero.
    text = `${Number((bytes / UNIT / UNIT).toFixed(1))} MB`;
  }
  return text;
}
