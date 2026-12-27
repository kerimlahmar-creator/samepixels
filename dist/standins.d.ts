import { type Bold } from "./font/convert";
import type { PageOptions } from "./page/runtime";
/** The add-on answers requests for this path itself. */
export declare const PATH = "/__samepixels__/";
export declare const BOLD_NOW = "bold-now";
/** What the address of a font ends with if the page needs a bold version of it, followed by how bold it is now, such as "=400". */
export declare const BOLD_NOTE = "samepixels-bold";
export declare const NOTE: RegExp;
/** The weight in such a note, for "convertFont". */
export declare const boldFrom: (address: string) => Bold | undefined;
/** The name of a function that pages can call to get fonts, for the few that may not load any. */
export declare const BRIDGE = "__samepixels__";
/** One of the stand-ins' font files, converted, or the font that hides others. */
export declare function standInFile(file: string, bold?: Bold): Buffer | undefined;
type Range = [first: number, last: number];
export declare const readRanges: (text: string) => Range[];
/** The same for an address that a page asks for, or undefined if it isn't one of ours. */
export declare function standInAt(address: string): Buffer | undefined;
/**
 * Everything that a page needs to know about the stand-ins. The user can add fonts for characters that none of them has, whose paths
 * start in one of the folders.
 */
export declare function pageOptions(extra?: readonly string[], folders?: readonly string[]): PageOptions;
export {};
