import { createContext } from "svelte";

import type { ConfigurationReader, ConfigurationView } from "./configuration-reader.ts";

/** What the tabs of the "Configuration" page share: what was read, and its reader. */
export type ConfigurationContext = {
  readonly view: ConfigurationView;
  readonly reader: ConfigurationReader;
};

/** Gives the configuration that the page's layout set, and sets it. */
export const [getConfigurationContext, setConfigurationContext] =
  createContext<ConfigurationContext>();
