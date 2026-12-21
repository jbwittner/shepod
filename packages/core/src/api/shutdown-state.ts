import { type BeforeApplicationShutdown, Injectable } from "@nestjs/common";

/** Whether the core received SIGTERM: /readyz then answers 503 until the process exits. */
@Injectable()
export class ShutdownState implements BeforeApplicationShutdown {
  /** True once shutdown started; Kubernetes and Compose must then stop sending traffic. */
  isShuttingDown = false;

  /** Called by Nest first thing on shutdown, before the HTTP server closes. */
  beforeApplicationShutdown(): void {
    this.isShuttingDown = true;
  }
}
