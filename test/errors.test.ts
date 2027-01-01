// Unit G: error cases end-to-end through buildSite. Each test builds tiny
// fixture repositories in a temp directory with minimal templates and
// asserts on the model, the warnings, and the written files. The contract
// under test is docs/CONTRACTS.md: a broken pages.kdl drops the whole repo,
// a missing pages.kdl means not opted in, and individual bad pages are
// dropped without failing the build.
import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { buildSite, type BuildResult } from "../src/build.ts";
import { LocalSource } from "../src/source.ts";

const DEFAULT_GLOBAL = [
  'site title="Test Portfolio" lang="en"',
  'pages-dir "showcase"',
  'doc "DESIGN.md" title="Design" slug="design" section="Design"',
  "",
].join("\n");

const TEMPLATES: Record<string, string> = {
  "index.html": '<html lang="{{lang}}"><title>{{title}}</title><body>{{cards}}</body></html>\n',
  "repo.html": '<html lang="{{lang}}"><title>{{title}}</title><body>{{nav}}{{toc}}{{content}}</body></html>\n',
  "page.html": '<html lang="{{lang}}"><title>{{title}}</title><body>{{nav}}{{toc}}{{content}}</body></html>\n',
};

interface FixtureResult extends BuildResult {
  readOut: (rel: string) => Promise<string>;
}

/** Build fixture repos (name -> repo-relative path -> file text) in a temp
 *  directory that is removed when the test finishes. */
async function buildFixture(
  t: TestContext,
  repos: Record<string, Record<string, string>>,
  globalConfigText: string = DEFAULT_GLOBAL,
): Promise<FixtureResult> {
  const root = await mkdtemp(join(tmpdir(), "portfolio-errors-"));
  t.after(() => rm(root, { recursive: true, force: true }));

  const write = async (base: string, files: Record<string, string>) => {
    for (const [rel, text] of Object.entries(files)) {
      const dest = join(base, rel);
      await mkdir(dirname(dest), { recursive: true });
      await writeFile(dest, text);
    }
  };

  const templatesDir = join(root, "templates");
  await write(templatesDir, TEMPLATES);

  const sources: LocalSource[] = [];
  for (const [name, files] of Object.entries(repos)) {
    const dir = join(root, "repos", name);
    await write(dir, files);
    sources.push(new LocalSource(dir, name));
  }

  const outDir = join(root, "out");
  const result = await buildSite({ globalConfigText, templatesDir, sources, outDir });
  return { ...result, readOut: (rel) => readFile(join(outDir, rel), "utf8") };
}

const slugsOf = (result: BuildResult, repoName: string): string[] => {
  const repo = result.model.repos.find((r) => r.name === repoName);
  assert.ok(repo, `repo "${repoName}" should be in the model`);
  return repo.pages.map((p) => p.slug);
};

const assertWarning = (result: BuildResult, pattern: RegExp) => {
  assert.ok(
    result.warnings.some((w) => pattern.test(w)),
    `expected a warning matching ${pattern}, got: ${JSON.stringify(result.warnings)}`,
  );
};

const validRepo: Record<string, string> = {
  "pages.kdl": 'site title="Good Repo"\n',
  "README.md": "# Good Repo\n\nTop page.\n",
  "showcase/intro.md": "# Intro\n\nIntro page.\n",
};

test("broken pages.kdl (syntax error) drops the repo; other repos still build", async (t) => {
  const result = await buildFixture(t, {
    broken: {
      "pages.kdl": 'site title="Broken" {\n',
      "README.md": "# Broken\n",
      "showcase/intro.md": "# Intro\n",
    },
    good: validRepo,
  });

  assert.deepEqual(result.model.repos.map((r) => r.name), ["good"]);
  assertWarning(result, /broken: broken pages\.kdl, repo dropped/);
  assert.deepEqual(slugsOf(result, "good"), ["", "intro"]);
  assert.ok(result.written.includes("good/index.html"));
  assert.ok(result.written.includes("good/intro/index.html"));
  assert.ok(!result.written.some((w) => w.startsWith("broken/")),
    `no output for the dropped repo, got: ${JSON.stringify(result.written)}`);
});

test("broken pages.kdl (unknown node) drops the repo; other repos still build", async (t) => {
  const result = await buildFixture(t, {
    broken: {
      "pages.kdl": 'site title="Broken"\nbogus "x"\n',
      "README.md": "# Broken\n",
    },
    good: validRepo,
  });

  assert.deepEqual(result.model.repos.map((r) => r.name), ["good"]);
  assertWarning(result, /broken: broken pages\.kdl, repo dropped: unknown node "bogus"/);
  assert.ok(result.written.includes("good/index.html"));
  assert.ok(!result.written.some((w) => w.startsWith("broken/")));
});

test("repo without pages.kdl is skipped with a warning and not in the model", async (t) => {
  const result = await buildFixture(t, {
    "not-opted-in": {
      "README.md": "# Not Opted In\n",
      "showcase/intro.md": "# Intro\n",
    },
  });

  assert.deepEqual(result.model.repos, []);
  assertWarning(result, /not-opted-in: no pages\.kdl, skipped/);
  assert.deepEqual([...result.written].sort(), ["index.html", "site-model.json"]);
});

test("duplicate slug: first page kept, second dropped with a warning, one output file", async (t) => {
  const result = await buildFixture(t, {
    dup: {
      "pages.kdl": [
        'site title="Dup"',
        'page "showcase/first.md" slug="same"',
        'page "showcase/second.md" slug="same"',
        "",
      ].join("\n"),
      "showcase/first.md": "# First\n\nFirst body.\n",
      "showcase/second.md": "# Second\n\nSecond body.\n",
    },
  });

  assert.deepEqual(slugsOf(result, "dup"), ["same"]);
  assert.equal(result.model.repos[0].pages[0].path, "showcase/first.md");
  assertWarning(result, /duplicate slug "same"/);
  assert.deepEqual(
    result.written.filter((w) => w === "dup/same/index.html"),
    ["dup/same/index.html"],
  );
  const html = await result.readOut("dup/same/index.html");
  assert.match(html, /First body/);
  assert.doesNotMatch(html, /Second body/);
});

test("explicit page referencing a missing file is dropped; the build succeeds", async (t) => {
  const result = await buildFixture(t, {
    missing: {
      "pages.kdl": 'site title="Missing"\npage "docs/nope.md"\n',
      "README.md": "# Missing\n",
      "showcase/ok.md": "# OK\n\nStill here.\n",
    },
  });

  assert.deepEqual(slugsOf(result, "missing"), ["", "ok"]);
  assertWarning(result, /page "docs\/nope\.md" dropped: file not found/);
  assert.ok(result.written.includes("missing/ok/index.html"));
  assert.ok(!result.written.some((w) => w.includes("nope")));
});

test("draft frontmatter page is dropped", async (t) => {
  const result = await buildFixture(t, {
    drafts: {
      "pages.kdl": 'site title="Drafts"\n',
      "README.md": "# Drafts\n",
      "showcase/live.md": "# Live\n\nPublished.\n",
      "showcase/wip.md": "---\ntitle: Work In Progress\ndraft: true\n---\n\n# WIP\n\nNot yet.\n",
    },
  });

  assert.deepEqual(slugsOf(result, "drafts"), ["", "live"]);
  assertWarning(result, /page "showcase\/wip\.md" dropped: draft/);
  assert.ok(result.written.includes("drafts/live/index.html"));
  assert.ok(!result.written.some((w) => w.includes("wip")));
});

test("excluded global doc is not a page (and is one without the exclude)", async (t) => {
  const files = {
    "README.md": "# Docs\n",
    "DESIGN.md": "# Design\n\nDesign body.\n",
    "showcase/intro.md": "# Intro\n",
  };

  const excluded = await buildFixture(t, {
    docs: { ...files, "pages.kdl": 'site title="Docs"\nexclude "DESIGN.md"\n' },
  });
  assert.deepEqual(slugsOf(excluded, "docs"), ["", "intro"]);
  assert.ok(!excluded.model.repos[0].pages.some((p) => p.path === "DESIGN.md"));
  assert.ok(!excluded.written.includes("docs/design/index.html"));

  // Control: the same repo without the exclude does get the global doc,
  // so the absence above is caused by the exclude, not by the fixture.
  const included = await buildFixture(t, {
    docs: { ...files, "pages.kdl": 'site title="Docs"\n' },
  });
  assert.deepEqual(slugsOf(included, "docs"), ["", "intro", "design"]);
  assert.ok(included.written.includes("docs/design/index.html"));
});

test("malformed Markdown still renders, with raw HTML escaped", async (t) => {
  const result = await buildFixture(t, {
    messy: {
      "pages.kdl": 'site title="Messy"\n',
      "showcase/messy.md": [
        "# Messy",
        "",
        '<script>alert("x")</script>',
        "",
        '<div class="note">raw block</div>',
        "",
        "| a | b |",
        "| not a separator |",
        "| 1 |",
        "",
        "```js",
        'const tag = "<b>unclosed fence";',
        "",
      ].join("\n"),
    },
  });

  assert.deepEqual(slugsOf(result, "messy"), ["messy"]);
  assert.ok(!result.warnings.some((w) => /broken Markdown|dropped/.test(w)),
    `malformed Markdown must not drop the page, got: ${JSON.stringify(result.warnings)}`);
  assert.ok(result.written.includes("messy/messy/index.html"));

  const html = await result.readOut("messy/messy/index.html");
  assert.match(html, /Messy/);
  assert.match(html, /&lt;script&gt;/);
  assert.doesNotMatch(html, /<script>alert/);
  assert.match(html, /&lt;div class=&quot;note&quot;&gt;|&lt;div class="note"&gt;/);
  assert.doesNotMatch(html, /<div class="note">/);
  // The unclosed fence swallows the rest as code, still escaped.
  assert.match(html, /&lt;b&gt;unclosed fence/);
});

test('pages-dir rename: global config pages-dir "notes" picks up notes/*.md, ignores showcase/*.md', async (t) => {
  const files = {
    "pages.kdl": 'site title="Renamed"\n',
    "README.md": "# Renamed\n",
    "notes/alpha.md": "# Alpha\n",
    "showcase/beta.md": "# Beta\n",
  };

  const renamed = await buildFixture(
    t,
    { renamed: files },
    DEFAULT_GLOBAL.replace('pages-dir "showcase"', 'pages-dir "notes"'),
  );
  assert.deepEqual(slugsOf(renamed, "renamed"), ["", "alpha"]);
  assert.equal(renamed.model.repos[0].pages[1].path, "notes/alpha.md");
  assert.ok(renamed.written.includes("renamed/alpha/index.html"));
  assert.ok(!renamed.written.some((w) => w.includes("beta")));

  // Control: under the shipped default the same repo yields the showcase
  // page instead, proving the directory name is configuration, not logic.
  const standard = await buildFixture(t, { renamed: files });
  assert.deepEqual(slugsOf(standard, "renamed"), ["", "beta"]);
  assert.ok(standard.written.includes("renamed/beta/index.html"));
  assert.ok(!standard.written.some((w) => w.includes("alpha")));
});
