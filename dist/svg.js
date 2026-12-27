"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.changeImage = changeImage;
/** Text in an SVG image can only use fonts that are inside the image, so this puts the ones that it needs there. */
const rewrite_1 = require("./css/rewrite");
const standins_1 = require("./standins");
const TEXT = /<(?:[\w-]+:)?(?:text|foreignObject)[\s>]/;
const ROOT = /<(?:[\w-]+:)?svg(?=[\s>])[^>]*>/;
/** These are only for characters that the others don't have. */
const LAST = /^samepixels (?:extra|symbols|emoji)$/;
function changeImage(svg, options, embed) {
    if (!TEXT.test(svg))
        return svg;
    const css = (0, rewrite_1.cssRewriter)({ ...options.css, local: {} }, embed);
    const attribute = (change) => (_, start, value) => `${start}"${encode(change(decode(value.slice(1, -1))))}"`;
    const fontFamily = (value) => css.value("font-family", value) ?? value;
    const style = (value) => value.replace(/(^|;)(\s*)(font|font-family)(\s*:)([^;]*)/gi, (whole, start, space, name, colon, text) => {
        const changed = css.value(name, text);
        return changed === undefined ? whole : `${start}${space}${name}${colon}${changed}`;
    });
    const changed = svg
        .replace(/(<(?:[\w-]+:)?style\b(?:[^>]*[^>/])?>)([^]*?)(?=<\/)/gi, (_, start, text) => {
        const plain = /^\s*<!\[CDATA\[([^]*)\]\]>\s*$/.exec(text)?.[1] ?? decode(text);
        return `${start}${encode(css.sheet(plain))}`;
    })
        .replace(/(\sfont-family\s*=\s*)("[^"]*"|'[^']*')/gi, attribute(fontFamily))
        .replace(/(\sstyle\s*=\s*)("[^"]*"|'[^']*')/gi, attribute(style))
        .replace(ROOT, (root) => (/\sfont-family\s*=/.test(root) ? root : root.replace(/(?=[\s>])/, () => ` font-family="${encode(options.css.standard)}"`)));
    const characters = [...new Set(decode(changed))].map((character) => character.codePointAt(0));
    const isNeeded = ({ family, range }) => {
        if (!changed.includes(family))
            return false;
        const relevant = LAST.test(family) ? characters.filter((character) => character > 0xff) : characters;
        return (0, standins_1.readRanges)(range ?? "U+0-10ffff").some(([first, last]) => relevant.some((character) => character >= first && character <= last));
    };
    const data = (source) => {
        return typeof source === "number" ? options.data[source] : (0, standins_1.standInAt)(source)?.toString("base64");
    };
    const rule = (family, source, rest) => `@font-face{font-family:${JSON.stringify(family)};${rest};src:url("data:font/ttf;base64,${data(source)}")}`;
    const fonts = [
        ...[...css.families].map((family) => rule(family, options.blank, "font-stretch:200%;unicode-range:U+10FFFE")),
        ...options.fonts.filter(isNeeded).map(({ family, source, weight, style, range }) => rule(family, source, `font-weight:${weight};font-style:${style};unicode-range:${range}`)),
    ];
    return changed.replace(ROOT, (root) => `${root}<style xmlns="http://www.w3.org/2000/svg">${encode(fonts.join("\n"))}</style>`);
}
const ENTITIES = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };
const decode = (text) => text.replace(/&(?:#x([0-9a-f]+)|#(\d+)|(amp|lt|gt|quot|apos));/gi, (_, hex, decimal, name) => name ? ENTITIES[name.toLowerCase()] : String.fromCodePoint(Math.min(0x10ffff, hex ? parseInt(hex, 16) : Number(decimal))));
const encode = (text) => text.replace(/[&<"]/g, (character) => ({ "&": "&amp;", "<": "&lt;", '"': "&quot;" })[character]);
