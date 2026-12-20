import { readFileSync } from "node:fs";
import postgres from "postgres";

/** Longest wait for Postgres to answer the readiness query, in seconds: below the 3 s timeout of the healthchecks. */
export const DATABASE_CHECK_TIMEOUT_SECONDS = 2;

/** Connections the readiness check opens: a single one, closed after the query. */
const CHECK_CONNECTIONS = 1;

/** Wait before closing the check's connection: none, so that a hung connection is dropped at once. */
const CLOSE_TIMEOUT_SECONDS = 0;

/**
 * Whether Postgres answers SELECT 1 within the timeout, on a connection opened for this check only.
 * False when the URL file is missing or empty, when the URL is malformed, or when Postgres fails or is late.
 */
export async function isDatabaseReady(urlFile: string, timeoutSeconds: number): Promise<boolean> {
  let isReady = false;
  // Reread on each check, so that a URL mounted or rotated after startup needs no restart.
  const url = readUrl(urlFile);
  if (url !== undefined) {
    let sql: postgres.Sql | undefined;
    try {
      // query_timeout covers the wait for the connection too, so a server that never answers fails in time.
      sql = postgres(url, {
        max: CHECK_CONNECTIONS,
        connect_timeout: timeoutSeconds,
        query_timeout: timeoutSeconds,
      });
      await sql`SELECT 1`;
      isReady = true;
    } catch {
      // Not logged: the error can quote the URL, which holds the password.
    } finally {
      if (sql !== undefined) {
        await sql.end({ timeout: CLOSE_TIMEOUT_SECONDS });
      }
    }
  }
  return isReady;
}

/** The URL written in this file, without its trailing newline; undefined when missing or empty. */
function readUrl(file: string): string | undefined {
  let url: string | undefined;
  try {
    const text = readFileSync(file, "utf8").trim();
    if (text !== "") {
      url = text;
    }
  } catch {
    // A missing file means that the database is not configured yet.
  }
  return url;
}
