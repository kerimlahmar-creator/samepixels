/** Finds out what still looks different on another computer, and why. */
import type { BrowserContext, Page } from "@playwright/test";

/** The text on a page that is drawn with fonts of this computer, because no other font has all of its characters. */
export async function installedFonts(page: Page): Promise<{ font: string; text: string }[]> {
  const session = await page.context().newCDPSession(page);
  try {
    await session.send("DOM.enable");
    await session.send("CSS.enable");
    const { root } = await session.send("DOM.getDocument", { depth: -1, pierce: true });
    const found: { font: string; text: string }[] = [];
    const visit = async (node: typeof root): Promise<void> => {
      const children = node.children ?? [];
      const text = children.map(({ nodeType, nodeValue }) => (nodeType === 3 ? nodeValue : "")).join("").replace(/\s+/g, " ").trim();
      if (text && !/^(?:script|style|template|title|noscript)$/.test(node.localName)) {
        const { fonts } = await session.send("CSS.getPlatformFontsForNode", { nodeId: node.nodeId }).catch(() => ({ fonts: [] }));
        for (const { familyName, isCustomFont } of fonts) if (!isCustomFont) found.push({ font: familyName, text });
      }
      for (const child of [...children, ...(node.shadowRoots ?? []), ...(node.contentDocument ? [node.contentDocument] : [])]) await visit(child);
    };
    await visit(root);
    return found;
  } finally {
    await session.detach();
  }
}

/** What to tell someone whose test has failed, if there is anything. */
export async function describe(context: BrowserContext, problems: Map<string, string>): Promise<string> {
  const lines = [...problems].map(([font, reason]) => `Not converted, so it may look different on other systems: ${font} (${reason})`);
  for (const page of context.pages()) {
    const found = await installedFonts(page).catch(() => []);
    for (const { font, text } of found.slice(0, 20)) {
      const unusual = [...new Set(text.match(/[^\0-\u024f\s]/gu))].slice(0, 20).join("");
      lines.push(`Drawn with "${font}" from this computer: ${unusual && unusual !== text ? `${unusual} in ` : ""}"${text.slice(0, 80)}"`);
    }
    if (found.length) lines.push(`Other computers may not have ${found.length > 1 ? "these fonts" : "this font"}. The "fonts" option can bring one that has these characters.`);
  }
  return lines.join("\n");
}
