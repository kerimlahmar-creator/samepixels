/** Changes fonts, stylesheets and SVG images on their way from the network to the page. */
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import type { BrowserContext, Page, Request, Route, Worker } from "@playwright/test";
import { type CssOptions, cssRewriter, type Embed } from "./css/rewrite";
import { convertFont } from "./font/convert";
import type { PageOptions } from "./page/runtime";
import { BOLD_NOTE, NOTE, PATH, standInFile } from "./standins";
import { changeImage } from "./svg";

type Handler = Parameters<BrowserContext["route"]>[1];
type Matcher = Parameters<BrowserContext["route"]>[0];
type Fulfillment = NonNullable<Parameters<Route["fulfill"]>[0]>;
interface Routed {
  route(url: Matcher, handler: Handler, options?: { times?: number }): Promise<unknown>;
  unroute(url: Matcher, handler?: Handler): Promise<void>;
  unrouteAll(options?: { behavior?: "wait" | "ignoreErrors" | "default" }): Promise<void>;
}

export interface Network {
  /** Fonts that could not be converted, and why. */
  problems: Map<string, string>;
}

export async function changeNetwork(context: BrowserContext, page: PageOptions): Promise<Network> {
  const problems = new Map<string, string>();
  /** The fonts as they came from the network. A test may have answered them itself, and only once. */
  const originals = new Map<string, Buffer>();

  /** Answers a request with a changed version of what it asked for. */
  async function answer(route: Route, options: Fulfillment | undefined): Promise<void> {
    const request = route.request();
    if (options && (options.status ?? options.response?.status() ?? 200) !== 200) return route.fulfill(options);
    const url = request.url().replace(NOTE, "");
    const bold = url !== request.url();
    const known = (options && (await bodyOf(options))) ?? (bold ? originals.get(url) : undefined);
    const response = options?.response ?? (known || isFile(request) ? undefined : await route.fetch({ url }));
    if (!options && response && !response.ok()) return route.fulfill({ response });

    const body = known ?? (response ? await response.body() : await readFile(fileURLToPath(url)));
    const headers = { ...response?.headers(), ...lowerCase(options?.headers) };
    if (options?.contentType) headers["content-type"] = options.contentType;
    delete headers["content-length"];
    delete headers["content-encoding"];
    if (request.resourceType() === "font") {
      if (originals.size >= ENOUGH) originals.clear();
      originals.set(url, body);
      if (bold) headers["access-control-allow-origin"] ??= "*";
      await route.fulfill({ status: 200, headers: { ...headers, "content-type": "font/ttf" }, body: convert(url, body, bold) });
    } else {
      const isSheet = request.resourceType() === "stylesheet";
      const text = decode(body, headers["content-type"]);
      headers["content-type"] = `${isSheet ? "text/css" : "image/svg+xml"}; charset=utf-8`;
      await route.fulfill({ status: 200, headers, body: isSheet ? changeSheet(text, page.css, embed) : changeImage(text, page, embed) });
    }
  }

  function convert(url: string, body: Buffer, bold: boolean): Buffer {
    try {
      return convertOnce(body, bold);
    } catch (error) {
      problems.set(url.startsWith("data:") ? "a font inside the page's CSS" : url, (error as Error).message);
      return body;
    }
  }

  const embed: Embed = (address, bold) => `data:font/ttf;base64,${convert(address, bytesOf(address), bold).toString("base64")}`;

  /** What the pages ask us for: our own fonts, and new versions of fonts that only exist inside a page. */
  function ownFile(path: string, bold: boolean): Buffer | undefined {
    if (!path.startsWith("data:")) return standInFile(path, bold);
    return convert(path, bytesOf(path), bold);
  }

  const own: Handler = async (route, request) => {
    try {
      const { pathname } = new URL(request.url());
      const at = pathname.indexOf(PATH);
      if (at >= 0) {
        const body = ownFile(decodeURIComponent(pathname.slice(at + PATH.length)), NOTE.test(request.url()));
        const headers = { "access-control-allow-origin": "*", "cache-control": "max-age=3600" };
        await (body ? route.fulfill({ contentType: "font/ttf", headers, body }) : route.abort());
      } else if (needsChange(request)) await answer(route, undefined);
      else await route.fallback();
    } catch {
      // Either the page is gone, or the server can't be reached. The browser reports that better than we can.
      await route.fallback().catch(() => undefined);
    }
  };

  const handlers = new WeakMap<Handler, Handler>();
  /** A test's own handlers come before ours, so whatever they answer has to pass through here as well. */
  function wrap(handler: Handler): Handler {
    let wrapped = handlers.get(handler);
    if (!wrapped) {
      wrapped = (route, request) => {
        if (request.url().includes(PATH)) return route.fallback(); // nothing that a test should have to know about
        if (!needsChange(request)) return handler(route, request);
        const changed = passThrough(route);
        return handler(changed, changed.request());
      };
      handlers.set(handler, wrapped);
    }
    return wrapped;
  }

  function passThrough(route: Route): Route {
    const address = route.request().url();
    const url = address.replace(NOTE, "");
    const isBold = url !== address;
    const request = isBold ? replace(route.request(), { url: () => url }) : route.request();
    const fallback: Route["fallback"] = (options) => route.fallback(isBold && options?.url ? { ...options, url: noted(options.url) } : options);
    return replace(route, {
      request: () => request,
      fetch: (options) => route.fetch({ url, ...options }),
      fulfill: (options = {}) => answer(route, options),
      continue: fallback,
      fallback,
    });
  }

  const { route: nativeRoute } = context as Routed;
  const addOwn = () => nativeRoute.call(context, "**/*", own);
  function wrapRoutes(target: Routed): void {
    const { route, unroute, unrouteAll } = target;
    target.route = (url, handler, options) => route.call(target, withNoted(url), wrap(handler), options);
    target.unroute = (url, handler) => unroute.call(target, withNoted(url), handler && (handlers.get(handler) ?? handler));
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

/** The address of the bold version of a font. */
const noted = (url: string) => `${url}${url.includes("?") ? "&" : "?"}${BOLD_NOTE}`;

const matchers = new Map<unknown, Matcher>();
/** What a test wants to happen to a font should happen to its bold version too, which has a slightly longer address. */
function withNoted(url: Matcher): Matcher {
  if (!url) return url;
  if (typeof url === "string") return `${url}{,?${BOLD_NOTE},&${BOLD_NOTE}}`;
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
function convertOnce(file: Buffer, bold: boolean): Buffer {
  const key = `${createHash("sha1").update(file).digest("base64")} ${bold}`;
  let font = fonts.get(key);
  if (!font) {
    font = convertFont(file, bold) ?? file;
    if (fonts.size >= ENOUGH) fonts.clear();
    fonts.set(key, font);
  }
  return font;
}

function changeSheet(text: string, options: CssOptions, embed: Embed): string {
  const local = Object.fromEntries(Object.entries(options.local).map(([name, file]) => [name, PATH + file]));
  const css = cssRewriter({ ...options, local }, embed);
  const changed = css.weakest(css.sheet(text));
  const hidden = [...css.families].map((family) => {
    const name = family.replace(/["\\]/g, "\\$&").replace(/\n/g, " ");
    return `@font-face{font-family:"${name}";font-stretch:200%;unicode-range:U+10FFFE;src:url("${PATH}blank")}`;
  });
  // The empty layer at the end tells the page that this stylesheet is done.
  return `${changed}\n${hidden.join("\n")}\n@layer samepixels{}`;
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
