// Site build orchestration: sources -> KDL hook (structure) ->
// Markdown hook (bodies) -> template substitution -> static output.
import { mkdir, readFile, writeFile, copyFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import type { GlobalConfig, MetadataRecord, PageRecord, RepoRecord, SiteModel } from "./contracts.ts";
import { parseGlobalConfig, parsePagesConfig } from "./kdl/config.ts";
import { resolveRepo } from "./kdl/resolve.ts";
import { metadataFromMarkdown, parseFrontmatter } from "./md/frontmatter.ts";
import { renderMarkdown } from "./md/render.ts";
import type { RepoSource } from "./source.ts";

export interface BuildResult {
  model: SiteModel;
  warnings: string[];
  written: string[];
}

const esc = (s: string) =>
  s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

function pageUrl(repo: string, page: PageRecord): string {
  return page.slug === "" ? `${repo}/` : `${repo}/${page.slug}/`;
}

function navHtml(repo: RepoRecord, current: PageRecord, root: string): string {
  const items: string[] = [];
  let lastSection: string | undefined;
  for (const p of repo.pages) {
    if (p.section && p.section !== lastSection) {
      items.push(`<li class="nav-section">${esc(p.section)}</li>`);
      lastSection = p.section;
    }
    const cur = p === current ? ' aria-current="page"' : "";
    items.push(`<li><a href="${root}${pageUrl(repo.name, p)}"${cur}>${esc(p.title)}</a></li>`);
  }
  return `<nav class="repo-nav"><p class="repo-nav-title"><a href="${root}${repo.name}/">${esc(repo.title)}</a></p><ul>${items.join("")}</ul></nav>`;
}

function cardsHtml(model: SiteModel): string {
  const byCategory = new Map<string, RepoRecord[]>();
  for (const r of model.repos) {
    const key = r.category ?? "その他";
    byCategory.set(key, [...(byCategory.get(key) ?? []), r]);
  }
  const parts: string[] = [];
  for (const [category, repos] of byCategory) {
    parts.push(`<section class="category"><h2>${esc(category)}</h2><div class="cards">`);
    for (const r of repos) {
      const featured = r.featured ? ' <span class="featured">featured</span>' : "";
      parts.push(
        `<article class="card"><h3><a href="${r.name}/">${esc(r.title)}</a>${featured}</h3>` +
        (r.description ? `<p>${esc(r.description)}</p>` : "") +
        `<p class="card-meta">${r.pages.length} pages</p></article>`,
      );
    }
    parts.push("</div></section>");
  }
  return parts.join("\n");
}

function fill(template: string, vars: Record<string, string>): string {
  return template.replace(/\{\{(\w+)\}\}/g, (m, k) => vars[k] ?? m);
}

export async function buildSite(opts: {
  globalConfigText: string;
  templatesDir: string;
  sources: RepoSource[];
  outDir: string;
}): Promise<BuildResult> {
  const global: GlobalConfig = parseGlobalConfig(opts.globalConfigText);
  const warnings: string[] = [];
  const repos: RepoRecord[] = [];
  const bodies = new Map<string, { source: RepoSource; text: string }>();

  for (const source of opts.sources) {
    const pagesKdl = await source.readText("pages.kdl");
    if (pagesKdl === null) {
      warnings.push(`${source.name}: no pages.kdl, skipped (not opted in)`);
      continue;
    }
    let pagesConfig;
    try {
      pagesConfig = parsePagesConfig(pagesKdl);
    } catch (e) {
      warnings.push(`${source.name}: broken pages.kdl, repo dropped: ${(e as Error).message}`);
      continue;
    }
    const filePaths = await source.listFiles();
    const pagesDir = pagesConfig.pagesDir ?? global.pagesDir;
    const canon = (p: string) => p.replace(/^\.\//, "");
    const candidates = new Set<string>([
      "README.md",
      ...global.docs.map((d) => canon(d.path)),
      ...pagesConfig.pages.map((p) => canon(p.path)),
      ...filePaths.filter((p) => p.startsWith(pagesDir + "/") && p.endsWith(".md")),
    ]);
    const metadata = new Map<string, MetadataRecord>();
    for (const path of candidates) {
      if (!filePaths.includes(path)) continue;
      const text = await source.readText(path);
      if (text === null) continue;
      metadata.set(path, metadataFromMarkdown(path, text));
      bodies.set(`${source.name}:${path}`, { source, text });
    }
    const { repo, warnings: w } = resolveRepo({
      repoName: source.name, pagesConfig, globalConfig: global, filePaths, metadata,
    });
    warnings.push(...w.map((x) => `${source.name}: ${x}`));
    repos.push(repo);
  }

  repos.sort((a, b) =>
    Number(b.featured) - Number(a.featured) || a.title.localeCompare(b.title));
  const model: SiteModel = { title: global.title, lang: global.lang, repos };

  const tpl = async (name: string) => readFile(join(opts.templatesDir, name), "utf8");
  const [indexTpl, repoTpl, pageTpl] = await Promise.all([
    tpl("index.html"), tpl("repo.html"), tpl("page.html"),
  ]);
  const written: string[] = [];
  const write = async (rel: string, content: string) => {
    const dest = join(opts.outDir, rel);
    await mkdir(dirname(dest), { recursive: true });
    await writeFile(dest, content);
    written.push(rel);
  };

  await write("index.html", fill(indexTpl, {
    title: esc(model.title), lang: model.lang ?? "ja", description: "",
    root: "", nav: "", toc: "", content: "", cards: cardsHtml(model),
  }));

  for (const repo of repos) {
    const knownPages = new Map(repo.pages.map((p) => [p.path, `../../${pageUrl(repo.name, p)}`]));
    for (const page of repo.pages) {
      const entry = bodies.get(`${repo.name}:${page.path}`);
      if (!entry) {
        warnings.push(`${repo.name}: body missing for ${page.path}, page dropped at render`);
        continue;
      }
      let html: string, toc: { level: number; text: string; id: string }[];
      try {
        ({ html, toc } = renderMarkdown(parseFrontmatter(entry.text).body, {
          repoName: repo.name, sourcePath: page.path, knownPages,
        }));
      } catch (e) {
        warnings.push(`${repo.name}: broken Markdown ${page.path}, page dropped: ${(e as Error).message}`);
        continue;
      }
      const isTop = page.slug === "";
      const root = isTop ? "../" : "../../";
      const tocHtml = toc.length
        ? `<nav class="toc"><ul>${toc.map((t) =>
            `<li class="toc-l${t.level}"><a href="#${t.id}">${esc(t.text)}</a></li>`).join("")}</ul></nav>`
        : "";
      await write(join(pageUrl(repo.name, page), "index.html"), fill(isTop ? repoTpl : pageTpl, {
        title: esc(isTop ? repo.title : `${page.title} | ${repo.title}`),
        lang: repo.lang ?? model.lang ?? "ja",
        description: esc(page.description ?? repo.description ?? ""),
        root, nav: navHtml(repo, page, root), toc: tocHtml, content: html, cards: "",
      }));
    }
  }

  try {
    await copyFile(join(opts.templatesDir, "theme.css"), join(opts.outDir, "theme.css"));
    written.push("theme.css");
  } catch { /* theme is optional */ }
  await write("site-model.json", JSON.stringify(model, null, 2) + "\n");
  return { model, warnings, written };
}
