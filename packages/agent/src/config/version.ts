/** End of the entry point's name when Node runs the sources, as `pnpm dev` does. */
const SOURCE_EXTENSION = ".ts";

/** Added to the version of an agent that no published package or image matches; the Dockerfile adds it too. */
const DEVELOPMENT_SUFFIX = "-dev";

/** The version this agent tells the core: its package's, marked as a development one when run from the sources. */
export function announcedVersion(packageVersion: string, entryPoint: string): string {
  let version = packageVersion;
  if (entryPoint.endsWith(SOURCE_EXTENSION)) {
    version = `${packageVersion}${DEVELOPMENT_SUFFIX}`;
  }
  return version;
}
