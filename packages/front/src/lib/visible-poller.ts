/** The part of a document that says whether somebody sees the page. */
type VisiblePage = Pick<Document, "visibilityState">;

/** Delay between two reads of the lists while the page is visible: they have no stream yet. */
const REFRESH_INTERVAL_MS = 10_000;

/** Reads again and again while the page is visible. */
export class VisiblePoller {
  private readonly page: VisiblePage;
  private readonly read: () => Promise<void>;

  /** A poller that reads nothing yet; what it reads with never throws. */
  constructor(page: VisiblePage, read: () => Promise<void>) {
    this.page = page;
    this.read = read;
  }

  /** Reads again now, unless nobody sees the page. */
  refresh(): void {
    if (this.page.visibilityState === "visible") {
      void this.read();
    }
  }

  /** Reads after each delay, the first one included, until the returned function is called. */
  start(): () => void {
    const timer = setInterval(() => {
      this.refresh();
    }, REFRESH_INTERVAL_MS);
    return () => {
      clearInterval(timer);
    };
  }
}
