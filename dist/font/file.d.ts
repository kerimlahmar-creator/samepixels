export interface Font {
    /** The first four bytes of a TTF or OTF file, which say what kind of outlines it has. */
    flavor: number;
    tables: Record<string, Buffer>;
}
export declare function readFont(file: Buffer): Font;
export declare function writeFont({ flavor, tables }: Font): Buffer;
