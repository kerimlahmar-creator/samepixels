"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.changeNetwork = changeNetwork;
/** Changes fonts, stylesheets and SVG images on their way from the network to the page. */
const node_crypto_1 = require("node:crypto");
const promises_1 = require("node:fs/promises");
const node_url_1 = require("node:url");
const rewrite_1 = require("./css/rewrite");
const convert_1 = require("./font/convert");
const standins_1 = require("./standins");
const svg_1 = require("./svg");
async function changeNetwork(context, page, offline = false) {
    // Whatever we load for a page doesn't come through the browser, which would not care whether the page is offline.
    let isOffline = offline;
    const { setOffline } = context;
    context.setOffline = async (offline) => {
        isOffline = offline;
        await setOffline.call(context, offline);
    };
    const problems = new Map();
    /**
     * The fonts as they came from the network, and which versions of them a page has got. It may ask for the regular one and the bold one,
     * which only counts as one request, because without us it would be one.
     */
    const originals = new Map();
    function originalOf(request) {
        const url = request.url().replace(standins_1.NOTE, "");
        const original = originals.get(url);
        return original?.versions.has(url !== request.url()) === false ? original.body : undefined;
    }
    /** Answers a request with a changed version of what it asked for. */
    async function answer(route, options) {
        const request = route.request();
        if (options && (options.status ?? options.response?.status() ?? 200) !== 200)
            return route.fulfill(options);
        const url = request.url().replace(standins_1.NOTE, "");
        const bold = (0, standins_1.boldFrom)(request.url());
        const known = options ? await bodyOf(options) : originalOf(request);
        const response = options?.response ?? (known || isFile(request) ? undefined : await route.fetch({ url }));
        if (!options && response && !response.ok())
            return route.fulfill({ response });
        const body = known ?? (response ? await response.body() : await (0, promises_1.readFile)((0, node_url_1.fileURLToPath)(url)));
        const headers = { ...response?.headers(), ...lowerCase(options?.headers) };
        if (options?.contentType)
            headers["content-type"] = options.contentType;
        delete headers["content-length"];
        delete headers["content-encoding"];
        if (!response)
            headers["access-control-allow-origin"] ??= "*";
        if (request.resourceType() === "font") {
            if (originals.size >= ENOUGH)
                originals.clear();
            if (originalOf(request) === body)
                originals.get(url).versions.add(bold !== undefined);
            else
                originals.set(url, { body, versions: new Set([bold !== undefined]) });
            await route.fulfill({ status: 200, headers: { ...headers, "content-type": "font/ttf" }, body: convert(url, body, bold) });
        }
        else {
            const isSheet = request.resourceType() === "stylesheet";
            const text = decode(body, headers["content-type"]);
            if (!isSheet && !/<(?:[\w-]+:)?svg[\s>]/.test(text))
                return route.fulfill({ status: 200, headers, body }); // another kind of image
            headers["content-type"] = `${isSheet ? "text/css" : "image/svg+xml"}; charset=utf-8`;
            const base = response?.url() || url;
            await route.fulfill({ status: 200, headers, body: isSheet ? changeSheet(base === url ? text : absolute(text, base), base, page.css, embed) : (0, svg_1.changeImage)(text, page, embed) });
        }
    }
    function convert(url, body, bold) {
        try {
            return convertOnce(body, bold);
        }
        catch (error) {
            problems.set(url.startsWith("data:") ? "a font inside the page's CSS" : url, error.message);
            return body;
        }
    }
    const embed = (address, note) => `data:font/ttf;base64,${convert(address, bytesOf(address), (0, standins_1.boldFrom)(`?${note}`)).toString("base64")}`;
    /** What the pages ask us for: our own fonts, and new versions of fonts that only exist inside a page. */
    function ownFile(request, path) {
        const bold = (0, standins_1.boldFrom)(request.url());
        const sent = request.postDataBuffer();
        if (sent && path === standins_1.BOLD_NOW) {
            const addresses = JSON.parse(sent.toString());
            const address = addresses.find((address) => originals.has(address.replace(standins_1.NOTE, "")));
            return address === undefined ? undefined : convert(address, originals.get(address.replace(standins_1.NOTE, "")).body, (0, standins_1.boldFrom)(address));
        }
        if (sent)
            return convert("a font that a script made", sent, bold);
        return path.startsWith("data:") ? convert(path, bytesOf(path), bold) : (0, standins_1.standInFile)(path, bold);
    }
    const own = async (route, request) => {
        try {
            const { pathname } = new URL(request.url());
            const at = pathname.indexOf(standins_1.PATH);
            if (at >= 0) {
                const path = decodeURIComponent(pathname.slice(at + standins_1.PATH.length));
                const body = ownFile(request, path);
                const headers = { "access-control-allow-origin": "*", "cache-control": "max-age=3600" };
                if (body)
                    await route.fulfill({ contentType: "font/ttf", headers, body });
                else
                    await (path === standins_1.BOLD_NOW ? route.fulfill({ status: 204, headers }) : route.abort()); // nothing that a page has to complain about
            }
            else if (needsChange(request) && !isOffline)
                await answer(route, undefined);
            else
                await route.fallback();
        }
        catch {
            // Either the page is gone, or the server can't be reached. The browser reports that better than we can.
            await route.fallback().catch(() => undefined);
        }
    };
    const wrappers = new WeakMap();
    /** A test's own handlers come before ours, so whatever they answer has to pass through here as well. */
    function wrap(handler, times = Infinity) {
        const wrapper = (route, request) => {
            // Some requests are nothing that a test should have to know about, so they don't count either.
            if (request.url().includes(standins_1.PATH) || originalOf(request) || times < 1)
                return route.fallback();
            times--;
            if (!needsChange(request))
                return handler(route, request);
            const changed = passThrough(route);
            return handler(changed, changed.request());
        };
        wrappers.set(handler, [...(wrappers.get(handler) ?? []), wrapper]);
        return wrapper;
    }
    function passThrough(route) {
        const address = route.request().url();
        const url = address.replace(standins_1.NOTE, "");
        const note = standins_1.NOTE.exec(address)?.[0].slice(1);
        const request = note ? replace(route.request(), { url: () => url }) : route.request();
        const withNote = (options) => (note && options?.url ? { ...options, url: `${options.url}${options.url.includes("?") ? "&" : "?"}${note}` } : options);
        return replace(route, {
            request: () => request,
            fetch: (options) => route.fetch({ url, ...options }),
            fulfill: (options = {}) => answer(route, options),
            fallback: (options) => route.fallback(withNote(options)),
            // This one goes straight to the network, past all other handlers.
            continue: async (options) => {
                if (isFile(request))
                    return answer(route, undefined);
                const response = isOffline ? undefined : await route.fetch({ url, ...options }).catch(() => undefined);
                return response ? answer(route, { response }) : route.continue(withNote(options));
            },
        });
    }
    const { route: nativeRoute } = context;
    const addOwn = () => nativeRoute.call(context, "**/*", own);
    function wrapRoutes(target) {
        const { route, unroute, unrouteAll } = target;
        target.route = (url, handler, { times, ...options } = {}) => {
            originals.clear(); // the test may have other answers now
            return route.call(target, withNoted(url), wrap(handler, times), options);
        };
        target.unroute = async (url, handler) => {
            originals.clear();
            for (const each of handler ? (wrappers.get(handler) ?? [handler]) : [undefined])
                await unroute.call(target, withNoted(url), each);
        };
        target.unrouteAll = async (options) => {
            await unrouteAll.call(target, options);
            if (target === context)
                await addOwn();
        };
    }
    await addOwn();
    wrapRoutes(context);
    for (const page of context.pages())
        wrapRoutes(page);
    context.on("page", (page) => wrapRoutes(page));
    // What a service worker answers itself never comes past here.
    const letFontsPass = (worker) => void worker.evaluate(leaveFontsAlone, standins_1.PATH).catch(() => undefined);
    context.serviceWorkers().forEach(letFontsPass);
    context.on("serviceworker", letFontsPass);
    return { problems };
}
/** Runs inside a service worker, and sends fonts to the network as if the worker wasn't there. Without a network, it may answer. */
function leaveFontsAlone(path) {
    const { prototype } = globalThis.FetchEvent;
    const { respondWith } = prototype;
    prototype.respondWith = function (answer) {
        const { destination, url } = this.request;
        if (!url.includes(path) && (destination !== "font" || !navigator.onLine))
            return respondWith.call(this, answer);
        Promise.resolve(answer).catch(() => undefined);
    };
}
/** An object that does some things in another way. */
function replace(object, changes) {
    return new Proxy(object, {
        get(target, property) {
            if (Object.hasOwn(changes, property))
                return changes[property];
            const value = Reflect.get(target, property, target);
            return typeof value === "function" ? value.bind(target) : value;
        },
    });
}
const matchers = new Map();
/** What a test wants to happen to a font should happen to its bold version too, which has a slightly longer address. */
function withNoted(url) {
    if (!url)
        return url;
    if (typeof url === "string")
        return /^[a-z]+:\/\/[^/]*$/i.test(url) ? url : `${url}{,?${standins_1.BOLD_NOTE}=*,&${standins_1.BOLD_NOTE}=*}`;
    const key = url instanceof RegExp ? String(url) : url;
    let matcher = matchers.get(key);
    if (!matcher) {
        const matches = typeof url === "function" ? url : ({ href }) => url.test(href);
        matcher = (address) => matches(new URL(address.href.replace(standins_1.NOTE, "")));
        matchers.set(key, matcher);
    }
    return matcher;
}
const isFile = (request) => request.url().startsWith("file:");
function needsChange(request) {
    const type = request.resourceType();
    if (type === "font")
        return true;
    if (type === "image")
        return /^[^?#]*\.svg(?:[?#]|$)/i.test(request.url());
    // A stylesheet from another site may come with a checksum, and then it has to stay as it is. The page can change that kind later.
    return type === "stylesheet" && !request.headers()["origin"];
}
async function bodyOf({ body, json, path, response }) {
    if (body !== undefined)
        return Buffer.from(body);
    if (json !== undefined)
        return Buffer.from(JSON.stringify(json));
    if (path !== undefined)
        return (0, promises_1.readFile)(path);
    return response ? undefined : Buffer.alloc(0);
}
/** The bytes in a `data:` address. */
function bytesOf(address) {
    const comma = address.indexOf(",");
    const data = decodeURIComponent(address.slice(comma + 1));
    return /;\s*base64\s*$/i.test(address.slice(0, comma)) ? Buffer.from(data, "base64") : Buffer.from(data, "latin1");
}
const lowerCase = (headers = {}) => Object.fromEntries(Object.entries(headers).map(([name, value]) => [name.toLowerCase(), value]));
const fonts = new Map();
const ENOUGH = 200;
/** Tests load the same few fonts again and again. */
function convertOnce(file, bold) {
    const key = `${(0, node_crypto_1.createHash)("sha1").update(file).digest("base64")} ${bold}`;
    let font = fonts.get(key);
    if (!font) {
        font = (0, convert_1.convertFont)(file, bold) ?? file;
        if (fonts.size >= ENOUGH)
            fonts.clear();
        fonts.set(key, font);
    }
    return font;
}
function changeSheet(text, base, options, embed) {
    const local = Object.fromEntries(Object.entries(options.local).map(([name, file]) => [name, standins_1.PATH + file]));
    const css = (0, rewrite_1.cssRewriter)({ ...options, local }, embed);
    const changed = css.weakest(css.sheet(text));
    const hidden = [...css.families].map((family) => {
        const name = family.replace(/["\\]/g, "\\$&").replace(/\n/g, " ");
        return `@font-face{font-family:"${name}";font-stretch:200%;unicode-range:U+10FFFE;src:url("${standins_1.PATH}blank")}`;
    });
    // The page can't look into a stylesheet from another site, but it can see the names of all fonts.
    const bolds = [...css.bolds].map(([key, files]) => [key, files.map((file) => (URL.canParse(file, base) ? new URL(file, base).href : file))]);
    const note = css.plain.size || bolds.length ? encodeURIComponent(JSON.stringify({ plain: [...css.plain].join(","), bolds })) : "";
    if (note)
        hidden.push(`@font-face{font-family:"samepixels:${note}";unicode-range:U+10FFFE;src:url("${standins_1.PATH}blank")}`);
    // The layer at the end tells the page that this stylesheet is done, and whether it says anything about making fonts bold.
    return `${changed}\n${hidden.join("\n")}\n@layer samepixels{${/font-synthesis/i.test(text) ? "font-synthesis{}" : ""}}`;
}
const ADDRESS = /\/\*[^]*?\*\/|(\burl\(\s*|@import\s+)("(?:\\[^]|[^"\\])*"|'(?:\\[^]|[^'\\])*'|(?<=\(\s*)[^"'()\s]+)|"(?:\\[^]|[^"\\])*"|'(?:\\[^]|[^'\\])*'/gi;
/** After a redirect, the addresses in a stylesheet start from where it ended up, and the browser doesn't know where that is. */
function absolute(css, base) {
    return css.replace(ADDRESS, (whole, start, address) => {
        const relative = address?.replace(/^(["'])([^]*)\1$/, "$2");
        return start && relative && !relative.startsWith("#") && URL.canParse(relative, base) ? `${start}"${new URL(relative, base).href}"` : whole;
    });
}
/** https://drafts.csswg.org/css-syntax/#input-byte-stream */
function decode(body, contentType = "") {
    const named = /charset\s*=\s*"?([\w-]+)/i.exec(contentType)?.[1] ?? /^@charset "([^"]+)";/.exec(body.toString("latin1", 0, 100))?.[1];
    const mark = body[0] === 0xfe && body[1] === 0xff ? "utf-16be" : body[0] === 0xff && body[1] === 0xfe ? "utf-16le" : body[0] === 0xef && body[1] === 0xbb ? "utf-8" : undefined;
    try {
        return new TextDecoder(mark ?? named ?? "utf-8").decode(body);
    }
    catch {
        return new TextDecoder().decode(body);
    }
}
