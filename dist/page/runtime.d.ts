/**
 * What runs inside every page, before the page's own scripts. It brings in the stand-in fonts, evens out what Chromium draws
 * differently on each system, and changes the CSS that never comes over the network: `<style>` elements, inline styles,
 * stylesheets made by scripts, and canvas text.
 *
 * It never changes the page's elements or attributes. A framework that compares the page with what the server sent would notice.
 * Styles for a single element are given to it as an animation that has already ended and holds its last values.
 *
 * This function is sent to the page as text, so it must not use anything from outside itself.
 */
import type { CssOptions, CssRewriter, Embed } from "../css/rewrite";
export interface PageFont {
    family: string;
    /** Which of the fonts in `data`, or the address to load it from when a page first needs it. */
    source: number | string;
    weight?: string;
    style?: string;
    stretch?: string;
    range?: string;
}
export interface PageOptions {
    css: CssOptions;
    /** Font files, as base64. */
    data: string[];
    fonts: PageFont[];
    /** A font without any letters, which can hide an installed one. */
    blank: number;
    /** Our own stylesheet. */
    base: string;
    /** The path of the addresses that the add-on answers itself. */
    path: string;
    /** Behind that path, it answers with the bold version of a font that it has seen already. */
    boldNow: string;
    /** The name of a function that returns fonts, for pages that may not load them. */
    bridge: string;
    /** What the browser itself would call our fonts, if a page asks which one it uses. */
    aliases: Record<string, string>;
}
/** What a stylesheet from the network tells the page: the selectors of rules whose only font is "monospace", and where bold fonts are. */
export interface SheetNote {
    plain: string;
    bolds: [key: string, files: string[]][];
}
export declare function runtime(options: PageOptions, cssRewriter: (options: CssOptions, embed: Embed) => CssRewriter): void;
