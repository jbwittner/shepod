// Checks recordings for secrets, without the SDK or a container: node check.ts <recordings folder>.
import { listFilesWithSecrets } from "./secrets.ts";

/** The exit code when a recording holds a secret, or no folder is given. */
const EXIT_CODE_UNSAFE = 1;

const folder = process.argv[2];
if (folder === undefined) {
  process.stderr.write("Give the folder of the recordings.\n");
  process.exitCode = EXIT_CODE_UNSAFE;
} else {
  const offendingFiles = listFilesWithSecrets(folder, undefined);
  for (const file of offendingFiles) {
    process.stdout.write(`holds a secret: ${file}\n`);
  }
  if (offendingFiles.length > 0) {
    process.exitCode = EXIT_CODE_UNSAFE;
  } else {
    process.stdout.write("no secret found\n");
  }
}
