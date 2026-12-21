/** What a key press says, as the browser gives it. */
export type KeyPress = { key: string; shiftKey: boolean; isComposing: boolean; keyCode: number };

/** The key that sends a message. */
const SEND_KEY = "Enter";

/** Key code of a press an input method takes: Safari gives it, without isComposing, to the last one. */
const COMPOSING_KEY_CODE = 229;

/** True when this press sends the message: Enter alone, unless it validates a word being composed. */
export function isSendKey(press: KeyPress): boolean {
  const isComposing = press.isComposing || press.keyCode === COMPOSING_KEY_CODE;
  return press.key === SEND_KEY && !press.shiftKey && !isComposing;
}
