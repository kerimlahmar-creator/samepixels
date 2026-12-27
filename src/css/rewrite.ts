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
  /** Colors that come from the system, by their name in lower case, and what to say instead. */
  colors: Record<string, string>;
  /** The address of a stand-in for `local("Arial")`, if there is one. */
  local: Record<string, string>;
  /** What to put behind the address of a font to get a bold version of it, together with how bold it is now. */
  boldNote: string;
  /** A selector for the elements that the browser itself gives a "monospace" font. */
  code: string;
}

/** Converts a font that is part of the CSS, as a `data:` address, and returns its new address. With a note, it becomes bold. */
export type Embed = (address: string, note?: string) => string;

export interface CssRewriter {
  /** A whole stylesheet. */
  sheet(css: string): string;
  /** One rule, which stays one rule. */
  rule(css: string): string;
  /** Makes our layer the weakest one in a stylesheet that has layers of its own. */
  weakest(css: string): string;
  /** One declaration's value. Returns undefined if it can stay as it is. That can depend on the rules around it, such as "@media". */
  value(property: string, value: string, around?: () => string[]): string | undefined;
  /** What to declare next to a property, if anything. */
  companion(property: string, value: string): Record<string, string> | undefined;
  /** What to declare instead of an outline around letters. It has to know what else the rule says. */
  outline(get: (property: string) => string): Record<string, string> | undefined;
  /** Shadows that look like such an outline. */
  shadows(width: string, color: string): string;
  /** Where to put copies of a letter for an outline that is this wide, in the same unit. */
  around(width: number): [x: number, y: number][];
  /** What a rule says instead if its only font is "monospace". */
  plainCode(property: string, value: string, isImportant: boolean): string | undefined;
  /** The properties that may have to change, besides variables. */
  properties: ReadonlySet<string>;
  /** The `src` of a font, or that of its bold version, if you say how bold the font is now. */
  source(src: string, weight?: string): string;
  /** The weight for the bold version of a font, if it needs one. */
  boldWeight(weight: string): string | undefined;
  isBoldVersion(weight: string): boolean;
  /** What comes behind the address of a font for its bold version. */
  noteFor(weight: string): string;
  /** Where the bold versions of fonts come from: the weight of the version and the `fontKey` of the font, and the files that it offers. */
  bolds: Map<string, string[]>;
  /** Tells fonts apart by everything but their weight, however these are written. */
  fontKey(family: string, style: string, stretch: string, range: string): string;
  /** The names that came up of fonts that may be installed on some computers only. */
  families: Set<string>;
  /** The selectors that came up of rules whose only font is "monospace". */
  plain: Set<string>;
  /** Adds one of them, if a script can tell when it starts to match an element. For a rule inside of others, theirs come first. */
  notePlain(selectors: string[], isImportant: boolean): void;
}

export function cssRewriter(options: CssOptions, embed: Embed): CssRewriter {
  const families = new Set<string>();
  const plain = new Set<string>();
  const bolds = new Map<string, string[]>();

  const WIDE = /^(?:inherit|initial|unset|revert|revert-layer)$/i;
  const SIZE_WORD = /^(?:xx-small|x-small|small|medium|large|x-large|xx-large|xxx-large|smaller|larger|math)$/i;
  const CAPTION = /^(?:caption|icon|menu|message-box|small-caption|status-bar)$/i;
  const IMPORTANT = /\s*!\s*important\s*$/i;
  /** Rules whose declarations are not about elements. */
  const OTHER_RULES = /^@(?:-[a-z]+-)?(?:font-face|font-feature-values|font-palette-values|property|counter-style|color-profile|page|view-transition)\b/i;
  const FORCED_COLORS = /forced-colors\s*:\s*active/i;
  const HAS_COLORS = /color|^(?:background|border|outline|column-rule|text-decoration|text-emphasis|filter|fill|stroke)|shadow$/;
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

  const isKnown = (name: string) => {
    const lower = name.toLowerCase();
    return Object.hasOwn(options.keywords, lower) || Object.hasOwn(options.names, unescape(lower.replace(/^(["'])(.*)\1$/, "$2")));
  };

  /** A variable is changed only if it clearly holds a list of fonts, with one of the keywords or a font that we know. */
  function variable(name: string, value: string): string | undefined {
    const isForFonts = /font|family|typeface/i.test(name);
    if (!isForFonts && !/sans-serif|monospace|system-ui|\bserif\b|-apple-system/i.test(value)) return undefined;
    if (/[{};]/.test(value)) return undefined;
    const parts = split(value, ",").map(withoutComments);
    const isList = parts.every((part) => /^(?:"[^"]*"|'[^']*'|[^\s\d"'()#.,/][^"'()#,/]*|(?:var|env)\([^]*\))$/.test(part));
    if (isList) {
      const changed = list(value, false);
      return isForFonts || changed !== value ? changed : undefined;
    }
    // Everything that a "font" can say, or only a size with a comment behind it?
    const start = isForFonts ? startOfList(value) : undefined;
    const fonts = start === undefined ? [] : split(value.slice(start), ",").map(withoutComments);
    return fonts.some((font) => /^(?:["']|var\()/i.test(font) || isKnown(font)) ? shorthand(value) : undefined;
  }

  const COLORS = new RegExp(`"[^"]*"|'[^']*'|url\\([^)]*\\)|(?<![\\w-])(?:${Object.keys(options.colors).join("|")})(?![\\w-])`, "gi");
  const withColors = (value: string) => value.replace(COLORS, (found) => options.colors[found.toLowerCase()] ?? found);
  function change(property: string, value: string, around: () => string[] = () => []): string | undefined {
    if (property.startsWith("--")) return variable(property, value);
    if (HAS_COLORS.test(property)) {
      const changed = withColors(value);
      return changed === value || around().some((rule) => FORCED_COLORS.test(rule)) ? undefined : changed;
    }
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
      case "text-rendering":
        // Only on Linux, this can move text up by a pixel.
        return /^geometricprecision$/i.test(withoutComments(value)) ? "auto" : undefined;
      case "scrollbar-gutter":
        // Screenshots have no scrollbars, but only macOS leaves out the space for them as well.
        return /^stable\b/i.test(withoutComments(value)) ? "auto" : undefined;
    }
    return undefined;
  }

  function value(property: string, text: string, around?: () => string[]): string | undefined {
    const important = IMPORTANT.exec(text)?.[0] ?? "";
    const plain = text.slice(0, text.length - important.length);
    const changed = change(property.startsWith("--") ? property : property.toLowerCase(), plain, around);
    return changed === undefined || changed === plain ? undefined : changed + important;
  }

  /**
   * Plain code elements get their font in a way that wins against the page's rules, so they need to know what those rules say. It
   * goes into a variable next to every font. Without a font, such as with "inherit", the variable is empty.
   */
  function fontOnly(property: string, value: string): string {
    const result = (change(property, value) ?? value).replace(/var\(--samepixels-(?:plain|measuring),([^)]*)\)/, "$1");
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
   * Chromium makes text smaller if its only font is "monospace", so ours would make it larger. A variable lets that font be the only one
   * where the page's script has set it. There, the script also takes care that the text still gets our fonts. It can't if the rule is
   * important, so then it only does this to see how large the text should be.
   */
  function plainCode(property: string, text: string, isImportant: boolean): string | undefined {
    if (!/^font(?:-family)?$/i.test(property)) return undefined;
    const start = property.length > 4 ? 0 : startOfList(text);
    if (start === undefined || !/^monospace$/i.test(withoutComments(text.slice(start)))) return undefined;
    return `${text.slice(0, start)} var(--samepixels-${isImportant ? "measuring" : "plain"}, ${options.keywords["monospace"]}, monospace)`;
  }

  const ONLY_MONOSPACE = /--samepixels-(?:plain|measuring),/;

  /** Nothing that depends on the mouse, on an input or on how many elements there are. */
  const STEADY = /^(?:[^:[&|{\\]|\\[^]|\[(?:data-v-|_ng)[\w-]+\]|:(?:is|where|not)\(|:root\b)+$/;
  /** Our stylesheet covers these already. */
  const ENDS_WITH_CODE = new RegExp(`(?:^|[\\s>+~])(?:${options.code.replaceAll(", ", "|")})(?![\\w-])[^\\s>+~]*$`, "i");
  function notePlain(selectors: string[], isImportant: boolean): void {
    const inside = (outer: string, part: string) => (part.includes("&") ? part.replaceAll("&", `:is(${outer})`) : `:is(${outer}) ${part.trim()}`);
    const selector = selectors.reduce((outer, inner) => split(inner, ",").map((part) => inside(outer, part)).join());
    const rest = isImportant ? selector : split(selector, ",").filter((part) => !ENDS_WITH_CODE.test(part.trim())).join();
    if (STEADY.test(rest)) plain.add(rest);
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
        return { "--samepixels-native": /^(?:none|textfield|initial|unset|inherit)$/.test(plain) ? "initial" : " ", "--samepixels-appearance": "initial" };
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

  function around(width: number): [number, number][] {
    const ring = (count: number, radius: number) =>
      Array.from({ length: count }, (_, i) => (2 * Math.PI * i) / count).map((angle): [number, number] => [Math.cos(angle) * radius, Math.sin(angle) * radius]);
    // Half of an outline is outside of the letter. If it is wide, a single ring would leave gaps.
    return [...ring(16, width / 2), ...(width > 2 ? ring(8, width / 4) : [])];
  }

  function shadows(width: string, color: string): string {
    const pixels = Number({ thin: "1", medium: "3", thick: "5" }[width] ?? /^([\d.]+)px$/.exec(width)?.[1]);
    const length = (value: number) => (pixels ? `${+value.toFixed(3)}px` : `calc(${width} * ${+(value / UNKNOWN).toFixed(4)})`);
    return around(pixels || UNKNOWN).map(([x, y]) => `${length(x)} ${length(y)} ${color}`).join(", ");
  }
  const UNKNOWN = 100;

  const CLEAR = /^(?:transparent|#(?:...0|.{6}00)|\w+\((?:(?:[^,]*,){3}|[^/]*\/)\s*0?\.?0*%?\s*\))$/i;
  /**
   * Browsers can't draw an outline around a color glyph, but they can draw its shadow, and many of those on all sides look like an
   * outline. That doesn't work for letters that are nothing but an outline.
   */
  function outline(get: (property: string) => string): Record<string, string> | undefined {
    const parts = split(get("-webkit-text-stroke").trim().replace(/\s+/g, " "), " ").filter(Boolean);
    const isWidth = (part: string) => /^(?:[\d.]|(?:thin|medium|thick)$|(?:calc|min|max|clamp)\()/i.test(part);
    let at = parts.findIndex(isWidth);
    if (at < 0) at = parts.findIndex((part) => /^var\(/i.test(part));
    const width = get("-webkit-text-stroke-width").trim() || parts[at];
    const color = withColors(get("-webkit-text-stroke-color").trim() || parts.filter((_, i) => i !== at).join(" ") || "currentcolor");
    const fill = (get("-webkit-text-fill-color") || get("color")).trim();
    const isNone = !width || WIDE.test(width) || (/^[\d.]/.test(width) && !parseFloat(width));
    if (isNone || CLEAR.test(fill)) return undefined;
    const own = get("text-shadow").trim();
    return { "text-shadow": shadows(width, color) + (own && !WIDE.test(own) && own !== "none" ? `, ${own}` : ""), "-webkit-text-stroke-width": "0px" };
  }

  /** The declarations in a block, without those in blocks inside of it. */
  function declarationsIn(block: string): Map<string, string> {
    const found = new Map<string, string>();
    for (let at = 0; at < block.length; ) {
      const end = find(block, at, ";{", true);
      if (block[end] === "{") {
        at = find(block, end + 1, "}", true) + 1;
        continue;
      }
      const colon = find(block, at, ":");
      if (colon < end) found.set(withoutComments(block.slice(at, colon)).toLowerCase(), block.slice(colon + 1, end));
      at = end + 1;
    }
    return found;
  }

  const heaviest = (weight: string): number => {
    const last = withoutComments(weight).toLowerCase().split(/\s+/).pop()!;
    return last === "" || last === "normal" ? 400 : last === "bold" ? 700 : Number(last);
  };

  /** Without a weight, a variable font can be as bold as the page likes, and the add-on has to find out whether it is one. */
  const noteFor = (weight: string) => `${options.boldNote}=${withoutComments(weight) ? heaviest(weight) : "auto"}`;
  const withNote = (address: string, note: string) => {
    const [file, ...rest] = address.replace(/["\\\n]/g, encodeURIComponent).split("#");
    return [`${file}${file!.includes("?") ? "&" : "?"}${note}`, ...rest].join("#");
  };

  const addressIn = (part: string) => unescape(/^\s*url\(\s*(["']?)([^]*?)\1\s*\)/i.exec(part)?.[2] ?? "");
  const nameOf = (family: string) => unescape(withoutComments(family).replace(/^(["'])([^]*)\1$/, "$2")).toLowerCase();

  /** A short name for a long text. */
  const digest = (text: string) => ([...text].reduce((sum, char) => Math.imul(sum ^ char.charCodeAt(0), 16777619), 2166136261) >>> 0).toString(36);

  function fontKey(family: string, style: string, stretch: string, range: string): string {
    const ranges = split(range || "U+0-10FFFF", ",").map((part) => {
      const [, start = "", any = "", end = ""] = /^U\+([0-9a-f]*)(\?*)(?:-([0-9a-f]+))?$/i.exec(withoutComments(part)) ?? [];
      return [start + any.replaceAll("?", "0"), end || start + any.replaceAll("?", "f")].map((code) => parseInt(code, 16)).join("-");
    });
    const [slant, width] = [style, stretch].map((text) => withoutComments(text).toLowerCase() || "normal");
    return [nameOf(family), slant, width, digest(ranges.join())].join();
  }

  /**
   * Fonts from the computer that the CSS asks for by name, as `local("Arial")`, are on some computers only, so they go. For bold,
   * the address of each file gets a note, and the add-on answers it with a bold version.
   */
  function source(src: string, weight?: string): string {
    const note = weight === undefined ? undefined : noteFor(weight);
    const kept: string[] = [];
    const boldOnes: string[] = [];
    let standIn: string | undefined;
    for (const part of split(src, ",")) {
      const local = /^\s*local\(\s*(["']?)([^]*?)\1\s*\)/i.exec(part);
      if (local) {
        standIn ??= options.local[unescape(local[2]!).toLowerCase()];
        continue;
      }
      const address = addressIn(part);
      const replace = (address: string) => part.replace(/url\(\s*(["']?)[^]*?\1\s*\)/i, () => `url("${address}")`);
      if (/^data:/i.test(address)) {
        kept.push(replace(embed(address, note)));
      } else {
        kept.push(part);
        if (note && address) boldOnes.push(replace(withNote(address, note)));
      }
    }
    if (!kept.length && standIn) kept.push(`url("${note ? withNote(standIn, note) : standIn}")`);
    // If the bold version can't be loaded, the regular one is still better than another font.
    return [...boldOnes, ...kept].join(",").trim() || 'local("samepixels: no such font")';
  }

  /**
   * Browsers make a font bold themselves if there is no bold version of it, but not a font with color glyphs. So every font that
   * isn't bold gets a second rule, for a bold version. Its weight is just above 500: any font that is bold enough comes before it,
   * and it comes before all others. The bolder the original, the higher the weight, because browsers start with the boldest too.
   */
  function boldWeight(weight: string): string | undefined {
    const now = heaviest(weight);
    return now < 600 ? String(500.5 + Math.round(now / 10)) : undefined;
  }
  /** Nobody else uses half a point. */
  const isBoldVersion = (weight: string) => weight.endsWith(".5");

  /** The second rule for an `@font-face` rule. */
  function boldRule(prelude: string, declarations: [property: string, value: string][]): string {
    const get = (name: string) => declarations.filter(([property]) => property.toLowerCase() === name).pop()?.[1] ?? "";
    const weight = boldWeight(get("font-weight"));
    const src = get("src");
    if (!weight || !/url\(|local\(/i.test(src) || src.includes(options.boldNote)) return "";
    const files = split(src, ",").map(addressIn).filter((address) => address && !/^data:/i.test(address));
    if (files.length) bolds.set(`${weight} ${fontKey(get("font-family"), get("font-style"), get("font-stretch"), get("unicode-range"))}`, files.map((file) => withNote(file, noteFor(get("font-weight")))));
    const others = declarations.filter(([property]) => !/^(?:src|font-weight)$/i.test(property)).map(([property, value]) => `${property}:${value}`);
    return `${prelude.trim()}{${[...others, `font-weight:${weight}`, `src:${source(src, get("font-weight"))}`].join(";")}}`;
  }

  const STROKE = "-webkit-text-stroke";
  /** What to add at the end of a block of declarations. */
  function endingFor(css: string, start: number, stroke: number): string {
    const end = find(css, start, "}", true);
    if (stroke > end) return "";
    const declarations = declarationsIn(css.slice(start, end));
    const changed = outline((property) => (declarations.get(property) ?? "").replace(IMPORTANT, ""));
    if (!changed) return "";
    const important = [...declarations].some(([name, value]) => name.startsWith(STROKE) && IMPORTANT.test(value)) ? "!important" : "";
    return Object.entries(changed).map(([name, value]) => `;${name}:${value}${important}`).join("");
  }

  function sheet(css: string): string {
    let out = "";
    let copied = 0;
    let stroke = css.indexOf(STROKE);
    const put = (from: number, to: number, text: string) => {
      out += css.slice(copied, from) + text;
      copied = to;
    };

    // For every open block: does it hold declarations for elements, is it a font, or is it something else?
    const blocks: ("elements" | "font" | "other")[] = [];
    /** What to add at the end of those that hold declarations. */
    const endings: string[] = [];
    const selectors: string[] = [];
    let font: { prelude: string; declarations: [string, string][] } = { prelude: "", declarations: [] };
    let at = 0;
    while (at < css.length) {
      const char = css[at]!;
      if (/\s/.test(char) || char === ";" || css.startsWith("/*", at) || css.startsWith("<!--", at) || css.startsWith("-->", at)) {
        at = css.startsWith("<!--", at) ? at + 4 : css.startsWith("-->", at) ? at + 3 : next(css, at);
        continue;
      }
      if (char === "}") {
        const ending = endings.pop();
        selectors.pop();
        if (ending) put(at, at, ending);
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
        blocks.push(block === "other" ? "other" : /^@font-face\b/i.test(prelude) ? "font" : OTHER_RULES.test(prelude) ? "other" : "elements");
        selectors.push(withoutComments(prelude));
        font = { prelude, declarations: [] };
        at = end + 1;
        if (stroke >= 0 && stroke < at) stroke = css.indexOf(STROKE, at);
        endings.push(stroke >= 0 && blocks[blocks.length - 1] === "elements" ? endingFor(css, at, stroke) : "");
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
            const important = IMPORTANT.test(text) ? "!important" : "";
            const plain = plainCode(property, text.replace(IMPORTANT, ""), !!important);
            const changed = plain ? plain + important : value(property, text, () => selectors);
            if (changed !== undefined) put(colon + 1, end, changed);
            if (plain || ONLY_MONOSPACE.test(text)) notePlain(selectors.filter((selector) => !selector.startsWith("@")), !!important);
            const isDone = /^\s*;\s*--samepixels-/.test(css.slice(end, end + 40));
            const more = isDone ? [] : Object.entries(companion(property, text) ?? {}).map(([name, text]) => `;${name}:${text}${important}`);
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

  const sides = ["top", "right", "bottom", "left", "block-start", "block-end", "inline-start", "inline-end"].map((side) => `border-${side}-color`);
  const colored = ["color", "background-color", "background-image", ...sides, "outline-color", "box-shadow", "text-shadow", "text-decoration-color", "fill", "stroke"];
  colored.push("accent-color", "caret-color", "column-rule-color", "filter", "stop-color", "text-emphasis-color", "-webkit-text-fill-color");
  const properties = new Set(["font-family", "hyphens", "appearance", "all", "text-rendering", "scrollbar-gutter", "-webkit-text-stroke-width", ...colored]);
  return { sheet, rule, weakest, value, companion, outline, shadows, around, plainCode, properties, source, boldWeight, isBoldVersion, noteFor, bolds, fontKey, families, plain, notePlain };
}
