import { devices } from "@playwright/test";
import { expect, installedFonts, samepixels, test } from "samepixels";

for (const name of ["system", "systems", "forms", "webfonts", "effects", "outlines", "scripts", "images", "bootstrap", "tailwind", "chart", "editor"]) {
  test(name, async ({ page }) => {
    await page.goto(`/pages/${name}.html`);
    if (name === "scripts") await page.locator("[data-done]").waitFor();
    await expect(page).toHaveScreenshot(`${name}.png`, { fullPage: true });
    expect(await installedFonts(page)).toEqual([]);
  });
}

const FRAMEWORKS = {
  none: undefined,
  bulma: "bulma/css/bulma.min.css",
  github: "github-markdown-css/github-markdown.css",
  pico: "@picocss/pico/css/pico.min.css",
  water: "water.css/out/water.css",
};
for (const [name, path] of Object.entries(FRAMEWORKS)) {
  test(`every element, framework: ${name}`, async ({ page }) => {
    await page.route("**/framework.css", (route) => (path ? route.fulfill({ path: `node_modules/${path}` }) : route.abort()));
    await page.goto("/pages/everything.html");
    await expect(page).toHaveScreenshot(`everything-${name}.png`, { fullPage: true });
    expect(await installedFonts(page)).toEqual([]);
  });
}

const { defaultBrowserType, ...phone } = devices["Pixel 7"]!;
const SCREENS = { ordinary: {}, sharp: { deviceScaleFactor: 2 }, uneven: { deviceScaleFactor: 1.5 }, phone };
for (const [screen, options] of Object.entries(SCREENS)) {
  test.describe(() => {
    test.use(options);
    test(`unusual text, screen: ${screen}`, async ({ page }) => {
      await page.goto("/pages/unusual.html");
      await expect(page).toHaveScreenshot(`unusual-${screen}.png`, { fullPage: true, scale: "device" });
      expect(await installedFonts(page)).toEqual([]);
    });
  });
}

test.describe(() => {
  test.use({ samepixels: { fonts: ["@fontsource/noto-sans-jp/400.css", "@fontsource/noto-sans-jp/700.css"] } });
  test("Japanese", async ({ page }) => {
    await page.goto("/pages/japanese.html");
    await expect(page).toHaveScreenshot("japanese.png", { fullPage: true });
    expect(await installedFonts(page)).toEqual([]);
  });
});

for (const recordedWith of [true, false]) {
  test(`web fonts from a recording made ${recordedWith ? "with" : "without"} this`, async ({ page, browser, baseURL, viewport }, testInfo) => {
    const path = testInfo.outputPath("recorded.har");
    const context = await browser.newContext({ recordHar: { path }, viewport });
    if (recordedWith) await samepixels(context);
    const first = await context.newPage();
    await first.goto(`${baseURL}/pages/webfonts.html`);
    await first.waitForLoadState("networkidle");
    await context.close();

    await page.routeFromHAR(path);
    await page.goto("/pages/webfonts.html");
    await expect(page).toHaveScreenshot("webfonts.png", { fullPage: true });
    expect(await installedFonts(page)).toEqual([]);
  });
}
