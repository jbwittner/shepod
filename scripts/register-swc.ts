// Lets Node run the TypeScript sources of the core and the agent in development (`node --import`).
// Node strips types by itself, but cannot run decorators nor emit the metadata NestJS injects from:
// SWC compiles each .ts file of the repository as it is loaded, with the same settings as tsc.
import { readFileSync } from "node:fs";
import { type LoadFnOutput, type LoadHookContext, registerHooks } from "node:module";
import { fileURLToPath } from "node:url";

import { type Options, transformSync } from "@swc/core";

/** Extension of the files this hook compiles. */
const TYPESCRIPT_EXTENSION = ".ts";

/** Folder whose files are left to Node: dependencies are already JavaScript. */
const DEPENDENCIES_FOLDER = "/node_modules/";

/** SWC settings matching tsconfig: legacy decorators with their metadata, ES modules. */
const SWC_OPTIONS: Options = {
  jsc: {
    parser: { syntax: "typescript", decorators: true },
    transform: { legacyDecorator: true, decoratorMetadata: true },
    target: "es2024",
    keepClassNames: true,
  },
  module: { type: "es6" },
  sourceMaps: "inline",
};

/** Whether this module is a TypeScript file of the repository, which SWC must compile. */
function isOwnTypeScript(url: string): boolean {
  return (
    url.startsWith("file:") &&
    url.endsWith(TYPESCRIPT_EXTENSION) &&
    !url.includes(DEPENDENCIES_FOLDER)
  );
}

registerHooks({
  /** Compiles the repository's TypeScript files; any other module loads as usual. */
  load(
    url: string,
    context: LoadHookContext,
    nextLoad: (url: string, context?: Partial<LoadHookContext>) => LoadFnOutput,
  ): LoadFnOutput {
    let output: LoadFnOutput;
    if (isOwnTypeScript(url)) {
      const filename = fileURLToPath(url);
      const { code } = transformSync(readFileSync(filename, "utf8"), { ...SWC_OPTIONS, filename });
      output = { format: "module", source: code, shortCircuit: true };
    } else {
      output = nextLoad(url, context);
    }
    return output;
  },
});
