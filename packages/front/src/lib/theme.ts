/** The appearances of the design: dark, light, or the one the system asks for. */
export const Theme = { dark: "dark", light: "light", system: "system" } as const;

/** One of the values of Theme. */
export type ThemeValue = (typeof Theme)[keyof typeof Theme];

/** The theme until the visitor picks another: dark, as the design shows it. */
export const DEFAULT_THEME: ThemeValue = Theme.dark;

/** Key of the chosen theme in the browser's storage. */
const THEME_STORAGE_KEY = "shepod.theme";

/** Every theme, to check a saved value. */
const THEMES: readonly string[] = Object.values(Theme);

/** The theme saved in this storage; dark when none was saved, when it is not a theme, or when the storage is blocked. */
export function readTheme(storage: Pick<Storage, "getItem">): ThemeValue {
  let theme: ThemeValue = DEFAULT_THEME;
  try {
    const saved = storage.getItem(THEME_STORAGE_KEY);
    const isSavedTheme = saved !== null && isTheme(saved);
    if (isSavedTheme) {
      theme = saved;
    }
  } catch {
    // A browser can block the storage: the default theme still applies.
  }
  return theme;
}

/** True when this saved text names a theme. */
function isTheme(value: string): value is ThemeValue {
  return THEMES.includes(value);
}

/** Keeps this theme for the next visits; a storage that refuses is ignored, the page still shows it. */
export function saveTheme(storage: Pick<Storage, "setItem">, theme: ThemeValue): void {
  try {
    storage.setItem(THEME_STORAGE_KEY, theme);
  } catch {
    // Private browsing or a full storage: the theme only lasts until the page is closed.
  }
}

/** Shows this theme: the stylesheet reads it from the data-theme attribute of the root element. */
export function applyTheme(root: { dataset: DOMStringMap }, theme: ThemeValue): void {
  root.dataset.theme = theme;
}
