/**
 * Writes the JSON Schemas of the configuration repository's files in schemas/, which is committed.
 * Run it after a change of their zod schemas: `pnpm --filter @jbwittner/shepod-core schemas`.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { profileJsonSchema, rootFileJsonSchema } from "../src/configuration/json-schemas.ts";

/** The folder of the committed schemas, at the root of the repository. */
const SCHEMAS_FOLDER = join(import.meta.dirname, "../../../schemas");

/** Spaces that indent the written files, before Prettier formats them. */
const INDENTATION = 2;

/** Each committed file with its schema. */
const SCHEMAS: Record<string, object> = {
  "shepod.v2.schema.json": rootFileJsonSchema(),
  "profile.v2.schema.json": profileJsonSchema(),
};

mkdirSync(SCHEMAS_FOLDER, { recursive: true });
for (const [fileName, schema] of Object.entries(SCHEMAS)) {
  writeFileSync(join(SCHEMAS_FOLDER, fileName), `${JSON.stringify(schema, null, INDENTATION)}\n`);
}
