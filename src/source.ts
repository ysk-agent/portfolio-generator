// Repository sources: local directory or GitHub API.
// A source exposes only file listing + text reads; structure decisions
// belong to the KDL hook, body handling to the Markdown hook.
import { readdir, readFile } from "node:fs/promises";
import { join, relative, sep } from "node:path";

export interface RepoSource {
  name: string;
  listFiles(): Promise<string[]>;
  readText(path: string): Promise<string | null>;
}

export class LocalSource implements RepoSource {
  name: string;
  #dir: string;
  constructor(dir: string, name?: string) {
    this.#dir = dir;
    this.name = name ?? dir.replace(/\/+$/, "").split("/").pop() ?? dir;
  }
  async listFiles(): Promise<string[]> {
    const out: string[] = [];
    const walk = async (d: string): Promise<void> => {
      for (const e of await readdir(d, { withFileTypes: true })) {
        if (e.name === ".git" || e.name === "node_modules") continue;
        const p = join(d, e.name);
        if (e.isDirectory()) await walk(p);
        else out.push(relative(this.#dir, p).split(sep).join("/"));
      }
    };
    await walk(this.#dir);
    return out.sort();
  }
  async readText(path: string): Promise<string | null> {
    try {
      return await readFile(join(this.#dir, path), "utf8");
    } catch {
      return null;
    }
  }
}

export class GitHubSource implements RepoSource {
  name: string;
  #owner: string;
  #repo: string;
  #token?: string;
  constructor(owner: string, repo: string, token?: string) {
    this.#owner = owner;
    this.#repo = repo;
    this.name = repo;
    this.#token = token ?? process.env.GITHUB_TOKEN;
  }
  #headers(accept: string): Record<string, string> {
    const h: Record<string, string> = { accept, "user-agent": "portfolio-generator" };
    if (this.#token) h.authorization = `Bearer ${this.#token}`;
    return h;
  }
  async listFiles(): Promise<string[]> {
    const url = `https://api.github.com/repos/${this.#owner}/${this.#repo}/git/trees/HEAD?recursive=1`;
    const res = await fetch(url, { headers: this.#headers("application/vnd.github+json") });
    if (!res.ok) throw new Error(`GitHub tree fetch failed for ${this.#owner}/${this.#repo}: ${res.status}`);
    const data = (await res.json()) as { tree: { path: string; type: string }[] };
    return data.tree.filter((t) => t.type === "blob").map((t) => t.path).sort();
  }
  async readText(path: string): Promise<string | null> {
    const url = `https://api.github.com/repos/${this.#owner}/${this.#repo}/contents/${path.split("/").map(encodeURIComponent).join("/")}`;
    const res = await fetch(url, { headers: this.#headers("application/vnd.github.raw+json") });
    if (res.status === 404) return null;
    if (!res.ok) throw new Error(`GitHub contents fetch failed for ${path}: ${res.status}`);
    return res.text();
  }
}

/** Discover opted-in repos in an org: those with pages.kdl at root.
 *  One contents request per repo; callers decide when this is acceptable. */
export async function discoverOrgRepos(owner: string, token?: string): Promise<GitHubSource[]> {
  const headers: Record<string, string> = {
    accept: "application/vnd.github+json",
    "user-agent": "portfolio-generator",
  };
  const tok = token ?? process.env.GITHUB_TOKEN;
  if (tok) headers.authorization = `Bearer ${tok}`;
  const res = await fetch(`https://api.github.com/orgs/${owner}/repos?per_page=100`, { headers });
  if (!res.ok) throw new Error(`GitHub org repos fetch failed: ${res.status}`);
  const repos = (await res.json()) as { name: string; archived: boolean }[];
  const out: GitHubSource[] = [];
  for (const r of repos) {
    if (r.archived) continue;
    const src = new GitHubSource(owner, r.name, tok);
    if ((await src.readText("pages.kdl")) !== null) out.push(src);
  }
  return out;
}
