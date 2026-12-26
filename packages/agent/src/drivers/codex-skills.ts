import { existsSync, readdirSync, realpathSync } from "node:fs";
import { join } from "node:path";

import { z } from "zod";

/** The file that makes a folder a skill. */
const SKILL_FILE = "SKILL.md";

/** The answer of Codex that lists the skills it loaded, from every place where it looks for some. */
export const SkillsAnswerSchema = z.object({
  data: z.array(
    z.object({ skills: z.array(z.object({ path: z.string(), enabled: z.boolean() })) }),
  ),
});

/** What Codex says of the skills that it loaded. */
type SkillsAnswer = z.infer<typeof SkillsAnswerSchema>;

/** The real path of the SKILL.md of each skill in this folder, by name; none without this folder. */
export function listSkillFiles(folder: string): Map<string, string> {
  const files = new Map<string, string>();
  if (existsSync(folder)) {
    for (const name of readdirSync(folder).sort()) {
      const file = join(folder, name, SKILL_FILE);
      if (existsSync(file)) {
        files.set(name, realpathSync(file));
      }
    }
  }
  return files;
}

/**
 * The names of the skills listed before the request that Codex did not load, or disabled. One that is
 * no longer in the folder is ignored: a new version was installed in the meantime.
 */
export function missingSkills(
  installed: ReadonlyMap<string, string>,
  folder: string,
  { data }: SkillsAnswer,
): string[] {
  const loaded = new Set<string>();
  for (const { skills } of data) {
    for (const { path, enabled } of skills) {
      if (enabled) {
        loaded.add(path);
      }
    }
  }
  const current = listSkillFiles(folder);
  const missing: string[] = [];
  for (const [name, path] of installed) {
    // By path: the header may give another name, and the working folder may have a skill of this one.
    if (!loaded.has(path) && current.has(name)) {
      missing.push(name);
    }
  }
  return missing;
}
