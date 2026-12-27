/** Finds out what still looks different on another computer, and why. */
import type { BrowserContext, Page } from "@playwright/test";
/** The text on a page that is drawn with fonts of this computer, because no other font has all of its characters. */
export declare function installedFonts(page: Page): Promise<{
    font: string;
    text: string;
}[]>;
/** What to tell someone whose test has failed, if there is anything. A page that hangs must not make the test hang too. */
export declare function describe(context: BrowserContext, problems: Map<string, string>): Promise<string>;
