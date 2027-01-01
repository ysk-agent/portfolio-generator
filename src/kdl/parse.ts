// Minimal KDL 2.0 subset parser: nodes with positional args, props,
// children blocks, // and /* */ comments, /- slashdash, string/number/
// #true/#false/#null values, raw strings #"..."#, type annotations.
// Zero-dependency by design; enough for pages.kdl / portfolio.kdl.

export type KdlValue = string | number | boolean | null;

export interface KdlNode {
  name: string;
  args: KdlValue[];
  props: Record<string, KdlValue>;
  children: KdlNode[];
}

export class KdlParseError extends Error {}

const IDENT_STOP = new Set(' \t\r\n{}();/="\\#'.split(""));

export function parseKdl(text: string): KdlNode[] {
  let i = 0;
  const n = text.length;
  const err = (msg: string): never => {
    const line = text.slice(0, i).split("\n").length;
    throw new KdlParseError(`${msg} (line ${line})`);
  };

  function skipSpaceAndComments(newlines: boolean): void {
    for (;;) {
      const c = text[i];
      if (c === " " || c === "\t" || c === "\r" || (newlines && c === "\n")) { i++; continue; }
      if (c === "\\" && text[i + 1] === "\n") { i += 2; continue; }
      if (c === "/" && text[i + 1] === "/") {
        while (i < n && text[i] !== "\n") i++;
        continue;
      }
      if (c === "/" && text[i + 1] === "*") {
        let depth = 1; i += 2;
        while (i < n && depth > 0) {
          if (text[i] === "/" && text[i + 1] === "*") { depth++; i += 2; }
          else if (text[i] === "*" && text[i + 1] === "/") { depth--; i += 2; }
          else i++;
        }
        if (depth > 0) err("unterminated block comment");
        continue;
      }
      return;
    }
  }

  function parseString(): string {
    // Raw string: #"..."# (one or more #)
    let hashes = 0;
    while (text[i + hashes] === "#") hashes++;
    if (hashes > 0 && text[i + hashes] === '"') {
      const start = i + hashes + 1;
      const close = '"' + "#".repeat(hashes);
      const end = text.indexOf(close, start);
      if (end < 0) err("unterminated raw string");
      const s = text.slice(start, end);
      i = end + close.length;
      return s;
    }
    if (text[i] !== '"') err("expected string");
    i++;
    let out = "";
    while (i < n) {
      const c = text[i++];
      if (c === '"') return out;
      if (c === "\n") err("newline in string");
      if (c === "\\") {
        const e = text[i++];
        const map: Record<string, string> = {
          n: "\n", r: "\r", t: "\t", "\\": "\\", '"': '"', "/": "/",
          b: "\b", f: "\f", s: " ",
        };
        if (e === "u") {
          if (text[i] !== "{") err("bad unicode escape");
          const close = text.indexOf("}", i);
          if (close < 0) err("bad unicode escape");
          out += String.fromCodePoint(parseInt(text.slice(i + 1, close), 16));
          i = close + 1;
        } else if (e in map) out += map[e];
        else err(`bad escape \\${e}`);
      } else out += c;
    }
    return err("unterminated string");
  }

  function parseIdent(): string {
    const start = i;
    while (i < n && !IDENT_STOP.has(text[i])) i++;
    if (i === start) err("expected identifier");
    return text.slice(start, i);
  }

  function parseValue(): KdlValue {
    if (text[i] === "(") { // type annotation, ignored
      const close = text.indexOf(")", i);
      if (close < 0) err("unterminated type annotation");
      i = close + 1;
    }
    const c = text[i];
    if (c === '"' || (c === "#" && text[i + 1] === '"') ||
        (c === "#" && /^#+"$/.test(text.slice(i, i + 4).replace(/[^#"].*$/, "")) && text.includes('"', i))) {
      // plain or raw string (raw handled inside parseString)
      if (c === '"' || /^#+"/.test(text.slice(i))) return parseString();
    }
    if (c === "#") {
      for (const [kw, val] of [["#true", true], ["#false", false], ["#null", null]] as const) {
        if (text.startsWith(kw, i)) { i += kw.length; return val; }
      }
      err("bad # keyword");
    }
    // number or bare identifier treated as string (KDL 1 style tolerance)
    const start = i;
    while (i < n && !IDENT_STOP.has(text[i]) && text[i] !== "}") i++;
    const raw = text.slice(start, i);
    if (!raw) err("expected value");
    const num = Number(raw.replace(/_/g, ""));
    if (/^[+-]?(\d|\.\d)/.test(raw) && !Number.isNaN(num)) return num;
    return raw;
  }

  function parseNode(): KdlNode | null {
    // Returns null for slashdashed nodes.
    let disabled = false;
    if (text[i] === "/" && text[i + 1] === "-") { disabled = true; i += 2; skipSpaceAndComments(false); }
    if (text[i] === "(") {
      const close = text.indexOf(")", i);
      if (close < 0) err("unterminated type annotation");
      i = close + 1;
    }
    const name = text[i] === '"' ? parseString() : parseIdent();
    const node: KdlNode = { name, args: [], props: {}, children: [] };
    for (;;) {
      const before = i;
      skipSpaceAndComments(false);
      const hadSpace = i > before;
      const c = text[i];
      if (c === undefined || c === "\n" || c === ";" || c === "}") break;
      if (!hadSpace) err(`expected space before value in node "${name}"`);
      let itemDisabled = false;
      if (c === "/" && text[i + 1] === "-") { itemDisabled = true; i += 2; skipSpaceAndComments(false); }
      if (text[i] === "{") {
        i++;
        const kids = parseNodes(true);
        if (text[i] !== "}") err(`unterminated children block in node "${name}"`);
        i++;
        if (!itemDisabled) node.children = kids;
        break;
      }
      // prop? ident/string followed by =
      const save = i;
      let key: string | null = null;
      if (text[i] === '"') { const s = parseString(); if (text[i] === "=") key = s; else i = save; }
      else if (/[A-Za-z_]/.test(text[i] ?? "")) {
        const id = parseIdent();
        if (text[i] === "=") key = id; else i = save;
      }
      if (key !== null) {
        i++; // =
        const val = parseValue();
        if (!itemDisabled) {
          if (key in node.props) err(`duplicate prop "${key}" in node "${name}"`);
          node.props[key] = val;
        }
      } else {
        const val = parseValue();
        if (!itemDisabled) node.args.push(val);
      }
    }
    return disabled ? null : node;
  }

  function parseNodes(inBlock: boolean): KdlNode[] {
    const nodes: KdlNode[] = [];
    for (;;) {
      skipSpaceAndComments(true);
      while (text[i] === ";") { i++; skipSpaceAndComments(true); }
      if (i >= n) {
        if (inBlock) err("unexpected end of input inside children block");
        return nodes;
      }
      if (text[i] === "}") {
        if (!inBlock) err("unexpected }");
        return nodes;
      }
      const node = parseNode();
      if (node) nodes.push(node);
      skipSpaceAndComments(false);
      if (text[i] === ";") i++;
      else if (i < n && text[i] !== "\n" && text[i] !== "}") {
        err("expected node terminator");
      }
    }
  }

  return parseNodes(false);
}
