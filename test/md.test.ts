// Unit B: Markdown subset renderer (src/md/render.ts).
import { test } from "node:test";
import assert from "node:assert/strict";
import { renderMarkdown } from "../src/md/render.ts";

const opts = { repoName: "demo", sourcePath: "showcase/overview.md" };
const render = (md: string, extra: object = {}) =>
  renderMarkdown(md, { ...opts, ...extra });

test("headings shift down one level, capped at h6, with slug ids", () => {
  const { html } = render("# Title\n\n## Section One\n\n###### Deep\n");
  assert.match(html, /<h2 id="title">Title<\/h2>/);
  assert.match(html, /<h3 id="section-one">Section One<\/h3>/);
  assert.match(html, /<h6 id="deep">Deep<\/h6>/);
});

test("Japanese heading text is kept in slug ids; punctuation dropped", () => {
  const { html, toc } = render("## 概要: 設計と実装!\n");
  assert.match(html, /<h3 id="概要-設計と実装">/);
  assert.deepEqual(toc, [{ level: 2, text: "概要: 設計と実装!", id: "概要-設計と実装" }]);
});

test("TOC collects original levels 2-3 only, ids match rendered headings", () => {
  const { html, toc } = render("# Top\n\n## A\n\n### B\n\n#### C\n\n## D\n");
  assert.deepEqual(toc, [
    { level: 2, text: "A", id: "a" },
    { level: 3, text: "B", id: "b" },
    { level: 2, text: "D", id: "d" },
  ]);
  for (const entry of toc) assert.ok(html.includes(`id="${entry.id}"`));
});

test("duplicate heading texts get suffixed ids in HTML and TOC", () => {
  const { html, toc } = render("## Intro\n\n## Intro\n\n## Intro\n");
  assert.deepEqual(
    toc.map((t) => t.id),
    ["intro", "intro-1", "intro-2"],
  );
  assert.match(html, /<h3 id="intro-1">Intro<\/h3>/);
});

test("paragraphs and inline formatting", () => {
  const { html } = render(
    "A **bold** and *italic* and __strong__ and _em_ and ~~gone~~ and `code <x>`.\n\nSecond para.\n",
  );
  assert.match(
    html,
    /<p>A <strong>bold<\/strong> and <em>italic<\/em> and <strong>strong<\/strong> and <em>em<\/em> and <del>gone<\/del> and <code>code &lt;x&gt;<\/code>\.<\/p>/,
  );
  assert.match(html, /<p>Second para\.<\/p>/);
});

test("nested emphasis and snake_case stays literal", () => {
  const { html } = render("**bold *italic*** and snake_case_name here.\n");
  assert.match(html, /<strong>bold <em>italic<\/em><\/strong>/);
  assert.match(html, /snake_case_name/);
  assert.doesNotMatch(html, /<em>case<\/em>/);
});

test("raw HTML is escaped, not passed through", () => {
  const { html } = render('Text <script>alert("x")</script> & <b>bold</b>.\n');
  assert.match(html, /&lt;script&gt;alert\("x"\)&lt;\/script&gt; &amp; &lt;b&gt;bold&lt;\/b&gt;/);
  assert.doesNotMatch(html, /<script>/);
});

test("fenced code block escapes HTML and carries the language class", () => {
  const { html } = render("```ts\nconst x = a < b && c;\n// **not bold**\n```\n");
  assert.match(
    html,
    /<pre><code class="language-ts">const x = a &lt; b &amp;&amp; c;\n\/\/ \*\*not bold\*\*\n<\/code><\/pre>/,
  );
});

test("unclosed fence renders the rest as code without throwing", () => {
  const { html } = render("```\nnever closed <here>\n");
  assert.match(html, /<pre><code>never closed &lt;here&gt;\n<\/code><\/pre>/);
});

test("unordered and ordered lists, ordered start number kept", () => {
  const { html } = render("- one\n- two\n\n3. three\n4. four\n");
  assert.match(html, /<ul>\n<li>one<\/li>\n<li>two<\/li>\n<\/ul>/);
  assert.match(html, /<ol start="3">\n<li>three<\/li>\n<li>four<\/li>\n<\/ol>/);
});

test("nested list by indentation", () => {
  const { html } = render("- outer\n  - inner a\n  - inner b\n- back\n");
  assert.match(
    html,
    /<li>outer\n<ul>\n<li>inner a<\/li>\n<li>inner b<\/li>\n<\/ul><\/li>/,
  );
  assert.match(html, /<li>back<\/li>/);
});

test("list item continuation and inline markup", () => {
  const { html } = render("- item with **bold**\n  continued here\n- next\n");
  assert.match(html, /<li>item with <strong>bold<\/strong>\ncontinued here<\/li>/);
});

test("blockquote renders inner blocks recursively", () => {
  const { html } = render("> quoted **text**\n>\n> - a list\n");
  assert.match(
    html,
    /<blockquote>\n<p>quoted <strong>text<\/strong><\/p>\n<ul>\n<li>a list<\/li>\n<\/ul>\n<\/blockquote>/,
  );
});

test("horizontal rules", () => {
  const { html } = render("above\n\n---\n\n***\n\nbelow\n");
  assert.equal(html.match(/<hr>/g)?.length, 2);
});

test("GFM pipe table with alignment row", () => {
  const md = [
    "| Name | Count | Note |",
    "|:-----|------:|:----:|",
    "| alpha | 3 | x \\| y |",
    "| beta | 10 | |",
    "",
    "after",
  ].join("\n");
  const { html } = render(md);
  assert.match(html, /<th style="text-align:left">Name<\/th>/);
  assert.match(html, /<th style="text-align:right">Count<\/th>/);
  assert.match(html, /<th style="text-align:center">Note<\/th>/);
  assert.match(html, /<td style="text-align:left">alpha<\/td><td style="text-align:right">3<\/td><td style="text-align:center">x \| y<\/td>/);
  assert.match(html, /<p>after<\/p>/);
});

test("known page link becomes the site URL, fragment preserved", () => {
  const knownPages = new Map([["showcase/design.md", "/demo/design/"]]);
  const { html } = render("[design](design.md) and [part](design.md#詳細)\n", { knownPages });
  assert.match(html, /<a href="\/demo\/design\/">design<\/a>/);
  assert.match(html, /<a href="\/demo\/design\/#詳細">part<\/a>/);
});

test("unknown relative links become GitHub blob URLs, resolved with ../", () => {
  const { html } = render("[notes](../docs/notes.md) and [src](./main.ts)\n");
  assert.match(
    html,
    /<a href="https:\/\/github\.com\/ysk-agent\/demo\/blob\/main\/docs\/notes\.md">notes<\/a>/,
  );
  assert.match(
    html,
    /<a href="https:\/\/github\.com\/ysk-agent\/demo\/blob\/main\/showcase\/main\.ts">src<\/a>/,
  );
});

test("relative images become raw.githubusercontent.com URLs", () => {
  const { html } = render("![diagram](../assets/diagram.png)\n");
  assert.match(
    html,
    /<img src="https:\/\/raw\.githubusercontent\.com\/ysk-agent\/demo\/main\/assets\/diagram\.png" alt="diagram">/,
  );
});

test("absolute URLs and anchors are unchanged; titles kept", () => {
  const { html } = render(
    '[site](https://example.com/x "Example") [jump](#section) ![logo](https://example.com/logo.png)\n',
  );
  assert.match(html, /<a href="https:\/\/example\.com\/x" title="Example">site<\/a>/);
  assert.match(html, /<a href="#section">jump<\/a>/);
  assert.match(html, /<img src="https:\/\/example\.com\/logo\.png" alt="logo">/);
});

test("root-level source resolves relative links from the repo root", () => {
  const { html } = renderMarkdown("[a](docs/a.md)\n", {
    repoName: "demo",
    sourcePath: "README.md",
  });
  assert.match(html, /blob\/main\/docs\/a\.md/);
});

test("link text may contain inline markup; autolinks work", () => {
  const { html } = render("[**bold** link](https://example.com) <https://example.org>\n");
  assert.match(html, /<a href="https:\/\/example\.com"><strong>bold<\/strong> link<\/a>/);
  assert.match(html, /<a href="https:\/\/example\.org">https:\/\/example\.org<\/a>/);
});

test("broken constructs render best-effort and never throw", () => {
  const inputs = [
    "[unclosed link](https://example.com\n",
    "**unclosed bold\n",
    "`unclosed code\n",
    "## \n",
    "| a | b |\n| not a delimiter |\n",
    "- \n- [ ] task\n- [x] done\n",
    "](\n",
    "",
    "\n\n\n",
    "a | b without table\n",
  ];
  for (const md of inputs) {
    const { html, toc } = render(md);
    assert.equal(typeof html, "string");
    assert.ok(Array.isArray(toc));
  }
  assert.equal(render("").html, "");
  const { html } = render("- [ ] task\n- [x] done\n");
  assert.match(html, /<input type="checkbox" disabled> task/);
  assert.match(html, /<input type="checkbox" disabled checked> done/);
});
