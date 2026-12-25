/**
 * Writes the core ↔ agent contract of the current version in contracts/, which is committed. Run it
 * after raising PROTOCOL_VERSION: `pnpm --filter @jbwittner/shepod-common contract`.
 */
import { mkdirSync, writeFileSync } from "node:fs";

import { PROTOCOL_VERSION } from "../src/index.ts";
import { contractFile, contractJsonSchema, CONTRACTS_FOLDER } from "./contract-schema.ts";

/** Spaces that indent the written file, before Prettier formats it. */
const INDENTATION = 2;

mkdirSync(CONTRACTS_FOLDER, { recursive: true });
const text = JSON.stringify(contractJsonSchema(), null, INDENTATION);
writeFileSync(contractFile(PROTOCOL_VERSION), `${text}\n`);
