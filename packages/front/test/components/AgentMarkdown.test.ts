import { render } from "svelte/server";
import { describe, expect, it } from "vitest";

import AgentMarkdown from "../../src/lib/components/AgentMarkdown.svelte";

/** A tag with its attributes, whose values may hold a ">". */
const TAG = /<[a-z](?:"[^"]*"|[^">])*>/gi;

/** An attribute whose value is a text for the reader, such as the address of a link that was blocked. */
const TEXT_ATTRIBUTE = /\s(?:title|class|data-[a-z-]+)="[^"]*"/g;

/** What would run code, or load something, in the page of the front end. */
const EXECUTABLE =
  /<(script|img|iframe|object|embed|style|link|base|form|video|audio)\b|\son[a-z]+\s*=|srcdoc=|=\s*"\s*(javascript|vbscript|data):/i;

/** The tags of this Markdown once rendered, without the texts between them nor in their attributes. */
function tagsOf(content: string, isWritten = true): string {
  const { body } = render(AgentMarkdown, { props: { content, isWritten } });
  const tags = body.match(TAG) ?? [];
  return tags.map((tag) => tag.replaceAll(TEXT_ATTRIBUTE, "")).join("\n");
}

describe("AgentMarkdown", () => {
  it("renders ordinary Markdown, with a link that opens apart", () => {
    const tags = tagsOf("**Bold** and [a page](https://example.com/)");
    expect(tags).toContain("<strong");
    expect(tags).toContain('href="https://example.com/"');
    expect(tags).toContain('rel="external noopener noreferrer"');
  });

  it.each([
    "<script>alert(1)</script>",
    "Text <script>alert(1)</script> inline",
    "<img src=x onerror=alert(1)>",
    '<svg onload="alert(1)"><script>alert(1)</script></svg>',
    '<iframe srcdoc="<script>alert(1)</script>"></iframe>',
    '<a href="javascript:alert(1)" onclick="alert(1)">x</a>',
    "<div style=\"background:url('javascript:alert(1)')\">x</div>",
    "[x](javascript:alert(1))",
    "[x](JaVaScRiPt:alert(1))",
    "[x](java&#10;script:alert(1))",
    "[x](data:text/html,<script>alert(1)</script>)",
    "[x][1]\n\n[1]: javascript:alert(1)",
    "<javascript:alert(1)>",
    "![x](https://example.com/a.png)",
    "![x](javascript:alert(1))",
    '![x](x"onerror="alert(1))',
    "<Script onload={alert(1)} />",
    "```html\n<script>alert(1)</script>\n```",
    "```mermaid\nclick a javascript:alert(1)\n```",
    "$$\\href{javascript:alert(1)}{x}$$",
    "| <img src=x onerror=alert(1)> |\n| --- |\n| [x](javascript:alert(1)) |",
    "x[^1]\n\n[^1]: <img src=x onerror=alert(1)>",
  ])("renders %j without anything that runs, written or not yet", (content) => {
    expect(tagsOf(content)).not.toMatch(EXECUTABLE);
    expect(tagsOf(content, false)).not.toMatch(EXECUTABLE);
  });
});
