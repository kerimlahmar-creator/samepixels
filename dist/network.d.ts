import type { BrowserContext } from "@playwright/test";
import type { PageOptions } from "./page/runtime";
export interface Network {
    /** Fonts that could not be converted, and why. */
    problems: Map<string, string>;
}
export declare function changeNetwork(context: BrowserContext, page: PageOptions, offline?: boolean): Promise<Network>;
