/** The open fonts that stand in for the fonts that come with macOS, Windows and Linux. */
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { u16, u32 } from "./font/bytes";
import { readCharacterMap, writeCharacterMap } from "./font/cmap";
import { paintEveryGlyph } from "./font/convert";
import { type Font, readFont, writeFont } from "./font/file";
import { addFirstRule, replaceGlyph } from "./font/gsub";
import type { CssOptions } from "./css/rewrite";
import type { PageFont, PageOptions } from "./page/runtime";

/** The add-on answers requests for this path itself. */
export const PATH = "/__samepixels__/";

interface StandIn {
  package: string;
  /** The package's stylesheets, which say which characters each font file has. */
  sheets: string[];
  /** What to fall back on for characters that it doesn't have. */
  then: Name[];
}
type Name = "sans" | "ui" | "serif" | "georgia" | "mono" | "symbols" | "emoji";

const FOUR = ["400.css", "400-italic.css", "700.css", "700-italic.css"];
const STAND_INS: Record<Name, StandIn> = {
  sans: { package: "@fontsource/arimo", sheets: FOUR, then: ["symbols", "emoji"] },
  ui: { package: "@fontsource-variable/inter", sheets: ["wght.css", "wght-italic.css"], then: ["sans", "symbols", "emoji"] },
  serif: { package: "@fontsource/tinos", sheets: FOUR, then: ["symbols", "emoji"] },
  georgia: { package: "@fontsource/gelasio", sheets: FOUR, then: ["serif", "symbols", "emoji"] },
  mono: { package: "@fontsource/cousine", sheets: FOUR, then: ["symbols", "emoji"] },
  symbols: { package: "@fontsource/dejavu-sans", sheets: ["400.css", "700.css"], then: ["emoji"] },
  emoji: { package: "@fontsource/noto-color-emoji", sheets: ["400.css"], then: [] },
};

/** What a page may ask for without naming a font. */
const KEYWORDS: Record<Name, string> = {
  sans: "sans-serif, cursive, fantasy, -webkit-body",
  ui: "system-ui, -apple-system, blinkmacsystemfont, ui-sans-serif, ui-rounded",
  serif: "serif, ui-serif, math, fangsong",
  georgia: "",
  mono: "monospace, ui-monospace",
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
  symbols: "apple symbols, segoe ui symbol, symbola, webdings, wingdings, zapf dingbats",
  emoji: "android emoji, apple color emoji, emojisymbols, noto color emoji, segoe ui emoji, twemoji mozilla",
};

/** The names that Chromium itself falls back on. They get real fonts, for text that nothing else reaches. */
const BUILT_IN: Record<string, Name> = { Arial: "sans", Times: "serif", "Times New Roman": "serif" };

const family = (name: Name) => `samepixels ${name}`;
const stack = (name: Name) => [name, ...STAND_INS[name].then].map((each) => `"${family(each)}"`).join(", ");

function forEach(lists: Record<Name, string>): Record<string, string> {
  const names = Object.entries(lists) as [Name, string][];
  return Object.fromEntries(names.flatMap(([name, list]) => list.split(",").flatMap((each) => (each.trim() ? [[each.trim(), stack(name)]] : []))));
}

interface Face {
  file: string;
  weight: string;
  style: string;
  range: string;
  isLatin: boolean;
}

/** Reads the `@font-face` rules of one of the font packages. */
function facesOf({ package: name, sheets }: StandIn): Face[] {
  const folder = dirname(require.resolve(`${name}/package.json`));
  return sheets.flatMap((sheet) => {
    const css = readFileSync(join(folder, sheet), "utf8");
    return [...css.matchAll(/@font-face\s*\{([^}]*)\}/g)].map(([, rule]): Face => {
      const get = (property: string) => new RegExp(`${property}:\\s*([^;]+);?`).exec(rule!)?.[1]!.trim() ?? "";
      const file = /files\/([^)"']+\.woff2)/.exec(rule!)![1]!;
      return { file, weight: get("font-weight"), style: get("font-style"), range: get("unicode-range"), isLatin: /-latin-(?!ext)/.test(file) };
    });
  });
}

const packageOf = new Map<string, string>();
const converted = new Map<string, Buffer>();

/** One of the stand-ins' font files, converted. */
export function standInFile(file: string): Buffer | undefined {
  const name = packageOf.get(file);
  if (!name) return undefined;
  let font = converted.get(file);
  if (!font) {
    font = readFileSync(join(dirname(require.resolve(`${name}/package.json`)), "files", file));
    if (name !== STAND_INS.emoji.package) font = writeFont(paintEveryGlyph(leaveEmoji(readFont(font))));
    converted.set(file, font);
  }
  return font;
}

const EMOJI_SELECTOR = 0xfe0f;

/**
 * Some characters are both a symbol and an emoji: "\u2764" is a black heart, and with an invisible character after it, a red one.
 * Chromium looks for the red one in fonts with color glyphs, which ours are. So for these pairs, the font names a glyph of their
 * own, and then has a rule that turns it into "no such glyph". That sends the browser on to the emoji font.
 */
function leaveEmoji({ flavor, tables }: Font): Font {
  const characters = readCharacterMap(tables["cmap"]!);
  const own = characters?.glyphs.get(EMOJI_SELECTOR);
  if (!characters || own === undefined) return { flavor, tables };
  const both = [...characters.glyphs.keys()].filter((character) => character > 0xff && /\p{Emoji}/u.test(String.fromCodePoint(character)));
  const pairs = both.sort((a, b) => a - b).map((character) => Buffer.concat([u32(character).subarray(1), u16(own)]));
  characters.variations = Buffer.concat([
    u16(14),
    u32(25 + 5 * pairs.length, 1),
    u32(EMOJI_SELECTOR).subarray(1),
    u32(0, 21, pairs.length),
    ...pairs,
  ]);
  return { flavor, tables: { ...tables, cmap: writeCharacterMap(characters), GSUB: addFirstRule(tables["GSUB"], replaceGlyph(own, 0))! } };
}

/** Leaves the characters that are emoji first of all, such as "\u26a1", to the emoji font. */
function withoutEmoji(range: string): string {
  return range
    .split(",")
    .flatMap((part) => {
      const [first = 0, last = first] = part.trim().slice(2).split("-").map((code) => parseInt(code, 16));
      if (last < 0x2300) return [part.trim()];
      const kept: [number, number][] = [];
      for (let code = first; code <= last; code++) {
        if (/\p{Emoji_Presentation}/u.test(String.fromCodePoint(code))) continue;
        const previous = kept[kept.length - 1];
        if (previous?.[1] === code - 1) previous[1] = code;
        else kept.push([code, code]);
      }
      return kept.map(([from, to]) => `U+${from.toString(16)}-${to.toString(16)}`);
    })
    .join(", ");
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

let prepared: PageOptions | undefined;

/** Everything that a page needs to know about the stand-ins. */
export function pageOptions(): PageOptions {
  if (prepared) return prepared;
  const data: string[] = [];
  const fonts: PageFont[] = [];
  const local: Record<string, string> = {};
  const embed = (font: Buffer) => data.push(font.toString("base64")) - 1;

  for (const name of Object.keys(STAND_INS) as Name[]) {
    const faces = facesOf(STAND_INS[name]);
    for (const { file } of faces) packageOf.set(file, STAND_INS[name].package);
    const names = [family(name), ...Object.keys(BUILT_IN).filter((key) => BUILT_IN[key] === name)];
    const isEmbedded = ({ isLatin }: Face) => isLatin && name !== "symbols";
    // Where two fonts have the same character, the last one counts. That has to be the one that is there from the start.
    const sorted = [...faces.filter((face) => !isEmbedded(face)), ...faces.filter(isEmbedded)];
    for (const face of sorted) {
      const source = isEmbedded(face) ? embed(standInFile(face.file)!) : face.file;
      const range = name === "emoji" ? face.range : withoutEmoji(face.range);
      for (const each of names) fonts.push({ family: each, source, weight: face.weight, style: face.style, range });
    }
    const regular = faces.find(({ isLatin, weight, style }) => isLatin && style === "normal" && /^400|^100 /.test(weight));
    if (regular) for (const each of NAMES[name].split(",")) local[each.trim()] = regular.file;
  }

  const css: CssOptions = { keywords: forEach(KEYWORDS), names: forEach(NAMES), standard: stack("serif"), caption: stack("sans"), local };
  prepared = { css, data, fonts, blank: embed(blankFont()), base: baseSheet(), path: PATH };
  return prepared;
}

/** The styles that every browser gives to pages without any, for what differs between systems. The page's own styles always win. */
function baseSheet(): string {
  const stripe = (angle: number) =>
    `linear-gradient(${angle}deg, transparent calc(50% - 1.35px), currentColor calc(50% - .65px) calc(50% + .65px), transparent calc(50% + 1.35px))`;
  return `
@property --samepixels-code { syntax: "*"; inherits: false }
@property --samepixels-native { syntax: "*"; inherits: false }
@property --samepixels-appearance { syntax: "*"; inherits: false }
@layer samepixels {
  :root { font-family: ${stack("serif")} }
  button, input, select, ::file-selector-button { font-family: ${stack("sans")} }
  textarea, input:is([type="date" i], [type="datetime-local" i], [type="month" i], [type="time" i], [type="week" i]) { font-family: ${stack("mono")} }
  code, kbd, listing, plaintext, pre, samp, tt, xmp { --samepixels-code: ${stack("mono")}, monospace }
  math { font-family: ${stack("serif")}, math }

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
    --samepixels-arrow-size: var(--samepixels-native) 5px 5px;
    --samepixels-arrow-repeat: var(--samepixels-native) no-repeat;
    --samepixels-arrow-origin: var(--samepixels-native) border-box;
    appearance: var(--samepixels-appearance, none) !important;
    background-color: var(--samepixels-color, revert-layer);
    border-radius: var(--samepixels-radius, revert-layer);
  }
  select:where(:dir(rtl)) { --samepixels-arrow-position: var(--samepixels-native) left 3px top calc(50% - .5px), left 7px top calc(50% - .5px) }
}`;
}
