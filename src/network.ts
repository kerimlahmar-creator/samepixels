/** Changes fonts, stylesheets and SVG images on their way from the network to the page. */
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import type { BrowserContext, Page, Request, Route, Worker } from "@playwright/test";
import { type CssOptions, cssRewriter, type Embed } from "./css/rewrite";
import { type Bold, convertFont } from "./font/convert";
import type { PageOptions, SheetNote } from "./page/runtime";
import { BOLD_NOTE, BOLD_NOW, boldFrom, NOTE, PATH, standInFile } from "./standins";
import { changeImage } from "./svg";

type Handler = Parameters<BrowserContext["route"]>[1];
type Matcher = Parameters<BrowserContext["route"]>[0];
type Fulfillment = NonNullable<Parameters<Route["fulfill"]>[0]>;
interface Routed {
  route(url: Matcher, handler: Handler, options?: { times?: number }): Promise<unknown>;
  unroute(url: Matcher, handler?: Handler): Promise<void>;
  unrouteAll(options?: { behavior?: "wait" | "ignoreErrors" | "default" }): Promise<void>;
}
type Continuation = Parameters<Route["continue"]>[0];

export interface Network {
  /** Fonts that could not be converted, and why. */
  problems: Map<string, string>;
}

export async function changeNetwork(context: BrowserContext, page: PageOptions, offline = false): Promise<Network> {
  // Whatever we load for a page doesn't come through the browser, which would not care whether the page is offline.
  let isOffline = offline;
  const { setOffline } = context;
  context.setOffline = async (offline) => {
    isOffline = offline;
    await setOffline.call(context, offline);
  };

  const problems = new Map<string, string>();
  /**
   * The fonts as they came from the network, and which versions of them a page has got. It may ask for the regular one and the bold one,
   * which only counts as one request, because without us it would be one.
   */
  const originals = new Map<string, { body: Buffer; versions: Set<boolean> }>();
  function originalOf(request: Request): Buffer | undefined {
    const url = request.url().replace(NOTE, "");
    const original = originals.get(url);
    return original?.versions.has(url !== request.url()) === false ? original.body : undefined;
  }

  /** Answers a request with a changed version of what it asked for. */
  async function answer(route: Route, options: Fulfillment | undefined): Promise<void> {
    const request = route.request();
    if (options && (options.status ?? options.response?.status() ?? 200) !== 200) return route.fulfill(options);
    const url = request.url().replace(NOTE, "");
    const bold = boldFrom(request.url());
    const known = options ? await bodyOf(options) : originalOf(request);
    const response = options?.response ?? (known || isFile(request) ? undefined : await route.fetch({ url }));
    if (!options && response && !response.ok()) return route.fulfill({ response });

    const body = known ?? (response ? await response.body() : await readFile(fileURLToPath(url)));
    const headers = { ...response?.headers(), ...lowerCase(options?.headers) };
    if (options?.contentType) headers["content-type"] = options.contentType;
    delete headers["content-length"];
    delete headers["content-encoding"];
    if (!response) headers["access-control-allow-origin"] ??= "*";
    if (request.resourceType() === "font") {
      if (originals.size >= ENOUGH) originals.clear();
      if (originalOf(request) === body) originals.get(url)!.versions.add(bold !== undefined);
      else originals.set(url, { body, versions: new Set([bold !== undefined]) });
      await route.fulfill({ status: 200, headers: { ...headers, "content-type": "font/ttf" }, body: convert(url, body, bold) });
    } else {
      const isSheet = request.resourceType() === "stylesheet";
      const text = decode(body, headers["content-type"]);
      if (!isSheet && !/<(?:[\w-]+:)?svg[\s>]/.test(text)) return route.fulfill({ status: 200, headers, body }); // another kind of image
      headers["content-type"] = `${isSheet ? "text/css" : "image/svg+xml"}; charset=utf-8`;
      const base = response?.url() || url;
      await route.fulfill({ status: 200, headers, body: isSheet ? changeSheet(base === url ? text : absolute(text, base), base, page.css, embed) : changeImage(text, page, embed) });
    }
  }

  function convert(url: string, body: Buffer, bold: Bold | undefined): Buffer {
    try {
      return convertOnce(body, bold);
    } catch (error) {
      problems.set(url.startsWith("data:") ? "a font inside the page's CSS" : url, (error as Error).message);
      return body;
    }
  }

  const embed: Embed = (address, note) => `data:font/ttf;base64,${convert(address, bytesOf(address), boldFrom(`?${note}`)).toString("base64")}`;

  /** What the pages ask us for: our own fonts, and new versions of fonts that only exist inside a page. */
  function ownFile(request: Request, path: string): Buffer | undefined {
    const bold = boldFrom(request.url());
    const sent = request.postDataBuffer();
    if (sent && path === BOLD_NOW) {
      const addresses = JSON.parse(sent.toString()) as string[];
      const address = addresses.find((address) => originals.has(address.replace(NOTE, "")));
      return address === undefined ? undefined : convert(address, originals.get(address.replace(NOTE, ""))!.body, boldFrom(address));
    }
    if (sent) return convert("a font that a script made", sent, bold);
    return path.startsWith("data:") ? convert(path, bytesOf(path), bold) : standInFile(path, bold);
  }

  const own: Handler = async (route, request) => {
    try {
      const { pathname } = new URL(request.url());
      const at = pathname.indexOf(PATH);
      if (at >= 0) {
        const path = decodeURIComponent(pathname.slice(at + PATH.length));
        const body = ownFile(request, path);
        const headers = { "access-control-allow-origin": "*", "cache-control": "max-age=3600" };
        if (body) await route.fulfill({ contentType: "font/ttf", headers, body });
        else await (path === BOLD_NOW ? route.fulfill({ status: 204, headers }) : route.abort()); // nothing that a page has to complain about
      } else if (needsChange(request) && !isOffline) await answer(route, undefined);
      else await route.fallback();
    } catch {
      // Either the page is gone, or the server can't be reached. The browser reports that better than we can.
      await route.fallback().catch(() => undefined);
    }
  };

  const wrappers = new WeakMap<Handler, Handler[]>();
  /** A test's own handlers come before ours, so whatever they answer has to pass through here as well. */
  function wrap(handler: Handler, times = Infinity): Handler {
    const wrapper: Handler = (route, request) => {
      // Some requests are nothing that a test should have to know about, so they don't count either.
      if (request.url().includes(PATH) || originalOf(request) || times < 1) return route.fallback();
      times--;
      if (!needsChange(request)) return handler(route, request);
      const changed = passThrough(route);
      return handler(changed, changed.request());
    };
    wrappers.set(handler, [...(wrappers.get(handler) ?? []), wrapper]);
    return wrapper;
  }

  function passThrough(route: Route): Route {
    const address = route.request().url();
    const url = address.replace(NOTE, "");
    const note = NOTE.exec(address)?.[0].slice(1);
    const request = note ? replace(route.request(), { url: () => url }) : route.request();
    const withNote = (options: Continuation) => (note && options?.url ? { ...options, url: `${options.url}${options.url.includes("?") ? "&" : "?"}${note}` } : options);
    return replace(route, {
      request: () => request,
      fetch: (options) => route.fetch({ url, ...options }),
      fulfill: (options = {}) => answer(route, options),
      fallback: (options) => route.fallback(withNote(options)),
      // This one goes straight to the network, past all other handlers.
      continue: async (options) => {
        if (isFile(request)) return answer(route, undefined);
        const response = isOffline ? undefined : await route.fetch({ url, ...options }).catch(() => undefined);
        return response ? answer(route, { response }) : route.continue(withNote(options));
      },
    });
  }

  const { route: nativeRoute } = context as Routed;
  const addOwn = () => nativeRoute.call(context, "**/*", own);
  function wrapRoutes(target: Routed): void {
    const { route, unroute, unrouteAll } = target;
    target.route = (url, handler, { times, ...options } = {}) => {
      originals.clear(); // the test may have other answers now
      return route.call(target, withNoted(url), wrap(handler, times), options);
    };
    target.unroute = async (url, handler) => {
      originals.clear();
      for (const each of handler ? (wrappers.get(handler) ?? [handler]) : [undefined]) await unroute.call(target, withNoted(url), each);
    };
    target.unrouteAll = async (options) => {
      await unrouteAll.call(target, options);
      if (target === (context as Routed)) await addOwn();
    };
  }
  await addOwn();
  wrapRoutes(context as Routed);
  for (const page of context.pages()) wrapRoutes(page as Routed);
  context.on("page", (page: Page) => wrapRoutes(page as Routed));

  // What a service worker answers itself never comes past here.
  const letFontsPass = (worker: Worker) => void worker.evaluate(leaveFontsAlone, PATH).catch(() => undefined);
  context.serviceWorkers().forEach(letFontsPass);
  context.on("serviceworker", letFontsPass);
  return { problems };
}

interface FetchEvent {
  request: globalThis.Request;
  respondWith(answer: unknown): void;
}
/** Runs inside a service worker, and sends fonts to the network as if the worker wasn't there. Without a network, it may answer. */
function leaveFontsAlone(path: string): void {
  const { prototype } = (globalThis as unknown as { FetchEvent: { prototype: FetchEvent } }).FetchEvent;
  const { respondWith } = prototype;
  prototype.respondWith = function (this: FetchEvent, answer) {
    const { destination, url } = this.request;
    if (!url.includes(path) && (destination !== "font" || !navigator.onLine)) return respondWith.call(this, answer);
    Promise.resolve(answer).catch(() => undefined);
  };
}

/** An object that does some things in another way. */
function replace<T extends object>(object: T, changes: Partial<T>): T {
  return new Proxy(object, {
    get(target, property) {
      if (Object.hasOwn(changes, property)) return changes[property as keyof T];
      const value: unknown = Reflect.get(target, property, target);
      return typeof value === "function" ? (value.bind(target) as unknown) : value;
    },
  });
}

const matchers = new Map<unknown, Matcher>();
/** What a test wants to happen to a font should happen to its bold version too, which has a slightly longer address. */
function withNoted(url: Matcher): Matcher {
  if (!url) return url;
  if (typeof url === "string") return /^[a-z]+:\/\/[^/]*$/i.test(url) ? url : `${url}{,?${BOLD_NOTE}=*,&${BOLD_NOTE}=*}`;
  const key = url instanceof RegExp ? String(url) : url;
  let matcher = matchers.get(key);
  if (!matcher) {
    const matches = typeof url === "function" ? url : ({ href }: URL) => url.test(href);
    matcher = (address: URL) => matches(new URL(address.href.replace(NOTE, "")));
    matchers.set(key, matcher);
  }
  return matcher;
}

const isFile = (request: Request) => request.url().startsWith("file:");

function needsChange(request: Request): boolean {
  const type = request.resourceType();
  if (type === "font") return true;
  if (type === "image") return /^[^?#]*\.svg(?:[?#]|$)/i.test(request.url());
  // A stylesheet from another site may come with a checksum, and then it has to stay as it is. The page can change that kind later.
  return type === "stylesheet" && !request.headers()["origin"];
}

async function bodyOf({ body, json, path, response }: Fulfillment): Promise<Buffer | undefined> {
  if (body !== undefined) return Buffer.from(body as string);
  if (json !== undefined) return Buffer.from(JSON.stringify(json));
  if (path !== undefined) return readFile(path);
  return response ? undefined : Buffer.alloc(0);
}

/** The bytes in a `data:` address. */
function bytesOf(address: string): Buffer {
  const comma = address.indexOf(",");
  const data = decodeURIComponent(address.slice(comma + 1));
  return /;\s*base64\s*$/i.test(address.slice(0, comma)) ? Buffer.from(data, "base64") : Buffer.from(data, "latin1");
}

const lowerCase = (headers: Record<string, string> = {}) =>
  Object.fromEntries(Object.entries(headers).map(([name, value]) => [name.toLowerCase(), value]));

const fonts = new Map<string, Buffer>();
const ENOUGH = 200;

/** Tests load the same few fonts again and again. */
function convertOnce(file: Buffer, bold: Bold | undefined): Buffer {
  const key = `${createHash("sha1").update(file).digest("base64")} ${bold}`;
  let font = fonts.get(key);
  if (!font) {
    font = convertFont(file, bold) ?? file;
    if (fonts.size >= ENOUGH) fonts.clear();
    fonts.set(key, font);
  }
  return font;
}

function changeSheet(text: string, base: string, options: CssOptions, embed: Embed): string {
  const local = Object.fromEntries(Object.entries(options.local).map(([name, file]) => [name, PATH + file]));
  const css = cssRewriter({ ...options, local }, embed);
  const changed = css.weakest(css.sheet(text));
  const hidden = [...css.families].map((family) => {
    const name = family.replace(/["\\]/g, "\\$&").replace(/\n/g, " ");
    return `@font-face{font-family:"${name}";font-stretch:200%;unicode-range:U+10FFFE;src:url("${PATH}blank")}`;
  });
  // The page can't look into a stylesheet from another site, but it can see the names of all fonts.
  const bolds = [...css.bolds].map(([key, files]): SheetNote["bolds"][number] => [key, files.map((file) => (URL.canParse(file, base) ? new URL(file, base).href : file))]);
  const note = css.plain.size || bolds.length ? encodeURIComponent(JSON.stringify({ plain: [...css.plain].join(","), bolds } satisfies SheetNote)) : "";
  if (note) hidden.push(`@font-face{font-family:"samepixels:${note}";unicode-range:U+10FFFE;src:url("${PATH}blank")}`);
  // The layer at the end tells the page that this stylesheet is done, and whether it says anything about making fonts bold.
  return `${changed}\n${hidden.join("\n")}\n@layer samepixels{${/font-synthesis/i.test(text) ? "font-synthesis{}" : ""}}`;
}

const ADDRESS = /\/\*[^]*?\*\/|(\burl\(\s*|@import\s+)("(?:\\[^]|[^"\\])*"|'(?:\\[^]|[^'\\])*'|(?<=\(\s*)[^"'()\s]+)|"(?:\\[^]|[^"\\])*"|'(?:\\[^]|[^'\\])*'/gi;
/** After a redirect, the addresses in a stylesheet start from where it ended up, and the browser doesn't know where that is. */
function absolute(css: string, base: string): string {
  return css.replace(ADDRESS, (whole, start: string | undefined, address: string) => {
    const relative = address?.replace(/^(["'])([^]*)\1$/, "$2");
    return start && relative && !relative.startsWith("#") && URL.canParse(relative, base) ? `${start}"${new URL(relative, base).href}"` : whole;
  });
}

/** https://drafts.csswg.org/css-syntax/#input-byte-stream */
function decode(body: Buffer, contentType = ""): string {
  const named = /charset\s*=\s*"?([\w-]+)/i.exec(contentType)?.[1] ?? /^@charset "([^"]+)";/.exec(body.toString("latin1", 0, 100))?.[1];
  const mark = body[0] === 0xfe && body[1] === 0xff ? "utf-16be" : body[0] === 0xff && body[1] === 0xfe ? "utf-16le" : body[0] === 0xef && body[1] === 0xbb ? "utf-8" : undefined;
  try {
    return new TextDecoder(mark ?? named ?? "utf-8").decode(body);
  } catch {
    return new TextDecoder().decode(body);
  }
}
