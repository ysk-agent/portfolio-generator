// Wave 0 gate: example pages.kdl + global config + frontmatter parse into
// typed contract records.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { parsePagesConfig, parseGlobalConfig } from "../src/kdl/config.ts";
import { metadataFromMarkdown } from "../src/md/frontmatter.ts";
import type { PageRecord } from "../src/contracts.ts";

const read = (p: string) => readFileSync(new URL(`../examples/${p}`, import.meta.url), "utf8");

test("pages.kdl example parses into PagesConfig", () => {
  const cfg = parsePagesConfig(read("pages.kdl"));
  assert.equal(cfg.title, "Example Project");
  assert.equal(cfg.category, "Android");
  assert.equal(cfg.featured, true);
  assert.equal(cfg.pages.length, 2);
  assert.deepEqual(cfg.pages[0], {
    path: "showcase/overview.md", slug: "overview", title: undefined,
    section: "概要", featured: undefined,
  });
  assert.equal(cfg.pages[1].section, "記録");
  assert.deepEqual(cfg.excludes, ["REPORT.md"]);
  assert.equal(cfg.docOverrides[0].slug, "design");
});

test("global config example parses; pages-dir is configuration", () => {
  const cfg = parseGlobalConfig(read("portfolio.kdl"));
  assert.equal(cfg.pagesDir, "showcase");
  assert.equal(cfg.docs.length, 3);
  assert.equal(cfg.docs[0].path, "DESIGN.md");
});

test("frontmatter example parses into a MetadataRecord", () => {
  const meta = metadataFromMarkdown("showcase/overview.md", read("page.md"));
  assert.equal(meta.title, "概要ページ");
  assert.equal(meta.date, "2027-01-01");
  assert.deepEqual(meta.tags, ["example", "test"]);
  assert.equal(meta.source, "frontmatter");
});

test("inference fills metadata for frontmatter-less files", () => {
  const meta = metadataFromMarkdown("README.md", "# Hello\n\nFirst paragraph here.\n");
  assert.equal(meta.title, "Hello");
  assert.equal(meta.description, "First paragraph here.");
  assert.equal(meta.source, "inferred");
});

test("contract records compose into a PageRecord", () => {
  const cfg = parsePagesConfig(read("pages.kdl"));
  const meta = metadataFromMarkdown("showcase/overview.md", read("page.md"));
  const page: PageRecord = {
    repo: "example", path: cfg.pages[0].path, slug: cfg.pages[0].slug ?? "overview",
    title: cfg.pages[0].title ?? meta.title ?? "untitled",
    description: meta.description, date: meta.date, tags: meta.tags,
    section: cfg.pages[0].section, order: 1, tier: "pages-dir", featured: false,
  };
  assert.equal(page.title, "概要ページ");
  assert.equal(page.section, "概要");
});

test("slashdash disables nodes and props", () => {
  const cfg = parsePagesConfig('site title="x"\n/-page "a.md"\npage "b.md" /-slug="z"\n');
  assert.equal(cfg.pages.length, 1);
  assert.equal(cfg.pages[0].path, "b.md");
  assert.equal(cfg.pages[0].slug, undefined);
});

test("unknown nodes and props are errors", () => {
  assert.throws(() => parsePagesConfig('bogus "x"'), /unknown node/);
  assert.throws(() => parsePagesConfig('site bogus="x"'), /unknown prop/);
});
