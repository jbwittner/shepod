import { readFileSync } from "node:fs";
import postgres from "postgres";

/** Longest wait for Postgres to answer the readiness query: below the 3 s timeout of the healthchecks. */
export const DATABASE_CHECK_TIMEOUT_MS = 2000;

/** Connections the readiness check opens: a single one, closed after the query. */
const CHECK_CONNECTIONS = 1;

/** Wait before closing the check's connection: none, so that a hung connection is dropped at once. */
const CLOSE_TIMEOUT_SECONDS = 0;

/**
 * Whether Postgres answers SELECT 1 within the timeout, on a connection opened for this check only.
 * False when the URL file is missing or empty, when the connection fails, or when the answer is late.
 */
export async function isDatabaseReady(urlFile: string, timeoutMs: number): Promise<boolean> {
  let isReady = false;
  // Reread on each check, so that a URL mounted or rotated after startup needs no restart.
  const url = readUrl(urlFile);
  if (url !== undefined) {
    let timer: NodeJS.Timeout | undefined;
    const lateAnswer = new Promise<boolean>((resolve) => {
      timer = setTimeout(() => {
        resolve(false);
      }, timeoutMs);
    });
    let sql: postgres.Sql | undefined;
    try {
      sql = postgres(url, { max: CHECK_CONNECTIONS, onnotice: ignoreNotice });
      const answer = sql`SELECT 1`.then(
        () => true,
        () => false,
      );
      isReady = await Promise.race([answer, lateAnswer]);
    } catch {
      // A malformed URL: the error is not logged, since the URL holds the password.
      isReady = false;
    } finally {
      clearTimeout(timer);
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

/** Drops the notices Postgres sends, which the driver would otherwise print on stderr. */
function ignoreNotice(): void {}
