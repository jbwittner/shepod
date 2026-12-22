import { BadRequestException } from "@nestjs/common";
import type { HttpAdapterHost } from "@nestjs/core";
import { ExecutionContextHost } from "@nestjs/core/helpers/execution-context-host.js";
import { describe, expect, it, vi } from "vitest";

import { BadRequestFilter } from "../../../src/api/bad-request.filter.ts";

describe("BadRequestFilter.catch", () => {
  it("answers 400 without the message it is given", () => {
    const reply = vi.fn();
    const filter = new BadRequestFilter({ httpAdapter: { reply } } as unknown as HttpAdapterHost);
    const response = {};
    const error = new BadRequestException("Unexpected token in private words");
    filter.catch(error, new ExecutionContextHost([{}, response]));
    expect(reply).toHaveBeenCalledWith(response, { statusCode: 400, message: "Bad Request" }, 400);
  });
});
