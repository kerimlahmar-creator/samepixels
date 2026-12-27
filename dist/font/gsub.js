"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.replaceGlyphs = replaceGlyphs;
exports.addFirstRule = addFirstRule;
/**
 * Adds one rule to a font's substitutions, the ones that make ligatures. It has to run before all others, so that every other
 * rule sees its result. The feature for that is "rvrn", because browsers always apply it, and apply it first.
 * https://learn.microsoft.com/typography/opentype/spec/gsub
 */
const bytes_1 = require("./bytes");
const RVRN = "rvrn";
const NONE = 0xffff;
/** "Draw glyph `to` where glyph `from` stands", for a few glyphs. The first ones have to be in order. */
function replaceGlyphs(pairs) {
    const list = 6 + 2 * pairs.length;
    // The kind of rule and its one part. The part says what goes in, and then which glyphs it is for.
    return (0, bytes_1.u16)(1, 0, 1, 8, 2, list, pairs.length, ...pairs.map(([, to]) => to), 1, pairs.length, ...pairs.map(([from]) => from));
}
/** Returns undefined for the rare table that has no room left for another rule. */
function addFirstRule(gsub, rule) {
    if (!gsub)
        return newTable(rule);
    const minor = gsub.readUInt16BE(2);
    const [scriptsAt, featuresAt, rulesAt] = [4, 6, 8].map((field) => gsub.readUInt16BE(field));
    const variationsAt = minor ? gsub.readUInt32BE(10) : 0;
    const featureCount = gsub.readUInt16BE(featuresAt);
    const features = Array.from({ length: featureCount }, (_, i) => ({
        name: (0, bytes_1.tagAt)(gsub, featuresAt + 2 + 6 * i),
        at: featuresAt + gsub.readUInt16BE(featuresAt + 6 + 6 * i),
    }));
    const isRvrn = (index) => features[index]?.name === RVRN;
    const ruleCount = rulesAt ? gsub.readUInt16BE(rulesAt) : 0;
    const newRule = ruleCount;
    // Every script and language gets the rule. Those that have an "rvrn" feature already get it added to that one.
    const scripts = readScripts(gsub, scriptsAt);
    let needsFeature = false;
    for (const language of scripts.flatMap((script) => [script.standard, ...script.languages])) {
        if (language.features.some(isRvrn))
            continue;
        language.features.push(featureCount);
        needsFeature = true;
    }
    const scriptList = writeScripts(scripts);
    const featureList = writeList([
        ...features.map(({ name, at }) => ({ name, data: name === RVRN ? feature([...listAt(gsub, at + 2), newRule]) : copyFeature(gsub, name, at) })),
        ...(needsFeature ? [{ name: RVRN, data: feature([newRule]) }] : []),
    ]);
    // The old rules stay exactly as they are, behind a longer list of where each one starts.
    const oldRulesAt = Math.min(rulesAt + 2 + 2 * ruleCount, variationsAt || Infinity);
    const oldRules = Buffer.from(gsub.subarray(oldRulesAt));
    const listLength = 2 + 2 * (ruleCount + 1);
    const starts = Array.from({ length: ruleCount }, (_, i) => {
        const old = rulesAt + gsub.readUInt16BE(rulesAt + 2 + 2 * i);
        return old - oldRulesAt + listLength + rule.length;
    });
    if (starts.some((start) => start > 0xffff))
        return undefined;
    const ruleList = Buffer.concat([(0, bytes_1.u16)(ruleCount + 1, ...starts, listLength), rule]);
    const headerLength = minor ? 14 : 10;
    const rest = headerLength + scriptList.length + featureList.length + ruleList.length;
    const added = variationsAt ? addToVariations(oldRules, variationsAt - oldRulesAt, isRvrn, newRule) : [];
    return Buffer.concat([
        (0, bytes_1.u16)(1, minor, headerLength, headerLength + scriptList.length, headerLength + scriptList.length + featureList.length),
        minor ? (0, bytes_1.u32)(variationsAt ? rest + variationsAt - oldRulesAt : 0) : Buffer.alloc(0),
        scriptList,
        featureList,
        ruleList,
        oldRules,
        ...added,
    ]);
}
function newTable(rule) {
    const scripts = writeScripts([{ name: "DFLT", standard: { name: "", required: NONE, features: [0] }, languages: [] }]);
    const features = writeList([{ name: RVRN, data: feature([0]) }]);
    return Buffer.concat([
        (0, bytes_1.u16)(1, 0, 10, 10 + scripts.length, 10 + scripts.length + features.length),
        scripts,
        features,
        (0, bytes_1.u16)(1, 4),
        rule,
    ]);
}
const feature = (rules) => (0, bytes_1.u16)(0, rules.length, ...rules);
/** A list of numbers with its length in front. */
const listAt = (data, at) => Array.from({ length: data.readUInt16BE(at) }, (_, i) => data.readUInt16BE(at + 2 + 2 * i));
/** A few features have more data behind them, such as the names of a stylistic set. */
function copyFeature(gsub, name, at) {
    const more = gsub.readUInt16BE(at);
    const count = gsub.readUInt16BE(at + 2);
    const lengthOfMore = () => {
        if (!more)
            return 0;
        if (name === "size")
            return 10;
        if (name.startsWith("ss"))
            return 4;
        if (name.startsWith("cv"))
            return 14 + 3 * gsub.readUInt16BE(at + more + 12);
        return 0;
    };
    const length = lengthOfMore();
    return Buffer.concat([
        (0, bytes_1.u16)(length ? 4 + 2 * count : 0),
        gsub.subarray(at + 2, at + 4 + 2 * count),
        gsub.subarray(at + more, at + more + length),
    ]);
}
function readScripts(gsub, start) {
    const language = (name, at) => ({
        name,
        required: gsub.readUInt16BE(at + 2),
        features: listAt(gsub, at + 4),
    });
    const scripts = Array.from({ length: gsub.readUInt16BE(start) }, (_, i) => {
        const at = start + gsub.readUInt16BE(start + 6 + 6 * i);
        const standard = gsub.readUInt16BE(at);
        return {
            name: (0, bytes_1.tagAt)(gsub, start + 2 + 6 * i),
            standard: standard ? language("", at + standard) : { name: "", required: NONE, features: [] },
            languages: Array.from({ length: gsub.readUInt16BE(at + 2) }, (_, k) => language((0, bytes_1.tagAt)(gsub, at + 4 + 6 * k), at + gsub.readUInt16BE(at + 8 + 6 * k))),
        };
    });
    // Text in a script that the font doesn't list falls back on "DFLT", or else on "latn". So a new "DFLT" starts as a copy of "latn".
    if (!scripts.some(({ name }) => name === "DFLT")) {
        const latin = scripts.find(({ name }) => name === "latn")?.standard;
        const standard = { name: "", required: latin?.required ?? NONE, features: [...(latin?.features ?? [])] };
        scripts.unshift({ name: "DFLT", standard, languages: [] });
    }
    return scripts;
}
function writeScripts(scripts) {
    const language = ({ required, features }) => (0, bytes_1.u16)(0, required, features.length, ...features);
    return writeList(scripts.map(({ name, standard, languages }) => {
        const first = language(standard);
        const start = 4 + 6 * languages.length;
        const list = writeList(languages.map((entry) => ({ name: entry.name, data: language(entry) })), start + first.length);
        const names = list.subarray(0, 2 + 6 * languages.length);
        return { name, data: Buffer.concat([(0, bytes_1.u16)(start), names, first, list.subarray(names.length)]) };
    }));
}
/** A list of named parts: how many, then the name and start of each, then the parts. */
function writeList(parts, start = 2 + 6 * parts.length) {
    let at = start;
    const names = parts.map(({ name, data }) => {
        const entry = Buffer.concat([(0, bytes_1.tag)(name), (0, bytes_1.u16)(at)]);
        at += data.length;
        return entry;
    });
    return Buffer.concat([(0, bytes_1.u16)(parts.length), ...names, ...parts.map(({ data }) => data)]);
}
/** A variable font can swap an "rvrn" feature for another one at some weights. The rule goes into those too. Changes `rules`. */
function addToVariations(rules, variationsAt, isRvrn, newRule) {
    const added = [];
    let end = rules.length;
    const done = new Set();
    for (let i = 0; i < rules.readUInt32BE(variationsAt + 4); i++) {
        const substitutions = variationsAt + rules.readUInt32BE(variationsAt + 12 + 8 * i);
        if (done.has(substitutions))
            continue;
        done.add(substitutions);
        for (let k = 0; k < rules.readUInt16BE(substitutions + 4); k++) {
            const entry = substitutions + 6 + 6 * k;
            if (!isRvrn(rules.readUInt16BE(entry)))
                continue;
            const swapped = feature([...listAt(rules, substitutions + rules.readUInt32BE(entry + 2) + 2), newRule]);
            rules.writeUInt32BE(end - substitutions, entry + 2);
            added.push(swapped);
            end += swapped.length;
        }
    }
    return added;
}
