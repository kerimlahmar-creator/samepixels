/** Text in an SVG image can only use fonts that are inside the image, so this puts the ones that it needs there. */
import { cssRewriter, type Embed } from "./css/rewrite";
import type { PageFont, PageOptions } from "./page/runtime";
import { BOLD_NOTE, readRanges, standInFile } from "./standins";

const TEXT = /<(?:[\w-]+:)?(?:text|foreignObject)[\s>]/;
const ROOT = /<(?:[\w-]+:)?svg(?=[\s>])[^>]*>/;
/** These are only for characters that the others don't have. */
const LAST = /^samepixels (?:extra|symbols|emoji)$/;

export function changeImage(svg: string, options: PageOptions, embed: Embed): string {
  if (!TEXT.test(svg)) return svg;
  const css = cssRewriter({ ...options.css, local: {} }, embed);

  const attribute = (change: (value: string) => string) => (_: string, start: string, value: string) => `${start}"${encode(change(decode(value.slice(1, -1))))}"`;
  const fontFamily = (value: string) => css.value("font-family", value) ?? value;
  const style = (value: string) =>
    value.replace(/(^|;)(\s*)(font|font-family)(\s*:)([^;]*)/gi, (whole, start, space, name, colon, text) => {
      const changed = css.value(name, text);
      return changed === undefined ? whole : `${start}${space}${name}${colon}${changed}`;
    });

  const changed = svg
    .replace(/(<(?:[\w-]+:)?style\b[^>]*>)([^]*?)(?=<\/)/gi, (_, start: string, text: string) => {
      const plain = /^\s*<!\[CDATA\[([^]*)\]\]>\s*$/.exec(text)?.[1] ?? decode(text);
      return `${start}${encode(css.sheet(plain))}`;
    })
    .replace(/(\sfont-family\s*=\s*)("[^"]*"|'[^']*')/gi, attribute(fontFamily))
    .replace(/(\sstyle\s*=\s*)("[^"]*"|'[^']*')/gi, attribute(style))
    .replace(ROOT, (root) => (/\sfont-family\s*=/.test(root) ? root : root.replace(/(?=[\s>])/, () => ` font-family="${encode(options.css.standard)}"`)));

  const characters = [...new Set(decode(changed))].map((character) => character.codePointAt(0)!);
  const isNeeded = ({ family, range }: PageFont) => {
    if (!changed.includes(family)) return false;
    const relevant = LAST.test(family) ? characters.filter((character) => character > 0xff) : characters;
    return readRanges(range ?? "U+0-10ffff").some(([first, last]) => relevant.some((character) => character >= first && character <= last));
  };
  const data = (source: number | string) => {
    if (typeof source === "number") return options.data[source];
    const [file, note] = source.split("?");
    return standInFile(file!, note === BOLD_NOTE)?.toString("base64");
  };
  const rule = (family: string, source: number | string, rest: string) => `@font-face{font-family:${JSON.stringify(family)};${rest};src:url("data:font/ttf;base64,${data(source)}")}`;
  const fonts = [
    ...[...css.families].map((family) => rule(family, options.blank, "font-stretch:200%;unicode-range:U+10FFFE")),
    ...options.fonts.filter(isNeeded).map(({ family, source, weight, style, range }) => rule(family, source, `font-weight:${weight};font-style:${style};unicode-range:${range}`)),
  ];
  return changed.replace(ROOT, (root) => `${root}<style xmlns="http://www.w3.org/2000/svg">${encode(fonts.join("\n"))}</style>`);
}

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };
const decode = (text: string) =>
  text.replace(/&(?:#x([0-9a-f]+)|#(\d+)|(amp|lt|gt|quot|apos));/gi, (_, hex: string, decimal: string, name: string) =>
    name ? ENTITIES[name.toLowerCase()]! : String.fromCodePoint(Math.min(0x10ffff, hex ? parseInt(hex, 16) : Number(decimal))));
const encode = (text: string) => text.replace(/[&<"]/g, (character) => ({ "&": "&amp;", "<": "&lt;", '"': "&quot;" })[character]!);
