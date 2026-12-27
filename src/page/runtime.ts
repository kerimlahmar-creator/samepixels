/**
 * What runs inside every page, before the page's own scripts. It brings in the stand-in fonts, evens out what Chromium draws
 * differently on each system, and changes the CSS that never comes over the network: `<style>` elements, inline styles,
 * stylesheets made by scripts, and canvas text.
 *
 * It never changes the page's elements or attributes. A framework that compares the page with what the server sent would notice.
 * Styles for a single element are given to it as an animation that has already ended and holds its last values.
 *
 * This function is sent to the page as text, so it must not use anything from outside itself.
 */
import type { CssOptions, CssRewriter, Embed } from "../css/rewrite";

export interface PageFont {
  family: string;
  /** Which of the fonts in `data`, or the address to load it from when a page first needs it. */
  source: number | string;
  weight?: string;
  style?: string;
  stretch?: string;
  range?: string;
}

export interface PageOptions {
  css: CssOptions;
  /** Font files, as base64. */
  data: string[];
  fonts: PageFont[];
  /** A font without any letters, which can hide an installed one. */
  blank: number;
  /** Our own stylesheet. */
  base: string;
  /** The path of the addresses that the add-on answers itself. */
  path: string;
  /** The name of a function that returns fonts, for pages that may not load them. */
  bridge: string;
}

export function runtime(options: PageOptions, cssRewriter: (options: CssOptions, embed: Embed) => CssRewriter): void {
  const key = Symbol.for("samepixels");
  if (key in window) return;
  Object.defineProperty(window, key, { value: true, configurable: true });
  const functions = window as unknown as Record<string, ((files: string[]) => Promise<(string | undefined)[]>) | undefined>;
  const bridge = functions[options.bridge];
  delete functions[options.bridge];

  const undo: (() => void)[] = [];
  /** Changes one of the browser's own functions or properties. */
  function patch(target: object, name: PropertyKey, change: PropertyDescriptor): void {
    const native = Object.getOwnPropertyDescriptor(target, name);
    if (!native) return;
    Object.defineProperty(target, name, { ...native, ...change });
    undo.push(() => Object.defineProperty(target, name, native));
  }

  // A tab that a page opens starts out empty. The page that then loads in it takes over the window with everything we changed, but
  // the browser doesn't run this function for it. So we clean up, and run it ourselves as soon as the new page is there.
  if (document.URL === "about:blank" && window.opener) {
    const empty = document;
    const restart = () => {
      if (document === empty) return void setTimeout(restart);
      functions[options.bridge] = bridge;
      runtime(options, cssRewriter);
    };
    const leave = () => {
      window.removeEventListener("pagehide", leave);
      for (const step of undo) step();
      delete (window as unknown as Record<symbol, unknown>)[key];
      restart();
    };
    window.addEventListener("pagehide", leave);
  }

  // A page made from a string has no address of its own to put in front.
  const origin = /^(?:https?|file):/.test(location.protocol) ? (location.protocol === "file:" ? "file://" : location.origin) : "https://samepixels.invalid";
  const local = Object.fromEntries(Object.entries(options.css.local).map(([name, file]) => [name, origin + options.path + file]));
  const embed: Embed = (address, bold) => `${origin}${options.path}${encodeURIComponent(address)}${bold ? `?${options.css.boldNote}` : ""}`;
  const css = cssRewriter({ ...options.css, local }, embed);

  // Pages can replace these, so we hold on to the originals.
  const { animate, getAnimations } = Element.prototype;
  const { insertRule, deleteRule, replaceSync, replace } = CSSStyleSheet.prototype;
  const Face = window.FontFace;
  const FaceSet = Object.getPrototypeOf(document.fonts) as FontFaceSet;
  const { add, clear, delete: remove, has, load, values } = FaceSet;

  // ---------------------------------------------------------------------------------------------------------------- Fonts

  const decode = (base64: string): Uint8Array<ArrayBuffer> => {
    const native = (Uint8Array as unknown as { fromBase64?: (text: string) => Uint8Array<ArrayBuffer> }).fromBase64;
    if (native) return native.call(Uint8Array, base64);
    return Uint8Array.from(atob(base64), (char) => char.charCodeAt(0));
  };
  const files: Uint8Array<ArrayBuffer>[] = [];
  const file = (index: number) => (files[index] ??= decode(options.data[index]!));

  const ours = new Map<FontFace, PageFont>();
  function addFont(font: PageFont, data?: BufferSource): FontFace {
    const { family, source, weight = "400", style = "normal", stretch = "normal", range = "U+0-10FFFF" } = font;
    const from = data ?? (typeof source === "number" ? file(source) : `url("${origin}${options.path}${source}")`);
    const face = new Face(family, from, { weight, style, stretch, unicodeRange: range });
    ours.set(face, font);
    add.call(document.fonts, face);
    return face;
  }

  /** The names of fonts that have been hidden, so that it doesn't matter whether they are installed. */
  const hidden = new Set<string>();
  const NOTHING = "U+10FFFE";
  function hideInstalled(): void {
    for (const family of css.families) {
      if (hidden.has(family) || family.startsWith("samepixels ")) continue;
      hidden.add(family);
      // The browser looks for the font whose width is the closest. Hardly any page asks for one that is this wide.
      addFont({ family, source: options.blank, stretch: "200%", range: NOTHING });
    }
    css.families.clear();
  }

  /** Real fonts called "Arial" and the like, which count only if the page doesn't have one with the same name. */
  const builtIn = new Map<string, FontFace[]>();
  function giveWay(): void {
    for (const face of values.call(document.fonts)) {
      if (ours.has(face) || face.unicodeRange === NOTHING) continue;
      const name = face.family.replace(/^(["'])(.*)\1$/, "$2").toLowerCase();
      for (const own of builtIn.get(name) ?? []) remove.call(document.fonts, own);
      builtIn.delete(name);
    }
  }

  function addStandIn(font: PageFont, data?: BufferSource): void {
    const face = addFont(font, data);
    if (font.family.startsWith("samepixels ")) return;
    const name = font.family.toLowerCase();
    builtIn.set(name, [...(builtIn.get(name) ?? []), face]);
  }
  for (const font of options.fonts) if (typeof font.source === "number") addStandIn(font);

  // Most of the stand-ins load when they are needed. Some pages may only load fonts from certain places though. To not have the
  // browser complain about every single one, a font without any letters goes first.
  let mayLoad = true;
  const later = options.fonts.filter(({ source }) => typeof source === "string");
  const scout = addFont({ family: "samepixels scout", source: "blank", range: NOTHING });
  scout.load().then(addLater, async () => {
    mayLoad = false;
    const names = [...new Set(later.map(({ source }) => source as string))];
    const data = (await bridge?.(names)) ?? [];
    const loaded = new Map(names.map((name, i) => [name, data[i] === undefined ? undefined : decode(data[i])]));
    for (const font of later) if (loaded.get(font.source as string)) addStandIn(font, loaded.get(font.source as string));
  });
  let isAdded = false;
  function addLater(): void {
    if (!isAdded) for (const font of later) addStandIn(font);
    isAdded = true;
  }

  /** Loads the stand-ins for a text at once, while the page's scripts wait. */
  const UNUSUAL = /[^\0-\xff\u2013\u2014\u2018-\u201e\u2022\u2026\u20ac\u2122]/;
  function loadNow(font: string, text: string): void {
    if (!mayLoad || !UNUSUAL.test(text)) return;
    addLater();
    load.call(document.fonts, font, text).catch(() => undefined);
    for (const [face, description] of ours) {
      if (face.status !== "loading" || face === scout) continue;
      const request = new XMLHttpRequest();
      try {
        request.open("GET", origin + options.path + (description.source as string), false);
        request.overrideMimeType("text/plain; charset=x-user-defined");
        request.send();
      } catch {
        return;
      }
      ours.delete(face);
      remove.call(document.fonts, face);
      addStandIn(description, Uint8Array.from(request.responseText, (char) => char.charCodeAt(0)));
    }
  }

  // A script that goes through all fonts, for example to load every one of them, should not come across ours.
  function* visible(set: FontFaceSet): Generator<FontFace> {
    for (const face of values.call(set)) if (!ours.has(face)) yield face;
  }
  patch(FaceSet, "size", { get(this: FontFaceSet) { return [...visible(this)].length; } });
  for (const name of ["values", "keys", Symbol.iterator]) patch(FaceSet, name, { value: function (this: FontFaceSet) { return visible(this); } });
  patch(FaceSet, "entries", { value: function* (this: FontFaceSet) { for (const face of visible(this)) yield [face, face]; } });
  patch(FaceSet, "has", { value: function (this: FontFaceSet, face: FontFace) { return !ours.has(face) && has.call(this, face); } });
  patch(FaceSet, "forEach", {
    value: function (this: FontFaceSet, callback: Parameters<FontFaceSet["forEach"]>[0], self?: unknown) {
      for (const face of visible(this)) callback.call(self, face, face, this);
    },
  });

  // Fonts that scripts make get a bold version too, just like those in stylesheets.
  const boldVersions = new WeakMap<FontFace, FontFace>();
  patch(window, "FontFace", {
    value: new Proxy(Face, {
      construct(target, [family, source, descriptors = {}]: [string, string | BufferSource, FontFaceDescriptors?], self) {
        let src = source;
        if (typeof src !== "string" && src && mayLoad) {
          const bytes = ArrayBuffer.isView(src) ? new Uint8Array(src.buffer, src.byteOffset, src.byteLength) : new Uint8Array(src);
          let text = "";
          for (let i = 0; i < bytes.length; i += 0x8000) text += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
          src = `url("data:font/ttf;base64,${btoa(text)}")`;
        }
        const face = Reflect.construct(target, [family, typeof src === "string" ? css.source(src) : src, descriptors], self) as FontFace;
        const weight = css.boldWeight(descriptors.weight ?? "");
        if (weight && typeof src === "string") boldVersions.set(face, new Face(family, css.source(src, true), { ...descriptors, weight }));
        // A font that a script has at hand is there at once.
        if (src !== source) void face.load().catch(() => undefined);
        return face;
      },
    }),
  });
  patch(FaceSet, "add", {
    value: function (this: FontFaceSet, face: FontFace) {
      add.call(this, face);
      const bold = boldVersions.get(face);
      if (bold) add.call(this, bold);
      if (this === document.fonts) giveWay();
      return this;
    },
  });
  patch(FaceSet, "delete", {
    value: function (this: FontFaceSet, face: FontFace) {
      const bold = boldVersions.get(face);
      if (bold) remove.call(this, bold);
      return remove.call(this, face);
    },
  });
  patch(FaceSet, "clear", {
    value: function (this: FontFaceSet) {
      clear.call(this);
      if (this === document.fonts) for (const face of ours.keys()) add.call(this, face);
    },
  });

  // ---------------------------------------------------------------------------------------------------------- Stylesheets

  const base = new CSSStyleSheet();
  replaceSync.call(base, options.base);

  /** Keeps our stylesheet in a document or shadow root, whatever the page puts there. */
  for (const prototype of [Document.prototype, ShadowRoot.prototype]) {
    const native = Object.getOwnPropertyDescriptor(prototype, "adoptedStyleSheets")?.set;
    patch(prototype, "adoptedStyleSheets", {
      set(this: Document | ShadowRoot, sheets: CSSStyleSheet[]) {
        native!.call(this, [base, ...[...sheets].filter((sheet) => sheet !== base)]);
      },
    });
  }
  const adoptBase = (root: Document | ShadowRoot) => {
    if (!root.adoptedStyleSheets.includes(base)) root.adoptedStyleSheets = [...root.adoptedStyleSheets];
  };

  const changedSheet = (text: string): string => {
    const result = css.weakest(css.sheet(text));
    hideInstalled();
    return result;
  };
  const changedRule = (text: string): string => {
    const result = css.rule(text);
    hideInstalled();
    return result;
  };

  /** Goes through the rules of a stylesheet that is part of the page already. */
  const seen = new WeakSet<CSSRule>();
  function fixSheet(sheet: CSSStyleSheet | null): void {
    let rules: CSSRuleList;
    try {
      if (!sheet?.cssRules.length) return;
      rules = sheet.cssRules;
    } catch {
      return; // from another site, which has been changed on its way here
    }
    const last = rules[rules.length - 1]!;
    if (last instanceof CSSLayerBlockRule && last.name === "samepixels") return; // the same
    let layers = false;
    for (let i = 0; i < rules.length; i++) {
      const rule = rules[i]!;
      if (seen.has(rule)) continue;
      if (rule instanceof CSSImportRule) {
        if (rule.layerName !== null) layers = true;
        fixSheet(rule.styleSheet);
      } else {
        const before = rule.cssText;
        const after = changedRule(before);
        if (!layers && before.includes("@layer") && !before.startsWith("@layer samepixels")) layers = true;
        if (after !== before) {
          deleteRule.call(sheet, i);
          insertRule.call(sheet, after, i);
        }
      }
      seen.add(rules[i]!);
    }
    giveWay();
    if (layers && !(rules[0] instanceof CSSLayerStatementRule && rules[0].nameList[0] === "samepixels")) {
      insertRule.call(sheet, "@layer samepixels;", 0);
      seen.add(rules[0]!);
    }
  }

  for (const Rules of [CSSStyleSheet, CSSGroupingRule, CSSStyleRule]) {
    const native = Rules.prototype.insertRule as CSSStyleSheet["insertRule"];
    patch(Rules.prototype, "insertRule", {
      value: function (this: CSSStyleSheet, rule: string, index?: number) {
        return native.call(this, changedRule(String(rule)), index);
      },
    });
  }
  for (const [name, native] of Object.entries({ replaceSync, replace } as Record<string, (text: string) => unknown>)) {
    patch(CSSStyleSheet.prototype, name, {
      value: function (this: CSSStyleSheet, text: string) {
        return native.call(this, changedSheet(String(text)));
      },
    });
  }

  // ------------------------------------------------------------------------------------------------------ Single elements

  const held = new WeakMap<Element, Map<string, { text: string; animation: Animation }>>();
  const holding = new WeakSet<Animation>();

  /** Gives styles to an element without leaving a trace on it. */
  function hold(element: Element, reason: string, styles: Record<string, string> | undefined, composite: CompositeOperation = "replace"): void {
    const all = held.get(element) ?? new Map<string, { text: string; animation: Animation }>();
    const text = styles ? JSON.stringify(styles) : "";
    const before = all.get(reason);
    if ((before?.text ?? "") === text) return;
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
  for (const prototype of [Element.prototype, Document.prototype, ShadowRoot.prototype] as { getAnimations: typeof getAnimations }[]) {
    const native = prototype.getAnimations;
    patch(prototype, "getAnimations", {
      value: function (this: Element, ...args: Parameters<typeof getAnimations>) {
        return native.apply(this, args).filter((animation) => !holding.has(animation));
      },
    });
  }

  const SELECT = { spacing: {} as Record<string, string>, arrow: {} as Record<string, string> };
  for (const [name, side] of Object.entries({ paddingBlock: "block", paddingInlineStart: "start", paddingInlineEnd: "end" })) {
    SELECT.spacing[name] = `var(--samepixels-${side}, 0px)`;
  }
  for (const name of ["Image", "Position", "Size", "Repeat", "Origin"]) {
    SELECT.arrow[`background${name}`] = `var(--samepixels-arrow-${name.toLowerCase()})`;
  }
  // Whether a dropdown is drawn by us depends on the page's CSS, which can change. When it does, so does the space inside.
  const checkArrows = (entries: ResizeObserverEntry[]) => {
    for (const { target } of entries) {
      const isOurs = getComputedStyle(target).getPropertyValue("--samepixels-arrow-image") !== "";
      hold(target, "arrow", isOurs ? SELECT.arrow : undefined);
    }
  };
  const dropdowns = { inside: new ResizeObserver(checkArrows), outside: new ResizeObserver(checkArrows) };

  function fixInlineStyle(element: HTMLElement | SVGElement): void {
    const { style } = element;
    const styles: Record<string, string> = {};
    for (const property of ["font-family", "hyphens", ...[...style].filter((name) => name.startsWith("--"))]) {
      const value = style.getPropertyValue(property);
      const changed = value && css.value(property, value);
      if (!changed) continue;
      if (style.getPropertyPriority(property)) style.setProperty(property, changed, "important");
      else styles[property === "font-family" ? "fontFamily" : property] = changed;
    }
    // A shorthand with a variable in it can only be read as a whole.
    const shorthand = !style.fontFamily && style.font ? css.value("font", style.font) : undefined;
    if (shorthand) styles["font"] = shorthand;
    if (style.appearance) Object.assign(styles, css.companion("appearance", style.appearance));
    hideInstalled();
    hold(element, "inline", Object.keys(styles).length ? styles : undefined);
  }

  /** Old attributes such as `<text font-family="sans-serif">` are weaker than any stylesheet, so ours may answer for them. */
  const attributes = new Set<string>();
  function fixAttribute(element: Element, name: "font-family" | "face"): void {
    const value = element.getAttribute(name);
    if (!value || attributes.has(name + value)) return;
    attributes.add(name + value);
    const changed = css.value("font-family", value);
    hideInstalled();
    if (changed) insertRule.call(base, `@layer samepixels { [${name}="${CSS.escape(value)}"] { font-family: ${changed} } }`, base.cssRules.length);
  }

  /** The scrollbar's thickness counts in the width of a text area, even without a scrollbar, and systems don't agree on it. */
  let excess: number | undefined;
  const measureScrollbar = (): number => {
    const probe = document.createElement("textarea");
    probe.style.cssText = "all: initial; position: absolute; overflow: auto; font-size: 0; padding: 0; border: 0";
    document.documentElement.append(probe);
    const width = probe.getBoundingClientRect().width;
    probe.remove();
    return width - 15;
  };
  const areas = new ResizeObserver((entries) => {
    // An observer that changes sizes itself makes the browser complain, so that waits for the next frame.
    requestAnimationFrame(() => entries.forEach(({ target }) => target.isConnected && fixArea(target as HTMLTextAreaElement)));
  });
  function fixArea(area: HTMLTextAreaElement): void {
    excess ??= measureScrollbar();
    if (!excess) return areas.disconnect();
    hold(area, "width", undefined);
    if (String(area.computedStyleMap().get("width")) !== "auto") return;
    // Only if the scrollbar counts, which it doesn't where a flexbox or a grid decides the width.
    const { width } = area.getBoundingClientRect();
    hold(area, "width", { width: "max-content" });
    const isOwn = area.getBoundingClientRect().width === width;
    hold(area, "width", isOwn ? { width: `calc-size(max-content, size - ${excess}px)` } : undefined);
  }

  // --------------------------------------------------------------------------------------------------- Everything on a page

  const INTERESTING = `${options.css.code}, select, textarea, style, link, [style*="font"], [style*="--"], [style*="appearance"], [style*="hyphens"], [font-family], font[face]`;

  function fixElement(element: Element): void {
    if (element.matches("style, link")) fixSheet((element as HTMLStyleElement).sheet);
    else if (element.matches("select")) {
      hold(element, "spacing", SELECT.spacing, "add");
      hold(element, "line", { lineHeight: "var(--samepixels-line, revert-layer)" });
      dropdowns.inside.observe(element);
      dropdowns.outside.observe(element, { box: "border-box" });
    } else if (element.matches("textarea")) {
      if (excess !== 0) areas.observe(element, { box: "border-box" });
    } else if (element.matches(options.css.code)) {
      // Chromium makes text smaller if its only font is "monospace". This way it still does, because it doesn't hear of the change.
      const isPlain = !(element as HTMLElement).style.fontFamily;
      hold(element, "code", isPlain ? { fontFamily: "var(--samepixels-code, inherit)" } : undefined);
      hold(element, "size", isPlain ? { fontSize: "0px" } : undefined, "add");
    }
    if (element.hasAttribute("style")) fixInlineStyle(element as HTMLElement);
    if (element.hasAttribute("font-family")) fixAttribute(element, "font-family");
    if (element.hasAttribute("face")) fixAttribute(element, "face");
  }

  function fixTree(root: Document | ShadowRoot | Element): void {
    if (root instanceof Element && root.matches(INTERESTING)) fixElement(root);
    for (const element of root.querySelectorAll(INTERESTING)) fixElement(element);
    // Shadow roots that came with the page's HTML.
    if (root instanceof Element && root.shadowRoot) watch(root.shadowRoot);
    for (const element of root.querySelectorAll("*")) if (element.shadowRoot) watch(element.shadowRoot);
  }

  const watched = new WeakSet<Node>();
  const observer = new MutationObserver((records) => {
    const sheets = new Set<Element>();
    for (const { type, target, addedNodes } of records) {
      const element = target instanceof Element ? target : target.parentElement;
      if (type === "attributes") fixElement(element!);
      else if (element?.localName === "style") sheets.add(element);
      if (type === "childList") for (const node of addedNodes) if (node instanceof Element && node.isConnected) fixTree(node);
    }
    for (const element of sheets) if (element.isConnected) fixElement(element);
  });
  function watch(root: Document | ShadowRoot): void {
    if (watched.has(root)) return;
    watched.add(root);
    adoptBase(root);
    observer.observe(root, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ["style", "font-family", "face"] });
    fixTree(root);
  }

  const { attachShadow } = Element.prototype;
  patch(Element.prototype, "attachShadow", {
    value: function (this: Element, init: ShadowRootInit) {
      const root = attachShadow.call(this, init);
      watch(root);
      return root;
    },
  });

  // A stylesheet that was not changed on its way here is changed as soon as it has loaded.
  document.addEventListener(
    "load",
    ({ target }) => {
      if (!(target instanceof HTMLLinkElement || target instanceof HTMLStyleElement)) return;
      fixSheet(target.sheet);
      giveWay();
    },
    true,
  );

  // If the page knows the checksum of a stylesheet that was changed on its way here, the browser refuses it. Then it has to load
  // again without the checksum, before the page hears of it. Switching it off and on makes it load again.
  const again = new WeakSet<HTMLLinkElement>();
  document.addEventListener(
    "error",
    (event) => {
      const link = event.target;
      if (!(link instanceof HTMLLinkElement) || !link.integrity || again.has(link)) return;
      event.stopImmediatePropagation();
      again.add(link);
      const { integrity } = link;
      link.removeAttribute("integrity");
      link.disabled = true;
      link.disabled = false;
      link.setAttribute("integrity", integrity);
    },
    true,
  );

  // -------------------------------------------------------------------------------------------------------------- Scripts

  type Context2D = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;
  for (const { prototype } of [CanvasRenderingContext2D, OffscreenCanvasRenderingContext2D] as { prototype: Context2D }[]) {
    const setFont = Object.getOwnPropertyDescriptor(prototype, "font")!.set!;
    patch(prototype, "font", {
      set(this: Context2D, value: string) {
        const changed = css.value("font", String(value));
        hideInstalled();
        setFont.call(this, changed ?? value);
      },
    });
    // What is on a canvas stays there, even if the right font arrives a moment later.
    for (const name of ["fillText", "strokeText", "measureText"] as const) {
      const native = prototype[name] as (text: string, ...more: unknown[]) => unknown;
      patch(prototype, name, {
        value: function (this: Context2D, text: string, ...more: unknown[]) {
          if (!this.font.includes("samepixels ")) this.font = this.font; // no script has set one yet
          loadNow(this.font, String(text));
          return native.call(this, text, ...more);
        },
      });
    }
  }

  watch(document);
}
