<script lang="ts">
  import { Streamdown } from "svelte-streamdown";
  import Code from "svelte-streamdown/code";

  import {
    CODE_THEME,
    CODE_THEME_NAME,
    LINK_PREFIXES,
    linkAddress,
    MARKDOWN_THEME,
  } from "#lib/markdown.ts";

  /** The Markdown an agent wrote; isWritten once no more of it will come. */
  let { content, isWritten }: { content: string; isWritten: boolean } = $props();

  /** Size of each level of heading; the page's title is the only h1, so each one goes down a level. */
  const HEADINGS = [
    { tag: "h2", size: "text-xl" },
    { tag: "h3", size: "text-lg" },
    { tag: "h4", size: "text-base" },
    { tag: "h5", size: "text-sm" },
    { tag: "h6", size: "text-sm" },
  ] as const;
</script>

<!--
  The answer is not trusted: its HTML is shown as text, its images are never loaded, and its links
  lead only out of Shepod. The snippets close what the library lets through whatever the prefixes
  say: an address that starts with "/", which it takes for a page of this site, and <Tags />, which
  it drops. Formulas show as written, without KaTeX.
-->
<div
  class="min-w-0 leading-relaxed wrap-anywhere [&>div>:first-child]:mt-0 [&>div>:last-child]:mb-0 [&_[data-streamdown-image-blocked]]:p-0 [&_[data-streamdown-image-blocked]]:text-muted"
>
  <Streamdown
    {content}
    renderHtml={false}
    allowedImagePrefixes={[]}
    allowedLinkPrefixes={LINK_PREFIXES}
    parseIncompleteMarkdown={!isWritten}
    theme={MARKDOWN_THEME}
    mergeTheme={false}
    highlightTheme={CODE_THEME_NAME}
    highlightThemes={{ [CODE_THEME_NAME]: CODE_THEME }}
    components={{ code: Code, mermaid: Code }}
    controls={{ code: { download: false }, table: false }}
  >
    {#snippet heading({ children, token })}
      {@const { tag, size } = HEADINGS[token.depth - 1] ?? HEADINGS[HEADINGS.length - 1]}
      <svelte:element this={tag} class={["mt-5 mb-2 font-semibold", size]}>
        {@render children()}
      </svelte:element>
    {/snippet}
    {#snippet link({ children, token })}
      {@const address = linkAddress(token.href)}
      {#if address === undefined}
        {@render children()}
      {:else}
        <a
          href={address}
          title={address}
          target="_blank"
          rel="external noopener noreferrer"
          class="underline"
        >
          {@render children()}
        </a>
      {/if}
    {/snippet}
    {#snippet image({ token })}
      <span class="text-muted">[Image blocked: {token.text}]</span>
    {/snippet}
    {#snippet mdx({ token })}
      {token.raw}
    {/snippet}
    {#snippet math({ token })}
      {token.raw}
    {/snippet}
  </Streamdown>
</div>
