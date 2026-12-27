import { readFileSync } from "node:fs";
import { expect, installedFonts, samepixels, test } from "samepixels";
import { describe } from "../../dist/report";

const FONT = "/node_modules/@fontsource/lora/files/lora-latin-400-normal.woff2";

for (const name of ["system", "forms"]) {
  test(`leaves no trace in the elements of ${name}`, async ({ page }) => {
    const plain = readFileSync(`tests/pages/${name}.html`, "utf8");
    await page.goto(`/pages/${name}.html`);
    const [ours, original] = await page.evaluate((html) => [document.body.outerHTML, new DOMParser().parseFromString(html, "text/html").body.outerHTML], plain);
    expect(ours).toBe(original);
    expect(await page.evaluate(() => document.getAnimations().length)).toBe(0);
  });
}

test("changes fonts that a test answers itself", async ({ page }) => {
  const seen: string[] = [];
  const answer: Parameters<typeof page.route>[1] = (route, request) => {
    seen.push(request.url(), route.request().url());
    return route.fulfill({ path: `.${FONT}`, contentType: "font/woff2" });
  };
  await page.route("**/glob.woff2", answer);
  await page.route("/query.woff2?v=2", answer);
  await page.route(/regex\.woff2$/, answer);
  await page.route(({ pathname }) => pathname === "/function.woff2", answer);
  await page.route("**/continued.woff2", (route) => route.continue({ url: `http://localhost:4181${FONT}` }));
  await page.route("**/fetched.{woff,woff2}", async (route) => route.fulfill({ response: await route.fetch({ url: `http://localhost:4181${FONT}` }) }));
  await page.route("**/never.woff2", (route) => route.abort());
  await page.goto("/pages/system.html");
  const names = ["glob.woff2", "query.woff2?v=2", "regex.woff2", "function.woff2", "continued.woff2", "fetched.woff2", "never.woff2"];
  const line = (name: string, i: number) => `
    <style>@font-face { font-family: Font${i}; src: url(http://localhost:4181/${name}) }</style>
    <p style="margin: 0; font: 20px/28px Font${i}, Arial">${name}, <b>bold</b></p>`;
  await page.setContent(names.map(line).join(""));
  await expect(page).toHaveScreenshot("routes.png", { clip: { x: 0, y: 0, width: 300, height: 210 } });
  expect([...new Set(seen)].sort()).toEqual(["function.woff2", "glob.woff2", "query.woff2?v=2", "regex.woff2"].map((name) => `http://localhost:4181/${name}`));

  await page.unroute(/regex\.woff2$/);
  await page.unroute("**/glob.woff2", answer);
  const load = (name: string) => page.evaluate((name) => fetch(`/${name}`).then(({ ok }) => ok), name);
  expect([await load("glob.woff2"), await load("regex.woff2"), await load("function.woff2")]).toEqual([false, false, true]);
});

test("a page with a strict security policy", async ({ page }) => {
  await page.route("**/strict.html", (route) =>
    route.fulfill({
      contentType: "text/html",
      headers: { "content-security-policy": "default-src 'none'; style-src 'nonce-a'; font-src https://fonts.example" },
      body: `<!doctype html><meta charset="utf-8"><style nonce="a">p { font: 20px Arial }</style><p>Strict → ✓ 😀 Größe</p><code>code</code> <select><option>One</select>`,
    }),
  );
  const complaints: string[] = [];
  page.on("console", (message) => complaints.push(message.text()));
  await page.goto("/strict.html");
  await expect(page).toHaveScreenshot("strict.png", { clip: { x: 0, y: 0, width: 300, height: 120 } });
  expect(await installedFonts(page)).toEqual([]);
  expect(complaints.length).toBeLessThanOrEqual(1);
});

test("a service worker that answers everything", async ({ page, context }) => {
  await page.goto("/pages/worker.html");
  await page.evaluate(() => navigator.serviceWorker.ready.then(() => undefined));
  const picture = { clip: { x: 0, y: 0, width: 300, height: 90 } };
  await expect(page).toHaveScreenshot("worker.png", picture);
  for (let visit = 0; visit < 2; visit++) {
    await page.reload();
    expect(await page.evaluate(() => navigator.serviceWorker.controller !== null)).toBe(true);
    await expect(page).toHaveScreenshot("worker.png", picture);
    expect(await installedFonts(page)).toEqual([]);
  }
  await context.setOffline(true);
  await page.reload();
  expect(await page.evaluate(() => document.fonts.load("20px Linked").then(({ length }) => length))).toBeGreaterThan(0);
});

test("every element keeps its size", async ({ browser }) => {
  const CODE = [
    "", "font-family: monospace", "font: 1em monospace", "font: 87.5%/2 monospace", "font-family: monospace, monospace", "font-family: Menlo, monospace",
    "font-family: inherit", "font-size: 1em", "font-size: 87.5%", "font-size: 20px", "font-size: small", "line-height: 2",
  ];
  const SELECT = ["", "line-height: 2", "appearance: none", "font: 15px/2 Arial", "font: 15px/2 Arial; appearance: none", "border: 0; line-height: 40px"];
  const html = [
    ...CODE.map((rule, i) => `<style>.code${i} { ${rule} }</style><code class="code${i}">code</code> <pre class="code${i}">pre <code class="code${i}">code</code></pre>`),
    ...SELECT.map((rule, i) => `<style>.select${i} { ${rule} }</style><select class="select${i}"><option>One</select> <select multiple class="select${i}"><option>One</select>`),
  ];
  const sizes: unknown[] = [];
  for (const isOn of [false, true]) {
    const context = await browser.newContext();
    if (isOn) await samepixels(context);
    const page = await context.newPage();
    await page.setContent(html.join(""));
    const measure = () => page.locator("code, pre, select").evaluateAll((all) => all.map((element) => {
      const { fontSize, lineHeight, height } = getComputedStyle(element);
      return [element.localName, element.className, fontSize, lineHeight, element.localName === "select" ? height : ""].join(" ");
    }));
    const before = await measure();
    await page.addStyleTag({ content: "body { font-size: 24px } code { font-size: 50% }" });
    sizes.push([...before, ...(await measure())]);
    await context.close();
  }
  expect(sizes[1]).toEqual(sizes[0]);
});

test("text in web fonts keeps its width", async ({ browser, baseURL }) => {
  const widths: number[][] = [];
  for (const isOn of [false, true]) {
    const context = await browser.newContext();
    if (isOn) await samepixels(context);
    const page = await context.newPage();
    await page.goto(`${baseURL}/pages/effects.html`);
    await page.evaluate(() => document.fonts.ready);
    widths.push(await page.locator("section span:not(.first), text").evaluateAll((all) => all.map((element) => element.getBoundingClientRect().width)));
    await context.close();
  }
  expect(widths[1]!.length).toBeGreaterThan(70);
  widths[1]!.forEach((width, i) => expect(Math.abs(width - widths[0]![i]!), `number ${i}`).toBeLessThan(0.6));
});

test("text keeps its color", async ({ browser }) => {
  // The middle of a "█" has the color of the text.
  const styles = [
    "color: #393", "color: #3936", "color: #212529bf", "color: #3936; opacity: .5", "-webkit-text-fill-color: #3936", "color: color(display-p3 0 1 0 / .3)",
    "color: transparent; text-shadow: 0 0 0 #3936", "color: transparent; background: linear-gradient(#393, #393); background-clip: text", "color: #393; filter: invert(1)",
  ];
  const html = `
    <!doctype html><style>body { margin: 0 } * { font: 40px/50px monospace; height: 50px; margin: 0 } button { all: unset; display: block; color: #1010104d }</style>
    ${styles.map((style) => `<p style="${style}">███</p>`).join("")}
    <button disabled>███</button>
    <svg style="display: block"><text y="40" fill="#393" fill-opacity=".4">███</text></svg>
    <canvas height="50" style="display: block"></canvas>
    <script>Object.assign(document.querySelector("canvas").getContext("2d"), { font: "40px monospace", globalAlpha: 0.4 }).fillText("███", 0, 40)</script>`;
  const colors = async (isOn: boolean) => {
    const context = await browser.newContext({ viewport: { width: 60, height: 50 * (styles.length + 3) } });
    if (isOn) await samepixels(context);
    const page = await context.newPage();
    await page.setContent(html);
    await page.evaluate(() => document.fonts.ready);
    const picture = (await page.screenshot()).toString("base64");
    const found = await page.evaluate(async (picture) => {
      const image = await createImageBitmap(await (await fetch(`data:image/png;base64,${picture}`)).blob());
      const canvas = new OffscreenCanvas(image.width, image.height).getContext("2d")!;
      canvas.drawImage(image, 0, 0);
      return Array.from({ length: image.height / 50 }, (_, i) => [...canvas.getImageData(30, 50 * i + 25, 1, 1).data]);
    }, picture);
    await context.close();
    return found;
  };
  const [ours, original] = [await colors(true), await colors(false)];
  expect(ours.length).toBe(styles.length + 3);
  // Except on a Mac, Chromium itself is a little off where ordinary letters are see-through.
  ours.forEach((color, i) => color.forEach((value, channel) => expect(Math.abs(value - original[i]![channel]!), `line ${i}: ${color} instead of ${original[i]}`).toBeLessThanOrEqual(6)));
});

test("a script that measures text at once", async ({ page }) => {
  // The line in the middle needs a font that is not there from the start.
  await page.route("**/measure", (route) =>
    route.fulfill({
      contentType: "text/html",
      body: `<pre style="font:15px monospace">a<span>│ ❯</span></pre><script>
        const span = document.querySelector("span");
        const measure = () => [span.offsetWidth, span.getBoundingClientRect().height, getComputedStyle(span.parentElement).height];
        window.first = measure();
        document.fonts.ready.then(() => { window.last = measure(); });
      </script>`,
    }),
  );
  await page.goto("/measure");
  await page.waitForFunction("window.last");
  expect(await page.evaluate("window.first")).toEqual(await page.evaluate("window.last"));
});

for (const [name, css] of Object.entries({ "in the page": "<style>@import url(/none.css)</style><style>FONT</style>", "from the network": '<link rel="stylesheet" href="/bold-now.css">' })) {
  test(`bold text at once, in a font without a bold version, ${name}`, async ({ page }) => {
    const font = "@font-face{font-family:'Only Regular';src:url(/node_modules/@fontsource/lora/files/lora-latin-400-normal.woff2);unicode-range:U+0000-00FF}";
    await page.route("**/bold-now.css", (route) => route.fulfill({ contentType: "text/css", body: font }));
    await page.route("**/bold-now", (route) => route.fulfill({ contentType: "text/html", body: `${css.replace("FONT", font)}<p style="font:16px 'Only Regular',monospace">Text <b></b></p>` }));
    await page.goto("/bold-now");
    const [regular, ...bold] = await page.evaluate(async () => {
      await document.fonts.load("16px 'Only Regular'");
      const context = document.createElement("canvas").getContext("2d")!;
      context.font = "16px 'Only Regular',monospace";
      const { width } = context.measureText("Bold");
      context.font = "bold 16px 'Only Regular',monospace";
      const element = document.querySelector("b")!;
      element.textContent = "Bold";
      return [width, context.measureText("Bold").width, element.getBoundingClientRect().width];
    });
    // The browser's own bold text is as wide as the regular one.
    for (const width of bold) expect(width).toBeCloseTo(regular!, 1);
  });
}

test("a stylesheet with a checksum", async ({ page }) => {
  const css = "p { font: 20px Verdana; color: rgb(1, 2, 3) }";
  const sum = await crypto.subtle.digest("SHA-256", Buffer.from(css));
  await page.route("**/sum.css", (route) => route.fulfill({ contentType: "text/css", body: css }));
  await page.route("**/sum.html", (route) =>
    route.fulfill({ contentType: "text/html", body: `<!doctype html><link rel="stylesheet" href="/sum.css" integrity="sha256-${Buffer.from(sum).toString("base64")}"><p>Checked</p>` }),
  );
  await page.goto("/sum.html");
  await expect(page.locator("p")).toHaveCSS("color", "rgb(1, 2, 3)");
  await expect(page.locator("p")).toHaveCSS("font-family", /samepixels sans/);
});

test("fonts that never come over the network", async ({ page }) => {
  const data = readFileSync(`.${FONT}`).toString("base64");
  await page.goto("/pages/system.html");
  await page.setContent(`<style>
    @font-face { font-family: Inside; src: url(data:font/woff2;base64,${data}) format("woff2") }
    p { margin: 0; font-size: 20px }
  </style>
  <p style="font-family: Inside">In the CSS, <b>bold</b></p><p style="font-family: Bytes">From a script, <b>bold</b></p>`);
  await page.evaluate(async (base64) => {
    const font = new FontFace("Bytes", Uint8Array.from(atob(base64), (char) => char.charCodeAt(0)));
    document.fonts.add(font);
    await font.loaded;
  }, data);
  await expect(page).toHaveScreenshot("inside.png", { clip: { x: 0, y: 0, width: 300, height: 80 } });
  expect(await installedFonts(page)).toEqual([]);
});

test("a script that loads every font only finds the page's own", async ({ page }) => {
  await page.goto("/pages/webfonts.html");
  const names = await page.evaluate(() => [...new Set([...document.fonts].map(({ family }) => family))].sort());
  expect(names).toEqual(["Arial", "Fallback", "Icons", "Linked", "Missing", "Styled", "Variable", "serif"].filter((name) => name !== "serif"));
});

test.describe("more fonts", () => {
  test.use({ samepixels: { fonts: ["@fontsource/noto-sans-thai/400.css"] } });
  test("cover more languages", async ({ page }) => {
    await page.goto("/pages/system.html");
    await page.setContent(`<style>p { margin: 0; font: 20px sans-serif }</style><p>Thai: ภาษาไทย, <b>ตัวหนา</b> ✓ 😀</p>`);
    await expect(page).toHaveScreenshot("thai.png", { clip: { x: 0, y: 0, width: 300, height: 40 } });
    expect(await installedFonts(page)).toEqual([]);
  });
});

test("waits for fonts before it tells", async ({ page }) => {
  await page.route("**/slow.woff2", async (route) => {
    await new Promise((done) => setTimeout(done, 300));
    await route.fulfill({ path: `.${FONT}` });
  });
  await page.goto("/pages/system.html");
  await page.setContent(`<style>@font-face { font-family: Slow; src: url(http://localhost:4181/slow.woff2) }</style><p style="font-family: Slow">Slow → ✓ 😀</p>`);
  expect(await installedFonts(page)).toEqual([]);
});

test("tells which text needs a font of this computer", async ({ page, context }) => {
  await page.goto("/pages/system.html");
  await page.setContent("<p>All fine</p><p>Some ภาษา here</p>");
  const report = await describe(context, new Map([["https://a.example/b.woff2", "it is broken"]]));
  expect(report).toMatch(/^Not converted.*b\.woff2 \(it is broken\)\nDrawn with ".*" from this computer: ภาษ in "Some ภาษา here"\nOther computers may not have this font\. The "fonts" option/);
});

test("other tabs", async ({ page, context }) => {
  await page.goto("/pages/system.html");
  const [other] = await Promise.all([context.waitForEvent("page"), page.evaluate(() => void window.open("/pages/forms.html"))]);
  await other.waitForLoadState();
  await expect(other.locator("body")).toHaveCSS("font-family", /samepixels ui/);
});

test.describe("switched off", () => {
  test.use({ samepixels: false });
  test("does nothing", async ({ page }) => {
    await page.goto("/pages/system.html");
    expect(await page.evaluate(() => document.fonts.size)).toBe(0);
    await expect(page.locator(".a").first()).toHaveCSS("font-family", "Arial, sans-serif");
  });
});
