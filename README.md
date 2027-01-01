# portfolio-generator

Static portfolio site generator. A repository becomes a portfolio target only
when `pages.kdl` exists at its root (explicit opt-in); its pages come from a
configurable dedicated directory of Markdown, the root `README.md`
(special-cased as the repo top page), and well-known files registered in the
site-side global config (e.g. `DESIGN.md`).

Contracts are documented in [docs/CONTRACTS.md](docs/CONTRACTS.md). The
generator has zero runtime dependencies and runs on Node >= 22 directly from
TypeScript sources.

```sh
node --test test/
node src/cli.ts build --config ../portfolio/portfolio.kdl \
  --templates ../portfolio/templates \
  --source local:../portfolio-test-fixture --out dist
```
