"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.heaviestOf = void 0;
exports.pinWeight = pinWeight;
/** Variable fonts can have any weight. The tables that say which ones, and what they look like. */
const bytes_1 = require("./bytes");
const ENDS = [[-1, -1], [0, 0], [1, 1]];
const FIXED = 65536;
const SHORT = 16384;
/** The heaviest weight that a variable font has, or undefined if it isn't one. */
const heaviestOf = (tables) => axesOf(tables).find(({ tag }) => tag === "wght")?.max;
exports.heaviestOf = heaviestOf;
function axesOf({ fvar }) {
    if (!fvar)
        return [];
    const [first, size] = [fvar.readUInt16BE(4), fvar.readUInt16BE(10)];
    return Array.from({ length: fvar.readUInt16BE(8) }, (_, i) => {
        const at = first + size * i;
        const [min, normal, max] = [4, 8, 12].map((field) => fvar.readInt32BE(at + field) / FIXED);
        return { tag: (0, bytes_1.tagAt)(fvar, at), min, normal, max };
    });
}
/** The lowest and the highest weight that a page can ask for to get the bold version of a font. */
const ASKED = [500, 600];
/** Makes a variable font look like it does at a certain weight if it is asked for a weight that says no more than "the bold one". */
function pinWeight(tables, weight) {
    const axes = axesOf(tables);
    const index = axes.findIndex(({ tag }) => tag === "wght");
    const points = index < 0 ? undefined : pointsOf(tables["avar"], axes.length);
    if (!points)
        return;
    let axis = axes[index];
    const position = (weight) => {
        const to = Math.min(axis.max, Math.max(axis.min, weight));
        if (to === axis.normal)
            return 0;
        return to < axis.normal ? (to - axis.normal) / (axis.normal - axis.min) : (to - axis.normal) / (axis.max - axis.normal);
    };
    const look = follow(points[index], position(weight));
    // Weights on both sides go on looking the way they did, so that a page can still ask for one of them.
    const [first, last] = [Math.min(ASKED[0], weight), Math.max(ASKED[1], weight)];
    let kept = points[index];
    if (first < axis.normal && axis.normal < last && look !== 0) {
        // The weight in the middle is the only one that can't change, so another one has to become the middle.
        axis = look < 0 ? { ...axis, min: 1, normal: 1000, max: 1000 } : { ...axis, min: 1, normal: 1, max: 1000 };
        kept = ENDS;
        const fvar = Buffer.from(tables["fvar"]);
        const at = fvar.readUInt16BE(4) + fvar.readUInt16BE(10) * index;
        [axis.min, axis.normal, axis.max].forEach((value, i) => fvar.writeInt32BE(value * FIXED, at + 4 + 4 * i));
        tables["fvar"] = fvar;
    }
    const [from, to] = [position(first), position(last)];
    const around = kept.filter(([at]) => at < from || at > to || Math.abs(at) === 1 || at === 0);
    const pinned = [from, to].filter((at) => !around.some(([other]) => other === at)).map((at) => [at, look]);
    points[index] = [...around, ...pinned].sort(([a], [b]) => a - b);
    tables["avar"] = Buffer.concat([(0, bytes_1.u16)(1, 0, 0, axes.length), ...points.map((list) => (0, bytes_1.u16)(list.length, list.flat().map((value) => Math.round(value * SHORT))))]);
}
/** The points of every axis, or undefined if the font works in a newer way that we don't know. */
function pointsOf(avar, count) {
    if (!avar)
        return Array.from({ length: count }, () => ENDS);
    if (avar.readUInt16BE(0) !== 1)
        return undefined;
    let at = 8;
    return Array.from({ length: count }, () => {
        const length = avar.readUInt16BE(at);
        const list = Array.from({ length }, (_, i) => [avar.readInt16BE(at + 2 + 4 * i) / SHORT, avar.readInt16BE(at + 4 + 4 * i) / SHORT]);
        at += 2 + 4 * length;
        return length ? list : ENDS;
    });
}
function follow(points, at) {
    const next = points.findIndex(([from]) => from >= at);
    if (next <= 0)
        return points[next === 0 ? 0 : points.length - 1][1];
    const [[x1, y1], [x2, y2]] = [points[next - 1], points[next]];
    return x2 === x1 ? y2 : y1 + ((at - x1) / (x2 - x1)) * (y2 - y1);
}
