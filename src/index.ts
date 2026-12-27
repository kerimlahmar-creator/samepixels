import { type BrowserContext, expect, type Fixtures, type PlaywrightTestArgs, type PlaywrightTestOptions, type PlaywrightWorkerArgs, type PlaywrightWorkerOptions, test as base } from "@playwright/test";
import { cssRewriter } from "./css/rewrite";
import { changeNetwork } from "./network";
import { runtime } from "./page/runtime";
import { BRIDGE, pageOptions, standInFile } from "./standins";

/** What Chromium has to be started with. Without it, Linux moves letters to whole pixels. */
export const launchArgs = ["--font-render-hinting=none"];

export interface SamePixelsOptions {}

/** Makes the pages of a browser context look the same on every system. Call it before opening any. */
export async function samepixels(context: BrowserContext, _options: SamePixelsOptions = {}): Promise<void> {
  const page = pageOptions();
  await changeNetwork(context, page.css);
  await context.exposeFunction(BRIDGE, (files: string[]) => files.map((file) => standInFile(file)?.toString("base64")));
  await context.addInitScript({ content: `(${runtime.toString()})(${JSON.stringify(page)}, ${cssRewriter.toString()});` });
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

  context: async ({ context, samepixels: options, browserName, headless, channel }, use) => {
    if (options && browserName === "chromium" && headless && !channel) await samepixels(context, options);
    await use(context);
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
export { expect };
