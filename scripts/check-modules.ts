// Checks that modules depend only on what they are allowed to see,
// so that each one can one day move to its own repository,
// and that they all carry the same version: the project has one version.
// Run by `pnpm check` (node scripts/check-modules.ts).
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

/** Scope of the repository's own packages. */
const OWN_SCOPE = "@jbwittner/";

/** The only version a module may give to another module of the repository. */
const WORKSPACE_VERSION = "workspace:*";

/** Folder that holds the shipped modules, one per subfolder. */
const PACKAGES_DIR = "packages";

/** Exit code when a dependency breaks the rules. */
const EXIT_CODE_INVALID = 1;

/** For each module, the repository modules it is allowed to use. */
const ALLOWED: Record<string, string[]> = {
  "@jbwittner/shepod-agent-protocol": [],
  "@jbwittner/shepod-front-api": [],
  "@jbwittner/shepod-core": ["@jbwittner/shepod-agent-protocol", "@jbwittner/shepod-front-api"],
  "@jbwittner/shepod-agent": ["@jbwittner/shepod-agent-protocol"],
  "@jbwittner/shepod-front": ["@jbwittner/shepod-front-api"],
};

/** The parts of a package.json this check reads. */
type Manifest = {
  name: string;
  version: string;
  dependencies?: Record<string, string>;
  devDependencies?: Record<string, string>;
  peerDependencies?: Record<string, string>;
};

const root = join(import.meta.dirname, "..");
const errors: string[] = [];

/** Each module's version, by module name: they must all be the same. */
const versions = new Map<string, string>();

for (const folder of readdirSync(join(root, PACKAGES_DIR))) {
  const manifestPath = join(root, PACKAGES_DIR, folder, "package.json");
  const manifest = JSON.parse(readFileSync(manifestPath, "utf8")) as Manifest;
  const allowed = ALLOWED[manifest.name];
  versions.set(manifest.name, manifest.version);

  if (allowed === undefined) {
    const location = `${PACKAGES_DIR}/${folder}`;
    errors.push(`${manifest.name} (${location}): unknown module, declare it in this script`);
  } else {
    const dependencies = {
      ...manifest.dependencies,
      ...manifest.devDependencies,
      ...manifest.peerDependencies,
    };
    for (const [dependency, version] of Object.entries(dependencies)) {
      const isOwnModule = dependency.startsWith(OWN_SCOPE);
      if (isOwnModule && !allowed.includes(dependency)) {
        errors.push(`${manifest.name} is not allowed to depend on ${dependency}`);
      }
      if (isOwnModule && version !== WORKSPACE_VERSION) {
        errors.push(`${manifest.name}: ${dependency} must be declared as "${WORKSPACE_VERSION}"`);
      }
    }
  }
}

const distinctVersions = new Set(versions.values());
if (distinctVersions.size > 1) {
  const listed = [...versions].map(([name, version]) => `${name} ${version}`).join(", ");
  errors.push(`modules must share one version: ${listed}`);
}

if (errors.length > 0) {
  for (const error of errors) {
    console.error(`✗ ${error}`);
  }
  process.exit(EXIT_CODE_INVALID);
} else {
  const moduleCount = Object.keys(ALLOWED).length;
  console.log(`✓ module dependencies and versions are valid (${moduleCount} modules)`);
}
