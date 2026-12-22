import { z } from "zod";

import {
  AgentResultKind,
  type RepositoryConfiguration,
  RepositoryConfigurationSchema,
} from "../configuration/repository-configuration.ts";

/** A file of an agent, whose content is given by its place in the list of contents. */
const PackedFileSchema = z.strictObject({
  path: z.string(),
  isExecutable: z.boolean(),
  content: z.number().int().min(0),
});

/** A version where each content is written once: agents often share their skills. */
const PackedConfigurationSchema = z.strictObject({
  /** The version, without any file. */
  configuration: RepositoryConfigurationSchema,
  /** The files of each agent, in the order of the version's agents. */
  files: z.array(z.array(PackedFileSchema)),
  contents: z.array(z.string()),
});

export type PackedConfiguration = z.infer<typeof PackedConfigurationSchema>;

/** The version as it is stored. */
export function packConfiguration(configuration: RepositoryConfiguration): PackedConfiguration {
  const places = new Map<string, number>();
  const files: PackedConfiguration["files"] = [];
  const agents = configuration.agents.map((agent) => {
    let packed = agent;
    const packedFiles: PackedConfiguration["files"][number] = [];
    if (agent.result.kind === AgentResultKind.ready) {
      for (const { path, isExecutable, content } of agent.result.content.files) {
        const place = places.get(content) ?? places.size;
        places.set(content, place);
        packedFiles.push({ path, isExecutable, content: place });
      }
      const content = { ...agent.result.content, files: [] };
      packed = { ...agent, result: { kind: AgentResultKind.ready, content } };
    }
    files.push(packedFiles);
    return packed;
  });
  return { configuration: { ...configuration, agents }, files, contents: [...places.keys()] };
}

/** The version that was stored; undefined when this core does not understand it. */
export function unpackConfiguration(stored: unknown): RepositoryConfiguration | undefined {
  let configuration: RepositoryConfiguration | undefined;
  const packed = PackedConfigurationSchema.safeParse(stored);
  if (packed.success) {
    const { files, contents } = packed.data;
    const agents = packed.data.configuration.agents.map((agent, index) => {
      let unpacked: unknown = agent;
      if (agent.result.kind === AgentResultKind.ready) {
        // What is missing stays undefined: the schema below then refuses the version.
        const agentFiles = files[index]?.map((file) => ({
          ...file,
          content: contents[file.content],
        }));
        const content = { ...agent.result.content, files: agentFiles };
        unpacked = { ...agent, result: { kind: AgentResultKind.ready, content } };
      }
      return unpacked;
    });
    const version: unknown = { ...packed.data.configuration, agents };
    configuration = RepositoryConfigurationSchema.safeParse(version).data;
  }
  return configuration;
}
