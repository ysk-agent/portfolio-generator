#!/usr/bin/env node
// CLI: portfolio-generator build --config portfolio.kdl --templates DIR
//        --source local:PATH | github:OWNER/REPO [--source ...]
//        [--org OWNER] --out DIR
import { readFile } from "node:fs/promises";
import { buildSite } from "./build.ts";
import { discoverOrgRepos, GitHubSource, LocalSource, type RepoSource } from "./source.ts";

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(name);
  return i >= 0 ? process.argv[i + 1] : undefined;
}
function args(name: string): string[] {
  const out: string[] = [];
  process.argv.forEach((a, i) => { if (a === name) out.push(process.argv[i + 1]); });
  return out;
}

async function main(): Promise<void> {
  if (process.argv[2] !== "build") {
    console.error("usage: portfolio-generator build --config <portfolio.kdl> --templates <dir> --source local:<path>|github:<owner>/<repo> [--org <owner>] --out <dir>");
    process.exit(2);
  }
  const config = arg("--config");
  const templates = arg("--templates");
  const out = arg("--out") ?? "dist";
  if (!config || !templates) {
    console.error("--config and --templates are required");
    process.exit(2);
  }
  const sources: RepoSource[] = [];
  for (const s of args("--source")) {
    if (s.startsWith("local:")) sources.push(new LocalSource(s.slice(6)));
    else if (s.startsWith("github:")) {
      const [owner, repo] = s.slice(7).split("/");
      sources.push(new GitHubSource(owner, repo));
    } else {
      console.error(`unknown source: ${s}`);
      process.exit(2);
    }
  }
  const org = arg("--org");
  if (org) sources.push(...await discoverOrgRepos(org));
  if (sources.length === 0) {
    console.error("no sources: pass --source or --org");
    process.exit(2);
  }
  const result = await buildSite({
    globalConfigText: await readFile(config, "utf8"),
    templatesDir: templates,
    sources,
    outDir: out,
  });
  for (const w of result.warnings) console.error(`warning: ${w}`);
  const pages = result.model.repos.reduce((n, r) => n + r.pages.length, 0);
  console.log(`built ${result.model.repos.length} repos, ${pages} pages, ${result.written.length} files -> ${out}`);
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
