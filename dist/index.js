"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.installedFonts = exports.expect = exports.test = exports.fixtures = exports.launchArgs = void 0;
exports.samepixels = samepixels;
const node_path_1 = require("node:path");
const test_1 = require("@playwright/test");
Object.defineProperty(exports, "expect", { enumerable: true, get: function () { return test_1.expect; } });
const rewrite_1 = require("./css/rewrite");
const network_1 = require("./network");
const runtime_1 = require("./page/runtime");
const report_1 = require("./report");
Object.defineProperty(exports, "installedFonts", { enumerable: true, get: function () { return report_1.installedFonts; } });
const standins_1 = require("./standins");
/**
 * What Chromium has to be started with. Without the first, Linux moves letters to whole pixels. Without the second, a Mac may draw
 * with its graphics chip, which smooths edges in its own way.
 */
exports.launchArgs = ["--font-render-hinting=none", "--disable-gpu"];
/**
 * Makes the pages of a browser context look the same on every system, for tests that make their own contexts. Call it before opening
 * any pages, in a browser that was started with `launchArgs`.
 */
async function samepixels(context, options) {
    await start(context, options);
}
async function start(context, { fonts = [] } = {}, folders = [process.cwd()], offline = false) {
    const page = (0, standins_1.pageOptions)(fonts, folders);
    const network = await (0, network_1.changeNetwork)(context, page, offline);
    await context.exposeFunction(standins_1.BRIDGE, (files) => files.map((file) => (0, standins_1.standInAt)(file)?.toString("base64")));
    await context.addInitScript({ content: `(${runtime_1.runtime.toString()})(${JSON.stringify(page)}, ${rewrite_1.cssRewriter.toString()});` });
    context.pages().forEach(helpWithoutScripts);
    context.on("page", helpWithoutScripts);
    return network;
}
/** Where a page may not run scripts, ours don't hear of what is on the page, unless we call them. */
function helpWithoutScripts(page) {
    const catchUp = () => window[Symbol.for("samepixels")]?.();
    page.on("framenavigated", (frame) => void frame.waitForLoadState().then(() => frame.evaluate(catchUp)).catch(() => undefined));
}
/** For projects that extend `test` themselves: `base.extend(fixtures)`. */
exports.fixtures = {
    samepixels: [{}, { option: true }],
    launchOptions: [
        async ({ launchOptions, browserName }, use) => {
            await use(browserName === "chromium" ? { ...launchOptions, args: [...(launchOptions.args ?? []), ...exports.launchArgs] } : launchOptions);
        },
        { scope: "worker" },
    ],
    context: async ({ context, samepixels: options, browserName, launchOptions, offline }, use, testInfo) => {
        if (!options || browserName !== "chromium")
            return use(context);
        const missing = exports.launchArgs.filter((arg) => !launchOptions.args?.includes(arg));
        if (missing.length) {
            throw new Error(`samepixels needs the browser to start with ${missing.join(" and ")}. If you use test.use({ launchOptions }), add the "launchArgs" that samepixels exports to its "args", or move launchOptions to your Playwright config.`);
        }
        const { configFile } = testInfo.config;
        const { problems } = await start(context, options, [...(configFile ? [(0, node_path_1.dirname)(configFile)] : []), process.cwd()], offline);
        await use(context);
        if (testInfo.status === testInfo.expectedStatus)
            return;
        const report = await (0, report_1.describe)(context, problems);
        if (report)
            await testInfo.attach("samepixels", { body: report, contentType: "text/plain" });
    },
    // One set of screenshots for all systems, so their names must not contain the system.
    _samepixelsNames: [
        async ({ samepixels: options, browserName }, use, testInfo) => {
            if (options && browserName === "chromium")
                testInfo.snapshotSuffix = "";
            await use();
        },
        { auto: true },
    ],
};
exports.test = test_1.test.extend(exports.fixtures);
