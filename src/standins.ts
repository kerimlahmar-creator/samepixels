/** The open fonts that stand in for the fonts that come with macOS, Windows and Linux. */
import { existsSync, readFileSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { tagAt, u16, u32 } from "./font/bytes";
import { type Bold, convertFont } from "./font/convert";
import { type Font, readFont, writeFont } from "./font/file";
import { type CssOptions, cssRewriter } from "./css/rewrite";
import type { PageFont, PageOptions } from "./page/runtime";

/** The add-on answers requests for this path itself. */
export const PATH = "/__samepixels__/";
export const BOLD_NOW = "bold-now";
/** What the address of a font ends with if the page needs a bold version of it, followed by how bold it is now, such as "=400". */
export const BOLD_NOTE = "samepixels-bold";
export const NOTE = new RegExp(`[?&]${BOLD_NOTE}=(\\w+)(?=#|$)`);
/** The weight in such a note, for "convertFont". */
export const boldFrom = (address: string): Bold | undefined => {
  const weight = NOTE.exec(address)?.[1];
  return weight === undefined || weight === "auto" ? weight : Number(weight);
};
/** The name of a function that pages can call to get fonts, for the few that may not load any. */
export const BRIDGE = "__samepixels__";

/** Colors that Chromium takes from the system, the way they are on macOS in light and in dark mode. */
const COLORS = {
  "-webkit-focus-ring-color": "light-dark(#005fcc, #99c8ff)",
  activetext: "#f00",
  graytext: "#808080",
  highlight: "light-dark(rgb(128 188 254 / .6), rgb(63 99 139 / .8))",
  highlighttext: "light-dark(#000, #fff)",
  linktext: "light-dark(#00e, #9e9eff)",
  selecteditem: "light-dark(#b3d7ff, #99c8ff)",
  selecteditemtext: "light-dark(#000, #3b3b3b)",
  visitedtext: "light-dark(#551a8b, #d0adf0)",
};

interface StandIn {
  package: string;
  /** The package's stylesheets, which say which characters each font file has. */
  sheets: string[];
  /** What to fall back on for characters that it doesn't have. The extra ones are the user's own. */
  then: (Name | "extra")[];
}
type Name = "sans" | "ui" | "serif" | "georgia" | "mono" | "math" | "symbols" | "emoji";

const FOUR = ["400.css", "400-italic.css", "700.css", "700-italic.css"];
const STAND_INS: Record<Name, StandIn> = {
  sans: { package: "@fontsource/arimo", sheets: FOUR, then: ["extra", "symbols", "ui", "emoji"] },
  ui: { package: "@fontsource-variable/inter", sheets: ["wght.css", "wght-italic.css"], then: ["sans", "extra", "symbols", "emoji"] },
  serif: { package: "@fontsource/tinos", sheets: FOUR, then: ["extra", "symbols", "ui", "emoji"] },
  georgia: { package: "@fontsource/gelasio", sheets: FOUR, then: ["serif", "extra", "symbols", "ui", "emoji"] },
  mono: { package: "@fontsource/cousine", sheets: FOUR, then: ["extra", "symbols", "ui", "emoji"] },
  math: { package: "@fontsource/stix-two-math", sheets: ["400.css"], then: ["serif", "extra", "symbols", "ui", "emoji"] },
  symbols: { package: "@fontsource/dejavu-sans", sheets: ["400.css", "700.css"], then: ["emoji"] },
  emoji: { package: "@fontsource/noto-color-emoji", sheets: ["400.css"], then: [] },
};

/** What a page may ask for without naming a font. */
const KEYWORDS: Record<Name, string> = {
  sans: "sans-serif, cursive, fantasy, -webkit-body",
  ui: "system-ui, -apple-system, blinkmacsystemfont, ui-sans-serif, ui-rounded",
  serif: "serif, ui-serif, fangsong",
  georgia: "",
  mono: "monospace, ui-monospace",
  math: "math",
  symbols: "",
  emoji: "emoji",
};

/** Fonts that come with some systems. A page's own font with the same name still wins. */
const NAMES: Record<Name, string> = {
  sans: `arial, arial black, arial narrow, arial nova, arial unicode ms, arimo, bitstream vera sans, calibri, candara, century gothic,
    comic sans ms, corbel, dejavu sans, droid sans, franklin gothic medium, geneva, gill sans, helvetica, helvetica neue, impact,
    liberation sans, lucida grande, lucida sans, lucida sans unicode, microsoft sans serif, ms sans serif, nimbus sans, optima, tahoma,
    trebuchet ms, verdana`,
  ui: "cantarell, segoe ui, segoe ui variable, segoe ui variable text, sf pro, sf pro display, sf pro text, san francisco, ubuntu",
  serif: `baskerville, book antiqua, bookman old style, cambria, constantia, didot, garamond, hoefler text, liberation serif,
    nimbus roman, palatino, palatino linotype, times, times new roman, tinos`,
  georgia: "charter, gelasio, georgia, georgia pro, iowan old style",
  mono: `andale mono, bitstream vera sans mono, cascadia code, cascadia mono, consolas, courier, courier new, cousine, dejavu sans mono,
    droid sans mono, liberation mono, lucida console, menlo, monaco, nimbus mono ps, sf mono, sfmono-regular, ubuntu mono`,
  math: "cambria math, latin modern math, stix math, stix two math",
  symbols: "apple symbols, segoe ui symbol, symbola, webdings, wingdings, zapf dingbats",
  emoji: "android emoji, apple color emoji, emojisymbols, noto color emoji, segoe ui emoji, twemoji mozilla",
};

/** The names that Chromium itself falls back on. They get real fonts, for text that nothing else reaches. */
const BUILT_IN: Record<string, Name> = { Arial: "sans", Times: "serif", "Times New Roman": "serif" };

/** What the browser says if a page asks for the font of text without one. */
const ALIASES: Partial<Record<Name, string>> = { sans: "Arial", serif: '"Times New Roman"', mono: "monospace" };

const CODE = "code, kbd, listing, plaintext, pre, samp, tt, xmp";

interface Face {
  file: string;
  weight: string;
  style: string;
  range: string;
  isLatin: boolean;
}

/** Where each font file is that a page may ask for. */
const paths = new Map<string, string>();
function nameOf(path: string): string {
  let name = basename(path);
  while ((paths.get(name) ?? path) !== path) name = `other-${name}`;
  paths.set(name, path);
  return name;
}

/** Reads the `@font-face` rules of a stylesheet. */
function facesOf(sheet: string): Face[] {
  const css = readFileSync(sheet, "utf8");
  return [...css.matchAll(/@font-face\s*\{([^}]*)\}/g)].flatMap(([, rule]): Face[] => {
    const get = (property: string) => new RegExp(`${property}:\\s*([^;]+);?`).exec(rule!)?.[1]!.trim() ?? "";
    const address = /url\(\s*["']?([^"')]+)/.exec(get("src"))?.[1];
    if (!address) return [];
    const file = nameOf(join(dirname(sheet), address));
    return [{ file, weight: get("font-weight") || "400", style: get("font-style") || "normal", range: get("unicode-range") || "U+0-10ffff", isLatin: /-latin-(?!ext)/.test(file) }];
  });
}

/** One of the fonts that the user wants to fall back on: a font file, or a stylesheet with several. */
function facesOfExtra(name: string, folders: readonly string[]): Face[] {
  const file = folders.map((folder) => resolve(folder, name)).find((path) => existsSync(path)) ?? packaged(name, folders);
  if (file.endsWith(".css")) return facesOf(file);
  const { tables } = readFont(readFileSync(file));
  const os2 = tables["OS/2"];
  if (!os2) throw new Error(`samepixels can't use ${name}: it has no "OS/2" table`);
  let weight = String(os2.readUInt16BE(4));
  const axes = tables["fvar"];
  for (let i = 0; axes && i < axes.readUInt16BE(8); i++) {
    const at = axes.readUInt16BE(4) + axes.readUInt16BE(10) * i;
    if (tagAt(axes, at) === "wght") weight = `${axes.readInt16BE(at + 4)} ${axes.readInt16BE(at + 12)}`;
  }
  return [{ file: nameOf(file), weight, style: os2.readUInt16BE(62) & 1 ? "italic" : "normal", range: "U+0-10ffff", isLatin: false }];
}

function packaged(name: string, folders: readonly string[]): string {
  try {
    return require.resolve(name, { paths: [...folders] });
  } catch {
    throw new Error(`samepixels can't find the font "${name}". It is neither a file in ${folders.join(" or ")}, nor part of an installed package.`);
  }
}

const converted = new Map<string, Buffer>();

/** One of the stand-ins' font files, converted, or the font that hides others. */
export function standInFile(file: string, bold?: Bold): Buffer | undefined {
  const path = paths.get(file);
  if (!path && file !== "blank") return undefined;
  const key = `${path} ${bold}`;
  let font = converted.get(key);
  if (!font) {
    font = path ? readFileSync(path) : blankFont();
    // The emoji font is large, and made of color glyphs already.
    if (path && !path.includes(STAND_INS.emoji.package)) font = convertFont(font, bold) ?? font;
    converted.set(key, font);
  }
  return font;
}

type Range = [first: number, last: number];

export const readRanges = (text: string): Range[] =>
  text.split(",").map((part) => {
    const [first = 0, last = first] = part.trim().slice(2).split("-").map((code) => parseInt(code, 16));
    return [first, last];
  });
const writeRanges = (ranges: Range[]) => ranges.map(([first, last]) => `U+${first.toString(16)}${last > first ? `-${last.toString(16)}` : ""}`).join(", ");

function without(ranges: Range[], others: Range[]): Range[] {
  return others.reduce(
    (left, [from, to]) =>
      left.flatMap(([first, last]): Range[] => {
        if (last < from || first > to) return [[first, last]];
        return [...(first < from ? [[first, from - 1] as Range] : []), ...(last > to ? [[to + 1, last] as Range] : [])];
      }),
    ranges,
  );
}

let emoji: Range[] | undefined;
/** The characters that are emoji first of all, such as "\u26a1". */
function emojiRanges(): Range[] {
  if (emoji) return emoji;
  emoji = [];
  for (let code = 0x2300; code < 0x1fb00; code++) {
    if (!/\p{Emoji_Presentation}/u.test(String.fromCodePoint(code))) continue;
    const previous = emoji[emoji.length - 1];
    if (previous?.[1] === code - 1) previous[1] = code;
    else emoji.push([code, code]);
  }
  return emoji;
}

/** The same for an address that a page asks for, or undefined if it isn't one of ours. */
export function standInAt(address: string): Buffer | undefined {
  return standInFile(address.replace(NOTE, ""), boldFrom(address));
}

/** A font without a single letter. */
function blankFont(): Buffer {
  const tables: Font["tables"] = {
    "OS/2": Buffer.concat([u16(4, 500, 400, 5), Buffer.alloc(88)]),
    cmap: Buffer.concat([u16(0, 1, 3, 10), u32(12), u16(12, 0), u32(28, 0, 1, 0x10fffe, 0x10fffe, 0)]),
    glyf: Buffer.alloc(1),
    head: Buffer.concat([u16(1, 0, 1, 0), u32(0, 0x5f0f3cf5), u16(0, 1000), Buffer.alloc(16), u16(0, 0, 0, 0, 0, 8, 2, 0, 0)]),
    hhea: Buffer.concat([u16(1, 0, 800, 0x10000 - 200, 0, 500), Buffer.alloc(22), u16(1)]),
    hmtx: u16(500, 0),
    loca: u16(0, 0),
    maxp: Buffer.concat([u16(1, 0, 1), Buffer.alloc(26)]),
    name: u16(0, 0, 6),
    post: Buffer.concat([u32(0x30000), Buffer.alloc(28)]),
  };
  return writeFont({ flavor: 0x10000, tables });
}

const prepared = new Map<string, PageOptions>();

/**
 * Everything that a page needs to know about the stand-ins. The user can add fonts for characters that none of them has, whose paths
 * start in one of the folders.
 */
export function pageOptions(extra: readonly string[] = [], folders: readonly string[] = [process.cwd()]): PageOptions {
  const key = JSON.stringify([extra, folders]);
  const known = prepared.get(key);
  if (known) return known;

  const data: string[] = [];
  const fonts: PageFont[] = [];
  const local: Record<string, string> = {};
  const embed = (file: string) => data.push(standInFile(file)!.toString("base64")) - 1;
  const family = (name: string) => `samepixels ${name}`;
  const stack: Stack = (name) =>
    [name, ...STAND_INS[name].then]
      .filter((each) => each !== "extra" || extra.length)
      .map((each) => `"${family(each)}"`)
      .join(", ");
  const forEach = (lists: Record<Name, string>): Record<string, string> => {
    const names = (Object.entries(lists) as [Name, string][]).flatMap(([name, list]) => list.split(",").map((each) => [each.trim(), stack(name)]));
    return Object.fromEntries(names.filter(([each]) => each));
  };

  for (const name of Object.keys(STAND_INS) as Name[]) {
    const { package: folder, sheets } = STAND_INS[name];
    const faces = sheets.flatMap((sheet) => facesOf(join(dirname(require.resolve(`${folder}/package.json`)), sheet)));
    const names = [family(name), ...Object.keys(BUILT_IN).filter((each) => BUILT_IN[each] === name)];
    // Converted fonts have a narrow space as well, which is an ordinary one.
    const latin = [...readRanges(faces.find(({ isLatin }) => isLatin)?.range ?? "U+0"), ...readRanges("U+202F")];
    for (const { file, weight, style, range, isLatin } of faces) {
      // The Latin letters are there from the start. The rest loads when a page needs it, which it must not because of a space.
      const source = isLatin && name !== "symbols" ? embed(file) : file;
      let ranges = isLatin ? latin : without(readRanges(range), latin);
      if (name !== "emoji") ranges = without(ranges, emojiRanges());
      for (const each of names) fonts.push({ family: each, source, weight, style, range: writeRanges(ranges) });
    }
    const regular = faces.find(({ isLatin, weight, style }) => isLatin && style === "normal" && /^400|^100 /.test(weight));
    if (regular) for (const each of NAMES[name].split(",")) local[each.trim()] = regular.file;
  }

  const css: CssOptions = {
    keywords: forEach(KEYWORDS),
    names: forEach(NAMES),
    standard: stack("serif"),
    caption: stack("sans"),
    colors: COLORS,
    local,
    boldNote: BOLD_NOTE,
    code: CODE,
  };
  const { boldWeight, noteFor } = cssRewriter(css, String);
  for (const { file, weight, style, range } of extra.flatMap((name) => facesOfExtra(name, folders))) {
    const face = { family: family("extra"), style, range };
    fonts.push({ ...face, source: file, weight });
    const bold = boldWeight(weight);
    if (bold) fonts.push({ ...face, source: `${file}?${noteFor(weight)}`, weight: bold });
  }

  const options = { css, data, fonts, blank: embed("blank"), base: baseSheet(stack), path: PATH, boldNow: BOLD_NOW, bridge: BRIDGE, aliases: ALIASES };
  prepared.set(key, options);
  return options;
}

/** The fonts for a piece of text, as CSS: the one that it asks for, and what to fall back on. */
type Stack = (name: Name) => string;

/** What a drawing can be painted with, as attributes. */
const PAINTS = ["color", "fill", "stroke", "stop-color"];

/** The styles that every browser gives to pages without any, for what differs between systems. The page's own styles always win. */
function baseSheet(stack: Stack): string {
  const stripe = (angle: number) =>
    `linear-gradient(${angle}deg, transparent calc(50% - 1.35px), currentColor calc(50% - .65px) calc(50% + .65px), transparent calc(50% + 1.35px))`;
  return `
@property --samepixels-code { syntax: "*"; inherits: false }
@property --samepixels-plain { syntax: "*"; inherits: false }
@property --samepixels-measuring { syntax: "*"; inherits: false }
@property --samepixels-native { syntax: "*"; inherits: false }
@property --samepixels-appearance { syntax: "*"; inherits: false }
@property --samepixels-stroke { syntax: "*"; inherits: false }
@layer samepixels {
  :root { font-family: ${stack("serif")} }
  button, input, select, ::file-selector-button { font-family: ${stack("sans")} }
  textarea, input:is([type="date" i], [type="datetime-local" i], [type="month" i], [type="time" i], [type="week" i]) { font-family: ${stack("mono")} }
  ${CODE} { --samepixels-code: ${stack("mono")}, monospace; --samepixels-plain: monospace }
  [text-rendering="geometricPrecision" i] { text-rendering: auto }
  [style*="scrollbar-gutter" i] { scrollbar-gutter: auto !important }
  ${Object.entries(COLORS).flatMap(([name, value]) => PAINTS.map((paint) => `:is(svg, svg *)[${paint}="${name}" i] { ${paint}: ${value} }`)).join("\n  ")}
  math { font-family: ${stack("math")}, math }
  [style*="text-stroke" i] { -webkit-text-stroke-width: var(--samepixels-stroke, revert-layer) !important }
  :is(audio, video)::-webkit-media-controls-current-time-display { font-family: ${stack("sans")} }
  :is(audio, video)::-webkit-media-controls-time-remaining-display { font-family: ${stack("sans")} }

  :focus-visible { outline-color: light-dark(#005fcc, #99c8ff) }
  ::selection { background-color: light-dark(#b3d7ff, #3f638b) }
  option:disabled, optgroup:disabled { color: #808080 }

  /* A dropdown that looks like Chromium's own. Setting "appearance" turns it off. */
  select:where(:not([multiple], [size]:not([size="0"], [size="1"]))) {
    --samepixels-native: ;
    --samepixels-color: Field;
    --samepixels-radius: var(--samepixels-native) 2px;
    --samepixels-block: var(--samepixels-native) 1px;
    --samepixels-start: var(--samepixels-native) 4px;
    --samepixels-end: var(--samepixels-native) 16px;
    --samepixels-arrow-image: var(--samepixels-native) ${stripe(45)}, ${stripe(-45)};
    --samepixels-arrow-position: var(--samepixels-native) right 7px top calc(50% - .5px), right 3px top calc(50% - .5px);
    --samepixels-arrow-size: var(--samepixels-native) 5px 5px, 5px 5px;
    --samepixels-arrow-repeat: var(--samepixels-native) no-repeat, no-repeat;
    --samepixels-arrow-origin: var(--samepixels-native) border-box, border-box;
    --samepixels-line: var(--samepixels-native) normal;
    appearance: var(--samepixels-appearance, none) !important;
    background-color: var(--samepixels-color, revert-layer);
    border-radius: var(--samepixels-radius, revert-layer);
  }
  select:where(:dir(rtl)) { --samepixels-arrow-position: var(--samepixels-native) left 3px top calc(50% - .5px), left 7px top calc(50% - .5px) }
}`;
}
