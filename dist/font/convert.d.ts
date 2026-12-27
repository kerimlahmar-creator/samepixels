import { type Font } from "./file";
/** How bold a font is that has to become bold: what the page says, or "auto" if it doesn't say. */
export type Bold = number | "auto";
/** Returns undefined for a font that is made of color glyphs already, such as an emoji font. */
export declare function convertFont(file: Buffer, bold?: Bold): Buffer | undefined;
export declare function paintEveryGlyph({ flavor, tables: old }: Font, bold?: Bold): Font;
