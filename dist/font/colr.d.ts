import type { Font } from "./file";
/** With `boldness`, every outline grows by that much, half of it on each side. */
export declare function colorTables(glyphCount: number, boldness?: number): Pick<Font["tables"], "COLR" | "CPAL">;
