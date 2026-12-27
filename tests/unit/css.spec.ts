import { expect, test } from "@playwright/test";
import { cssRewriter } from "../../dist/css/rewrite";
import { pageOptions } from "../../dist/standins";

const embed = (address: string, note?: string) => `${address.length} characters${note ? ", bold" : ""}`;
const css = cssRewriter({
  keywords: { "sans-serif": "SANS", serif: "SERIF", monospace: "MONO", "system-ui": "UI", "-apple-system": "UI" },
  names: { arial: "SANS", "segoe ui": "UI", menlo: "MONO", georgia: "SERIF" },
  standard: "STANDARD",
  caption: "CAPTION",
  colors: { "-webkit-focus-ring-color": "RING", highlight: "LIGHT", linktext: "LINK" },
  local: { arial: "/arial.woff2" },
  boldNote: "BOLD",
  code: "code, pre",
}, embed);

const VALUES: [property: string, before: string, after: string | undefined][] = [
  ["font-family", "Arial, sans-serif", "Arial, SANS, sans-serif"],
  ["font-family", '"My Font", sans-serif', '"My Font", SANS, sans-serif'],
  ["font-family", '"My Font"', '"My Font", STANDARD'],
  ["font-family", "Foo,Arial,Bar", "Foo,Arial, SANS,Bar"],
  ["font-family", "MENLO", "MENLO, MONO"],
  ["font-family", "'Segoe UI'", "'Segoe UI', UI"],
  ["font-family", "Segoe  UI", "Segoe  UI, UI"],
  ["font-family", "'sans-serif'", "'sans-serif', STANDARD"],
  ["font-family", "var(--x)", "var(--x), STANDARD"],
  ["font-family", "var(--x, monospace)", "var(--x, MONO, monospace), STANDARD"],
  ["font-family", "/* , */ Arial /* sans-serif */", "/* , */ Arial /* sans-serif */, SANS"],
  ["font-family", "Arial !important", "Arial, SANS !important"],
  ["font-family", "inherit", undefined],
  ["font-family", "unset", undefined],
  ["font-family", "initial", "STANDARD"],
  ["font", "12px Arial", "12px Arial, SANS"],
  ["font", "italic 700 .8em/1.2 Georgia, serif", "italic 700 .8em/1.2 Georgia, SERIF, serif"],
  ["font", "12px/1.5 'My Font'", "12px/1.5 'My Font', STANDARD"],
  ["font", "italic small-caps bold condensed 16px/2 sans-serif", "italic small-caps bold condensed 16px/2 SANS, sans-serif"],
  ["font", "calc(1rem + 1px)/1.2 system-ui", "calc(1rem + 1px)/1.2 UI, system-ui"],
  ["font", "large monospace", "large MONO, monospace"],
  ["font", "var(--size) var(--family)", "var(--size) var(--family), STANDARD"],
  ["font", "var(--all)", undefined],
  ["font", "caption", "16px CAPTION"],
  ["font", "inherit", undefined],
  ["--font", "Inter, system-ui, sans-serif", "Inter, UI, system-ui, sans-serif"],
  ["--anything", "-apple-system, 'Segoe UI', sans-serif", "UI, -apple-system, 'Segoe UI', sans-serif"],
  ["--font-body", "Inter", undefined],
  ["--font-body", "12px 'My Font'", "12px 'My Font', STANDARD"],
  ["--font-body", "var(--size) Arial", "var(--size) Arial, SANS"],
  ["--font-size", "12px /* 0.75rem */", undefined],
  ["--font-size", "calc(1rem + 1px) /* , */", undefined],
  ["--font-shadow", "0 1px 2px red", undefined],
  ["--font-body", "16px/1.5 Arial, sans-serif", "16px/1.5 Arial, SANS, sans-serif"],
  ["--color", "red", undefined],
  ["--anything", "a serif", undefined],
  ["hyphens", "auto", "manual"],
  ["outline", "auto 1px -webkit-focus-ring-color", "auto 1px RING"],
  ["background", "linear-gradient(LinkText, red) url(highlight.png) highlight!important", "linear-gradient(LINK, red) url(highlight.png) LIGHT!important"],
  ["border-color", "var(--highlight) 'Highlight' x-highlight", undefined],
  ["animation", "highlight 1s", undefined],
  ["text-rendering", "geometricPrecision", "auto"],
  ["text-rendering", "optimizeLegibility", undefined],
  ["scrollbar-gutter", "stable both-edges", "auto"],
  ["color", "red", undefined],
];
for (const [property, before, after] of VALUES) {
  test(`${property}: ${before}`, () => expect(css.value(property, before)).toBe(after));
}

const SHEETS: Record<string, [before: string, after: string]> = {
  "keeps everything else as it is": ["a { color : red } /* x */\n@media print { b{margin:0 } }", "a { color : red } /* x */\n@media print { b{margin:0 } }"],
  "minified": ["a{color:red;font-family:Arial}b{top:0}", "a{color:red;font-family:Arial, SANS;--samepixels-code:Arial, SANS}b{top:0}"],
  "nothing but monospace": [
    "pre{font-family: monospace !important;color:red}a{font: 1em Monospace}",
    "pre{font-family: var(--samepixels-measuring, MONO, monospace)!important;--samepixels-code:MONO, monospace!important;color:red}a{font: 1em var(--samepixels-plain, MONO, monospace);--samepixels-code:MONO, Monospace}",
  ],
  "important": ["a{font-family:Arial!important}", "a{font-family:Arial, SANS!important;--samepixels-code:Arial, SANS!important}"],
  "inherit": ["a{font:inherit}", "a{font:inherit;--samepixels-code:initial}"],
  "the font part of a shorthand": ["a{font:12px Menlo;}", "a{font:12px Menlo, MONO;--samepixels-code:Menlo, MONO;}"],
  "strings with braces": ['a::after{content:"}b{font-family:Arial;"}', 'a::after{content:"}b{font-family:Arial;"}'],
  "addresses with semicolons": [
    "a{background:url(data:x;base64,AA==);font-family:Arial}",
    "a{background:url(data:x;base64,AA==);font-family:Arial, SANS;--samepixels-code:Arial, SANS}",
  ],
  "rules inside rules": [
    "@media (width>1px){.a{&:hover{font-family:Arial}color:red}}",
    "@media (width>1px){.a{&:hover{font-family:Arial, SANS;--samepixels-code:Arial, SANS}color:red}}",
  ],
  "a selector that looks like a declaration": ["a:hover{top:0}", "a:hover{top:0}"],
  "a font of the page": [
    '@font-face{font-family:X;src:local("X"),url(a.woff2)format("woff2"),url("a.woff?v=1#x");unicode-range:U+41}b{top:0}',
    '@font-face{font-family:X;src:url(a.woff2)format("woff2"),url("a.woff?v=1#x");unicode-range:U+41}' +
      '@font-face{font-family:X;unicode-range:U+41;font-weight:540.5;src:url("a.woff2?BOLD=auto")format("woff2"),url("a.woff?v=1&BOLD=auto#x"),url(a.woff2)format("woff2"),url("a.woff?v=1#x")}b{top:0}',
  ],
  "a bold font": ["@font-face{font-family:X;src:url(a);font-weight:700}", "@font-face{font-family:X;src:url(a);font-weight:700}"],
  "a variable font that can be bold": ["@font-face{src:url(a);font-weight:100 900}", "@font-face{src:url(a);font-weight:100 900}"],
  "a light font": ["@font-face{src:url(a);font-weight:300}", '@font-face{src:url(a);font-weight:300}@font-face{font-weight:530.5;src:url("a?BOLD=300"),url(a)}'],
  "a font inside the CSS": [
    "@font-face{src:url(data:font/woff2;base64,AAAA)}",
    '@font-face{src:url("27 characters")}@font-face{font-weight:540.5;src:url("27 characters, bold")}',
  ],
  "a font of the computer": [
    "@font-face{font-family:X;src:local(Arial)}",
    '@font-face{font-family:X;src:url("/arial.woff2")}@font-face{font-family:X;font-weight:540.5;src:url("/arial.woff2?BOLD=auto")}',
  ],
  "a missing font of the computer": [
    "@font-face{src:local(Nope);font-weight:bold}",
    '@font-face{src:local("samepixels: no such font");font-weight:bold}',
  ],
  "a dropdown that the page draws": [
    "select{appearance:none}",
    "select{appearance:none;--samepixels-native:initial;--samepixels-appearance:initial}",
  ],
  "a dropdown without a style": [
    "select{appearance:unset}",
    "select{appearance:unset;--samepixels-native:initial;--samepixels-appearance:initial}",
  ],
  "colors of the system": [
    "a{color:LinkText}@media (forced-colors: active){a{color:LinkText;text-rendering:geometricprecision}}",
    "a{color:LINK}@media (forced-colors: active){a{color:LinkText;text-rendering:auto}}",
  ],
  "an outline that isn't there": ["a{-webkit-text-stroke:0 red;color:red}", "a{-webkit-text-stroke:0 red;color:red}"],
  "letters that are nothing but an outline": [
    "a{-webkit-text-stroke:1px red;color:transparent}b{-webkit-text-stroke:1px red;color:#fff0}",
    "a{-webkit-text-stroke:1px red;color:transparent}b{-webkit-text-stroke:1px red;color:#fff0}",
  ],
  "a rule that never ends": ["a{font-family:Arial", "a{font-family:Arial, SANS;--samepixels-code:Arial, SANS"],
};
for (const [name, [before, after]] of Object.entries(SHEETS)) {
  test(`sheet: ${name}`, () => expect(css.sheet(before)).toBe(after));
}

test("shadows take the place of an outline", () => {
  const changed = (rule: string) => css.sheet(`a{${rule}}`).slice(2 + rule.length, -1);
  expect(changed("-webkit-text-stroke:2px red")).toMatch(/^;text-shadow:1px 0px red, .* red;-webkit-text-stroke-width:0px$/);
  expect(changed("text-shadow:1px 1px blue;-webkit-text-stroke:2px red")).toMatch(/ red, 1px 1px blue;-webkit-text-stroke-width:0px$/);
  expect(changed("-webkit-text-stroke:var(--width) var(--color)")).toMatch(/^;text-shadow:calc\(var\(--width\) \* 0\.5\) calc\(var\(--width\) \* 0\) var\(--color\), /);
  expect(changed("-webkit-text-stroke-width:thin!important;b:c")).toMatch(/^;text-shadow:0\.5px 0px currentcolor, .*!important;-webkit-text-stroke-width:0px!important$/);
});

test("finds rules whose only font is monospace", () => {
  expect(css.sheet("a{font-family:monospace}")).toBe("a{font-family: var(--samepixels-plain, MONO, monospace);--samepixels-code:MONO, monospace}");
  const found = (sheet: string) => {
    css.plain.clear();
    css.sheet(sheet);
    return [...css.plain];
  };
  expect(found(".a /* x */ > .b,.c{font-family:monospace}.d{font-family:Menlo,monospace}")).toEqual([".a   > .b,.c"]);
  expect(found("@media print{@layer x{.a{font:1em monospace}}}")).toEqual([".a"]);
  expect(found(".a,.b{.c, &.d{font-family:monospace}}")).toEqual([":is(.a,.b) .c, :is(.a,.b).d"]);
  expect(found(".a:hover{font-family:monospace}.a::before{font-family:monospace}[open]{font-family:monospace}")).toEqual([]);
  expect(found("code,.a pre.b,.c{font-family:monospace}pre{font-family:monospace}")).toEqual([".c"]);
  expect(found("code{font-family:monospace!important}")).toEqual(["code"]);
  expect(found(".a[data-v-1]{font-family:monospace}.b\\:c{font-family:monospace}:not(.d){font-family:monospace}")).toEqual([".a[data-v-1]", ".b\\:c", ":not(.d)"]);
});

test("a layer of ours comes first if the page has layers", () => {
  expect(css.weakest("a{top:0}")).toBe("a{top:0}");
  expect(css.weakest('@charset "utf-8";@layer a,b;')).toBe('@charset "utf-8";@layer samepixels;@layer a,b;');
  expect(css.weakest("@import 'x' layer(a);")).toBe("@layer samepixels;@import 'x' layer(a);");
});

test("changing a stylesheet twice changes nothing more", () => {
  const real = cssRewriter(pageOptions().css, embed);
  const once = real.sheet(
    "a{font-family:Arial}b{font:12px Foo}code{font-family:inherit}:root{--font:Inter,sans-serif}select{appearance:none}p{all:initial}q{all:unset}i{font:1em monospace}u{-webkit-text-stroke:1px red}@font-face{src:url(a)}",
  );
  expect(real.sheet(once)).toBe(once);
});

test("one rule stays one rule", () => {
  expect(css.rule("a{top:0}")).toBe("a{top:0}");
  expect(css.rule("@font-face{src:url(a)}")).toBe('@media all{@font-face{src:url(a)}@font-face{font-weight:540.5;src:url("a?BOLD=auto"),url(a)}}');
});

test("broken CSS doesn't stop it", () => {
  for (const broken of ['a{b:"', "a{b:url(", "/*", "}}}", "a{b:(((", "@media", "a{--x:{", "\\", "a{font-family:\\", "a{:}", "a{font:}"]) {
    expect(css.sheet(broken).startsWith(broken.slice(0, 2))).toBe(true);
  }
});

test("a large stylesheet takes no time", () => {
  const large = '.a:hover>.b::after{color:#fff;font-family:"Foo Bar",Arial,sans-serif;background:url("x.svg") no-repeat;margin:0 auto}\n'.repeat(5000);
  const start = performance.now();
  css.sheet(large);
  expect(performance.now() - start).toBeLessThan(1000);
});
