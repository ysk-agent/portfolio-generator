# Contracts

Frozen in Wave 0 (2027-01-01). Types live in `src/contracts.ts`; examples in
`examples/`. Changing a contract means updating this file, the types, and the
examples in the same commit.

## Opt-in

A repository is a portfolio target only if `pages.kdl` exists at its root.
Nothing is published for repositories without it.

## Page sources (three tiers)

1. **Dedicated directory** — Markdown under a configurable directory
   (`pages-dir`, shipped default `showcase`). The name is a configuration
   value in the global config, overridable per repo in `pages.kdl`; generator
   logic must never hardcode it. Files there are auto-included; `pages.kdl`
   controls order/sections/slug overrides for listed files, unlisted files
   follow in filename order.
2. **Root `README.md`** — special-cased as the repo top page (slug `""`,
   always first). No frontmatter required.
3. **Global docs** — well-known files (e.g. `DESIGN.md`) registered in the
   global config with default title/slug/section; auto-added to opted-in
   repos when present. Per-repo `doc` nodes override the defaults;
   `exclude "PATH"` opts out.

Explicit `page` nodes in `pages.kdl` may also designate any other Markdown
file (tier `explicit`). Duplicates across tiers are deduplicated by canonical
repo-relative path; precedence for metadata is explicit `pages.kdl`
designation > README special case > global-doc defaults, and within a field:
`pages.kdl` > frontmatter > inferred. The same field is written in only one
place. Default order: README, dedicated-directory pages, global docs;
`pages.kdl` document order reorders listed pages.

## pages.kdl schema

```kdl
site title="..." category="..." lang="ja" description="..." featured=#true
pages-dir "showcase"
section "概要" {
    page "showcase/overview.md" slug="overview" title="..." featured=#true
}
page "docs/extra.md" section="記録"
doc "DESIGN.md" title="設計" slug="design" section="設計"
exclude "REPORT.md"
```

Unknown nodes/props are errors. A broken `pages.kdl` drops the whole repo.

## Global config schema (portfolio.kdl, site repo)

```kdl
site title="ysk-agent portfolio" lang="ja"
pages-dir "showcase"
doc "DESIGN.md" title="設計" slug="design" section="設計"
```

## Frontmatter schema (YAML subset)

Per-document facts only: `title`, `description`, `date` (YYYY-MM-DD),
`tags` (list), `lang`, `draft` (bool). Curation (order, section, slug,
featured) never goes in frontmatter. Missing title/description are inferred
Markdown-side from the first heading / first paragraph.

## Hook boundary

- Markdown hook (per document): frontmatter extraction + inference producing
  a `MetadataRecord`; body rendering to HTML with heading shift, relative
  link/image rewrite, TOC, excerpt. A broken Markdown file drops that page.
- KDL hook (per site structure): discovery, `pages.kdl`/global parsing,
  validation, slug/order/section resolution, dedup, nav/index model. It reads
  only `pages.kdl`, the global config, file listings, and `MetadataRecord`s —
  never Markdown bodies.

## Templates (site repo)

The generator loads `index.html`, `repo.html`, `page.html` from a templates
directory and substitutes `{{title}}`, `{{lang}}`, `{{content}}`, `{{nav}}`,
`{{cards}}`, `{{toc}}`, `{{description}}` placeholders (unknown placeholders
are left as-is). Output is light-mode only: fixed light background, dark
text, `color-scheme: light`. A `theme.css` beside the templates is copied to
the output root and linked as `{{root}}theme.css` via the `{{root}}`
placeholder (relative prefix to the output root).

Drop rules fixed by implementation (Wave 2 error-case tests): duplicate slugs
keep the first page in final order and drop later ones with a warning;
`draft: true` frontmatter drops the page with a warning; an explicit `page`
referencing a missing file is dropped with a warning. Malformed Markdown
never drops a page by itself — it renders best-effort with raw HTML escaped.
