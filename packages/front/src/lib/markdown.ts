import type { HighlightTheme, Theme } from "svelte-streamdown";

/** Addresses an answer may link to: web pages and mailboxes, never code nor a page of Shepod. */
export const LINK_PREFIXES = ["https://", "http://", "mailto:"];

/** The address a link of an answer opens; undefined when it must stay plain text. */
export function linkAddress(href: string): string | undefined {
  let address: string | undefined;
  if (URL.canParse(href)) {
    // As the browser reads it: without the spaces and line breaks that could hide its protocol.
    const { href: parsed } = new URL(href);
    if (LINK_PREFIXES.some((prefix) => parsed.startsWith(prefix))) {
      address = parsed;
    }
  }
  return address;
}

/** Name of the highlighter's theme below. */
export const CODE_THEME_NAME = "shepod";

/** Colors of the code, each as light-dark(light, dark), so that they follow the page's theme. */
export const CODE_THEME: HighlightTheme = {
  name: CODE_THEME_NAME,
  type: "dark",
  background: "transparent",
  foreground: "var(--shepod-ink)",
  tokens: {
    attr: "light-dark(#0550ae, #79c0ff)",
    "code-inline": "light-dark(#953800, #ffa657)",
    command: "light-dark(#6639ba, #d2a8ff)",
    comment: "var(--shepod-muted)",
    deleted: "light-dark(#a40e26, #ff7b72)",
    function: "light-dark(#6639ba, #d2a8ff)",
    heading: "light-dark(#0550ae, #79c0ff)",
    inserted: "light-dark(#116329, #7ee787)",
    keyword: "light-dark(#a40e26, #ff7b72)",
    link: "light-dark(#0550ae, #58a6ff)",
    literal: "light-dark(#0550ae, #79c0ff)",
    meta: "var(--shepod-muted)",
    number: "light-dark(#0550ae, #79c0ff)",
    operator: "light-dark(#a40e26, #d2a8ff)",
    property: "light-dark(#0550ae, #79c0ff)",
    selector: "light-dark(#116329, #7ee787)",
    string: "light-dark(#0a3069, #a5d6ff)",
    tag: "light-dark(#116329, #7ee787)",
    token: "var(--shepod-ink)",
    type: "light-dark(#953800, #ffa657)",
    variable: "light-dark(#953800, #ffa657)",
  },
};

/** Classes of the citations, which need sources the answers never have. */
const NO_CITATION: Theme["inlineCitation"] = {
  preview: "",
  carousel: { header: "", stepCounter: "", buttons: "", title: "", url: "", favicon: "" },
  list: { base: "", item: "", title: "", url: "", favicon: "" },
};

/**
 * Classes of every element of an answer, in the page's colors. It replaces the library's theme as a
 * whole, whose own colors ignore the theme the visitor picked.
 */
export const MARKDOWN_THEME: Theme = {
  link: { base: "", blocked: "text-muted" },
  h1: { base: "" },
  h2: { base: "" },
  h3: { base: "" },
  h4: { base: "" },
  h5: { base: "" },
  h6: { base: "" },
  paragraph: { base: "my-3" },
  ul: { base: "my-3 list-disc pl-6" },
  ol: { base: "my-3 list-decimal pl-6" },
  li: { base: "my-1 marker:text-muted", checkbox: "mr-2 -ml-5 align-middle" },
  code: {
    base: "my-3 flex w-full flex-col overflow-hidden rounded-[10px] border border-line bg-surface",
    container: "relative",
    header: "flex min-h-9 items-center justify-between border-b border-line pr-1.5 pl-3.5",
    buttons: "flex items-center",
    language: "font-mono text-xs text-muted",
    pre: "overflow-x-auto px-3.5 py-3 font-mono text-[13px] leading-relaxed",
    line: "block",
    lineNumber: "",
  },
  codespan: { base: "rounded bg-selected px-1.5 py-0.5 font-mono text-[0.9em]" },
  image: { base: "", image: "" },
  blockquote: { base: "my-3 border-l-[3px] border-line-strong pl-3.5 text-muted" },
  alert: {
    base: "my-3 border-l-[3px] pl-3.5",
    title: "flex items-center gap-2 font-semibold capitalize",
    icon: "size-4 stroke-current",
    note: "border-line-strong",
    tip: "border-online",
    warning: "border-warning",
    caution: "border-danger",
    important: "border-brand",
  },
  table: {
    base: "my-3 max-w-full overflow-x-auto rounded-[10px] border border-line",
    table: "w-full border-collapse text-[13px]",
    expanded: "",
  },
  thead: { base: "bg-surface" },
  tbody: { base: "" },
  tfoot: { base: "border-t border-line" },
  tr: { base: "border-line not-last:border-b" },
  td: { base: "px-3 py-2 align-top" },
  th: { base: "px-3 py-2 font-semibold" },
  sup: { base: "" },
  sub: { base: "" },
  hr: { base: "my-5 border-line" },
  strong: { base: "font-semibold" },
  mermaid: { base: "", icon: "", buttons: "", error: "" },
  math: { block: "", inline: "" },
  br: { base: "" },
  em: { base: "italic" },
  del: { base: "text-muted line-through" },
  footnoteRef: {
    base: "cursor-pointer rounded border border-line bg-surface px-1 text-xs text-muted hover:text-ink",
  },
  descriptionList: { base: "my-3" },
  descriptionTerm: { base: "font-semibold" },
  descriptionDetail: { base: "ml-4 text-muted" },
  inlineCitation: NO_CITATION,
  components: {
    button:
      "flex size-8 cursor-pointer items-center justify-center rounded-md p-2 text-muted hover:bg-selected hover:text-ink",
    popover:
      "fixed z-10 max-w-sm rounded-[10px] border border-line-strong bg-surface p-3 text-[13px] text-ink shadow-lg [&_p]:my-0",
  },
};
