// Typed parsing + validation of pages.kdl and the global config.
// Schema documented in docs/CONTRACTS.md.
import { parseKdl, type KdlNode, type KdlValue } from "./parse.ts";
import {
  DEFAULT_PAGES_DIR,
  type DocRule,
  type ExplicitPage,
  type GlobalConfig,
  type PagesConfig,
} from "../contracts.ts";

export class ConfigError extends Error {}

function str(v: KdlValue | undefined, what: string): string | undefined {
  if (v === undefined) return undefined;
  if (typeof v !== "string") throw new ConfigError(`${what} must be a string`);
  return v;
}
function bool(v: KdlValue | undefined, what: string): boolean | undefined {
  if (v === undefined) return undefined;
  if (typeof v !== "boolean") throw new ConfigError(`${what} must be #true or #false`);
  return v;
}
function argStr(node: KdlNode, what: string): string {
  const v = node.args[0];
  if (typeof v !== "string" || node.args.length !== 1) {
    throw new ConfigError(`${what} requires exactly one string argument`);
  }
  return v;
}
function checkProps(node: KdlNode, allowed: string[]): void {
  for (const k of Object.keys(node.props)) {
    if (!allowed.includes(k)) {
      throw new ConfigError(`unknown prop "${k}" on node "${node.name}"`);
    }
  }
}
function docRule(node: KdlNode): DocRule {
  checkProps(node, ["title", "slug", "section"]);
  return {
    path: argStr(node, `node "${node.name}"`),
    title: str(node.props.title, "title"),
    slug: str(node.props.slug, "slug"),
    section: str(node.props.section, "section"),
  };
}

export function parsePagesConfig(text: string): PagesConfig {
  const cfg: PagesConfig = { featured: false, pages: [], excludes: [], docOverrides: [] };
  const addPage = (node: KdlNode, section?: string): void => {
    checkProps(node, ["slug", "title", "section", "featured"]);
    const page: ExplicitPage = {
      path: argStr(node, 'node "page"'),
      slug: str(node.props.slug, "slug"),
      title: str(node.props.title, "title"),
      section: str(node.props.section, "section") ?? section,
      featured: bool(node.props.featured, "featured"),
    };
    cfg.pages.push(page);
  };
  for (const node of parseKdl(text)) {
    switch (node.name) {
      case "site":
        checkProps(node, ["title", "category", "lang", "description", "featured"]);
        cfg.title = str(node.props.title, "site title");
        cfg.category = str(node.props.category, "site category");
        cfg.lang = str(node.props.lang, "site lang");
        cfg.description = str(node.props.description, "site description");
        cfg.featured = bool(node.props.featured, "site featured") ?? false;
        break;
      case "pages-dir":
        cfg.pagesDir = argStr(node, 'node "pages-dir"');
        break;
      case "page":
        addPage(node);
        break;
      case "section": {
        const name = argStr(node, 'node "section"');
        for (const child of node.children) {
          if (child.name !== "page") {
            throw new ConfigError(`node "${child.name}" is not allowed inside section`);
          }
          addPage(child, name);
        }
        break;
      }
      case "exclude":
        cfg.excludes.push(argStr(node, 'node "exclude"'));
        break;
      case "doc":
        cfg.docOverrides.push(docRule(node));
        break;
      default:
        throw new ConfigError(`unknown node "${node.name}" in pages.kdl`);
    }
  }
  return cfg;
}

export function parseGlobalConfig(text: string): GlobalConfig {
  const cfg: GlobalConfig = { title: "portfolio", pagesDir: DEFAULT_PAGES_DIR, docs: [] };
  for (const node of parseKdl(text)) {
    switch (node.name) {
      case "site":
        checkProps(node, ["title", "lang"]);
        cfg.title = str(node.props.title, "site title") ?? cfg.title;
        cfg.lang = str(node.props.lang, "site lang");
        break;
      case "pages-dir":
        cfg.pagesDir = argStr(node, 'node "pages-dir"');
        break;
      case "doc":
        cfg.docs.push(docRule(node));
        break;
      default:
        throw new ConfigError(`unknown node "${node.name}" in global config`);
    }
  }
  return cfg;
}
