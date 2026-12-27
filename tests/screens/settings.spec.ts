import { test } from "samepixels";

// This replaces the settings that samepixels gives to the browser, so it has to complain.
test.use({ launchOptions: { args: [] } });
test.fail("a browser without the settings that it needs", ({ page }) => page.goto("/pages/system.html"));
