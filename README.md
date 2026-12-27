# samepixels

**Playwright screenshots that match on macOS, Windows and Linux.**

Take a screenshot on your Mac, and the test passes on Linux in CI. You need no Docker, no second set of screenshots and no higher threshold.

<img src="docs/before-after.png" width="920" alt="The same page in six screenshots. With Playwright on its own, the ones from Windows and Linux differ from the one from macOS. With samepixels, all three are the same.">

## Install

```sh
npm install --save-dev github:kerimlahmar-creator/samepixels#v0.1.0
```

This gets it from GitHub, because it isn't on npm yet. New package managers only do that if you allow it:

- npm 12 needs `allow-git=root` in your project's `.npmrc`.
- Yarn 4.19 needs `https://github.com/kerimlahmar-creator/samepixels.git` in the list `approvedGitRepositories` of your `.yarnrc.yml`.

Then change where `test` comes from:

```diff
-import { test, expect } from "@playwright/test";
+import { test, expect } from "samepixels";

 test("home page", async ({ page }) => {
   await page.goto("/");
   await expect(page).toHaveScreenshot();
 });
```

And take your screenshots once more, on any system:

```sh
npx playwright test --update-snapshots=all
```

They now have names without `darwin` or `linux` in them, because there is one set for everybody. You can delete the old ones. If your config has a `snapshotPathTemplate` with `{platform}` in it, take that out.

It works with Playwright 1.55 or newer, in Chromium. Tests in Firefox and WebKit run as if samepixels wasn't there.

## How it works

Chromium lets each system draw the letters on a page, and each one smooths, darkens and rounds them in its own way. But there is one kind of letter that Chromium draws itself: color glyphs, the kind that emoji are made of. So samepixels turns every font into a color font on its way to the page. The outlines stay the same, and so do kerning, ligatures and variable fonts. The color is that of the text.

Pages also use fonts that come with the system. These get an open font instead, on every system:

| Your CSS says | It gets |
|---|---|
| `Arial`, `Helvetica`, `Verdana`, `Tahoma`, `Impact`, `Comic Sans MS`, `sans-serif` | Arimo |
| `system-ui`, `-apple-system`, `Segoe UI` | Inter |
| `Times New Roman`, `Palatino`, `serif` | Tinos |
| `Georgia` | Gelasio |
| `Courier New`, `Menlo`, `Consolas`, `monospace` | Cousine |
| `math` | STIX Two Math |
| arrows, check marks and other symbols | DejaVu Sans |
| emoji | Noto Color Emoji |

Arimo, Tinos, Cousine and Gelasio have letters of the same widths as Arial, Times New Roman, Courier New and Georgia, so lines still break in the same places.

A few other things differ between systems, and samepixels evens them out too: the arrow of a dropdown, the size of a text area, the space that `scrollbar-gutter` keeps free, and the colors of the focus ring, of selected text and of CSS names such as `Highlight`. Automatic hyphens are off, because each system puts them somewhere else.

This all happens in the test's browser, so your site doesn't change.

## What your screenshots no longer show

A screenshot shows your layout, colors, images and web fonts. It doesn't show how your page looks in the fonts of a real Mac or Windows computer. If a test is about exactly that, switch samepixels off for it:

```ts
test.use({ samepixels: false });
```

That leaves two browser settings on. To go without those as well, import `test` from `@playwright/test` in that file.

Some text looks a little different from the original, though it is the same on every system:

- An underline runs through letters such as g and p, instead of leaving a gap for them.
- An outline made with `-webkit-text-stroke` or an SVG `stroke` only goes around the outside of a letter, and hollow letters are filled in.
- SVG text with a gradient has one color, the one in the middle. With a pattern, it is black.
- `font-synthesis: none` only works on `html` or `body`. Elsewhere, text can still be bold if its font has no bold version.

## More languages

The built-in fonts cover Latin, Greek, Cyrillic, Hebrew, Arabic, Armenian, Georgian and Lao. For others, name a font to fall back on. It can be a font file, with a path that starts at your config's folder, or a stylesheet with `@font-face` rules, such as the ones from [Fontsource](https://fontsource.org):

```ts
// playwright.config.ts
import { defineConfig } from "@playwright/test";
import type { SamePixelsFixtures } from "samepixels";

export default defineConfig<SamePixelsFixtures>({
  use: {
    samepixels: { fonts: ["@fontsource/noto-sans-jp/400.css", "@fontsource/noto-sans-jp/700.css"] },
  },
});
```

If a test fails, its report has an attachment called "samepixels" that says which text was still drawn with a font of that computer. You can also check this yourself:

```ts
import { installedFonts } from "samepixels";

expect(await installedFonts(page)).toEqual([]);
```

## If you already have your own `test`

```ts
import { fixtures } from "samepixels";
import { test as base } from "./my-fixtures";

export const test = base.extend(fixtures);
```

And for a context that you make yourself:

```ts
import { chromium } from "@playwright/test";
import { launchArgs, samepixels } from "samepixels";

const browser = await chromium.launch({ args: launchArgs });
const context = await browser.newContext();
await samepixels(context);
```

If your `test` still comes from `@playwright/test`, screenshots of this context have the system in their names. `test.info().snapshotSuffix = ""` takes it out.

## What can still differ

- `<input type="datetime-local">`, which has a comma on some systems, and `<input type="month">` before Playwright 1.57
- Text that a web worker draws on a canvas
- Text inside SVG images, unless their address ends in `.svg`
- Times in the computer's own time zone, unless you set Playwright's `timezoneId`
- Pages that ask which system they are on, for example to show ⌘ or Ctrl. If they look at the user agent, `...devices["Desktop Chrome"]` from Playwright gives everyone the same one
- Browsers with a window, as with `--headed`

And some things to know:

- Everyone needs the same version of Playwright, because each one comes with its own version of Chromium. A lockfile takes care of that.
- If a test file has `test.use({ launchOptions })`, add the `launchArgs` that samepixels exports to its `args`. In your config, that happens by itself.
- `toHaveCSS("font-family", …)` sees the names that samepixels adds, and so does a script that reads the rules of a stylesheet.
- samepixels changes what comes over the network, and that makes Playwright switch the browser's cache off and answer CORS preflight requests itself. Requests with `__samepixels__` in their address are for its own fonts.
- On a laptop, most pages take 10 to 100 ms longer to load. Our test pages with many emoji, or with text in SVG images, take 200 to 350 ms longer.

Found a page that differs? Please [open an issue](https://github.com/kerimlahmar-creator/samepixels/issues) with a piece of its HTML.

## Other ways to do this

- **Docker** runs the same Linux browser everywhere. It also works for Firefox and WebKit, and nothing on the page changes. Everyone who takes screenshots needs Docker.
- **One set of screenshots for each system** is what Playwright does by default. You take, review and store every picture several times.
- **A higher threshold** hides the differences between systems, and also small mistakes that you want to find.
- **Hosted services** draw your pages on their own computers. Most cost money above a certain number of screenshots.

## Development

```sh
npm ci
npx playwright install chromium
npm test
```

The tests compare pages with web fonts, forms, charts, a code editor, SVG images, Bootstrap, Tailwind, Bulma, Pico and more. There is one set of screenshots, and [the workflow](.github/workflows/test.yml) checks it on Ubuntu, Windows and macOS.

## License

[MIT](LICENSE). The fonts are separate npm packages with their own licenses: DejaVu Sans has the Bitstream Vera license, and all others have the SIL Open Font License.
