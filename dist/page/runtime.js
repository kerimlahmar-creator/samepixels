"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.runtime = runtime;
function runtime(options, cssRewriter) {
    const key = Symbol.for("samepixels");
    if (key in window)
        return;
    Object.defineProperty(window, key, { value: catchUp, configurable: true });
    /** In some frames, the browser runs this function, but nothing that could happen later. */
    const isAlive = !matchMedia("(scripting: none)").matches;
    const functions = window;
    const bridge = functions[options.bridge];
    delete functions[options.bridge];
    // Pages and tests can replace these, and so do we, so we hold on to the originals.
    const { queueMicrotask, requestAnimationFrame, setTimeout } = window;
    const { animate, attachShadow, getAnimations, getBoundingClientRect } = Element.prototype;
    const { insertRule, deleteRule, replaceSync, replace } = CSSStyleSheet.prototype;
    const Face = window.FontFace;
    const FaceSet = Object.getPrototypeOf(document.fonts);
    const { add, check, clear, delete: remove, has, load, values } = FaceSet;
    const getter = (prototype, name) => Object.getOwnPropertyDescriptor(prototype, name).get;
    const rulesOf = getter(CSSStyleSheet.prototype, "cssRules");
    const styleOf = getter(CSSStyleRule.prototype, "style");
    const computed = window.getComputedStyle.bind(window);
    const widthOf = (element) => getBoundingClientRect.call(element).width;
    const undo = [];
    /** Changes one of the browser's own functions or properties. */
    function patch(target, name, change) {
        const native = Object.getOwnPropertyDescriptor(target, name);
        if (!native)
            return;
        Object.defineProperty(target, name, { ...native, ...change });
        undo.push(() => Object.defineProperty(target, name, native));
    }
    // A tab that a page opens starts out empty, and so does a frame. The page that then loads in it takes over the window with
    // everything we changed, but the browser doesn't always run this function for it. So we clean up, and run it ourselves as soon as
    // the new page is there.
    if (document.URL === "about:blank" && (window.opener || window.parent !== window)) {
        const empty = document;
        const restart = () => {
            if (document === empty)
                return void setTimeout(restart);
            functions[options.bridge] = bridge;
            runtime(options, cssRewriter);
        };
        const leave = () => {
            window.removeEventListener("pagehide", leave);
            for (const step of undo)
                step();
            delete window[key];
            restart();
        };
        window.addEventListener("pagehide", leave);
    }
    // A page made from a string has no address of its own to put in front.
    const NOWHERE = "https://samepixels.invalid";
    const origin = /^https?:/.test(location.protocol) ? location.origin : location.protocol === "file:" ? "file://" : NOWHERE;
    const local = Object.fromEntries(Object.entries(options.css.local).map(([name, file]) => [name, origin + options.path + file]));
    const embed = (address, note) => `${origin}${options.path}${encodeURIComponent(address)}${note ? `?${note}` : ""}`;
    const css = cssRewriter({ ...options.css, local }, embed);
    // ---------------------------------------------------------------------------------------------------------------- Fonts
    const decode = (base64) => {
        const native = Uint8Array.fromBase64;
        if (native)
            return native.call(Uint8Array, base64);
        return Uint8Array.from(atob(base64), (char) => char.charCodeAt(0));
    };
    const files = [];
    const file = (index) => (files[index] ??= decode(options.data[index]));
    const ours = new Map();
    const isOurs = (face) => ours.has(face) || face.unicodeRange === NOTHING || css.isBoldVersion(face.weight);
    function addFont(font, data) {
        const { family, source, weight = "400", style = "normal", stretch = "normal", range = "U+0-10FFFF" } = font;
        const from = data ?? (typeof source === "number" ? file(source) : `url("${origin}${options.path}${source}")`);
        const face = new Face(family, from, { weight, style, stretch, unicodeRange: range });
        ours.set(face, font);
        add.call(document.fonts, face);
        return face;
    }
    /** The names of fonts that have been hidden, so that it doesn't matter whether they are installed. */
    const hidden = new Set();
    const NOTHING = "U+10FFFE";
    /** The browser looks for the font whose width is the closest. Hardly any page asks for one that is this wide. */
    const ASIDE = "200%";
    /** Deals with what the rewriter has come across. */
    function takeNote() {
        for (const family of css.families) {
            if (hidden.has(family) || family.startsWith("samepixels "))
                continue;
            hidden.add(family);
            addUnlessTheirs({ family, source: options.blank, stretch: ASIDE, range: NOTHING });
        }
        css.families.clear();
        for (const selector of css.plain)
            addPlain(selector);
        css.plain.clear();
        for (const [key, files] of css.bolds)
            bolds.set(key, files.map((file) => (URL.canParse(file, document.baseURI) ? new URL(file, document.baseURI).href : file)));
        css.bolds.clear();
    }
    /** Fonts called "Arial" and the like, which count only if the page doesn't have one with the same name. */
    const unlessTheirs = new Map();
    function addUnlessTheirs(font, data) {
        const face = addFont(font, data);
        if (font.family.startsWith("samepixels "))
            return;
        const name = font.family.toLowerCase();
        unlessTheirs.set(name, [...(unlessTheirs.get(name) ?? []), face]);
        hasNewFonts = true;
    }
    const readNotes = new Set();
    /** Where to get the bold versions of fonts. */
    const bolds = new Map();
    const stretches = new WeakMap();
    let hasNewFonts = false;
    /** Whether the page lets the browser make fonts bold, and whether its styles say anything about that at all. */
    let mayBeBold = true;
    let saysMayBeBold = false;
    function checkFonts() {
        if (!hasNewFonts)
            return;
        hasNewFonts = false;
        for (const face of values.call(document.fonts)) {
            if (ours.has(face))
                continue;
            const name = face.family.replace(/^(["'])(.*)\1$/, "$2").toLowerCase();
            if (name.startsWith("samepixels:") && !readNotes.has(name)) {
                readNotes.add(name);
                const note = JSON.parse(decodeURIComponent(face.family.replace(/^"?samepixels:|"$/g, "")));
                if (note.plain)
                    addPlain(note.plain);
                for (const [key, files] of note.bolds)
                    bolds.set(key, files);
            }
            if (face.unicodeRange === NOTHING)
                continue;
            for (const own of unlessTheirs.get(name) ?? [])
                remove.call(document.fonts, own);
            unlessTheirs.delete(name);
            // Our bold versions have to step back on a page that doesn't want the browser to make fonts bold.
            if (!css.isBoldVersion(face.weight))
                continue;
            if (!stretches.has(face))
                stretches.set(face, face.stretch);
            const stretch = mayBeBold ? stretches.get(face) : ASIDE;
            if (face.stretch !== stretch)
                face.stretch = stretch;
        }
    }
    for (const font of options.fonts)
        if (typeof font.source === "number")
            addUnlessTheirs(font);
    // Most of the stand-ins load when they are needed. Some pages may only load fonts from certain places though. To not have the
    // browser complain about every single one, a font without any letters goes first.
    let mayLoad = true;
    const later = options.fonts.filter(({ source }) => typeof source === "string");
    const scout = addFont({ family: "samepixels scout", source: "blank", range: NOTHING });
    scout.load().then(addLater, async () => {
        mayLoad = false;
        const names = [...new Set(later.map(({ source }) => source))];
        const data = (await bridge?.(names)) ?? [];
        const loaded = new Map(names.map((name, i) => [name, data[i] === undefined ? undefined : decode(data[i])]));
        for (const font of later)
            if (loaded.get(font.source))
                addUnlessTheirs(font, loaded.get(font.source));
    });
    let isAdded = false;
    function addLater() {
        if (!isAdded)
            for (const font of later)
                addUnlessTheirs(font);
        isAdded = true;
    }
    /** Asks the add-on for a font while the page's scripts wait, or has it change one. */
    function ask(path, font) {
        const request = new XMLHttpRequest();
        try {
            request.open(font ? "POST" : "GET", (origin === "file://" ? NOWHERE : origin) + options.path + path, false);
            request.overrideMimeType("text/plain; charset=x-user-defined");
            request.send(font);
        }
        catch {
            return undefined;
        }
        return request.status === 200 ? Uint8Array.from(request.responseText, (char) => char.charCodeAt(0)) : undefined;
    }
    /** Loads the stand-ins for a text at once. */
    const UNUSUAL = /[^\0-\xff\u2013\u2014\u2018-\u201e\u2022\u2026\u20ac\u2122]/;
    const loadedNow = new Set();
    function loadNow(font, text) {
        if (bolds.size && mayLoad && /\b(?:bold|[6-9]\d\d)\b[^,"]*\dpx/.test(font) && !check.call(document.fonts, font, text)) {
            load.call(document.fonts, font, text).catch(() => undefined);
            finishLoading();
        }
        if (!mayLoad || !UNUSUAL.test(text) || loadedNow.has(font + text))
            return;
        if (loadedNow.size > 5000)
            loadedNow.clear();
        loadedNow.add(font + text);
        addLater();
        load.call(document.fonts, font, text).catch(() => undefined);
        finishLoading();
    }
    /** Loads all stand-ins at once that the browser has started to load. Returns whether there were any. */
    function finishLoading() {
        if (!mayLoad || document.fonts.status !== "loading")
            return false;
        let isAny = false;
        for (const [face, description] of ours) {
            if (face.status !== "loading" || face === scout)
                continue;
            const data = ask(description.source);
            if (!data)
                return isAny;
            isAny = true;
            ours.delete(face);
            remove.call(document.fonts, face);
            addUnlessTheirs(description, data);
        }
        // For bold text, the browser would have made a font bold that it has already, without waiting for anything.
        const faces = bolds.size ? [...values.call(document.fonts)].filter((face) => !ours.has(face)) : [];
        for (const face of faces) {
            if (face.status !== "loading" || !css.isBoldVersion(face.weight))
                continue;
            const font = keyOf(face);
            const files = bolds.get(`${face.weight} ${font}`);
            if (!files || !faces.some((other) => other.status === "loaded" && css.boldWeight(other.weight) === face.weight && keyOf(other) === font))
                continue;
            bolds.delete(`${face.weight} ${font}`);
            const data = ask(options.boldNow, new TextEncoder().encode(JSON.stringify(files)));
            if (!data)
                continue;
            const { weight, style, stretch, unicodeRange, sizeAdjust, ascentOverride, descentOverride, lineGapOverride } = face;
            add.call(document.fonts, new Face(face.family, data, { weight, style, stretch, unicodeRange, sizeAdjust, ascentOverride, descentOverride, lineGapOverride }));
            isAny = true;
        }
        return isAny;
    }
    const keyOf = ({ family, style, stretch, unicodeRange }) => css.fontKey(family, style, stretch, unicodeRange);
    /** Whether there is text on the page that needs fonts from later on. */
    let hasUnusual = false;
    /**
     * What a script measures has to be right the first time, because some never measure again. An installed font would be there from the
     * start, so ours has to be there as well.
     */
    function measure(read) {
        flush();
        if (hasUnusual && !isAdded && mayLoad)
            addLater();
        let result = read();
        for (let tries = 0; tries < 3 && finishLoading(); tries++)
            result = read();
        return result;
    }
    /** For bold text, the browser would have loaded the font itself, and a page may wait for that. So that has to load as well. */
    function loadOriginals() {
        const faces = [...values.call(document.fonts)].filter((face) => !ours.has(face));
        const kind = ({ family, style, unicodeRange }, weight) => [family, style, unicodeRange, weight].join();
        const bold = new Set(faces.filter(({ status, weight }) => status !== "unloaded" && css.isBoldVersion(weight)).map((face) => kind(face, face.weight)));
        for (const face of bold.size ? faces : [])
            if (face.status === "unloaded" && bold.has(kind(face, css.boldWeight(face.weight))))
                face.load().catch(() => undefined);
    }
    if (isAlive)
        document.fonts.addEventListener("loading", loadOriginals);
    const readyOf = getter(FaceSet, "ready");
    patch(FaceSet, "ready", {
        get() {
            return readyOf.call(this).then(() => {
                loadOriginals();
                return readyOf.call(this);
            });
        },
    });
    // A script that goes through all fonts, for example to load every one of them, should not come across ours.
    function* visible(set) {
        for (const face of values.call(set))
            if (!isOurs(face))
                yield face;
    }
    patch(FaceSet, "size", { get() { return [...visible(this)].length; } });
    for (const name of ["values", "keys", Symbol.iterator])
        patch(FaceSet, name, { value: function () { return visible(this); } });
    patch(FaceSet, "entries", { value: function* () { for (const face of visible(this))
            yield [face, face]; } });
    patch(FaceSet, "has", { value: function (face) { return !isOurs(face) && has.call(this, face); } });
    patch(FaceSet, "forEach", {
        value: function (callback, self) {
            for (const face of visible(this))
                callback.call(self, face, face, this);
        },
    });
    // Fonts that scripts make get a bold version too, just like those in stylesheets.
    const boldVersions = new WeakMap();
    patch(window, "FontFace", {
        value: new Proxy(Face, {
            construct(target, [family, source, given], self) {
                const descriptors = given ?? {};
                const original = descriptors.weight || "normal";
                const change = (weight) => {
                    if (typeof source === "string")
                        return css.source(source, weight);
                    return source && mayLoad ? ask(weight ? `?${css.noteFor(weight)}` : "", source) : undefined;
                };
                const face = Reflect.construct(target, [family, change() ?? source, descriptors], self);
                const weight = css.boldWeight(original);
                const bold = weight && change(original);
                if (bold)
                    boldVersions.set(face, new Face(family, bold, { ...descriptors, weight }));
                return face;
            },
        }),
    });
    patch(FaceSet, "add", {
        value: function (face) {
            add.call(this, face);
            const bold = boldVersions.get(face);
            if (bold)
                add.call(this, bold);
            hasNewFonts = true;
            checkFonts();
            return this;
        },
    });
    patch(FaceSet, "delete", {
        value: function (face) {
            const bold = boldVersions.get(face);
            if (bold)
                remove.call(this, bold);
            return remove.call(this, face);
        },
    });
    patch(FaceSet, "clear", {
        value: function () {
            clear.call(this);
            if (this === document.fonts)
                for (const face of ours.keys())
                    add.call(this, face);
        },
    });
    // ---------------------------------------------------------------------------------------------------------- Stylesheets
    const base = new CSSStyleSheet();
    replaceSync.call(base, options.base);
    /** Keeps our stylesheet in a document or shadow root, whatever the page puts there. */
    for (const prototype of [Document.prototype, ShadowRoot.prototype]) {
        const native = Object.getOwnPropertyDescriptor(prototype, "adoptedStyleSheets")?.set;
        patch(prototype, "adoptedStyleSheets", {
            set(sheets) {
                native.call(this, [base, ...[...sheets].filter((sheet) => sheet !== base)]);
            },
        });
    }
    const adoptBase = (root) => {
        if (!root.adoptedStyleSheets.includes(base))
            root.adoptedStyleSheets = [...root.adoptedStyleSheets];
    };
    const SYNTHESIS = /font-synthesis/i;
    const changedText = (text, change) => {
        const result = change(text);
        takeNote();
        if (SYNTHESIS.test(text))
            saysMayBeBold = hasNewStyles = true;
        if (/@font-face/i.test(text))
            hasNewFonts = true;
        if (hasNewFonts || hasNewStyles || hasNewPlain)
            soon();
        return result;
    };
    let hasNewStyles = false;
    const seen = new WeakSet();
    /** The first layer that the browser hears of is the weakest, and that has to be ours. */
    const startsWithOurs = (rules) => rules[0] instanceof CSSLayerStatementRule && rules[0].nameList[0] === "samepixels";
    function putLayerFirst(sheet) {
        const rules = rulesOf.call(sheet);
        if (startsWithOurs(rules))
            return;
        insertRule.call(sheet, "@layer samepixels;", 0);
        seen.add(rules[0]);
    }
    /** A shorthand with a variable in it can only be read as a whole. */
    const WHOLE = { "font-family": "font", "-webkit-text-stroke-width": "-webkit-text-stroke" };
    /** What has to be different in declarations that the browser has read already. */
    function changesFor(style, rule) {
        const changes = [];
        const add = (name, value, priority) => {
            if (style.getPropertyValue(name) !== value)
                changes.push([name, value, priority]);
        };
        for (const name of style) {
            if (name === "font-synthesis-weight")
                saysMayBeBold = true;
            if (!name.startsWith("--") && !css.properties.has(name))
                continue;
            const property = style.getPropertyValue(name) ? name : (WHOLE[name] ?? name);
            const text = style.getPropertyValue(property);
            if (!text)
                continue;
            const priority = style.getPropertyPriority(property);
            add(property, (rule instanceof CSSStyleRule || priority ? css.plainCode(property, text, !!priority) : undefined) ?? css.value(property, text, () => around(rule)) ?? text, priority);
            const more = property.startsWith("-webkit-text-stroke") ? css.outline((name) => style.getPropertyValue(name)) : css.companion(property, text);
            for (const [name, value] of Object.entries(more ?? {}))
                add(name, value, priority);
        }
        return changes;
    }
    /**
     * Changes a rule where it is. Replacing it is no good, because the browser can't always put a rule into words: after
     * "padding: var(--space); padding-top: 0", it says nothing about the other sides.
     */
    function fixRule(rule) {
        const style = rule instanceof CSSStyleRule ? styleOf.call(rule) : rule.style;
        for (const change of changesFor(style, rule)) {
            style.setProperty(...change);
            if (/--samepixels-(?:plain|measuring),/.test(change[1]))
                css.notePlain(selectorsOf(rule), !!change[2]);
        }
        if (!style.getPropertyValue("font-family") && !style.getPropertyValue("font") && style.getPropertyValue("--samepixels-code"))
            style.removeProperty("--samepixels-code");
    }
    const around = (rule) => (rule ? [...around(rule.parentRule), rule instanceof CSSMediaRule ? rule.conditionText : ""] : []);
    function selectorsOf(rule) {
        return rule ? [...selectorsOf(rule.parentRule), ...(rule instanceof CSSStyleRule ? [rule.selectorText] : [])] : [];
    }
    /** Goes through rules that are part of the page already. Returns whether there are layers. */
    function fixRules(parent) {
        const isSheet = parent instanceof CSSStyleSheet;
        const rules = isSheet ? rulesOf.call(parent) : parent.cssRules;
        let hasLayers = false;
        for (let i = 0; i < rules.length; i++) {
            const rule = rules[i];
            if (rule instanceof CSSLayerBlockRule || rule instanceof CSSLayerStatementRule || (rule instanceof CSSImportRule && rule.layerName !== null))
                hasLayers = true;
            if (seen.has(rule))
                continue;
            if (rule instanceof CSSImportRule)
                fixSheet(rule.styleSheet);
            else if (rule instanceof CSSFontFaceRule) {
                hasNewFonts = true;
                const text = css.rule(rule.cssText);
                if (text !== rule.cssText) {
                    if (isSheet) {
                        deleteRule.call(parent, i);
                        insertRule.call(parent, text, i);
                    }
                    else {
                        parent.deleteRule(i);
                        insertIntoGroup.call(parent, text, i);
                    }
                }
            }
            else {
                if ("style" in rule && !(rule instanceof CSSPageRule))
                    fixRule(rule);
                if ("cssRules" in rule && fixRules(rule))
                    hasLayers = true;
            }
            seen.add(rules[i]);
        }
        return hasLayers;
    }
    function fixSheet(sheet) {
        if (!sheet)
            return;
        hasNewStyles = true;
        let rules;
        try {
            rules = rulesOf.call(sheet);
        }
        catch {
            // It is from another site, and has been changed on its way here.
        }
        const last = rules?.[rules.length - 1];
        if (!rules || (last instanceof CSSLayerBlockRule && last.name === "samepixels")) {
            hasNewFonts = true;
            if (!rules || last.cssRules.length)
                saysMayBeBold = true;
            return;
        }
        if (fixRules(sheet))
            putLayerFirst(sheet);
        takeNote();
    }
    const insertIntoGroup = CSSGroupingRule.prototype.insertRule;
    const insertIntoStyle = CSSStyleRule.prototype.insertRule;
    // Scripts that count rules don't get to see ours.
    const offset = (sheet) => (startsWithOurs(rulesOf.call(sheet)) ? 1 : 0);
    const views = new WeakMap();
    function withoutOurs(rules) {
        if (!startsWithOurs(rules))
            return rules;
        const view = views.get(rules) ??
            new Proxy(rules, {
                get(target, name) {
                    if (name === "length")
                        return target.length - 1;
                    if (name === "item")
                        return (index) => target.item(Number(index) + 1);
                    if (name === Symbol.iterator)
                        return () => [...target].slice(1).values();
                    if (typeof name === "string" && /^\d+$/.test(name))
                        return target[Number(name) + 1];
                    return Reflect.get(target, name);
                },
            });
        views.set(rules, view);
        return view;
    }
    for (const name of ["cssRules", "rules"])
        patch(CSSStyleSheet.prototype, name, { get() { return withoutOurs(rulesOf.call(this)); } });
    patch(CSSStyleSheet.prototype, "insertRule", {
        value: function (rule, index = 0) {
            const text = changedText(String(rule), css.rule);
            const before = offset(this);
            const at = insertRule.call(this, text, index + before) - before;
            if (/@layer/i.test(text))
                putLayerFirst(this);
            return at;
        },
    });
    for (const name of ["deleteRule", "removeRule"]) {
        patch(CSSStyleSheet.prototype, name, { value: function (index = 0) { deleteRule.call(this, index + offset(this)); } });
    }
    patch(CSSStyleSheet.prototype, "addRule", {
        value: function (selector = "undefined", style = "undefined", index) {
            this.insertRule(`${selector} { ${style} }`, index ?? this.cssRules.length);
            return -1;
        },
    });
    for (const [{ prototype }, native] of [[CSSGroupingRule, insertIntoGroup], [CSSStyleRule, insertIntoStyle]]) {
        patch(prototype, "insertRule", {
            value: function (rule, index) {
                return native.call(this, changedText(String(rule), css.rule), index);
            },
        });
    }
    for (const [name, native] of Object.entries({ replaceSync, replace })) {
        patch(CSSStyleSheet.prototype, name, {
            value: function (text) {
                return native.call(this, changedText(String(text), (text) => css.weakest(css.sheet(text))));
            },
        });
    }
    /** Rules that a script may be about to change. */
    const touched = new Set();
    for (const name of ["style", "styleMap"]) {
        const { get, set } = Object.getOwnPropertyDescriptor(CSSStyleRule.prototype, name) ?? {};
        const touch = (rule) => {
            if (rule.parentStyleSheet !== base)
                touched.add(rule);
            soon();
        };
        patch(CSSStyleRule.prototype, name, {
            get() {
                touch(this);
                return get.call(this);
            },
            set: set && function (value) {
                touch(this);
                set.call(this, value);
            },
        });
    }
    // ------------------------------------------------------------------------------------------------------ Single elements
    const held = new WeakMap();
    const holding = new WeakSet();
    /** Gives styles to an element without leaving a trace on it. */
    function hold(element, reason, styles, composite = "replace") {
        const all = held.get(element) ?? new Map();
        const text = styles ? composite + JSON.stringify(styles) : "";
        const before = all.get(reason);
        if ((before?.text ?? "") === text)
            return;
        before?.animation.cancel();
        all.delete(reason);
        if (styles) {
            const frames = Object.fromEntries(Object.entries(styles).map(([name, value]) => [name, [value, value]]));
            const animation = animate.call(element, frames, { duration: 0, fill: "both", composite });
            holding.add(animation);
            all.set(reason, { text, animation });
        }
        held.set(element, all);
    }
    // Pages and tests that stop all animations must not stop these.
    for (const prototype of [Element.prototype, Document.prototype, ShadowRoot.prototype]) {
        const native = prototype.getAnimations;
        patch(prototype, "getAnimations", {
            value: function (...args) {
                return native.apply(this, args).filter((animation) => !holding.has(animation));
            },
        });
    }
    /** A list of fonts the way it would be without ours. */
    const theirs = (text, alone) => {
        if (!text.includes('"samepixels '))
            return text;
        return text.replace(/(, )?"samepixels (\w+)"(?:, "samepixels \w+")*(, )?/g, (_, before, name, after) => {
            if (before && after)
                return before;
            return before || after ? "" : (alone ?? options.aliases[name] ?? "sans-serif");
        });
    };
    function fixInlineStyle(element) {
        const { style } = element;
        if (!style)
            return;
        // When someone edits text, the browser may write the fonts that it uses into the page.
        if (style.fontFamily.includes('"samepixels ') && !style.getPropertyPriority("font-family"))
            style.fontFamily = theirs(style.fontFamily, "");
        const styles = {};
        for (const [name, value, priority] of changesFor(style)) {
            if (priority)
                style.setProperty(name, value, priority);
            else if (name === "-webkit-text-stroke-width")
                styles["--samepixels-stroke"] = value; // animations can't change this one
            else
                styles[name.startsWith("--") ? name : name.replace(/-(\w)/g, (_, letter) => letter.toUpperCase())] = value;
        }
        takeNote();
        hold(element, "inline", Object.keys(styles).length ? styles : undefined);
    }
    /** Old attributes such as `<text font-family="sans-serif">` are weaker than any stylesheet, so ours may answer for them. */
    const attributes = new Set();
    function fixAttribute(element, name) {
        const value = element.getAttribute(name);
        if (!value || attributes.has(name + value))
            return;
        attributes.add(name + value);
        const changed = css.value("font-family", value);
        takeNote();
        if (changed)
            insertRule.call(base, `@layer samepixels { [${name}="${CSS.escape(value)}"] { font-family: ${changed} } }`, rulesOf.call(base).length);
    }
    const SPACING = { paddingBlock: "var(--samepixels-block, 0px)", paddingInlineStart: "var(--samepixels-start, 0px)", paddingInlineEnd: "var(--samepixels-end, 0px)" };
    const ARROW = ["Image", "Position", "Size", "Repeat", "Origin"];
    /** Whether a dropdown is drawn by us depends on the page's CSS, which can change. When it does, so does the space inside. */
    function fixArrows(selects) {
        for (const select of selects)
            hold(select, "arrow", undefined);
        const styles = selects.map((select) => {
            const style = computed(select);
            if (!style.getPropertyValue("--samepixels-arrow-image"))
                return undefined;
            // A picture that the page puts there is behind the arrow.
            const rest = (name) => (style.backgroundImage === "none" ? "" : `, ${style[`background${name}`]}`);
            return Object.fromEntries(ARROW.map((name) => [`background${name}`, `var(--samepixels-arrow-${name.toLowerCase()})${rest(name)}`]));
        });
        selects.forEach((select, i) => hold(select, "arrow", styles[i]));
    }
    const targets = (entries) => entries.map(({ target }) => target).filter(({ isConnected }) => isConnected);
    const dropdowns = [new ResizeObserver((entries) => fixArrows(targets(entries))), new ResizeObserver((entries) => fixArrows(targets(entries)))];
    /** An observer that changes sizes itself makes the browser complain, so that waits for the next frame. */
    const whenSizeChanges = (change) => new ResizeObserver((entries) => void requestAnimationFrame(() => change(targets(entries))));
    /** The scrollbar's thickness counts in the width of a text area, even without a scrollbar, and systems don't agree on it. */
    let excess;
    const measureScrollbar = () => {
        const probe = document.createElement("textarea");
        probe.style.cssText = "all: initial; position: absolute; overflow: auto; font-size: 0; padding: 0; border: 0";
        document.documentElement.append(probe);
        const width = widthOf(probe);
        probe.remove();
        return width - 15;
    };
    const areas = whenSizeChanges(fixAreas);
    function fixAreas(elements) {
        if (!elements.length)
            return;
        excess ??= measureScrollbar();
        if (!excess)
            return areas.disconnect();
        for (const area of elements)
            hold(area, "width", undefined);
        const free = elements.filter((area) => String(area.computedStyleMap().get("width")) === "auto");
        // Only if the scrollbar counts, which it doesn't where a flexbox or a grid decides the width.
        const before = free.map(widthOf);
        for (const area of free)
            hold(area, "width", { width: "max-content" });
        const after = free.map(widthOf);
        free.forEach((area, i) => hold(area, "width", before[i] === after[i] ? { width: `calc-size(max-content, size - ${excess}px)` } : undefined));
    }
    const CODE = options.css.code;
    /** Other elements that the page's rules give no font but "monospace". */
    const plain = new Set();
    let allPlain = `[style*="--samepixels-measuring"]`;
    /** The same without those that are inside of each other. There, only the outer one has an unusual size. */
    let plainElements = "";
    let hasNewPlain = false;
    /** Everything whose only font may be "monospace". */
    let monospace = `${CODE}, [style*="monospace" i]`;
    insertRule.call(base, "@layer samepixels { :not(*) { --samepixels-plain: monospace } :not(*) { --samepixels-plain: monospace; --samepixels-measuring: monospace } }", 0);
    const [marked, measured] = rulesOf.call(base)[0].cssRules;
    function addPlain(selector) {
        if (plain.has(selector))
            return;
        plain.add(selector);
        const all = `:is(${[...plain].join(", ")})`;
        allPlain = `${all}, [style*="--samepixels-measuring"]`;
        plainElements = `${all}:not(${all} *, ${CODE}, button, input, select, textarea)`;
        monospace = `${CODE}, [style*="monospace" i], ${plainElements}`;
        marked.selectorText = plainElements;
        hasNewPlain = true;
    }
    /** By how much the text in an element is larger or smaller than it seems to us, and how large it is. */
    const extra = new WeakMap();
    /** Chromium makes text smaller if its only font is "monospace". This way it still does, because it doesn't hear of the change. */
    function fixCode(element) {
        const family = element.style.fontFamily;
        const isCode = element.matches(monospace);
        const [more, size] = extra.get(element) ?? [0, 0];
        hold(element, "code", isCode && !family ? { fontFamily: "var(--samepixels-code, inherit)" } : undefined);
        const isPlain = isCode && (!family || family === "monospace");
        // Browsers can only add to a size.
        if (more < 0)
            hold(element, "size", { fontSize: `${size}px` });
        else
            hold(element, "size", more || isPlain ? { fontSize: `${more}px` } : undefined, "add");
    }
    /** But it makes text larger again inside of such an element, if it has another font, and that it can only do without the change. */
    const outerCode = new Set();
    const newOuterCode = new Set();
    const codeSizes = whenSizeChanges(fixCodeSizes);
    function innerCode(outer) {
        const nameOf = (element) => `${element.localName} ${element.getAttribute("class")}`;
        // Colored code can have thousands of elements, but only a few kinds.
        const kinds = new Map();
        return [...outer.querySelectorAll("*")].filter((element) => {
            if (element.matches(monospace))
                return true;
            const style = element.getAttribute("style");
            const parent = element.parentElement;
            const kind = `${nameOf(parent)}>${nameOf(element)}>${style?.includes("font") ? style : ""}`;
            const isOther = kinds.get(kind) ?? computed(element).fontFamily !== computed(parent).fontFamily;
            kinds.set(kind, isOther);
            return isOther;
        });
    }
    /** Text whose size changes smoothly must not do so because of us. Stopping one element can start those inside of it. */
    function stopMoving(outer) {
        for (const element of outer) {
            for (let round = 0; round < 50; round++) {
                const started = element.getAnimations({ subtree: true }).filter((animation) => animation instanceof CSSTransition && !animation.currentTime);
                if (!started.length)
                    break;
                for (const animation of started)
                    animation.cancel();
            }
        }
    }
    function fixCodeSizes(elements) {
        const outer = new Set();
        for (const element of elements) {
            outerCode.delete(element);
            let outermost = element;
            for (let next = element; next; next = outermost.parentElement?.closest(monospace))
                outermost = next;
            if (element.isConnected)
                outer.add(outermost);
        }
        const all = new Set();
        for (const element of outer) {
            outerCode.add(element);
            const inner = innerCode(element);
            if (inner.length)
                codeSizes.observe(element);
            if (inner.length || element.matches(allPlain))
                for (const each of [element, ...inner])
                    all.add(each);
        }
        if (!all.size)
            return;
        const canMove = [...all].some((element) => /[1-9]/.test(computed(element).transitionDuration));
        const sizes = () => {
            if (canMove)
                stopMoving(outer);
            return new Map([...all].map((element) => [element, parseFloat(computed(element).fontSize)]));
        };
        for (const element of all)
            for (const reason of ["code", "size", "inline"])
                hold(element, reason, undefined);
        const needsMarks = plain.size || [...all].some((element) => element.matches(allPlain));
        if (needsMarks)
            measured.selectorText = allPlain;
        const right = sizes();
        if (needsMarks)
            measured.selectorText = ":not(*)";
        for (const element of all) {
            fixCode(element);
            if (element.hasAttribute("style"))
                fixInlineStyle(element);
        }
        // What is right for one element can change the size of another one inside of it.
        for (let round = 0; round < 9; round++) {
            const wrong = new Map([...sizes()].map(([element, size]) => [element, right.get(element) - size]).filter(([, off]) => Math.abs(off) > 0.01));
            if (!wrong.size)
                return;
            for (const [element, off] of wrong) {
                let parent = element.parentElement;
                while (parent && !wrong.has(parent))
                    parent = parent.parentElement;
                if (parent)
                    continue;
                extra.set(element, [(extra.get(element)?.[0] ?? 0) + off, right.get(element)]);
                fixCode(element);
            }
        }
    }
    const SVG_TEXT = "svg text, svg text *";
    const allText = new Set();
    const newText = new Set();
    /** Color glyphs can't show a gradient, but the color in the middle of it. */
    function middleOf(paint, text) {
        const root = text.getRootNode();
        const next = (address) => (address?.includes("#") ? root.getElementById(address.slice(address.indexOf("#") + 1)) : null);
        let gradient = next(/^url\("(.*?)"\)/.exec(paint)?.[1]);
        // One gradient can take its colors from another one.
        for (let i = 0; i < 9 && gradient && !gradient.querySelector("stop"); i++)
            gradient = next(gradient.getAttribute("href") ?? gradient.getAttribute("xlink:href"));
        const colors = [...(gradient?.querySelectorAll("stop") ?? [])].map((stop) => computed(stop).stopColor);
        return colors.length ? `color-mix(in srgb, ${colors[0]}, ${colors[colors.length - 1]})` : undefined;
    }
    /** An outline can come from an attribute, a rule or an element further out, so it is easier to see what the text ends up with. */
    function fixOutlines(texts) {
        for (const text of texts)
            hold(text, "outline", undefined);
        const styles = texts.map((text) => {
            const middle = middleOf(computed(text).fill, text);
            const styles = { ...(middle && { fill: middle }), ...outlineOf(text) };
            return Object.keys(styles).length ? styles : undefined;
        });
        texts.forEach((text, i) => {
            hold(text, "outline", styles[i]);
            const drawing = text.closest("svg");
            if (drawing && styles[i])
                drawings.observe(drawing);
        });
    }
    function outlineOf(text) {
        const { fill, fillOpacity, strokeWidth, textShadow } = computed(text);
        const stroke = middleOf(computed(text).stroke, text) ?? computed(text).stroke;
        if (!/^[\w-]+\(/.test(stroke) || stroke.startsWith("url(") || !/^[\d.]+px$/.test(strokeWidth) || !parseFloat(strokeWidth))
            return undefined;
        if (fill === "none" || fillOpacity === "0")
            return undefined;
        // Shadows don't grow with the drawing.
        const { a = 1, b = 0, c = 0, d = 1 } = text.getScreenCTM?.() ?? {};
        const width = parseFloat(strokeWidth) * Math.sqrt(Math.abs(a * d - b * c));
        return { stroke: "none", textShadow: css.shadows(`${width}px`, stroke) + (textShadow === "none" ? "" : `, ${textShadow}`) };
    }
    const drawings = whenSizeChanges((all) => fixOutlines(all.flatMap((drawing) => [...drawing.querySelectorAll(SVG_TEXT)])));
    // --------------------------------------------------------------------------------------------------- Everything on a page
    /** A style attribute has to be looked at if it contains one of these. */
    const IN_STYLES = ["font", "--", "appearance", "hyphens", "all", "text-stroke", "text-rendering", ...Object.keys(options.css.colors)];
    const OTHERS = `select, textarea, style, link, ${SVG_TEXT}, ${IN_STYLES.map((text) => `[style*="${text}" i]`).join(", ")}, [font-family], font[face]`;
    const interesting = () => `${monospace}, ${OTHERS}`;
    const ATTRIBUTES = ["style", "class", "font-family", "face", "fill", "stroke", "stroke-width", "transform", "viewBox"];
    function fixElement(element) {
        if (element.matches("style, link")) {
            listen();
            fixSheet(element.sheet);
        }
        else if (element.matches("select")) {
            hold(element, "spacing", SPACING, "add");
            hold(element, "line", { lineHeight: "var(--samepixels-line, revert-layer)" });
            dropdowns[0].observe(element);
            dropdowns[1].observe(element, { box: "border-box" });
        }
        else if (element.matches("textarea")) {
            if (excess !== 0)
                areas.observe(element, { box: "border-box" });
        }
        else if (element.matches(monospace)) {
            fixCode(element);
            const outer = element.parentElement?.closest(monospace);
            if (outer)
                newOuterCode.add(outer);
            if (element.firstElementChild || !element.matches(CODE) || element.matches(allPlain))
                newOuterCode.add(element);
        }
        else if (element.matches(SVG_TEXT)) {
            newText.add(element);
        }
        if (element.hasAttribute("style") || held.get(element)?.has("inline"))
            fixInlineStyle(element);
        if (element.hasAttribute("font-family"))
            fixAttribute(element, "font-family");
        if (element.hasAttribute("face"))
            fixAttribute(element, "face");
    }
    function fixTree(root) {
        if (root instanceof Element && root.matches(interesting()))
            fixElement(root);
        if (root === document.body)
            hasNewStyles = true; // rules for the body can say something that matters to everything in it
        for (const element of root.querySelectorAll(interesting()))
            fixElement(element);
        // Shadow roots may come with the page's HTML, or from another document.
        const inside = (element) => element.shadowRoot ?? closed.get(element);
        for (const element of root instanceof Element ? [root, ...root.querySelectorAll("*")] : root.querySelectorAll("*")) {
            const shadow = inside(element);
            if (shadow)
                watch(shadow);
        }
    }
    function changed(records) {
        let read;
        const sheets = new Set();
        const parents = new Set();
        for (const { type, target, addedNodes, attributeName } of records) {
            const element = target instanceof Element ? target : target.parentElement;
            if (element && (type === "childList" || attributeName === "class"))
                parents.add(attributeName ? (element.parentElement ?? element) : element);
            if (type === "attributes") {
                if (attributeName !== "class")
                    fixElement(element);
                if (attributeName !== "face" && element instanceof SVGElement)
                    for (const text of element.querySelectorAll(SVG_TEXT))
                        newText.add(text);
            }
            else if (element?.localName === "style")
                sheets.add(element);
            if (type === "childList")
                for (const node of addedNodes)
                    if (node instanceof Element && node.isConnected)
                        fixTree(node);
            for (const node of isAdded || hasUnusual || type === "attributes" ? [] : type === "childList" ? addedNodes : [target]) {
                if (read?.contains(node))
                    continue;
                read = node;
                hasUnusual ||= UNUSUAL.test(node.textContent ?? "");
            }
        }
        for (const element of sheets)
            if (element.isConnected)
                fixElement(element);
        for (const parent of parents) {
            if (plain.size)
                for (const element of parent.querySelectorAll(plainElements))
                    fixElement(element);
            const outer = parent.closest(monospace);
            if (outer)
                newOuterCode.add(outer);
        }
    }
    /** What has to wait until all changes are in. */
    function settle() {
        if (hasNewStyles) {
            hasNewStyles = false;
            for (const element of outerCode)
                newOuterCode.add(element);
            for (const element of allText)
                if (element.isConnected || !allText.delete(element))
                    newText.add(element);
            const root = document.body ?? document.documentElement;
            if (root && saysMayBeBold && mayBeBold !== (computed(root).getPropertyValue("font-synthesis-weight") !== "none")) {
                mayBeBold = !mayBeBold;
                hasNewFonts = true;
            }
        }
        checkFonts();
        if (hasNewPlain) {
            hasNewPlain = false;
            for (const root of roots)
                for (const element of root.deref()?.querySelectorAll(allPlain) ?? [])
                    fixElement(element);
        }
        if (newOuterCode.size) {
            const elements = [...newOuterCode];
            newOuterCode.clear();
            fixCodeSizes(elements);
        }
        if (newText.size) {
            const texts = [...newText];
            newText.clear();
            for (const text of texts)
                allText.add(text);
            fixOutlines(texts);
        }
    }
    const observer = new MutationObserver((records) => {
        changed(records);
        settle();
    });
    /** Catches up with everything that a script has changed so far, before it measures anything. */
    function flush() {
        const records = observer.takeRecords();
        if (records.length)
            changed(records);
        if (touched.size) {
            const rules = [...touched];
            touched.clear();
            rules.forEach(fixRule);
            takeNote();
        }
        settle();
    }
    let isWaiting = false;
    function soon() {
        if (isWaiting)
            return;
        isWaiting = true;
        queueMicrotask(() => {
            isWaiting = false;
            flush();
        });
    }
    const watched = new WeakSet();
    const roots = new Set();
    function watch(root) {
        if ((root.ownerDocument ?? root) !== document)
            return; // it isn't on the page yet
        adoptBase(root);
        if (watched.has(root))
            return;
        watched.add(root);
        roots.add(new WeakRef(root));
        if (isAlive)
            observer.observe(root, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ATTRIBUTES });
        fixTree(root);
    }
    const closed = new WeakMap();
    patch(Element.prototype, "attachShadow", {
        value: function (init) {
            const root = attachShadow.call(this, init);
            closed.set(this, root);
            watch(root);
            return root;
        },
    });
    /** For pages that may not run scripts. There, nobody hears of changes, but the add-on calls this when they have loaded. */
    function catchUp() {
        if (isAlive)
            return;
        fixTree(document);
        settle();
        fixArrows([...document.querySelectorAll("select")]);
        fixAreas([...document.querySelectorAll("textarea")]);
    }
    let isEnding = false;
    const onEnd = (event) => {
        if (event.propertyName !== "font-size" || isEnding)
            return;
        isEnding = true;
        requestAnimationFrame(() => {
            isEnding = false;
            hasNewStyles = true;
            flush();
        });
    };
    // A stylesheet that was not changed on its way here is changed as soon as it has loaded.
    const onLoad = ({ target }) => {
        if (!(target instanceof HTMLLinkElement || target instanceof HTMLStyleElement))
            return;
        fixSheet(target.sheet);
        flush();
    };
    // If the page knows the checksum of a stylesheet that was changed on its way here, the browser refuses it. Then it has to load
    // again without the checksum, before the page hears of it. Switching it off and on makes it load again.
    const again = new WeakSet();
    const onError = (event) => {
        const link = event.target;
        if (!(link instanceof HTMLLinkElement) || !link.integrity || again.has(link))
            return;
        event.stopImmediatePropagation();
        again.add(link);
        const { integrity } = link;
        link.removeAttribute("integrity");
        link.disabled = true;
        link.disabled = false;
        link.setAttribute("integrity", integrity);
    };
    /** A page that starts over, as with "document.open()", loses all of its listeners. */
    function listen() {
        if (!isAlive)
            return;
        document.addEventListener("load", onLoad, true);
        document.addEventListener("error", onError, true);
        document.addEventListener("transitionend", onEnd, true);
    }
    // -------------------------------------------------------------------------------------------------------------- Scripts
    // A script may add something and measure it at once.
    const MEASURE = [
        [Element.prototype, "getBoundingClientRect getClientRects clientWidth clientHeight scrollWidth scrollHeight"],
        [HTMLElement.prototype, "offsetWidth offsetHeight offsetTop offsetLeft"],
        [Range.prototype, "getBoundingClientRect getClientRects"],
        [SVGGraphicsElement.prototype, "getBBox"],
        [SVGTextContentElement.prototype, "getComputedTextLength getSubStringLength getStartPositionOfChar getEndPositionOfChar getExtentOfChar"],
        [FaceSet, "check load"],
    ];
    for (const [prototype, names] of MEASURE) {
        for (const name of names.split(" ")) {
            const { get, value } = Object.getOwnPropertyDescriptor(prototype, name);
            if (get)
                patch(prototype, name, { get() { return measure(() => get.call(this)); } });
            else
                patch(prototype, name, { value: function (...args) { return measure(() => value.apply(this, args)); } });
        }
    }
    patch(window, "getComputedStyle", {
        value: function (...args) {
            return new Proxy(computed(...args), {
                get(target, name) {
                    const value = measure(() => Reflect.get(target, name));
                    if (typeof value === "string")
                        return theirs(value);
                    if (typeof value !== "function")
                        return value;
                    return (...args) => {
                        const result = measure(() => value.apply(target, args));
                        return typeof result === "string" ? theirs(result) : result;
                    };
                },
            });
        },
    });
    for (const { prototype } of [CanvasRenderingContext2D, OffscreenCanvasRenderingContext2D]) {
        const setFont = Object.getOwnPropertyDescriptor(prototype, "font").set;
        patch(prototype, "font", {
            set(value) {
                const changed = css.value("font", String(value));
                takeNote();
                setFont.call(this, changed ?? value);
            },
        });
        // What is on a canvas stays there, even if the right font arrives a moment later.
        const { fillText, measureText } = prototype;
        const prepare = (context, text) => {
            if (!context.font.includes("samepixels "))
                context.font = context.font; // no script has set one yet
            loadNow(context.font, String(text));
        };
        const LOOK = ["font", "textAlign", "textBaseline", "direction", "letterSpacing", "wordSpacing", "fontKerning", "fontStretch", "fontVariantCaps", "textRendering"];
        /**
         * Color glyphs can't show a gradient or a pattern, but they can cut themselves out of it. This draws them on layers that are just
         * large enough, and puts the first one on the canvas in the right color.
         */
        const paint = (context, color, [text, x, y], margin, strength, draw) => {
            const box = measureText.call(context, text);
            const place = context.getTransform();
            const corners = [-box.actualBoundingBoxLeft - margin, box.actualBoundingBoxRight + margin].flatMap((right) => [-box.actualBoundingBoxAscent - margin, box.actualBoundingBoxDescent + margin].map((down) => place.transformPoint({ x: +x + right, y: +y + down })));
            const range = (values, size) => [Math.max(0, Math.floor(Math.min(...values)) - 1), Math.min(size, Math.ceil(Math.max(...values)) + 1)];
            const [left, right] = range(corners.map(({ x }) => x), context.canvas.width);
            const [top, bottom] = range(corners.map(({ y }) => y), context.canvas.height);
            if (!(right > left && bottom > top))
                return;
            const layers = [0, 1].map(() => {
                const layer = new OffscreenCanvas(right - left, bottom - top).getContext("2d");
                Object.assign(layer, Object.fromEntries(LOOK.map((name) => [name, context[name]])));
                layer.setTransform(new DOMMatrix().translate(-left, -top).multiply(place));
                return layer;
            });
            draw(...layers);
            const [layer] = layers;
            const [canvas, everything] = [new Path2D(), new Path2D()];
            canvas.rect(left, top, right - left, bottom - top);
            everything.addPath(canvas, place.inverse());
            layer.globalCompositeOperation = "source-in";
            layer.fillStyle = color;
            layer.fill(everything);
            context.save();
            context.resetTransform();
            context.globalAlpha *= strength;
            context.drawImage(layer.canvas, left, top);
            context.restore();
        };
        patch(prototype, "measureText", { value: function (text) { prepare(this, text); return measureText.call(this, text); } });
        patch(prototype, "fillText", {
            value: function (...args) {
                prepare(this, args[0]);
                if (typeof this.fillStyle === "string")
                    fillText.apply(this, args);
                else
                    paint(this, this.fillStyle, args, 0, 1, (layer) => layer.fillText(...args));
            },
        });
        patch(prototype, "strokeText", {
            value: function (...args) {
                const [text, x, y, ...rest] = args;
                prepare(this, text);
                // An outline is everything that a letter covers when it moves around a little, without the part that it always covers. With so
                // many copies, the soft edges on both sides make it about a pixel wider. A line that is thinner than that has to be fainter.
                const { a, b, c, d } = this.getTransform();
                const scale = Math.sqrt(Math.abs(a * d - b * c)) || 1;
                const width = Math.max(1, this.lineWidth * scale - 1);
                const around = css.around(width / scale);
                const strength = Math.min(1, (this.lineWidth * scale) / (width + 1));
                paint(this, this.strokeStyle, args, this.lineWidth, strength, (outline, inside) => {
                    for (const [right, down] of around)
                        outline.fillText(text, +x + right, +y + down, ...rest);
                    inside.fillText(text, x, y, ...rest);
                    inside.globalCompositeOperation = "destination-in";
                    for (const [right, down] of around)
                        inside.fillText(text, +x + right, +y + down, ...rest);
                    outline.save();
                    outline.resetTransform();
                    outline.globalCompositeOperation = "destination-out";
                    outline.drawImage(inside.canvas, 0, 0);
                    outline.restore();
                });
            },
        });
    }
    listen();
    watch(document);
}
