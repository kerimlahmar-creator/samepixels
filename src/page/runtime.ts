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
import type { CssOptions, CssRewriter } from "../css/rewrite";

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
}

export function runtime(options: PageOptions, cssRewriter: (options: CssOptions) => CssRewriter): void {
  const flag = Symbol.for("samepixels");
  if (flag in window) return;
  Object.defineProperty(window, flag, { value: true });

  // A page made from a string has no address of its own to put in front.
  const origin = /^(?:https?|file):/.test(location.protocol) ? (location.protocol === "file:" ? "file://" : location.origin) : "https://samepixels.invalid";
  const css = cssRewriter({
    ...options.css,
    local: Object.fromEntries(Object.entries(options.css.local).map(([name, file]) => [name, origin + options.path + file])),
  });

  // Pages can replace these, so we hold on to the originals.
  const { animate, getAnimations } = Element.prototype;
  const { insertRule, deleteRule, replaceSync, replace } = CSSStyleSheet.prototype;
  const Face = window.FontFace;
  const FaceSet = Object.getPrototypeOf(document.fonts) as FontFaceSet;
  const { add, clear } = FaceSet;

  // ---------------------------------------------------------------------------------------------------------------- Fonts

  const decode = (base64: string): Uint8Array<ArrayBuffer> => {
    const native = (Uint8Array as unknown as { fromBase64?: (text: string) => Uint8Array<ArrayBuffer> }).fromBase64;
    if (native) return native.call(Uint8Array, base64);
    return Uint8Array.from(atob(base64), (char) => char.charCodeAt(0));
  };
  const files: Uint8Array<ArrayBuffer>[] = [];
  const file = (index: number) => (files[index] ??= decode(options.data[index]!));

  const ours: FontFace[] = [];
  function addFont({ family, source, weight = "400", style = "normal", stretch = "normal", range = "U+0-10FFFF" }: PageFont): void {
    const from = typeof source === "number" ? file(source) : `url("${origin}${options.path}${source}")`;
    const face = new Face(family, from, { weight, style, stretch, unicodeRange: range });
    ours.push(face);
    add.call(document.fonts, face);
  }

  /** The names of fonts that have been hidden, so that it doesn't matter whether they are installed. */
  const hidden = new Set<string>();
  function hideInstalled(): void {
    for (const family of css.families) {
      if (hidden.has(family) || family.startsWith("samepixels ")) continue;
      hidden.add(family);
      // Fonts that the page brings itself have a normal width, so they always win against this one.
      addFont({ family, source: options.blank, stretch: "50%", range: "U+10FFFE" });
    }
    css.families.clear();
  }

  for (const font of options.fonts) addFont(font);

  FaceSet.clear = function (this: FontFaceSet) {
    clear.call(this);
    if (this === document.fonts) for (const face of ours) add.call(this, face);
  };

  // ---------------------------------------------------------------------------------------------------------- Stylesheets

  const base = new CSSStyleSheet();
  replaceSync.call(base, options.base);

  /** Keeps our stylesheet in a document or shadow root, whatever the page puts there. */
  const adopted = new Map<object, PropertyDescriptor>();
  for (const prototype of [Document.prototype, ShadowRoot.prototype]) {
    const native = Object.getOwnPropertyDescriptor(prototype, "adoptedStyleSheets");
    if (!native?.set) continue;
    adopted.set(prototype, native);
    Object.defineProperty(prototype, "adoptedStyleSheets", {
      ...native,
      set(this: Document | ShadowRoot, sheets: CSSStyleSheet[]) {
        native.set!.call(this, [base, ...[...sheets].filter((sheet) => sheet !== base)]);
      },
    });
  }
  const adoptBase = (root: Document | ShadowRoot) => {
    if (!root.adoptedStyleSheets.includes(base)) root.adoptedStyleSheets = [...root.adoptedStyleSheets];
  };

  const rewritten = (text: string): string => {
    const result = css.sheet(text);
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
        const after = rewritten(before);
        if (!layers && before.includes("@layer") && !before.startsWith("@layer samepixels")) layers = true;
        if (after !== before) {
          deleteRule.call(sheet, i);
          insertRule.call(sheet, after, i);
        }
      }
      seen.add(rules[i]!);
    }
    if (layers && !(rules[0] instanceof CSSLayerStatementRule && rules[0].nameList[0] === "samepixels")) {
      insertRule.call(sheet, "@layer samepixels;", 0);
      seen.add(rules[0]!);
    }
  }

  CSSStyleSheet.prototype.insertRule = function (rule, index) {
    return insertRule.call(this, rewritten(String(rule)), index);
  };
  CSSStyleSheet.prototype.replaceSync = function (text) {
    return replaceSync.call(this, css.weakest(rewritten(String(text))));
  };
  CSSStyleSheet.prototype.replace = function (text) {
    return replace.call(this, css.weakest(rewritten(String(text))));
  };
  for (const Rule of [CSSGroupingRule, CSSStyleRule]) {
    const native = Rule.prototype.insertRule as CSSGroupingRule["insertRule"] | undefined;
    if (!native || !Object.hasOwn(Rule.prototype, "insertRule")) continue;
    Rule.prototype.insertRule = function (this: CSSGroupingRule, rule: string, index?: number) {
      return native.call(this, rewritten(String(rule)), index);
    };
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
    prototype.getAnimations = function (this: Element, ...args) {
      return native.apply(this, args).filter((animation) => !holding.has(animation));
    };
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
    for (const property of ["font-family", ...[...style].filter((name) => name.startsWith("--"))]) {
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
    for (const { target } of entries) {
      if (!(target instanceof HTMLTextAreaElement) || !target.isConnected) continue;
      excess ??= measureScrollbar();
      if (!excess) return areas.disconnect();
      hold(target, "width", undefined);
      const isAuto = String(target.computedStyleMap().get("width")) === "auto";
      const parent = target.parentElement ? getComputedStyle(target.parentElement).display : "";
      if (isAuto && !/flex|grid/.test(parent)) hold(target, "width", { width: `calc-size(auto, size - ${excess}px)` });
    }
  });

  // --------------------------------------------------------------------------------------------------- Everything on a page

  const CODE = "code, kbd, listing, plaintext, pre, samp, tt, xmp";
  const INTERESTING = `${CODE}, select, textarea, style, link, [style*="font"], [style*="--"], [style*="appearance"], [font-family], font[face]`;

  function fixElement(element: Element): void {
    if (element.matches("style, link")) fixSheet((element as HTMLStyleElement).sheet);
    else if (element.matches("select")) {
      hold(element, "spacing", SELECT.spacing, "add");
      dropdowns.inside.observe(element);
      dropdowns.outside.observe(element, { box: "border-box" });
    } else if (element.matches("textarea")) {
      if (excess !== 0) areas.observe(element);
    } else if (element.matches(CODE)) {
      // Chromium makes text smaller if its only font is "monospace". This way it still does, because it doesn't hear of the change.
      hold(element, "code", (element as HTMLElement).style.fontFamily ? undefined : { fontFamily: "var(--samepixels-code, inherit)" });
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
  Element.prototype.attachShadow = function (init) {
    const root = attachShadow.call(this, init);
    watch(root);
    return root;
  };

  // A stylesheet that was not changed on its way here is changed as soon as it has loaded.
  window.addEventListener(
    "load",
    ({ target }) => {
      if (target instanceof HTMLLinkElement || target instanceof HTMLStyleElement) fixSheet(target.sheet);
    },
    true,
  );

  // -------------------------------------------------------------------------------------------------------------- Scripts

  for (const Context of [window.CanvasRenderingContext2D, window.OffscreenCanvasRenderingContext2D]) {
    const font = Context && Object.getOwnPropertyDescriptor(Context.prototype, "font");
    if (!font?.set) continue;
    Object.defineProperty(Context.prototype, "font", {
      ...font,
      set(this: CanvasRenderingContext2D, value: string) {
        const changed = css.value("font", String(value));
        hideInstalled();
        font.set!.call(this, changed ?? value);
      },
    });
  }

  window.FontFace = new Proxy(Face, {
    construct(target, [family, source, ...rest]: [string, string | BufferSource, FontFaceDescriptors?], self) {
      return Reflect.construct(target, [family, typeof source === "string" ? (css.source(source) ?? source) : source, ...rest], self) as FontFace;
    },
  });

  watch(document);
}
