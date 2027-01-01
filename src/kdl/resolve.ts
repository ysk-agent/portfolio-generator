// KDL hook: resolve one opted-in repository into a RepoRecord.
//
// This is the site-structure side of the contract (docs/CONTRACTS.md).
// Inputs are the parsed pages.kdl, the parsed global config, the repo's
// file listing, and MetadataRecords produced by the Markdown hook.
// Markdown bodies are never read here.
//
// Page sources, in final order:
//   1. README.md          special case: slug "", always first
//   2. explicit `page`    pages.kdl document order
//   3. dedicated directory auto-included, filename order (unlisted only)
//   4. global docs        global-config order, when the file exists
//
// The dedicated-directory name is a configuration value
// (pagesConfig.pagesDir ?? globalConfig.pagesDir); it is never hardcoded
// in this logic. Duplicates across tiers are deduplicated by canonical
// repo-relative path; precedence is explicit > README > global-doc
// defaults, and within a field pages.kdl > metadata > defaults.
import type {
  DocRule,
  ExplicitPage,
  GlobalConfig,
  MetadataRecord,
  PageRecord,
  PagesConfig,
  RepoRecord,
  Tier,
} from "../contracts.ts";

export interface ResolveRepoInput {
  repoName: string;
  pagesConfig: PagesConfig;
  globalConfig: GlobalConfig;
  /** Repo-relative POSIX paths of every file in the repository. */
  filePaths: string[];
  /** MetadataRecords keyed by repo-relative path. */
  metadata: Map<string, MetadataRecord>;
}

export interface ResolveRepoResult {
  repo: RepoRecord;
  warnings: string[];
}

const README_PATH = "README.md";

/** Canonical repo-relative POSIX path: no leading "./" or "/", no
 *  duplicate slashes, "." segments dropped, ".." resolved lexically. */
export function canonicalPath(path: string): string {
  const out: string[] = [];
  for (const seg of path.split("/")) {
    if (seg === "" || seg === ".") continue;
    if (seg === "..") {
      if (out.length > 0 && out[out.length - 1] !== "..") out.pop();
      else out.push(seg);
    } else out.push(seg);
  }
  return out.join("/");
}

function basename(path: string): string {
  const i = path.lastIndexOf("/");
  return i < 0 ? path : path.slice(i + 1);
}

/** Basename without its final extension ("a/b/my-notes.md" -> "my-notes"). */
function stem(path: string): string {
  const base = basename(path);
  const i = base.lastIndexOf(".");
  return i > 0 ? base.slice(0, i) : base;
}

/** Slug from a filename: lowercase, runs of non-alphanumeric characters
 *  become "-", Unicode letters/numbers are kept. */
export function slugify(name: string): string {
  return name
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, "-")
    .replace(/^-+|-+$/g, "");
}

/** Human title fallback from a filename: "my-notes_v2" -> "My notes v2". */
export function prettifyFilename(path: string): string {
  const words = stem(path).replace(/[-_]+/g, " ").replace(/\s+/g, " ").trim();
  if (words === "") return stem(path);
  return words.charAt(0).toUpperCase() + words.slice(1);
}

/** Non-empty trimmed string, else undefined (empty config values are absent). */
function present(s: string | undefined): string | undefined {
  const t = s?.trim();
  return t ? t : undefined;
}

/** Author-chosen slug: kept verbatim except surrounding slashes/space. */
function presentSlug(s: string | undefined): string | undefined {
  const t = s?.trim().replace(/^\/+|\/+$/g, "");
  return t ? t : undefined;
}

/** One deduplicated page candidate, merged from every tier that named it. */
interface Candidate {
  path: string;
  /** Order group: 0 readme, 1 explicit, 2 pages-dir, 3 global-doc. */
  group: number;
  tier: Tier;
  explicit?: ExplicitPage;
  /** Global-doc rule and per-repo override, when the path is a global doc. */
  doc?: DocRule;
  docOverride?: DocRule;
}

export function resolveRepo(input: ResolveRepoInput): ResolveRepoResult {
  const { repoName, pagesConfig, globalConfig } = input;
  const warnings: string[] = [];

  const files = new Set(input.filePaths.map(canonicalPath));
  const metadata = new Map<string, MetadataRecord>();
  for (const [key, record] of input.metadata) {
    metadata.set(canonicalPath(key), record);
  }
  const excludes = new Set(pagesConfig.excludes.map(canonicalPath));
  const pagesDir = canonicalPath(pagesConfig.pagesDir ?? globalConfig.pagesDir);

  // Global-doc rules and per-repo overrides, keyed by canonical path.
  // First rule wins on duplicates; an override for a path the global
  // config does not register has no effect and is reported.
  const docRules = new Map<string, DocRule>();
  for (const rule of globalConfig.docs) {
    const path = canonicalPath(rule.path);
    if (!docRules.has(path)) docRules.set(path, rule);
  }
  const docOverrides = new Map<string, DocRule>();
  for (const rule of pagesConfig.docOverrides) {
    const path = canonicalPath(rule.path);
    if (!docRules.has(path)) {
      warnings.push(`doc override for "${path}" ignored: not a global doc`);
    } else if (!docOverrides.has(path)) {
      docOverrides.set(path, rule);
    }
  }

  // Explicit pages in document order. Missing files and repeated paths
  // drop with a warning; the first designation of a path wins.
  const explicitPages: { path: string; page: ExplicitPage }[] = [];
  const explicitByPath = new Map<string, ExplicitPage>();
  for (const page of pagesConfig.pages) {
    const path = canonicalPath(page.path);
    if (explicitByPath.has(path)) {
      warnings.push(`duplicate page "${path}" ignored`);
      continue;
    }
    explicitByPath.set(path, page);
    if (!files.has(path)) {
      warnings.push(`page "${path}" dropped: file not found`);
      continue;
    }
    explicitPages.push({ path, page });
  }

  const candidates = new Map<string, Candidate>();
  const add = (c: Candidate): void => {
    if (!candidates.has(c.path)) candidates.set(c.path, c);
  };
  const docFields = (path: string) => ({
    doc: docRules.get(path),
    docOverride: docOverrides.get(path),
  });

  // Tier 1: README special case. An explicit designation of README.md
  // merges its title/section/featured, but the slug stays "" and the
  // page stays first; excludes do not remove it (they only opt out of
  // pages-dir / global-doc auto-inclusion).
  if (files.has(README_PATH)) {
    const explicit = explicitByPath.get(README_PATH);
    if (explicit && presentSlug(explicit.slug) !== undefined) {
      warnings.push(`slug "${explicit.slug}" for "${README_PATH}" ignored: README slug is ""`);
    }
    add({ path: README_PATH, group: 0, tier: "readme", explicit });
  }

  // Tier 2: explicit pages, document order. Excludes never remove these.
  for (const { path, page } of explicitPages) {
    if (path === README_PATH) continue; // merged into the README slot above
    add({ path, group: 1, tier: "explicit", explicit: page, ...docFields(path) });
  }

  // Tier 3: dedicated-directory auto-inclusion. Markdown files anywhere
  // under the configured directory, unlisted ones in filename order.
  // A file that is also a global doc keeps the global-doc defaults.
  // An empty pages-dir ("" or ".") disables auto-inclusion rather than
  // sweeping in every Markdown file in the repository.
  const prefix = pagesDir === "" ? null : `${pagesDir}/`;
  const pagesDirFiles = [...files]
    .filter((p) => prefix !== null && p.startsWith(prefix) && p.endsWith(".md") && p !== README_PATH)
    .filter((p) => !candidates.has(p) && !excludes.has(p))
    .sort((a, b) => {
      const fa = basename(a);
      const fb = basename(b);
      return fa < fb ? -1 : fa > fb ? 1 : a < b ? -1 : a > b ? 1 : 0;
    });
  for (const path of pagesDirFiles) {
    add({ path, group: 2, tier: "pages-dir", ...docFields(path) });
  }

  // Tier 4: global docs, global-config order, when present and not
  // excluded or already claimed by a higher tier.
  for (const path of docRules.keys()) {
    if (path === README_PATH || !files.has(path)) continue;
    if (candidates.has(path) || excludes.has(path)) continue;
    add({ path, group: 3, tier: "global-doc", ...docFields(path) });
  }

  // Materialise records in final order. Field precedence:
  // pages.kdl (explicit, then doc override) > metadata > defaults
  // (global-doc rule, then filename-derived).
  const ordered = [...candidates.values()].sort((a, b) => a.group - b.group);
  // Array.prototype.sort is stable, so within-group order is insertion
  // order: document order for explicit, filename order for pages-dir,
  // global-config order for global docs.
  const pages: PageRecord[] = [];
  const seenSlugs = new Map<string, string>();
  for (const c of ordered) {
    const meta = metadata.get(c.path);
    if (meta?.draft) {
      warnings.push(`page "${c.path}" dropped: draft`);
      continue;
    }
    const isReadme = c.path === README_PATH;
    const slug = isReadme
      ? ""
      : presentSlug(c.explicit?.slug) ??
        presentSlug(c.docOverride?.slug) ??
        presentSlug(c.doc?.slug) ??
        slugify(stem(c.path));
    if (slug === "" && !isReadme) {
      warnings.push(`page "${c.path}" dropped: filename produces an empty slug`);
      continue;
    }
    const slugOwner = seenSlugs.get(slug);
    if (slugOwner !== undefined) {
      warnings.push(
        `page "${c.path}" dropped: duplicate slug "${slug}" (kept "${slugOwner}")`,
      );
      continue;
    }
    seenSlugs.set(slug, c.path);
    const title =
      present(c.explicit?.title) ??
      (isReadme ? present(pagesConfig.title) : undefined) ??
      present(c.docOverride?.title) ??
      present(meta?.title) ??
      present(c.doc?.title) ??
      (isReadme ? repoName : prettifyFilename(c.path));
    pages.push({
      repo: repoName,
      path: c.path,
      slug,
      title,
      description: present(meta?.description),
      date: present(meta?.date),
      tags: meta ? [...meta.tags] : [],
      section:
        present(c.explicit?.section) ??
        present(c.docOverride?.section) ??
        present(c.doc?.section),
      order: pages.length,
      tier: c.tier,
      featured: c.explicit?.featured ?? false,
    });
  }

  const readmeMeta = files.has(README_PATH) ? metadata.get(README_PATH) : undefined;
  const repo: RepoRecord = {
    name: repoName,
    title: present(pagesConfig.title) ?? present(readmeMeta?.title) ?? repoName,
    category: present(pagesConfig.category),
    lang: present(pagesConfig.lang) ?? present(globalConfig.lang),
    description: present(pagesConfig.description) ?? present(readmeMeta?.description),
    featured: pagesConfig.featured,
    pages,
  };
  return { repo, warnings };
}
