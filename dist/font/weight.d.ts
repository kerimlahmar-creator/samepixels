import type { Font } from "./file";
/** The heaviest weight that a variable font has, or undefined if it isn't one. */
export declare const heaviestOf: (tables: Font["tables"]) => number | undefined;
/** Makes a variable font look like it does at a certain weight if it is asked for a weight that says no more than "the bold one". */
export declare function pinWeight(tables: Font["tables"], weight: number): void;
