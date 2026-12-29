import { describe, expect, it } from "vitest";

import { findUnpublished, type Publication } from "../../find-unpublished.ts";

const PUBLICATION: Publication = {
  owner: "JBWittner",
  imageTag: "main-20261229212551-6191d72",
  npmVersion: "0.1.0-main-6191d72",
  token: "made-up-token",
};

const CORE_IMAGE = "https://ghcr.io/v2/jbwittner/shepod-core/manifests/main-20261229212551-6191d72";
const AGENT_IMAGE =
  "https://ghcr.io/v2/jbwittner/shepod-agent/manifests/main-20261229212551-6191d72";
const COMMON_PACKAGE = "https://npm.pkg.github.com/@jbwittner%2fshepod-common";
const AGENT_PACKAGE = "https://npm.pkg.github.com/@jbwittner%2fshepod-agent";

/** Gives the answers of registries that hold everything, except for the addresses replaced. */
function fakeRegistries(replaced: Record<string, () => Response> = {}): typeof fetch {
  const packageAnswer = (): Response =>
    Response.json({ versions: { "0.1.0-main-0000000": {}, "0.1.0-main-6191d72": {} } });
  const answers: Record<string, () => Response> = {
    "https://ghcr.io/token?service=ghcr.io&scope=repository:jbwittner/shepod-core:pull": () =>
      Response.json({ token: "core-pull" }),
    "https://ghcr.io/token?service=ghcr.io&scope=repository:jbwittner/shepod-agent:pull": () =>
      Response.json({ token: "agent-pull" }),
    [CORE_IMAGE]: () => new Response(null, { status: 200 }),
    [AGENT_IMAGE]: () => new Response(null, { status: 200 }),
    [COMMON_PACKAGE]: packageAnswer,
    [AGENT_PACKAGE]: packageAnswer,
    ...replaced,
  };
  const expectedLogins: Record<string, string> = {
    [CORE_IMAGE]: "Bearer core-pull",
    [AGENT_IMAGE]: "Bearer agent-pull",
    [COMMON_PACKAGE]: "Bearer made-up-token",
    [AGENT_PACKAGE]: "Bearer made-up-token",
  };
  return (input, init) => {
    const request = new Request(input, init);
    const url = input instanceof Request ? input.url : input.toString();
    const answer = answers[url];
    if (answer === undefined) {
      throw new Error(`unexpected address: ${url}`);
    }
    const login = expectedLogins[url];
    if (login !== undefined) {
      expect(request.headers.get("Authorization")).toBe(login);
    }
    return Promise.resolve(answer());
  };
}

const notFound = (): Response => new Response(null, { status: 404 });

describe("findUnpublished", () => {
  it("finds nothing when both images and both packages are published", async () => {
    expect(await findUnpublished(PUBLICATION, fakeRegistries())).toEqual([]);
  });

  it("lists everything for a commit never published", async () => {
    const otherVersion = (): Response => Response.json({ versions: { "0.1.0-main-0000000": {} } });
    const registries = fakeRegistries({
      [CORE_IMAGE]: notFound,
      [AGENT_IMAGE]: notFound,
      [COMMON_PACKAGE]: otherVersion,
      [AGENT_PACKAGE]: otherVersion,
    });
    expect(await findUnpublished(PUBLICATION, registries)).toEqual([
      "ghcr.io/jbwittner/shepod-core:main-20261229212551-6191d72",
      "ghcr.io/jbwittner/shepod-agent:main-20261229212551-6191d72",
      "@jbwittner/shepod-common@0.1.0-main-6191d72",
      "@jbwittner/shepod-agent@0.1.0-main-6191d72",
    ]);
  });

  it("lists only what a run that failed halfway left out", async () => {
    const registries = fakeRegistries({ [AGENT_IMAGE]: notFound, [AGENT_PACKAGE]: notFound });
    expect(await findUnpublished(PUBLICATION, registries)).toEqual([
      "ghcr.io/jbwittner/shepod-agent:main-20261229212551-6191d72",
      "@jbwittner/shepod-agent@0.1.0-main-6191d72",
    ]);
  });

  it.each([
    [
      "the login of the images",
      "https://ghcr.io/token?service=ghcr.io&scope=repository:jbwittner/shepod-core:pull",
      403,
    ],
    ["an image", AGENT_IMAGE, 500],
    ["a package", COMMON_PACKAGE, 401],
  ])("fails when the registry refuses %s, rather than guess", async (_what, address, status) => {
    const registries = fakeRegistries({ [address]: () => new Response(null, { status }) });
    await expect(findUnpublished(PUBLICATION, registries)).rejects.toThrow(`HTTP ${status}`);
  });

  it("fails when the registry lists no versions in its answer", async () => {
    const registries = fakeRegistries({ [AGENT_PACKAGE]: () => Response.json({}) });
    await expect(findUnpublished(PUBLICATION, registries)).rejects.toThrow("no versions");
  });

  it("fails when the registry gives no token for the images", async () => {
    const registries = fakeRegistries({
      "https://ghcr.io/token?service=ghcr.io&scope=repository:jbwittner/shepod-core:pull": () =>
        Response.json({}),
    });
    await expect(findUnpublished(PUBLICATION, registries)).rejects.toThrow("no token");
  });
});
