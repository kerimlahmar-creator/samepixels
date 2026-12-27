/** Whatever a page or a test can find out should be the same as without the add-on. */
import { readFileSync } from "node:fs";
import type { BrowserContext, Page } from "@playwright/test";
import { expect, installedFonts, samepixels, test } from "samepixels";

const FONT = "/node_modules/@fontsource/lora/files/lora-latin-400-normal.woff2";
const EMPTY = "/pages/worker.js";

function same(name: string, run: (page: Page, context: BrowserContext, isOn: boolean) => Promise<unknown>): void {
  test(name, async ({ browser, baseURL }) => {
    const results: unknown[] = [];
    for (const isOn of [false, true]) {
      const context = await browser.newContext({ baseURL });
      if (isOn) await samepixels(context);
      const page = await context.newPage();
      await page.goto(EMPTY);
      results.push(await run(page, context, isOn));
      await context.close();
    }
    expect(results[1]).toEqual(results[0]);
  });
}

const SIZES: Record<string, string> = {
  "a rule for a class": `<style>.a { font-family: monospace }</style><p>16 <span class="a">13 <small>11</small></span></p>`,
  "a rule that loses": `<style>.b .a { font-family: Menlo, monospace } .a { font-family: monospace }</style><p class="a">13</p><div class="b"><p class="a">16</p></div>`,
  "a rule inside of a rule": `<style>.b { & .a { font: 1em monospace } }</style><div class="b">16 <p class="a">13</p></div>`,
  "a rule for everything": `<style>* { font-family: monospace }</style><h1>26</h1><p>13 <b>13 <code>13</code></b></p>`,
  "a rule for the body": `<style>body { font-family: monospace } h1 { font-family: Georgia, serif }</style><h1>32 <i>32</i></h1><p>13 <code>13</code></p><button>13.33</button>`,
  "a fixed size": `<style>body { font-size: 14px } .a { font-family: monospace }</style><p class="a">14 <code>14</code></p>`,
  "an attribute": `<p style="font-family: monospace">13 <i style="font-family: monospace">13</i> <code>13</code> <b style="font-family: Arial">16</b></p>`,
  "one inside of the other": `<style>.a { font-family: monospace } .b { font-family: Arial }</style><p class="a">13 <i class="b">16 <b class="a">13</b></i></p><pre class="b">16 <i class="a">13</i></pre>`,
  "code inside of code": `<style>pre, kbd { font-family: Menlo, monospace }</style><pre>16 <code>13 <kbd>16 <samp>13</samp></kbd></code></pre><code>13 <code>13</code></code>`,
};
for (const [name, html] of Object.entries(SIZES)) {
  same(`text sizes: ${name}`, async (page) => {
    const sizes = () => page.locator("body *:not(style)").evaluateAll((all) => all.map((element) => `${element.localName} ${parseFloat(getComputedStyle(element).fontSize).toFixed(2)}`));
    await page.setContent(html);
    const before = await sizes();
    // The same when a script puts it together piece by piece.
    await page.setContent("");
    await page.evaluate((html) => {
      const { body } = new DOMParser().parseFromString(`<body>${html}`, "text/html");
      const classes = [...body.querySelectorAll("[class]")].map((element) => [element, element.className] as const);
      for (const [element] of classes) element.className = "";
      document.body.append(...body.childNodes);
      for (const [element, name] of classes) element.className = name;
    }, html);
    return [before, await sizes()];
  });
}

same("rules that the browser can't put into words", async (page) => {
  await page.setContent(`<style>:root { --a: 10px } p { padding: var(--a); padding-top: 0; font-family: Arial; margin: var(--a) }</style><p>x</p>`);
  return page.evaluate(() => {
    const { padding, margin } = getComputedStyle(document.querySelector("p")!);
    return [padding, margin, document.styleSheets[0]!.cssRules.length];
  });
});

same("rules that a script counts, adds and takes away", async (page) => {
  await page.setContent(`<style>@layer a { p { color: rgb(1, 1, 1) } } p { color: rgb(2, 2, 2) }</style><p>x</p>`);
  return page.evaluate(async () => {
    await new Promise((done) => setTimeout(done, 50));
    const sheet = document.styleSheets[0]!;
    const color = () => getComputedStyle(document.querySelector("p")!).color;
    const seen: unknown[] = [sheet.cssRules.length, [...sheet.cssRules].map(({ constructor }) => constructor.name)];
    seen.push(sheet.insertRule("p { color: rgb(3, 3, 3) }", 2), color());
    sheet.deleteRule(2);
    seen.push(color());
    sheet.deleteRule(1);
    seen.push(color(), sheet.cssRules.length);
    return seen;
  });
});

same("fonts that a script goes through", async (page) => {
  await page.setContent(`<style>@font-face { font-family: Lora; src: url(${FONT}) } b { font: bold 20px Lora, "Foo Bar" }</style><b>Bold</b>`);
  await page.evaluate(() => document.fonts.ready.then(() => undefined));
  return page.evaluate(async () => {
    const font = new FontFace("Other", "url(/nothing.woff2)", { weight: "500" });
    document.fonts.add(font);
    const seen = [[...document.fonts].map(({ family, weight, status }) => [family, weight, status]), document.fonts.size, document.fonts.has(font), document.fonts.check("12px Lora")];
    return [...seen, document.fonts.delete(font), document.fonts.size];
  });
});

same("pages that don't want bold letters made up", async (page) => {
  const width = () => page.locator("b").evaluateAll((all) => all.map((element) => element.getBoundingClientRect().width.toFixed(1)));
  const html = (rule: string) => `<style>@font-face { font-family: Lora; src: url(${FONT}) } ${rule} b { font: bold 40px Lora }</style><b>Hamburgefonstiv</b>`;
  await page.setContent(html(":root { font-synthesis: none }"));
  await page.evaluate(() => document.fonts.ready.then(() => undefined));
  return width();
});

same("a variable font whose rule doesn't say how bold it can be", async (page) => {
  await page.setContent(`<style>@font-face { font-family: V; src: url(/node_modules/@fontsource-variable/inter/files/inter-latin-wght-normal.woff2) }</style>
    ${[100, 300, 400, 500].map((weight) => `<b style="font: ${weight} 40px V">Hamburgefonstiv</b><br>`).join("")}`);
  await page.evaluate(() => document.fonts.ready.then(() => undefined));
  return page.locator("b").evaluateAll((all) => all.map((element) => element.getBoundingClientRect().width.toFixed(0)));
});

same("a frame that a script uses before it has loaded", async (page) => {
  return page.evaluate(async () => {
    const frame = document.createElement("iframe");
    frame.src = "/pages/system.html";
    document.body.append(frame);
    let messages = 0;
    frame.contentWindow!.addEventListener("message", () => messages++);
    await new Promise((done) => (frame.onload = done));
    const { font } = frame.contentWindow!.getComputedStyle(frame.contentDocument!.querySelector(".a")!);
    return [font, messages];
  });
});

same("requests that a test answers", async (page, context) => {
  const seen: string[] = [];
  const log = (name: string) => seen.push(name);
  await context.route("**/a.css", (route) => (log("context"), route.fulfill({ contentType: "text/css", body: "p { color: rgb(1, 1, 1) }" })));
  await page.route("**/a.css", (route) => (log("fallback"), route.fallback()));
  await page.route("**/b.css", (route) => (log("answered"), route.fulfill({ contentType: "text/css", body: "p { color: rgb(2, 2, 2) }" })));
  await page.route("**/b.css", (route) => (log("continued"), route.continue()));
  await page.route("http://localhost:4181", (route) => (log("address without a path"), route.fallback()));
  await page.route("**/*.woff2", (route) => (log("once"), route.abort()), { times: 1 });
  await page.setContent(`<link rel="stylesheet" href="/a.css"><link rel="stylesheet" href="/b.css"><style>
    @font-face { font-family: One; src: url(${FONT}) } @font-face { font-family: Two; src: url(${FONT}?2) }</style><p>x</p>`);
  const load = (name: string) => page.evaluate((name) => document.fonts.load(`12px ${name}`).then(({ length }) => length, () => "failed"), name);
  return [await load("One"), await load("Two"), await page.locator("p").evaluate((element) => getComputedStyle(element).color), seen];
});

same("an image that isn't what its address says", async (page) => {
  await page.route("**/picture.svg", (route) => route.fulfill({ contentType: "image/png", body: readFileSync("tests/screens/behavior.spec.ts-snapshots/strict.png") }));
  await page.setContent(`<img src="/picture.svg">`);
  return page.locator("img").evaluate((image: HTMLImageElement) => [image.naturalWidth, image.naturalHeight]);
});

same("a stylesheet that has moved", async (page) => {
  await page.route("**/pages/moved.css", (route) => route.fulfill({ contentType: "text/css", body: "no" }));
  await page.setContent(`<link rel="stylesheet" href="/redirect/pages/webfonts.css"><p style="font-family: Linked">x</p>`);
  return page.evaluate(() => document.fonts.load("12px Linked").then(({ length }) => length > 0));
});

same("a page without a network", async (page, context) => {
  await context.setOffline(true);
  return page.evaluate(async () => {
    const load = (tag: "link" | "img", address: string) => {
      const element = document.createElement(tag);
      Object.assign(element, { rel: "stylesheet", href: address, src: address });
      document.body.append(element);
      return new Promise((done) => ((element.onload = () => done("loaded")), (element.onerror = () => done("failed"))));
    };
    return [await load("link", "/pages/webfonts.css"), await load("img", "/pages/image-plain.svg")];
  });
});

same("what an editor writes into the page", async (page) => {
  await page.setContent(`<style>p { font: 20px Arial } h1 { font: 30px Georgia }</style><div contenteditable><h1>One</h1><p>Two</p></div>`);
  await page.locator("p").evaluate((element) => {
    element.parentElement!.focus();
    getSelection()!.setPosition(element.firstChild, 0);
  });
  await page.keyboard.press("Backspace");
  return page.locator("div").evaluate((element) => [element.innerHTML.replace(/\s*font-family:[^;"]*;?/g, ""), element.innerHTML.includes("samepixels")]);
});

same("shadow roots", async (page) => {
  await page.setContent("");
  return page.evaluate(async () => {
    const other = document.implementation.createHTMLDocument();
    const make = (from: Document, mode: "open" | "closed") => {
      const host = from.createElement("div");
      const root = host.attachShadow({ mode });
      root.innerHTML = "<style>p { font: 1em monospace }</style><p>text <code>code</code></p>";
      document.body.append(host);
      return root;
    };
    const roots = [make(document, "open"), make(document, "closed"), make(other, "open"), make(other, "closed")];
    await new Promise((done) => setTimeout(done, 50));
    return roots.map((root) => [...root.querySelectorAll("p, code")].map((element) => getComputedStyle(element).fontSize));
  });
});

test("a script may measure what it has just added", async ({ page }) => {
  await page.goto(EMPTY);
  await page.setContent(`<style>.a { font-family: sans-serif } .code { font-family: monospace } text { font: 14px system-ui }</style><svg width="300" height="50"></svg>`);
  const [atOnce, later] = await page.evaluate(async () => {
    const add = (html: string, parent: Element = document.body) => {
      const box = document.createElementNS(parent.namespaceURI, parent === document.body ? "div" : "g");
      box.innerHTML = html;
      parent.append(box);
      return box.lastElementChild!;
    };
    const { width: widthOf } = { width: (element: Element) => element.getBoundingClientRect().width.toFixed(2) };
    const kinds: [html: string, inside?: string][] = [
      [`<span class="a">A class</span>`],
      [`<span class="code">Code</span>`],
      [`<code>More code</code>`],
      [`<span style="font-family: Verdana">An attribute</span>`],
      [`<span style="--x: Tahoma, sans-serif; font-family: var(--x)">A variable</span>`],
      [`<style>.new { font: 700 17px Helvetica }</style><span class="new">A new rule</span>`],
      [`<select><option>A dropdown</option></select>`],
      [`<text y="20">A drawing</text>`, "svg"],
    ];
    const elements: Element[] = [];
    const first = kinds.map(([html, inside]) => {
      const element = add(html, inside ? document.querySelector(inside)! : undefined);
      elements.push(element);
      return widthOf(element);
    });
    const rule = document.styleSheets[0]!.cssRules[0] as CSSStyleRule;
    rule.style.fontFamily = "Georgia";
    const changed = widthOf(elements[0]!);
    await document.fonts.ready;
    await new Promise((done) => setTimeout(done, 200));
    const after = elements.map(widthOf);
    return [[changed, ...first.slice(1)], after];
  });
  expect(atOnce).toEqual(later);
  expect(await installedFonts(page)).toEqual([]);
});

test("frames that may not run scripts", async ({ page }) => {
  await page.goto(EMPTY);
  await page.setContent(`<iframe sandbox srcdoc="<style>p { font: 20px Arial } b { font-family: monospace }</style><p style='-webkit-text-stroke: 2px red'>Sandboxed <b>13</b> <code>code</code></p><select><option>One</select>"></iframe>`);
  await page.frameLocator("iframe").locator("select").waitFor();
  await expect.poll(() => installedFonts(page)).toEqual([]);
});
