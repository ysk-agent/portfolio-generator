// Frontmatter extraction (YAML subset) + metadata inference.
// This is the Markdown side of the contract: it produces MetadataRecords;
// the KDL hook consumes those and never reads Markdown bodies.
import type { MetadataRecord } from "../contracts.ts";

export interface Frontmatter {
  data: Record<string, unknown>;
  body: string;
  present: boolean;
}

function parseScalar(raw: string): unknown {
  const s = raw.trim();
  if (s.startsWith("[") && s.endsWith("]")) {
    const inner = s.slice(1, -1).trim();
    if (!inner) return [];
    return inner.split(",").map((x) => parseScalar(x));
  }
  if ((s.startsWith('"') && s.endsWith('"')) || (s.startsWith("'") && s.endsWith("'"))) {
    return s.slice(1, -1);
  }
  if (s === "true") return true;
  if (s === "false") return false;
  if (/^-?\d+(\.\d+)?$/.test(s)) return Number(s);
  return s;
}

export function parseFrontmatter(text: string): Frontmatter {
  const lines = text.split("\n");
  if (lines[0]?.trim() !== "---") return { data: {}, body: text, present: false };
  const end = lines.findIndex((l, idx) => idx > 0 && l.trim() === "---");
  if (end < 0) return { data: {}, body: text, present: false };
  const data: Record<string, unknown> = {};
  let listKey: string | null = null;
  for (const line of lines.slice(1, end)) {
    const item = line.match(/^\s+-\s+(.*)$/);
    if (item && listKey) {
      (data[listKey] as unknown[]).push(parseScalar(item[1]));
      continue;
    }
    const kv = line.match(/^([A-Za-z_][\w-]*):\s*(.*)$/);
    if (!kv) continue;
    const [, key, raw] = kv;
    if (raw.trim() === "") {
      data[key] = [];
      listKey = key;
    } else {
      data[key] = parseScalar(raw);
      listKey = null;
    }
  }
  return { data, body: lines.slice(end + 1).join("\n"), present: true };
}

function asString(v: unknown): string | undefined {
  return typeof v === "string" && v !== "" ? v : undefined;
}

/** Build the metadata record for one Markdown file. Inference (first
 *  heading / first paragraph) fills gaps left by frontmatter. */
export function metadataFromMarkdown(path: string, text: string): MetadataRecord {
  const { data, body, present } = parseFrontmatter(text);
  let title = asString(data.title);
  let description = asString(data.description);
  let inferred = false;
  if (!title) {
    const h = body.match(/^#\s+(.+)$/m);
    if (h) { title = h[1].trim(); inferred = true; }
  }
  if (!description) {
    for (const para of body.split(/\n\s*\n/)) {
      const t = para.trim();
      if (!t || t.startsWith("#") || t.startsWith("```") || t.startsWith("![")) continue;
      description = t.replace(/\s+/g, " ").replace(/\[([^\]]+)\]\([^)]*\)/g, "$1").slice(0, 200);
      inferred = true;
      break;
    }
  }
  const tagsRaw = data.tags;
  const tags = Array.isArray(tagsRaw) ? tagsRaw.map(String)
    : typeof tagsRaw === "string" ? [tagsRaw] : [];
  return {
    path,
    title,
    description,
    date: asString(data.date),
    tags,
    lang: asString(data.lang),
    draft: data.draft === true ? true : undefined,
    source: present ? (inferred ? "mixed" : "frontmatter") : "inferred",
  };
}
