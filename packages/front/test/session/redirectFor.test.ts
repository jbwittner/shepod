import { describe, expect, it } from "vitest";

import { redirectFor } from "../../src/lib/session.ts";

describe("redirectFor", () => {
  it("sends a signed-out visitor to the sign-in page", () => {
    expect(redirectFor({ status: "signed_out" }, "/")).toBe("/login");
  });

  it("keeps a signed-out visitor on the sign-in page", () => {
    expect(redirectFor({ status: "signed_out" }, "/login")).toBeUndefined();
  });

  it("sends a signed-in visitor from the sign-in page to the home page", () => {
    expect(redirectFor({ status: "signed_in", actor: { name: "owner" } }, "/login")).toBe("/");
  });

  it("keeps a signed-in visitor where they are", () => {
    expect(redirectFor({ status: "signed_in", actor: { name: "owner" } }, "/")).toBeUndefined();
  });

  it("moves nobody while the core cannot be reached: each page says so", () => {
    expect(redirectFor({ status: "unreachable" }, "/")).toBeUndefined();
    expect(redirectFor({ status: "unreachable" }, "/login")).toBeUndefined();
  });
});
