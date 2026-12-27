import { type BrowserContext, expect, type Fixtures, type PlaywrightTestArgs, type PlaywrightTestOptions, type PlaywrightWorkerArgs, type PlaywrightWorkerOptions } from "@playwright/test";
import { installedFonts } from "./report";
/**
 * What Chromium has to be started with. Without the first, Linux moves letters to whole pixels. Without the second, a Mac may draw
 * with its graphics chip, which smooths edges in its own way.
 */
export declare const launchArgs: string[];
export interface SamePixelsOptions {
    /**
     * Fonts for characters that the built-in ones don't have, such as Chinese, Japanese, Korean, Thai or Hindi. Each one is a font
     * file, or a stylesheet with `@font-face` rules, for example "@fontsource/noto-sans-jp/400.css". The path of a file starts at the
     * folder of your Playwright config, or at the current one.
     */
    fonts?: string[];
}
/**
 * Makes the pages of a browser context look the same on every system, for tests that make their own contexts. Call it before opening
 * any pages, in a browser that was started with `launchArgs`.
 */
export declare function samepixels(context: BrowserContext, options?: SamePixelsOptions): Promise<void>;
export interface SamePixelsFixtures {
    /** Settings, or `false` to switch it off. */
    samepixels: SamePixelsOptions | false;
}
type Own = SamePixelsFixtures & {
    _samepixelsNames: void;
};
/** For projects that extend `test` themselves: `base.extend(fixtures)`. */
export declare const fixtures: Fixtures<Own, {}, PlaywrightTestArgs & PlaywrightTestOptions, PlaywrightWorkerArgs & PlaywrightWorkerOptions>;
export declare const test: import("@playwright/test").TestType<PlaywrightTestArgs & PlaywrightTestOptions & SamePixelsFixtures & {
    _samepixelsNames: void;
}, PlaywrightWorkerArgs & PlaywrightWorkerOptions>;
export { expect, installedFonts };
