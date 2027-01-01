// KDL hook resolver: tier assembly, dedup, excludes, overrides, drops.
// Inputs are contract records only; no Markdown bodies are involved.
import { test } from "node:test";
import assert from "node:assert/strict";
import { resolveRepo, slugify, prettifyFilename } from "../src/kdl/resolve.ts";
import { parsePagesConfig, parseGlobalConfig } from "../src/kdl/config.ts";
import type {
  GlobalConfig,
  MetadataRecord,
  PagesConfig,
} from "../src/contracts.ts";

const pages = (over: Partial<PagesConfig> = {}): PagesConfig => ({
  featured: false, pages: [], excludes: [], docOverrides: [], ...over,
});
const global = (over: Partial<GlobalConfig> = {}): GlobalConfig => ({
  title: "portfolio", pagesDir: "showcase", docs: [], ...over,
});
const meta = (path: string, over: Partial<MetadataRecord> = {}): MetadataRecord => ({
  path, tags: [], source: "frontmatter", ...over,
});
const metaMap = (...records: MetadataRecord[]) =>
  new Map(records.map((r) => [r.path, r]));

test("tier assembly and order: README, explicit, pages-dir, global docs", () => {
  const { repo, warnings } = resolveRepo({
    repoName: "demo",
    pagesConfig: pages({
      title: "Demo Project",
      pages: [{ path: "docs/extra.md", section: "記録", featured: true }],
    }),
    globalConfig: global({
      docs: [
        { path: "DESIGN.md", title: "設計", slug: "design", section: "設計" },
        { path: "REPORT.md", title: "レポート", slug: "report" },
      ],
    }),
    filePaths: [
      "README.md", "docs/extra.md", "DESIGN.md", "REPORT.md",
      "showcase/b-notes.md", "showcase/a-overview.md", "showcase/img.png",
      "src/main.ts", "pages.kdl",
    ],
    metadata: metaMap(
      meta("README.md", { title: "Readme Heading" }),
      meta("showcase/a-overview.md", { title: "概要", tags: ["x"] }),
    ),
  });
  assert.deepEqual(warnings, []);
  assert.equal(repo.name, "demo");
  assert.equal(repo.title, "Demo Project");
  assert.deepEqual(
    repo.pages.map((p) => [p.path, p.slug, p.tier, p.order]),
    [
      ["README.md", "", "readme", 0],
      ["docs/extra.md", "extra", "explicit", 1],
      ["showcase/a-overview.md", "a-overview", "pages-dir", 2],
      ["showcase/b-notes.md", "b-notes", "pages-dir", 3],
      ["DESIGN.md", "design", "global-doc", 4],
      ["REPORT.md", "report", "global-doc", 5],
    ],
  );
  // README title: pages.kdl site title beats the metadata (heading) title.
  assert.equal(repo.pages[0].title, "Demo Project");
  // Explicit section/featured overrides; title falls back to filename.
  assert.equal(repo.pages[1].section, "記録");
  assert.equal(repo.pages[1].featured, true);
  assert.equal(repo.pages[1].title, "Extra");
  // Metadata title/tags flow through; missing metadata prettifies filename.
  assert.equal(repo.pages[2].title, "概要");
  assert.deepEqual(repo.pages[2].tags, ["x"]);
  assert.equal(repo.pages[3].title, "B notes");
  // Global-doc defaults.
  assert.equal(repo.pages[4].title, "設計");
  assert.equal(repo.pages[4].section, "設計");
});

test("README title falls back to metadata, then repo name", () => {
  const withMeta = resolveRepo({
    repoName: "demo", pagesConfig: pages(), globalConfig: global(),
    filePaths: ["README.md"],
    metadata: metaMap(meta("README.md", { title: "Heading Title" })),
  });
  assert.equal(withMeta.repo.pages[0].title, "Heading Title");
  assert.equal(withMeta.repo.title, "Heading Title");

  const bare = resolveRepo({
    repoName: "demo", pagesConfig: pages(), globalConfig: global(),
    filePaths: ["README.md"], metadata: metaMap(),
  });
  assert.equal(bare.repo.pages[0].title, "demo");
  assert.equal(bare.repo.pages[0].slug, "");
});

test("dedup by canonical path: explicit beats pages-dir and global doc", () => {
  const { repo, warnings } = resolveRepo({
    repoName: "demo",
    pagesConfig: pages({
      pages: [
        { path: "./showcase/overview.md", slug: "top", title: "指定タイトル" },
        { path: "DESIGN.md" },
      ],
    }),
    globalConfig: global({
      docs: [{ path: "DESIGN.md", title: "設計", slug: "design", section: "設計" }],
    }),
    filePaths: ["README.md", "showcase/overview.md", "showcase/other.md", "DESIGN.md"],
    metadata: metaMap(meta("showcase/overview.md", { title: "概要" })),
  });
  assert.deepEqual(warnings, []);
  assert.deepEqual(repo.pages.map((p) => p.path), [
    "README.md", "showcase/overview.md", "DESIGN.md", "showcase/other.md",
  ]);
  const overview = repo.pages[1];
  assert.equal(overview.tier, "explicit");
  assert.equal(overview.slug, "top");
  assert.equal(overview.title, "指定タイトル"); // pages.kdl > metadata
  // Explicitly designated global doc sits in explicit order and inherits
  // the global-doc slug/section/title defaults.
  const design = repo.pages[2];
  assert.equal(design.tier, "explicit");
  assert.equal(design.slug, "design");
  assert.equal(design.section, "設計");
  assert.equal(design.title, "設計");
});

test("explicit README merges fields but keeps slug \"\" and first place", () => {
  const { repo, warnings } = resolveRepo({
    repoName: "demo",
    pagesConfig: pages({
      pages: [
        { path: "docs/a.md" },
        { path: "README.md", title: "トップ", slug: "home", featured: true },
      ],
    }),
    globalConfig: global(),
    filePaths: ["README.md", "docs/a.md"],
    metadata: metaMap(),
  });
  assert.deepEqual(repo.pages.map((p) => p.path), ["README.md", "docs/a.md"]);
  assert.equal(repo.pages[0].slug, "");
  assert.equal(repo.pages[0].title, "トップ");
  assert.equal(repo.pages[0].featured, true);
  assert.equal(warnings.length, 1);
  assert.match(warnings[0], /README slug/);
});

test("excludes remove auto-included pages but not explicit pages", () => {
  const { repo, warnings } = resolveRepo({
    repoName: "demo",
    pagesConfig: pages({
      pages: [{ path: "REPORT.md" }],
      excludes: ["DESIGN.md", "showcase/secret.md", "REPORT.md"],
    }),
    globalConfig: global({
      docs: [
        { path: "DESIGN.md", slug: "design" },
        { path: "REPORT.md", slug: "report" },
      ],
    }),
    filePaths: ["README.md", "DESIGN.md", "REPORT.md", "showcase/secret.md", "showcase/open.md"],
    metadata: metaMap(),
  });
  assert.deepEqual(warnings, []);
  assert.deepEqual(repo.pages.map((p) => p.path), [
    "README.md", "REPORT.md", "showcase/open.md",
  ]);
});

test("per-repo doc override beats global defaults and metadata", () => {
  const { repo } = resolveRepo({
    repoName: "demo",
    pagesConfig: pages({
      docOverrides: [{ path: "DESIGN.md", title: "設計メモ", slug: "design-memo" }],
    }),
    globalConfig: global({
      docs: [{ path: "DESIGN.md", title: "設計", slug: "design", section: "設計" }],
    }),
    filePaths: ["DESIGN.md"],
    metadata: metaMap(meta("DESIGN.md", { title: "Design Heading" })),
  });
  assert.equal(repo.pages.length, 1);
  assert.equal(repo.pages[0].title, "設計メモ");
  assert.equal(repo.pages[0].slug, "design-memo");
  assert.equal(repo.pages[0].section, "設計"); // untouched default survives
});

test("metadata title beats global-doc default title", () => {
  const { repo } = resolveRepo({
    repoName: "demo",
    pagesConfig: pages(),
    globalConfig: global({ docs: [{ path: "DESIGN.md", title: "設計", slug: "design" }] }),
    filePaths: ["DESIGN.md"],
    metadata: metaMap(meta("DESIGN.md", { title: "実際の見出し" })),
  });
  assert.equal(repo.pages[0].title, "実際の見出し");
  assert.equal(repo.pages[0].slug, "design");
});

test("pages-dir is configuration: global rename and per-repo override", () => {
  // Global config renames the dedicated directory; the shipped default
  // name must not be picked up.
  const renamed = resolveRepo({
    repoName: "demo",
    pagesConfig: pages(),
    globalConfig: global({ pagesDir: "portfolio-pages" }),
    filePaths: ["portfolio-pages/intro.md", "showcase/ignored.md"],
    metadata: metaMap(),
  });
  assert.deepEqual(renamed.repo.pages.map((p) => p.path), ["portfolio-pages/intro.md"]);

  // Per-repo pages.kdl override beats the global value.
  const overridden = resolveRepo({
    repoName: "demo",
    pagesConfig: pages({ pagesDir: "docs/site" }),
    globalConfig: global({ pagesDir: "portfolio-pages" }),
    filePaths: ["docs/site/intro.md", "portfolio-pages/ignored.md"],
    metadata: metaMap(),
  });
  assert.deepEqual(overridden.repo.pages.map((p) => p.path), ["docs/site/intro.md"]);
});

test("duplicate slug keeps the first page and drops later ones", () => {
  const { repo, warnings } = resolveRepo({
    repoName: "demo",
    pagesConfig: pages({ pages: [{ path: "docs/notes.md" }] }),
    globalConfig: global(),
    filePaths: ["docs/notes.md", "showcase/notes.md", "showcase/unique.md"],
    metadata: metaMap(),
  });
  assert.deepEqual(repo.pages.map((p) => [p.path, p.order]), [
    ["docs/notes.md", 0],
    ["showcase/unique.md", 1],
  ]);
  assert.equal(warnings.length, 1);
  assert.match(warnings[0], /duplicate slug "notes"/);
});

test("explicit page referencing a missing file drops with a warning", () => {
  const { repo, warnings } = resolveRepo({
    repoName: "demo",
    pagesConfig: pages({ pages: [{ path: "docs/gone.md" }, { path: "docs/here.md" }] }),
    globalConfig: global(),
    filePaths: ["docs/here.md"],
    metadata: metaMap(),
  });
  assert.deepEqual(repo.pages.map((p) => p.path), ["docs/here.md"]);
  assert.equal(warnings.length, 1);
  assert.match(warnings[0], /docs\/gone\.md.*not found/);
});

test("draft metadata drops the page with a warning, any tier", () => {
  const { repo, warnings } = resolveRepo({
    repoName: "demo",
    pagesConfig: pages({ pages: [{ path: "docs/wip.md" }] }),
    globalConfig: global({ docs: [{ path: "DESIGN.md", slug: "design" }] }),
    filePaths: ["README.md", "docs/wip.md", "showcase/draft.md", "DESIGN.md"],
    metadata: metaMap(
      meta("docs/wip.md", { draft: true }),
      meta("showcase/draft.md", { draft: true }),
      meta("DESIGN.md", { draft: true }),
    ),
  });
  assert.deepEqual(repo.pages.map((p) => p.path), ["README.md"]);
  assert.equal(warnings.length, 3);
  assert.ok(warnings.every((w) => /draft/.test(w)));
});

test("absent README and global docs are silently skipped", () => {
  const { repo, warnings } = resolveRepo({
    repoName: "demo",
    pagesConfig: pages({ title: "Demo", category: "Android", featured: true }),
    globalConfig: global({
      lang: "ja",
      docs: [{ path: "DESIGN.md", slug: "design" }],
    }),
    filePaths: ["showcase/only.md"],
    metadata: metaMap(),
  });
  assert.deepEqual(warnings, []);
  assert.deepEqual(repo.pages.map((p) => p.path), ["showcase/only.md"]);
  assert.equal(repo.title, "Demo");
  assert.equal(repo.category, "Android");
  assert.equal(repo.lang, "ja"); // global lang fallback
  assert.equal(repo.featured, true);
});

test("nested pages-dir files auto-include; slug from basename", () => {
  const { repo } = resolveRepo({
    repoName: "demo",
    pagesConfig: pages(),
    globalConfig: global(),
    filePaths: ["showcase/deep/nested-page.md", "showcase/top.md"],
    metadata: metaMap(),
  });
  assert.deepEqual(repo.pages.map((p) => [p.path, p.slug]), [
    ["showcase/deep/nested-page.md", "nested-page"],
    ["showcase/top.md", "top"],
  ]);
});

test("slugify keeps Unicode letters, folds the rest to hyphens", () => {
  assert.equal(slugify("My Notes_v2"), "my-notes-v2");
  assert.equal(slugify("概要 ページ"), "概要-ページ");
  assert.equal(slugify("--Hello, World!--"), "hello-world");
  assert.equal(prettifyFilename("showcase/my-notes_v2.md"), "My notes v2");
});

test("end to end from parsed KDL configs", () => {
  const pagesConfig = parsePagesConfig(`
    site title="Example Project" category="Android" lang="ja" featured=#true
    section "概要" { page "showcase/overview.md" slug="overview" }
    page "showcase/notes.md" section="記録" title="ノート"
    doc "DESIGN.md" title="設計メモ" slug="design" section="設計"
    exclude "REPORT.md"
  `);
  const globalConfig = parseGlobalConfig(`
    site title="ysk-agent portfolio" lang="ja"
    pages-dir "showcase"
    doc "DESIGN.md" title="設計" slug="design" section="設計"
    doc "REPORT.md" title="レポート" slug="report" section="記録"
  `);
  const { repo, warnings } = resolveRepo({
    repoName: "example",
    pagesConfig,
    globalConfig,
    filePaths: [
      "README.md", "showcase/overview.md", "showcase/notes.md",
      "showcase/extra.md", "DESIGN.md", "REPORT.md",
    ],
    metadata: metaMap(meta("showcase/overview.md", { title: "概要ページ" })),
  });
  assert.deepEqual(warnings, []);
  assert.deepEqual(repo.pages.map((p) => [p.path, p.slug, p.title, p.section]), [
    ["README.md", "", "Example Project", undefined],
    ["showcase/overview.md", "overview", "概要ページ", "概要"],
    ["showcase/notes.md", "notes", "ノート", "記録"],
    ["showcase/extra.md", "extra", "Extra", undefined],
    ["DESIGN.md", "design", "設計メモ", "設計"],
  ]);
});
