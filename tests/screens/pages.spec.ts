import { expect, installedFonts, samepixels, test } from "samepixels";

for (const name of ["system", "forms", "scripts", "webfonts", "images"]) {
  test(name, async ({ page }) => {
    await page.goto(`/pages/${name}.html`);
    if (name === "scripts") await page.locator("[data-done]").waitFor();
    await expect(page).toHaveScreenshot(`${name}.png`, { fullPage: true });
    expect(await installedFonts(page)).toEqual([]);
  });
}

for (const recordedWith of [true, false]) {
  test(`webfonts, from a recording made ${recordedWith ? "with" : "without"} this`, async ({ page, browser, baseURL }, testInfo) => {
    const path = testInfo.outputPath("recorded.har");
    const context = await browser.newContext({ recordHar: { path }, viewport: { width: 800, height: 600 } });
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
