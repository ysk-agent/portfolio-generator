// Markdown subset renderer (zero dependencies).
//
// Renders a document body (frontmatter already removed by frontmatter.ts)
// to HTML for embedding in a page template. Heading levels are shifted
// down by one (the template owns the h1), relative links/images are
// rewritten to site URLs or GitHub URLs, and a TOC of the original
// level 2-3 headings is collected.
//
// Supported subset: ATX headings, paragraphs, nested unordered/ordered
// lists (including task-list checkboxes), fenced code blocks,
// blockquotes, horizontal rules, GFM pipe tables, and inline code,
// bold, italic, strikethrough, links, images, and <https://...>
// autolinks. Raw HTML in the source is escaped, never passed through.
// Anything outside the subset (setext headings, indented code blocks,
// reference-style links, footnotes, HTML blocks) degrades to literal
// paragraph text; malformed or unclosed constructs never throw.

export interface RenderOptions {
  /** Repository name under the ysk-agent org, used for GitHub rewrites. */
  repoName: string;
  /** Repo-relative POSIX path of the source file, e.g. "showcase/a.md". */
  sourcePath: string;
  /** Repo-relative path -> site URL for pages that exist on the site. */
  knownPages?: Map<string, string>;
}

export interface TocEntry {
  /** Original (pre-shift) heading level: 2 or 3. */
  level: number;
  /** Plain heading text with inline markup stripped. */
  text: string;
  /** Slug id, identical to the rendered heading's id attribute. */
  id: string;
}

export interface RenderResult {
  html: string;
  toc: TocEntry[];
}

interface Ctx {
  repoName: string;
  sourceDir: string;
  knownPages: Map<string, string>;
  toc: TocEntry[];
  slugCounts: Map<string, number>;
  /** >0 inside blockquotes/list items: headings get ids but no TOC entry. */
  suppressToc: number;
}

// ---------------------------------------------------------------- escaping

function escapeHtml(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

function escapeAttr(s: string): string {
  return escapeHtml(s).replace(/"/g, "&quot;");
}

// ------------------------------------------------------------- URL rewriting

/** Resolve a relative path against the source directory, normalizing
 * "." and ".." segments. ".." past the repo root is clamped. */
function resolvePath(sourceDir: string, rel: string): string {
  const parts = rel.startsWith("/")
    ? []
    : sourceDir === ""
      ? []
      : sourceDir.split("/");
  for (const seg of rel.split("/")) {
    if (seg === "" || seg === ".") continue;
    if (seg === "..") parts.pop();
    else parts.push(seg);
  }
  return parts.join("/");
}

function rewriteUrl(url: string, isImage: boolean, ctx: Ctx): string {
  if (url === "" || url.startsWith("#")) return url;
  // Absolute URLs (any scheme) and protocol-relative URLs are unchanged,
  // except script-bearing schemes, which are neutralized.
  const scheme = url.match(/^([A-Za-z][A-Za-z0-9+.-]*):/);
  if (scheme) {
    const name = scheme[1].toLowerCase();
    if (name === "javascript" || name === "vbscript") return "#";
    return url;
  }
  if (url.startsWith("//")) return url;

  // Split off any query/fragment suffix; it rides along after rewriting.
  const suffixAt = url.search(/[?#]/);
  const pathPart = suffixAt >= 0 ? url.slice(0, suffixAt) : url;
  const suffix = suffixAt >= 0 ? url.slice(suffixAt) : "";
  if (pathPart === "") return url;

  const resolved = resolvePath(ctx.sourceDir, pathPart);
  if (!isImage && /\.md$/i.test(resolved)) {
    let siteUrl = ctx.knownPages.get(resolved);
    if (siteUrl === undefined) {
      try {
        siteUrl = ctx.knownPages.get(decodeURIComponent(resolved));
      } catch {
        // Malformed percent-encoding: fall through to the GitHub URL.
      }
    }
    if (siteUrl !== undefined) return siteUrl + suffix;
  }
  const encoded = resolved.split("/").map(encodeURI).join("/");
  const base = isImage
    ? `https://raw.githubusercontent.com/ysk-agent/${ctx.repoName}/main/`
    : `https://github.com/ysk-agent/${ctx.repoName}/blob/main/`;
  return base + encoded + suffix;
}

// ------------------------------------------------------------------- inline

/** Strip inline markup, leaving plain text (for slugs, TOC, alt text). */
function plainText(s: string): string {
  return s
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/`+([^`]*)`+/g, "$1")
    .replace(/(\*\*|__|\*|_|~~)/g, "")
    .replace(/\\([\\`*{}\[\]()#+\-.!_>~|])/g, "$1")
    .trim();
}

interface LinkParts {
  text: string;
  url: string;
  title?: string;
  /** Index just past the closing ")". */
  end: number;
}

/** Parse "[text](url \"title\")" starting at the "[" (index `open`).
 * Returns null when the construct is malformed. */
function parseLink(s: string, open: number): LinkParts | null {
  let depth = 0;
  let close = -1;
  for (let i = open; i < s.length; i++) {
    const c = s[i];
    if (c === "\\") i++;
    else if (c === "`") {
      const endTick = s.indexOf("`", i + 1);
      if (endTick >= 0) i = endTick;
    } else if (c === "[") depth++;
    else if (c === "]") {
      depth--;
      if (depth === 0) {
        close = i;
        break;
      }
    }
  }
  if (close < 0 || s[close + 1] !== "(") return null;

  let i = close + 2;
  while (i < s.length && /\s/.test(s[i])) i++;
  let url = "";
  if (s[i] === "<") {
    const gt = s.indexOf(">", i + 1);
    if (gt < 0) return null;
    url = s.slice(i + 1, gt);
    i = gt + 1;
  } else {
    let parens = 0;
    const start = i;
    while (i < s.length) {
      const c = s[i];
      if (c === "\\") i += 2;
      else if (c === "(") {
        parens++;
        i++;
      } else if (c === ")") {
        if (parens === 0) break;
        parens--;
        i++;
      } else if (/\s/.test(c) && parens === 0) break;
      else i++;
    }
    url = s.slice(start, i).replace(/\\([()\\])/g, "$1");
  }
  while (i < s.length && /\s/.test(s[i])) i++;
  let title: string | undefined;
  if (s[i] === '"' || s[i] === "'") {
    const endQuote = s.indexOf(s[i], i + 1);
    if (endQuote < 0) return null;
    title = s.slice(i + 1, endQuote);
    i = endQuote + 1;
    while (i < s.length && /\s/.test(s[i])) i++;
  }
  if (s[i] !== ")") return null;
  return { text: s.slice(open + 1, close), url, title, end: i + 1 };
}

const ESCAPABLE = /[\\`*{}\[\]()#+\-.!_>~|]/;

function renderInline(s: string, ctx: Ctx): string {
  let out = "";
  let i = 0;
  while (i < s.length) {
    const c = s[i];

    // Backslash escape / hard break.
    if (c === "\\" && i + 1 < s.length) {
      if (s[i + 1] === "\n") {
        out += "<br>\n";
        i += 2;
        continue;
      }
      if (ESCAPABLE.test(s[i + 1])) {
        out += escapeHtml(s[i + 1]);
        i += 2;
        continue;
      }
    }

    // Hard break: two or more trailing spaces before a newline.
    if (c === " " && /^ {2,}\n/.test(s.slice(i))) {
      out += "<br>\n";
      i += s.slice(i).match(/^ {2,}\n/)![0].length;
      continue;
    }

    // Code span: a run of backticks closed by a run of the same length.
    if (c === "`") {
      const run = s.slice(i).match(/^`+/)![0];
      const closeAt = s.indexOf(run, i + run.length);
      // The closing run must not be part of a longer run.
      if (closeAt >= 0 && s[closeAt + run.length] !== "`") {
        let code = s.slice(i + run.length, closeAt).replace(/\n/g, " ");
        if (
          code.length >= 2 &&
          code.startsWith(" ") &&
          code.endsWith(" ") &&
          code.trim() !== ""
        ) {
          code = code.slice(1, -1);
        }
        out += `<code>${escapeHtml(code)}</code>`;
        i = closeAt + run.length;
        continue;
      }
      out += escapeHtml(run);
      i += run.length;
      continue;
    }

    // Image.
    if (c === "!" && s[i + 1] === "[") {
      const link = parseLink(s, i + 1);
      if (link) {
        const src = escapeAttr(rewriteUrl(link.url, true, ctx).replace(/ /g, "%20"));
        const alt = escapeAttr(plainText(link.text));
        const title = link.title !== undefined ? ` title="${escapeAttr(link.title)}"` : "";
        out += `<img src="${src}" alt="${alt}"${title}>`;
        i = link.end;
        continue;
      }
    }

    // Link.
    if (c === "[") {
      const link = parseLink(s, i);
      if (link) {
        const href = escapeAttr(rewriteUrl(link.url, false, ctx).replace(/ /g, "%20"));
        const title = link.title !== undefined ? ` title="${escapeAttr(link.title)}"` : "";
        out += `<a href="${href}"${title}>${renderInline(link.text, ctx)}</a>`;
        i = link.end;
        continue;
      }
    }

    // Autolink <https://...> / <mailto:...>; other "<" is escaped below.
    if (c === "<") {
      const auto = s.slice(i).match(/^<((?:https?|mailto):[^\s<>]+)>/i);
      if (auto) {
        const url = auto[1];
        out += `<a href="${escapeAttr(url)}">${escapeHtml(url)}</a>`;
        i += auto[0].length;
        continue;
      }
    }

    // Strikethrough.
    if (s.startsWith("~~", i)) {
      const closeAt = s.indexOf("~~", i + 2);
      if (closeAt > i + 2) {
        out += `<del>${renderInline(s.slice(i + 2, closeAt), ctx)}</del>`;
        i = closeAt + 2;
        continue;
      }
    }

    // Bold / italic. "***x***" and "___x___" nest both.
    if (c === "*" || c === "_") {
      const run = s.slice(i).match(c === "*" ? /^\*+/ : /^_+/)![0];
      // Underscore emphasis does not trigger inside a word (snake_case).
      const intraword = c === "_" && i > 0 && /[\p{L}\p{N}]/u.test(s[i - 1]);
      if (!intraword) {
        let matched = false;
        for (const len of [3, 2, 1]) {
          if (run.length < len) continue;
          const delim = c.repeat(len);
          const closeAt = findEmphasisClose(s, i + len, delim);
          if (closeAt <= i + len) continue;
          const rawInner = s.slice(i + len, closeAt);
          // Emphasis content may not start or end with whitespace, so
          // "2 * 3 * 4" stays literal.
          if (/^\s|\s$/.test(rawInner)) continue;
          const inner = renderInline(rawInner, ctx);
          out +=
            len === 3
              ? `<strong><em>${inner}</em></strong>`
              : len === 2
                ? `<strong>${inner}</strong>`
                : `<em>${inner}</em>`;
          i = closeAt + len;
          matched = true;
          break;
        }
        if (matched) continue;
      }
      out += escapeHtml(run);
      i += run.length;
      continue;
    }

    out += escapeHtml(c);
    i++;
  }
  return out;
}

/** Find a closing emphasis delimiter, skipping code spans. For "_"
 * delimiters the closer must not be followed by a word character. */
function findEmphasisClose(s: string, from: number, delim: string): number {
  let i = from;
  while (i < s.length) {
    if (s[i] === "`") {
      const endTick = s.indexOf("`", i + 1);
      if (endTick >= 0) {
        i = endTick + 1;
        continue;
      }
    }
    if (s.startsWith(delim, i)) {
      // "**bold *italic***": a run of three closes bold with its last
      // two characters, leaving the first to close the inner italic.
      if (delim.length === 2 && s[i + 2] === delim[0] && s[i + 3] !== delim[0]) {
        return i + 1;
      }
      const after = s[i + delim.length];
      if (delim[0] === "_" && after !== undefined && /[\p{L}\p{N}]/u.test(after)) {
        i++;
        continue;
      }
      // A single "*" closer must not be half of a "**" opener pair that
      // belongs to nested bold; prefer the last "*" of a run of 2+.
      if (delim === "*" && s[i + 1] === "*") {
        // "**" could close an inner bold; only accept if no later "*".
        if (s.indexOf("*", i + 2) >= 0) {
          i += 2;
          continue;
        }
      }
      return i;
    }
    i++;
  }
  return -1;
}

// ------------------------------------------------------------------- blocks

function slugify(text: string, ctx: Ctx): string {
  const base =
    text
      .toLowerCase()
      .replace(/[^\p{L}\p{N}_-]+/gu, "-")
      .replace(/-+/g, "-")
      .replace(/^-|-$/g, "") || "section";
  const seen = ctx.slugCounts.get(base) ?? 0;
  ctx.slugCounts.set(base, seen + 1);
  return seen === 0 ? base : `${base}-${seen}`;
}

const HEADING_RE = /^ {0,3}(#{1,6})(?:[ \t]+(.*?))?[ \t]*$/;
const FENCE_RE = /^ {0,3}(`{3,}|~{3,})[ \t]*([^`\s]*)[^\n]*$/;
const HR_RE = /^ {0,3}([-*_])(?:[ \t]*\1){2,}[ \t]*$/;
const QUOTE_RE = /^ {0,3}>[ \t]?/;
const LIST_RE = /^(\s*)([-*+]|\d{1,9}[.)])([ \t]+)(.*)$/;

interface ListMarker {
  indent: number;
  ordered: boolean;
  /** Bullet character, or ordered delimiter ("." / ")"). */
  kind: string;
  number: number;
  /** Column where item content starts. */
  contentIndent: number;
  text: string;
}

function expandTabs(line: string): string {
  return line.replace(/\t/g, "    ");
}

function parseListMarker(line: string): ListMarker | null {
  const m = expandTabs(line).match(LIST_RE);
  if (!m) return null;
  const [, indentStr, marker, gap, text] = m;
  // A thematic break ("- - -") is not a list item.
  if (HR_RE.test(line)) return null;
  const ordered = /\d/.test(marker[0]);
  const indent = indentStr.length;
  // Gap wider than 4 means the content is indented code in CommonMark;
  // this subset treats it as a single space.
  const gapWidth = gap.length > 4 ? 1 : gap.length;
  return {
    indent,
    ordered,
    kind: ordered ? marker.slice(-1) : marker,
    number: ordered ? parseInt(marker, 10) : 0,
    contentIndent: indent + marker.length + gapWidth,
    text,
  };
}

function isBlank(line: string): boolean {
  return line.trim() === "";
}

/** Split a table row into cells, honoring \| escapes and code spans. */
function splitRow(line: string): string[] {
  const cells: string[] = [];
  let cur = "";
  let i = 0;
  const s = line.trim();
  while (i < s.length) {
    const c = s[i];
    if (c === "\\" && s[i + 1] === "|") {
      cur += "|";
      i += 2;
    } else if (c === "`") {
      const endTick = s.indexOf("`", i + 1);
      if (endTick >= 0) {
        cur += s.slice(i, endTick + 1);
        i = endTick + 1;
      } else {
        cur += c;
        i++;
      }
    } else if (c === "|") {
      cells.push(cur);
      cur = "";
      i++;
    } else {
      cur += c;
      i++;
    }
  }
  cells.push(cur);
  // Drop the empty cells produced by leading/trailing pipes.
  if (cells.length > 1 && cells[0].trim() === "" && s.startsWith("|")) cells.shift();
  if (cells.length > 1 && cells[cells.length - 1].trim() === "" && s.endsWith("|")) {
    cells.pop();
  }
  return cells.map((c) => c.trim());
}

/** If lines[i] + lines[i+1] form a GFM table header + alignment row,
 * return the per-column alignments; otherwise null. */
function tableAlignments(lines: string[], i: number): (string | null)[] | null {
  if (i + 1 >= lines.length || !lines[i].includes("|")) return null;
  const delim = splitRow(lines[i + 1]);
  if (delim.length === 0) return null;
  const aligns: (string | null)[] = [];
  for (const cell of delim) {
    const m = cell.match(/^(:?)-+(:?)$/);
    if (!m) return null;
    aligns.push(m[1] && m[2] ? "center" : m[2] ? "right" : m[1] ? "left" : null);
  }
  if (splitRow(lines[i]).length !== aligns.length) return null;
  return aligns;
}

function renderTable(lines: string[], i: number, aligns: (string | null)[], ctx: Ctx): [string, number] {
  const cell = (tag: string, text: string, align: string | null) =>
    `<${tag}${align ? ` style="text-align:${align}"` : ""}>${renderInline(text, ctx)}</${tag}>`;
  const head = splitRow(lines[i])
    .map((c, j) => cell("th", c, aligns[j]))
    .join("");
  let j = i + 2;
  const rows: string[] = [];
  while (j < lines.length && !isBlank(lines[j]) && lines[j].includes("|")) {
    const cells = splitRow(lines[j]);
    const tds = aligns
      .map((align, k) => cell("td", cells[k] ?? "", align))
      .join("");
    rows.push(`<tr>${tds}</tr>`);
    j++;
  }
  const body = rows.length > 0 ? `\n<tbody>\n${rows.join("\n")}\n</tbody>` : "";
  return [`<table>\n<thead>\n<tr>${head}</tr>\n</thead>${body}\n</table>`, j];
}

function renderList(lines: string[], start: number, ctx: Ctx): [string, number] {
  const first = parseListMarker(lines[start])!;
  const baseIndent = first.indent;
  const items: string[][] = [];
  let loose = false;
  let i = start;

  while (i < lines.length) {
    const marker = parseListMarker(lines[i]);
    if (
      !marker ||
      marker.indent !== baseIndent ||
      marker.ordered !== first.ordered ||
      marker.kind !== first.kind
    ) {
      break;
    }
    const item: string[] = [marker.text];
    i++;
    // Collect continuation / nested lines belonging to this item.
    while (i < lines.length) {
      const line = lines[i];
      if (isBlank(line)) {
        // Blank line: belongs to the item only if what follows is
        // indented content or another item of this list.
        let j = i + 1;
        while (j < lines.length && isBlank(lines[j])) j++;
        if (j >= lines.length) {
          i = j;
          break;
        }
        const next = parseListMarker(lines[j]);
        const nextIndent = expandTabs(lines[j]).match(/^ */)![0].length;
        if (next && next.indent === baseIndent && next.ordered === first.ordered && next.kind === first.kind) {
          loose = true;
          i = j;
          break;
        }
        if (nextIndent >= marker.contentIndent) {
          loose = true;
          item.push("");
          i++;
          continue;
        }
        i = j;
        break;
      }
      const next = parseListMarker(line);
      if (next && next.indent === baseIndent) break;
      const indent = expandTabs(line).match(/^ */)![0].length;
      if (indent >= marker.contentIndent) {
        item.push(expandTabs(line).slice(marker.contentIndent));
        i++;
        continue;
      }
      // Lazy continuation of the item's paragraph, unless a new block
      // (heading, fence, quote, rule, table) starts here.
      if (
        HEADING_RE.test(line) ||
        FENCE_RE.test(line) ||
        QUOTE_RE.test(line) ||
        HR_RE.test(line) ||
        tableAlignments(lines, i)
      ) {
        break;
      }
      item.push(line.trim());
      i++;
    }
    items.push(item);
  }

  ctx.suppressToc++;
  const rendered = items.map((itemLines) => {
    // Task list checkbox on the first line.
    let checkbox = "";
    const task = itemLines[0]?.match(/^\[([ xX])\][ \t]+(.*)$/);
    if (task) {
      checkbox = `<input type="checkbox" disabled${task[1].toLowerCase() === "x" ? " checked" : ""}> `;
      itemLines = [task[2], ...itemLines.slice(1)];
    }
    const inner = renderBlocks(itemLines, ctx, !loose);
    return `<li>${checkbox}${inner}</li>`;
  });
  ctx.suppressToc--;

  const tag = first.ordered ? "ol" : "ul";
  const startAttr = first.ordered && first.number !== 1 ? ` start="${first.number}"` : "";
  return [`<${tag}${startAttr}>\n${rendered.join("\n")}\n</${tag}>`, i];
}

/** Does this line start a block that interrupts a paragraph? */
function interruptsParagraph(lines: string[], i: number): boolean {
  const line = lines[i];
  if (HEADING_RE.test(line) || FENCE_RE.test(line) || QUOTE_RE.test(line) || HR_RE.test(line)) {
    return true;
  }
  const marker = parseListMarker(line);
  if (marker && marker.indent <= 3 && (!marker.ordered || marker.number === 1)) return true;
  return tableAlignments(lines, i) !== null;
}

function renderBlocks(lines: string[], ctx: Ctx, tight = false): string {
  const blocks: string[] = [];
  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    if (isBlank(line)) {
      i++;
      continue;
    }

    // Fenced code block.
    const fence = line.match(FENCE_RE);
    if (fence) {
      const marker = fence[1];
      const lang = fence[2].replace(/[^\w+-]/g, "");
      const code: string[] = [];
      i++;
      while (i < lines.length) {
        const close = lines[i].match(/^ {0,3}(`{3,}|~{3,})[ \t]*$/);
        if (close && close[1][0] === marker[0] && close[1].length >= marker.length) {
          i++;
          break;
        }
        code.push(lines[i]);
        i++;
      }
      const cls = lang ? ` class="language-${escapeAttr(lang)}"` : "";
      const body = code.length > 0 ? escapeHtml(code.join("\n")) + "\n" : "";
      blocks.push(`<pre><code${cls}>${body}</code></pre>`);
      continue;
    }

    // ATX heading, shifted down one level (cap h6).
    const heading = line.match(HEADING_RE);
    if (heading) {
      const level = heading[1].length;
      const rawText = (heading[2] ?? "").replace(/[ \t]+#+[ \t]*$/, "").trim();
      const text = plainText(rawText);
      const id = slugify(text, ctx);
      if ((level === 2 || level === 3) && ctx.suppressToc === 0) {
        ctx.toc.push({ level, text, id });
      }
      const shifted = Math.min(level + 1, 6);
      blocks.push(`<h${shifted} id="${escapeAttr(id)}">${renderInline(rawText, ctx)}</h${shifted}>`);
      i++;
      continue;
    }

    // Horizontal rule.
    if (HR_RE.test(line)) {
      blocks.push("<hr>");
      i++;
      continue;
    }

    // Blockquote: strip markers and render the inner blocks recursively.
    if (QUOTE_RE.test(line)) {
      const inner: string[] = [];
      while (i < lines.length && QUOTE_RE.test(lines[i])) {
        inner.push(lines[i].replace(QUOTE_RE, ""));
        i++;
      }
      ctx.suppressToc++;
      const html = renderBlocks(inner, ctx);
      ctx.suppressToc--;
      blocks.push(`<blockquote>\n${html}\n</blockquote>`);
      continue;
    }

    // Table.
    const aligns = tableAlignments(lines, i);
    if (aligns) {
      const [html, next] = renderTable(lines, i, aligns, ctx);
      blocks.push(html);
      i = next;
      continue;
    }

    // List.
    const marker = parseListMarker(line);
    if (marker && marker.indent <= 3) {
      const [html, next] = renderList(lines, i, ctx);
      blocks.push(html);
      i = next;
      continue;
    }

    // Paragraph: consume until a blank line or an interrupting block.
    const para: string[] = [line.trim()];
    i++;
    while (i < lines.length && !isBlank(lines[i]) && !interruptsParagraph(lines, i)) {
      para.push(lines[i].trim());
      i++;
    }
    const inner = renderInline(para.join("\n"), ctx);
    blocks.push(tight ? inner : `<p>${inner}</p>`);
  }
  return blocks.join("\n");
}

/** Render a Markdown body to HTML plus a TOC of original level 2-3
 * headings. Never throws on malformed input. */
export function renderMarkdown(markdownBody: string, options: RenderOptions): RenderResult {
  const slash = options.sourcePath.lastIndexOf("/");
  const ctx: Ctx = {
    repoName: options.repoName,
    sourceDir: slash >= 0 ? options.sourcePath.slice(0, slash) : "",
    knownPages: options.knownPages ?? new Map(),
    toc: [],
    slugCounts: new Map(),
    suppressToc: 0,
  };
  const lines = markdownBody.replace(/\r\n?/g, "\n").split("\n");
  // A trailing newline terminates the last line; it is not an extra
  // empty line (matters inside an unclosed fence).
  if (lines[lines.length - 1] === "") lines.pop();
  const html = renderBlocks(lines, ctx);
  return { html: html === "" ? "" : html + "\n", toc: ctx.toc };
}
