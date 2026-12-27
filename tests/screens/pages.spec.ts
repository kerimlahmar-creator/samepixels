import { expect, installedFonts, test } from "samepixels";

for (const name of ["system", "forms", "scripts", "webfonts"]) {
  test(name, async ({ page }) => {
    await page.goto(`/pages/${name}.html`);
    if (name === "scripts") await page.locator("[data-done]").waitFor();
    await expect(page).toHaveScreenshot(`${name}.png`, { fullPage: true });
    const expected = name === "webfonts" ? [{ font: expect.any(String), text: expect.stringContaining("日本") }] : [];
    expect(await installedFonts(page)).toEqual(expected);
  });
}
