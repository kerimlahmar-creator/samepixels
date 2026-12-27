import { readFileSync } from "node:fs";
import { expect, test } from "samepixels";
import { installedFonts } from "./installed-fonts";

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
  await page.route("**/mine.woff2", (route) => route.fulfill({ path: `.${FONT}`, contentType: "font/woff2" }));
  await page.route("**/continued.woff2", (route) => route.continue({ url: `http://localhost:4181${FONT}` }));
  await page.goto("/pages/system.html");
  await page.setContent(`<style>
    @font-face { font-family: Mine; src: url(http://localhost:4181/mine.woff2) }
    @font-face { font-family: Continued; src: url(http://localhost:4181/continued.woff2) }
  </style><p style="font: 20px Mine">Mine</p><p style="font: 20px Continued">Continued</p>`);
  await expect(page).toHaveScreenshot("routes.png", { clip: { x: 0, y: 0, width: 200, height: 120 } });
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
