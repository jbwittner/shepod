// Creates the development .env of the core and of the agent from their .env.example, when it is missing,
// so that `pnpm dev` works on a fresh clone. An existing .env is never touched.
// Run by `pnpm dev` (both modules), `pnpm dev:core` and `pnpm dev:agent`: node scripts/dev-env.ts [core|agent].
import { copyFileSync, existsSync } from "node:fs";
import { join } from "node:path";

/** The modules that load a .env in development, by the folder name under packages/. */
const MODULES = ["core", "agent"];

/** Name of the file each module's dev script loads (node --env-file-if-exists). */
const ENV_FILE = ".env";

/** Name of the committed example it is created from. */
const EXAMPLE_FILE = ".env.example";

/** Exit code when the argument names no module. */
const EXIT_CODE_INVALID = 1;

const root = join(import.meta.dirname, "..");
const requested: string | undefined = process.argv[2];
let modules: string[] = MODULES;
if (requested !== undefined) {
  modules = [requested];
}

for (const module of modules) {
  if (!MODULES.includes(module)) {
    console.error(`✗ unknown module ${module}: expected one of ${MODULES.join(", ")}`);
    process.exit(EXIT_CODE_INVALID);
  }
  const folder = join(root, "packages", module);
  const envFile = join(folder, ENV_FILE);
  if (!existsSync(envFile)) {
    copyFileSync(join(folder, EXAMPLE_FILE), envFile);
    console.log(`created packages/${module}/${ENV_FILE} from ${EXAMPLE_FILE}`);
  }
}
