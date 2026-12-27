/** Whether this page is being left because of a sign-out, here or in another tab: no text is then saved. */
export class SignOutState {
  private isLeavingPage = false;
  private readonly listeners = new Set<() => void>();

  /** True from the sign-out until another page is shown. */
  get isLeaving(): boolean {
    return this.isLeavingPage;
  }

  /** The user has signed out: the inputs on screen forget their text, and save nothing until end(). */
  begin(): void {
    this.isLeavingPage = true;
    for (const listener of this.listeners) {
      listener();
    }
  }

  /** Another page is shown: its texts are kept as usual. */
  end(): void {
    this.isLeavingPage = false;
  }

  /** Calls back at each sign-out, until the returned function is called. */
  follow(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }
}

/** The state of this tab: one object, since a page that is left may still save a text. */
export const signOutState = new SignOutState();
