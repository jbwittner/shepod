// Checks that modules depend only on what they are allowed to see,
// so that each one can one day move to its own repository.
// Run by `pnpm check` (node scripts/check-modules.ts).
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

/** For each module, the repository modules it is allowed to use. */
const ALLOWED: Record<string, string[]> = {
  "@shepod/agent-protocol": [],
  "@shepod/front-api": [],
  "@shepod/core": ["@shepod/agent-protocol", "@shepod/front-api"],
  "@shepod/agent": ["@shepod/agent-protocol"],
  "@shepod/front": ["@shepod/front-api"],
};

type Manifest = {
  name: string;
  dependencies?: Record<string, string>;
  devDependencies?: Record<string, string>;
  peerDependencies?: Record<string, string>;
};

const root = join(import.meta.dirname, "..");
const errors: string[] = [];

for (const dir of readdirSync(join(root, "packages"))) {
  const manifest = JSON.parse(
    readFileSync(join(root, "packages", dir, "package.json"), "utf8"),
  ) as Manifest;
  const allowed = ALLOWED[manifest.name];
  if (!allowed) {
    errors.push(
      `${manifest.name} (packages/${dir}) : unknown module, declare it in scripts/check-modules.ts`,
    );
    continue;
  }
  const deps = {
    ...manifest.dependencies,
    ...manifest.devDependencies,
    ...manifest.peerDependencies,
  };
  for (const [dep, version] of Object.entries(deps)) {
    if (dep.startsWith("@shepod/") && !allowed.includes(dep)) {
      errors.push(`${manifest.name} is not allowed to depend on ${dep}`);
    }
    if (dep.startsWith("@shepod/") && version !== "workspace:*") {
      errors.push(`${manifest.name} : ${dep} must be declared as "workspace:*"`);
    }
  }
}

if (errors.length > 0) {
  for (const e of errors) console.error(`✗ ${e}`);
  process.exit(1);
}
console.log(`✓ module dependencies are valid (${Object.keys(ALLOWED).length} modules)`);
