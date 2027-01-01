// Shared contracts for the portfolio generator. See docs/CONTRACTS.md.
// These types are the frozen Wave 0 interface between the KDL hook,
// the Markdown hook, the site shell, and fixture repositories.

export type Tier = "readme" | "pages-dir" | "global-doc" | "explicit";

/** Per-document facts, produced by the Markdown hook from frontmatter
 *  and/or inference. This is the only Markdown-derived input the KDL
 *  hook ever reads; it never sees Markdown bodies. */
export interface MetadataRecord {
  /** Repo-relative POSIX path, e.g. "showcase/overview.md". */
  path: string;
  title?: string;
  description?: string;
  /** ISO date string (YYYY-MM-DD) when present. */
  date?: string;
  tags: string[];
  lang?: string;
  draft?: boolean;
  /** Where the metadata came from. */
  source: "frontmatter" | "inferred" | "mixed";
}

/** One curated page in the site structure, produced by the KDL hook. */
export interface PageRecord {
  repo: string;
  path: string;
  /** URL slug under the repo; "" for the README top page. */
  slug: string;
  title: string;
  description?: string;
  date?: string;
  tags: string[];
  section?: string;
  /** Sort key within the repo; lower first. README is always first. */
  order: number;
  tier: Tier;
  featured: boolean;
}

export interface RepoRecord {
  name: string;
  title: string;
  category?: string;
  lang?: string;
  description?: string;
  featured: boolean;
  pages: PageRecord[];
}

export interface SiteModel {
  title: string;
  lang?: string;
  repos: RepoRecord[];
}

/** Parsed pages.kdl (per-repository opt-in + curation). */
export interface PagesConfig {
  title?: string;
  category?: string;
  lang?: string;
  description?: string;
  featured: boolean;
  /** Dedicated-directory name override; falls back to global config. */
  pagesDir?: string;
  /** Explicit page designations in document order. */
  pages: ExplicitPage[];
  /** Paths excluded from global-doc / pages-dir auto-inclusion. */
  excludes: string[];
  /** Per-repo overrides for global docs, keyed by path. */
  docOverrides: DocRule[];
}

export interface ExplicitPage {
  path: string;
  slug?: string;
  title?: string;
  section?: string;
  featured?: boolean;
}

/** A well-known-file rule from the global config (or a per-repo override). */
export interface DocRule {
  path: string;
  title?: string;
  slug?: string;
  section?: string;
}

/** Parsed global (site-side) config, e.g. portfolio.kdl. */
export interface GlobalConfig {
  title: string;
  lang?: string;
  /** Dedicated-directory name. Configuration value, never hardcoded
   *  in generator logic; "showcase" is only the shipped default. */
  pagesDir: string;
  docs: DocRule[];
}

export const DEFAULT_PAGES_DIR = "showcase";
