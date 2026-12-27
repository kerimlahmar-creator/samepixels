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
export declare function cssRewriter(options: CssOptions, embed: Embed): CssRewriter;
