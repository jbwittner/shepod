import { describe, expect, it } from "vitest";

import { ConfigurationService } from "../../../src/configuration/configuration.service.ts";
import { configurationUnderTest, InMemoryConfigurationStore } from "../../helpers.ts";

describe("ConfigurationService.requiredProtocolVersion", () => {
  it("asks for profiles only with a repository: an older agent would ignore its restrictions", () => {
    const without = new ConfigurationService(undefined, new InMemoryConfigurationStore());

    expect(without.requiredProtocolVersion).toBe(2);
    expect(configurationUnderTest("{}").service.requiredProtocolVersion).toBe(3);
  });
});
