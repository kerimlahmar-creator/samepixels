import { type BrowserContext, expect, type Fixtures, type PlaywrightTestArgs, type PlaywrightTestOptions, type PlaywrightWorkerArgs, type PlaywrightWorkerOptions, test as base } from "@playwright/test";
import { cssRewriter } from "./css/rewrite";
import { changeNetwork, type Network } from "./network";
import { runtime } from "./page/runtime";
import { describe, installedFonts } from "./report";
import { BRIDGE, pageOptions, standInAt } from "./standins";

/**
 * What Chromium has to be started with. Without the first, Linux moves letters to whole pixels. Without the second, a Mac may draw
 * with its graphics chip, which smooths edges in its own way.
 */
export const launchArgs = ["--font-render-hinting=none", "--disable-gpu"];

export interface SamePixelsOptions {
  /**
   * Fonts for characters that the built-in ones don't have, such as Chinese, Japanese, Arabic or Hindi. Each one is a font file, or
   * a stylesheet with `@font-face` rules, for example "@fontsource/noto-sans-jp/400.css".
   */
  fonts?: string[];
}

/**
 * Makes the pages of a browser context look the same on every system, for tests that make their own contexts. Call it before opening
 * any pages, in a browser that was started with `launchArgs`.
 */
export async function samepixels(context: BrowserContext, options?: SamePixelsOptions): Promise<void> {
  await start(context, options);
}

async function start(context: BrowserContext, { fonts = [] }: SamePixelsOptions = {}): Promise<Network> {
  const page = pageOptions(fonts);
  const network = await changeNetwork(context, page);
  await context.exposeFunction(BRIDGE, (files: string[]) => files.map((file) => standInAt(file)?.toString("base64")));
  await context.addInitScript({ content: `(${runtime.toString()})(${JSON.stringify(page)}, ${cssRewriter.toString()});` });
  return network;
}

export interface SamePixelsFixtures {
  /** Settings, or `false` to switch it off. */
  samepixels: SamePixelsOptions | false;
}

type Own = SamePixelsFixtures & { _samepixelsNames: void };

/** For projects that extend `test` themselves: `base.extend(fixtures)`. */
export const fixtures: Fixtures<Own, {}, PlaywrightTestArgs & PlaywrightTestOptions, PlaywrightWorkerArgs & PlaywrightWorkerOptions> = {
  samepixels: [{}, { option: true }],

  launchOptions: [
    async ({ launchOptions, browserName }, use) => {
      await use(browserName === "chromium" ? { ...launchOptions, args: [...(launchOptions.args ?? []), ...launchArgs] } : launchOptions);
    },
    { scope: "worker" },
  ],

  context: async ({ context, samepixels: options, browserName }, use, testInfo) => {
    if (!options || browserName !== "chromium") return use(context);
    const { problems } = await start(context, options);
    await use(context);
    if (testInfo.status === testInfo.expectedStatus) return;
    const report = await describe(context, problems);
    if (report) await testInfo.attach("samepixels", { body: report, contentType: "text/plain" });
  },

  // One set of screenshots for all systems, so their names must not contain the system.
  _samepixelsNames: [
    async ({ samepixels: options, browserName }, use, testInfo) => {
      if (options && browserName === "chromium") testInfo.snapshotSuffix = "";
      await use();
    },
    { auto: true },
  ],
};

export const test = base.extend<Own>(fixtures);
export { expect, installedFonts };
