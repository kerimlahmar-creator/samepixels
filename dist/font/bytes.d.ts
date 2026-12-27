/** Small helpers for reading and writing the big-endian numbers that font files are made of. */
/** Lists can have a hundred thousand numbers, which is too many to pass as separate ones. */
type Numbers = (number | readonly number[])[];
export declare const u16: (...numbers: Numbers) => Buffer;
export declare const u32: (...numbers: Numbers) => Buffer;
export declare const tag: (name: string) => Buffer;
export declare const tagAt: (data: Buffer, at: number) => string;
/** Fills up to a multiple of four bytes, which is where the next table or glyph has to start. */
export declare const padded: (data: Buffer) => Buffer;
/** Reads a buffer from front to back. */
export declare class Reader {
    readonly data: Buffer;
    at: number;
    constructor(data: Buffer, at?: number);
    u8(): number;
    u16(): number;
    i16(): number;
    u32(): number;
    take(length: number): Buffer;
}
export declare const u24: (value: number) => Buffer;
export {};
