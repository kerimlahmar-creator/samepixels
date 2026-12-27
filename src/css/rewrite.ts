/**
 * Puts the open fonts that stand in for system fonts into a page's CSS, and marks the few other things that need it.
 *
 * This one function runs in two places: in Node for stylesheets that come over the network, and inside the page for everything
 * else. For the page it is sent as text, so it must not use anything from outside itself.
 *
 * It reads CSS the way a browser splits it into declarations, but changes only what it has to. The rest stays as it was
 * written, to the letter.
 */

export interface CssOptions {
  /** The fonts that stand in for a keyword, such as "sans-serif", as CSS. */
  keywords: Record<string, string>;
  /** The same for the names of fonts that come with a system, such as "arial". */
  names: Record<string, string>;
  /** The fonts for text that names no font, or only fonts that are missing. */
  standard: string;
  /** The fonts for old keywords like `font: caption`. */
  caption: string;
  /** The address of a stand-in for `local("Arial")`, if there is one. */
  local: Record<string, string>;
  /** What to put behind the address of a font to get a bold version of it. */
  boldNote: string;
  /** A selector for the elements that the browser itself gives a "monospace" font. */
  code: string;
}

/** Converts a font that is part of the CSS, as a `data:` address, and returns its new address. */
export type Embed = (address: string, bold: boolean) => string;

export interface CssRewriter {
  /** A whole stylesheet. */
  sheet(css: string): string;
  /** One rule, which stays one rule. */
  rule(css: string): string;
  /** Makes our layer the weakest one in a stylesheet that has layers of its own. */
  weakest(css: string): string;
  /** One declaration's value. Returns undefined if it can stay as it is. */
  value(property: string, value: string): string | undefined;
  /** What to declare next to a property, if anything. */
  companion(property: string, value: string): Record<string, string> | undefined;
  /** The `src` of an `@font-face` rule, or of the one that stands in for its bold version. */
  source(src: string, bold?: boolean): string;
  /** The weight for that second rule. Returns undefined if the browser doesn't have to make this font bold. */
  boldWeight(weight: string): string | undefined;
  /** The names that came up of fonts that may be installed on some computers only. */
  families: Set<string>;
}

export function cssRewriter(options: CssOptions, embed: Embed): CssRewriter {
  const families = new Set<string>();

  const WIDE = /^(?:inherit|initial|unset|revert|revert-layer)$/i;
  const SIZE_WORD = /^(?:xx-small|x-small|small|medium|large|x-large|xx-large|xxx-large|smaller|larger|math)$/i;
  const CAPTION = /^(?:caption|icon|menu|message-box|small-caption|status-bar)$/i;
  const IMPORTANT = /\s*!\s*important\s*$/i;
  /** Rules whose declarations are not about elements. */
  const OTHER_RULES = /^@(?:-[a-z]+-)?(?:font-face|font-feature-values|font-palette-values|property|counter-style|color-profile|page|view-transition)\b/i;
  const FOCUS_RING = /-webkit-focus-ring-color/i;
  const MARK = '"samepixels ';

  /** Goes past a string, a comment, an escaped character or an unquoted address, or else past one character. */
  function next(css: string, at: number): number {
    const char = css[at];
    if (char === "\\") return at + 2;
    if (char === "/" && css[at + 1] === "*") {
      const end = css.indexOf("*/", at + 2);
      return end < 0 ? css.length : end + 2;
    }
    if (char === '"' || char === "'") {
      let i = at + 1;
      while (i < css.length && css[i] !== char && css[i] !== "\n") i += css[i] === "\\" ? 2 : 1;
      return i + 1;
    }
    if ((char === "u" || char === "U") && /^url\(\s*[^"'\s]/i.test(css.slice(at, at + 40)) && !/[\w-]/.test(css[at - 1] ?? "")) {
      let i = at + 4;
      while (i < css.length && css[i] !== ")") i += css[i] === "\\" ? 2 : 1;
      return i + 1;
    }
    return at + 1;
  }

  /** Finds the next of some characters that is not inside brackets, a string or a comment. Returns the end if there is none. */
  function find(css: string, at: number, stops: string, skipBraces = false): number {
    let depth = 0;
    while (at < css.length) {
      const char = css[at]!;
      if (depth === 0 && stops.includes(char)) return at;
      if (char === "(" || char === "[" || (skipBraces && char === "{")) depth++;
      else if (char === ")" || char === "]" || (skipBraces && char === "}")) depth = Math.max(0, depth - 1);
      at = next(css, at);
    }
    return css.length;
  }

  function split(text: string, separator: string): string[] {
    const parts: string[] = [];
    for (let at = 0; at <= text.length; ) {
      const end = find(text, at, separator);
      parts.push(text.slice(at, end));
      at = end + 1;
    }
    return parts;
  }

  const withoutComments = (text: string) => text.replace(/\/\*[^]*?(?:\*\/|$)/g, " ").trim();
  const unescape = (text: string) =>
    text.replace(/\\(?:([0-9a-f]{1,6})\s?|(.))/gi, (_, code: string | undefined, char: string) => (code ? String.fromCodePoint(parseInt(code, 16) || 0xfffd) : char));

  /**
   * Changes a list of fonts. Our fonts go in front of the first keyword, because "sans-serif" always leads to a system font, but
   * after the first system font, because the page may have a font of its own with that name. A list with neither gets them at the end.
   */
  function list(text: string, closed: boolean): string {
    let done = text.includes(MARK);
    const parts = split(text, ",").map((part) => {
      const name = withoutComments(part);
      const lower = name.toLowerCase();
      if (done) return part;
      if (Object.hasOwn(options.keywords, lower)) {
        done = true;
        const lead = /^\s*/.exec(part)![0];
        return `${lead}${options.keywords[lower]},${lead || " "}${part.trim()}`;
      }
      if (/^(?:var|env|if|attr)\(/i.test(name)) return withFallback(part);
      if (/[()]/.test(name) || !name) return part;
      const family = unescape(/^["']/.test(name) ? name.slice(1, -1) : name.replace(/\s+/g, " "));
      families.add(family);
      const standIn = options.names[family.toLowerCase()];
      if (!standIn) return part;
      done = true;
      return `${part.trimEnd()}, ${standIn}`;
    });
    const result = parts.join(",");
    return done || !closed ? result : `${result.trimEnd()}, ${options.standard}`;
  }

  /** The part after the comma in `var(--font, sans-serif)` is a list too. */
  function withFallback(part: string): string {
    const open = part.indexOf("(");
    const comma = find(part, open + 1, ",)");
    if (part[comma] !== ",") return part;
    const end = part.lastIndexOf(")");
    return part.slice(0, comma + 1) + list(part.slice(comma + 1, end), false) + part.slice(end);
  }

  /** In `font: italic 12px/1.5 Arial, sans-serif` the list of fonts starts after the size and the line height. */
  function startOfList(value: string): number | undefined {
    const first = find(value, 0, ",");
    const tokens: { text: string; end: number }[] = [];
    for (let at = 0; at < first; ) {
      if (/\s/.test(value[at]!)) {
        at++;
        continue;
      }
      let end = Math.min(first, find(value, at, " \t\n\r\f/"));
      if (end === at) end = at + 1;
      const text = withoutComments(value.slice(at, end));
      if (text) tokens.push({ text, end });
      at = end;
    }
    const slash = tokens.findIndex(({ text }) => text === "/");
    const isSize = (text: string) => /^[+-]?(?:\d|\.\d)[\d.]*(?:e[+-]?\d+)?(?:%|[a-z]+)$/i.test(text) || SIZE_WORD.test(text) || /^(?:calc|clamp|min|max|round)\(/i.test(text);
    let size = slash >= 0 ? slash + 1 : tokens.findIndex(({ text }) => isSize(text));
    // Without a size in sight, a variable has to be it, as long as something follows that can be a font.
    if (size < 0) size = tokens.findIndex(({ text }, i) => /^var\(/i.test(text) && i < tokens.length - 1);
    const start = tokens[size]?.end;
    return start === undefined || !value.slice(start).trim() ? undefined : start;
  }

  function shorthand(value: string): string | undefined {
    if (CAPTION.test(withoutComments(value))) return `16px ${options.caption}`;
    const start = startOfList(value);
    return start === undefined ? undefined : value.slice(0, start) + list(value.slice(start), true);
  }

  /** A variable is changed only if it clearly holds a list of fonts, which is when one of the keywords is in it. */
  function variable(name: string, value: string): string | undefined {
    if (!/font|family|typeface/i.test(name) && !/sans-serif|monospace|system-ui|\bserif\b|-apple-system/i.test(value)) return undefined;
    if (/[{};]/.test(value)) return undefined;
    const parts = split(value, ",").map(withoutComments);
    const isKeyword = (part: string) => Object.hasOwn(options.keywords, part.toLowerCase());
    const isList = parts.every((part) => /^(?:"[^"]*"|'[^']*'|[^\s\d"'()#.,/][^"'()#,/]*|(?:var|env)\([^]*\))$/.test(part));
    if (isList && parts.some(isKeyword)) return list(value, false);
    if (/font|family|typeface/i.test(name)) {
      if (isList) list(value, false);
      else if (/\s/.test(value.trim())) return shorthand(value);
    }
    return undefined;
  }

  function change(property: string, value: string): string | undefined {
    if (property.startsWith("--")) return variable(property, value);
    if (FOCUS_RING.test(value)) return value.replace(new RegExp(FOCUS_RING, "gi"), "light-dark(#005fcc, #99c8ff)");
    switch (property) {
      case "font-family":
        if (/^initial$/i.test(withoutComments(value))) return options.standard;
        // One step back from the page's styles are ours, and only then the browser's own.
        if (/^revert$/i.test(withoutComments(value))) return "revert-layer";
        return WIDE.test(withoutComments(value)) ? undefined : list(value, true);
      case "font":
        return WIDE.test(withoutComments(value)) ? undefined : shorthand(value);
      case "hyphens":
      case "-webkit-hyphens":
        // Where words can be broken comes from the system.
        return /^auto$/i.test(withoutComments(value)) ? "manual" : undefined;
    }
    return undefined;
  }

  function value(property: string, text: string): string | undefined {
    const important = IMPORTANT.exec(text)?.[0] ?? "";
    const plain = text.slice(0, text.length - important.length);
    const changed = change(property.startsWith("--") ? property : property.toLowerCase(), plain);
    return changed === undefined || changed === plain ? undefined : changed + important;
  }

  /**
   * Plain code elements get their font in a way that wins against the page's rules, so they need to know what those rules say. It
   * goes into a variable next to every font. Without a font, such as with "inherit", the variable is empty.
   */
  function fontOnly(property: string, value: string): string {
    const result = change(property, value) ?? value;
    if (property === "font-family") {
      if (/^revert(?:-layer)?$/i.test(result.trim())) return "revert-layer";
      return WIDE.test(withoutComments(result)) ? "initial" : result.trim();
    }
    const start = startOfList(result);
    if (start !== undefined) return result.slice(start).trim();
    // All of `font: var(--code)` is somewhere else, and so is the list.
    const name = /^\s*var\(\s*(--[^\s,)]+)/.exec(result)?.[1];
    return name ? `var(${name}--samepixels)` : "initial";
  }

  /**
   * Chromium makes text smaller if its only font is "monospace". For code elements it still should, and as they get their font from
   * the variable, the rule can go on saying just that.
   */
  const PLAIN_CODE = `&:where(${options.code})`;
  function isMonospace(property: string, text: string): boolean {
    if (!/^font(?:-family)?$/i.test(property)) return false;
    const value = text.replace(IMPORTANT, "");
    const list = property.length > 4 ? value : value.slice(startOfList(value) ?? value.length);
    return /^\s*monospace\s*$/i.test(withoutComments(list));
  }

  function companion(property: string, text: string): Record<string, string> | undefined {
    const value = text.replace(IMPORTANT, "");
    const plain = withoutComments(value).toLowerCase();
    if (property.startsWith("--")) {
      if (!/\s/.test(plain) || variable(property, value) === undefined) return undefined;
      const start = startOfList(value);
      return start === undefined ? undefined : { [`${property}--samepixels`]: list(value.slice(start), true).trim() };
    }
    const name = property.toLowerCase();
    switch (name) {
      case "appearance":
      case "-webkit-appearance":
        // Tells our dropdown whether the page wants to draw its own.
        if (plain === "base-select") return { "--samepixels-native": "initial", "--samepixels-appearance": plain, "--samepixels-color": "initial" };
        return { "--samepixels-native": /^(?:none|textfield)$/.test(plain) ? "initial" : " ", "--samepixels-appearance": "initial" };
      case "font-family":
      case "font":
        return { "--samepixels-code": fontOnly(name, value) };
      case "all":
        if (plain === "initial") return { "--samepixels-native": "initial", "font-family": options.standard, "--samepixels-code": options.standard };
        if (plain === "revert") return { "--samepixels-native": "revert-layer", "font-family": "revert-layer", "--samepixels-code": "revert-layer" };
        return /^(?:inherit|unset)$/.test(plain) ? { "--samepixels-code": "initial", "--samepixels-native": "initial" } : undefined;
    }
    return undefined;
  }

  /**
   * Fonts from the computer that the CSS asks for by name, as `local("Arial")`, are on some computers only, so they go. For bold,
   * the address of each file gets a note, and the add-on answers it with a bold version.
   */
  function source(src: string, bold = false): string {
    const kept: string[] = [];
    const boldOnes: string[] = [];
    let standIn: string | undefined;
    for (const part of split(src, ",")) {
      const local = /^\s*local\(\s*(["']?)([^]*?)\1\s*\)/i.exec(part);
      if (local) {
        standIn ??= options.local[unescape(local[2]!).toLowerCase()];
        continue;
      }
      const address = unescape(/^\s*url\(\s*(["']?)([^]*?)\1\s*\)/i.exec(part)?.[2] ?? "");
      if (/^data:/i.test(address)) {
        kept.push(part.replace(/url\([^]*?\)/i, () => `url("${embed(address, bold)}")`));
      } else {
        kept.push(part);
        if (bold && address) boldOnes.push(`url("${withNote(address)}")`);
      }
    }
    if (!kept.length && standIn) kept.push(`url("${bold ? withNote(standIn) : standIn}")`);
    // If the bold version can't be loaded, the regular one is still better than another font.
    return [...boldOnes, ...kept].join(",").trim() || 'local("samepixels: no such font")';
  }

  const withNote = (address: string) =>
    address.replace(/["\\\n]/g, encodeURIComponent).replace(/#|$/, (end) => (address.split("#")[0]!.includes("?") ? "&" : "?") + options.boldNote + end);

  /**
   * Browsers make a font bold themselves if there is no bold version of it, but not a font with color glyphs. So every font that
   * isn't bold gets a second rule, for a bold version. Its weight is just above 500: any font that is bold enough comes before it,
   * and it comes before all others. The bolder the original, the higher the weight, because browsers start with the boldest too.
   */
  function boldWeight(weight: string): string | undefined {
    const last = withoutComments(weight).toLowerCase().split(/\s+/).pop()!;
    const heaviest = last === "" || last === "normal" ? 400 : last === "bold" ? 700 : Number(last);
    return heaviest < 600 ? String(500 + heaviest / 10) : undefined;
  }

  /** The second rule for an `@font-face` rule. */
  function boldRule(prelude: string, declarations: [property: string, value: string][]): string {
    const get = (name: string) => declarations.filter(([property]) => property.toLowerCase() === name).pop()?.[1] ?? "";
    const weight = boldWeight(get("font-weight"));
    const src = get("src");
    if (!weight || !/url\(|local\(/i.test(src) || src.includes(options.boldNote)) return "";
    const others = declarations.filter(([property]) => !/^(?:src|font-weight)$/i.test(property)).map(([property, value]) => `${property}:${value}`);
    return `${prelude.trim()}{${[...others, `font-weight:${weight}`, `src:${source(src, true)}`].join(";")}}`;
  }

  function sheet(css: string): string {
    let out = "";
    let copied = 0;
    const put = (from: number, to: number, text: string) => {
      out += css.slice(copied, from) + text;
      copied = to;
    };

    // For every open block: does it hold declarations for elements, is it a font, or is it something else?
    const blocks: ("elements" | "font" | "other")[] = [];
    let font: { prelude: string; declarations: [string, string][] } = { prelude: "", declarations: [] };
    let at = 0;
    while (at < css.length) {
      const char = css[at]!;
      if (/\s/.test(char) || char === ";" || css.startsWith("/*", at) || css.startsWith("<!--", at) || css.startsWith("-->", at)) {
        at = css.startsWith("<!--", at) ? at + 4 : css.startsWith("-->", at) ? at + 3 : next(css, at);
        continue;
      }
      if (char === "}") {
        at++;
        if (blocks.pop() === "font") {
          const next = /^\s*@font-face\s*\{[^}]*/i.exec(css.slice(at, at + 5000))?.[0] ?? "";
          if (!next.includes(options.boldNote)) put(at, at, boldRule(font.prelude, font.declarations));
        }
        continue;
      }

      const block = blocks[blocks.length - 1];
      const isVariable = block !== undefined && css.startsWith("--", at);
      const end = isVariable ? find(css, at, ";}", true) : find(css, at, ";{}");
      if (css[end] === "{") {
        const prelude = css.slice(at, end);
        blocks.push(block === "other" ? "other" : /^@font-face\b/i.test(prelude) ? "font" : OTHER_RULES.test(prelude) || prelude.startsWith(PLAIN_CODE) ? "other" : "elements");
        font = { prelude, declarations: [] };
        at = end + 1;
        continue;
      }
      if (block === "elements" || block === "font") {
        const colon = find(css, at, ":", true);
        if (colon < end) {
          const property = withoutComments(css.slice(at, colon));
          const text = css.slice(colon + 1, end);
          if (block === "font") {
            font.declarations.push([property, text]);
            if (property.toLowerCase() === "src" && /local\(|\bdata:/i.test(text)) put(colon + 1, end, source(text));
          } else {
            const changed = value(property, text);
            if (changed !== undefined) put(colon + 1, end, changed);
            const important = IMPORTANT.test(text) ? "!important" : "";
            const isDone = /^\s*;\s*--samepixels-/.test(css.slice(end, end + 40));
            const more = isDone ? [] : Object.entries(companion(property, text) ?? {}).map(([name, text]) => `;${name}:${text}${important}`);
            if (!isDone && isMonospace(property, text)) more.push(`;${PLAIN_CODE}{font-family:monospace${important}}`);
            if (more.length) put(end, end, more.join(""));
          }
        }
      }
      at = end;
    }
    return out + css.slice(copied);
  }

  /** The first layer that the browser hears of is the weakest. Without any others, ours is that anyway. */
  function weakest(css: string): string {
    if (!/@layer|\blayer\b/i.test(css)) return css;
    // `@charset` has to stay in front of everything else.
    const charset = /^@charset\s+"[^"]*";/i.exec(css)?.[0] ?? "";
    return `${charset}@layer samepixels;${css.slice(charset.length)}`;
  }

  function rule(css: string): string {
    const result = sheet(css);
    return /^\s*@font-face\b/i.test(css) && result.includes(options.boldNote) && !css.includes(options.boldNote) ? `@media all{${result}}` : result;
  }

  return { sheet, rule, weakest, value, companion, source, boldWeight, families };
}
