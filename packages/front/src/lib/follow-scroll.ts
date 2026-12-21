/** The scroll of an element, as the browser gives it. */
export type Scroll = { scrollTop: number; scrollHeight: number; clientHeight: number };

/** Distance from the bottom, in pixels, that still counts as the bottom. */
const BOTTOM_MARGIN_PX = 40;

/** Browsers round the scroll and the heights apart: the very bottom can be this far, in pixels. */
const ROUNDING_PX = 1;

/**
 * Whether the page follows the answer after this scroll: yes at the bottom, no once the reader went
 * up. An answer that only grew changes nothing: the browser tells a scroll after the next text came.
 */
export function isFollowing(wasFollowing: boolean, lastTop: number, scroll: Scroll): boolean {
  let follows = wasFollowing;
  const distance = scroll.scrollHeight - scroll.clientHeight - scroll.scrollTop;
  // A shorter content also moves the scroll up, but leaves it at the very bottom.
  const isScrolledUp = scroll.scrollTop < lastTop && distance > ROUNDING_PX;
  if (isScrolledUp) {
    follows = false;
  } else if (distance <= BOTTOM_MARGIN_PX) {
    follows = true;
  }
  return follows;
}

/** Shows the end to a reader who follows the answer; does nothing for null, once the page is left. */
export function followEnd(follows: boolean, scroller: Scroll | null): void {
  if (follows && scroller !== null) {
    scroller.scrollTop = scroller.scrollHeight;
  }
}
