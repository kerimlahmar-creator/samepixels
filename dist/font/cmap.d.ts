export interface CharacterMap {
    glyphs: Map<number, number>;
    /** The part about variation selectors, for example the one that turns ❤ into ❤️. It is kept as it is. */
    variations?: Buffer;
}
export declare function readCharacterMap(cmap: Buffer): CharacterMap | undefined;
export declare function writeCharacterMap({ glyphs, variations }: CharacterMap): Buffer;
/**
 * Says which glyph stands for each of the characters if a variation selector follows. The characters have to be in order. If the
 * font has something to say about that selector already, that stays.
 */
export declare function addVariations(map: CharacterMap, selector: number, characters: number[], glyph: number): void;
