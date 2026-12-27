/** "Draw glyph `to` where glyph `from` stands", for a few glyphs. The first ones have to be in order. */
export declare function replaceGlyphs(pairs: [from: number, to: number][]): Buffer;
/** Returns undefined for the rare table that has no room left for another rule. */
export declare function addFirstRule(gsub: Buffer | undefined, rule: Buffer): Buffer | undefined;
