import type { Page } from "@playwright/test";

/** The fonts from the computer that a page ended up using, with the text they were used for. */
export async function installedFonts(page: Page): Promise<string[]> {
  const session = await page.context().newCDPSession(page);
  await session.send("DOM.enable");
  await session.send("CSS.enable");
  const { root } = await session.send("DOM.getDocument", { depth: -1, pierce: true });
  const found = new Set<string>();
  const visit = async (node: typeof root): Promise<void> => {
    const text = (node.children ?? []).filter((child) => child.nodeType === 3).map((child) => child.nodeValue.trim()).join(" ");
    if (node.nodeType === 1 && text && !/^(?:script|style|template|title)$/.test(node.localName)) {
      const { fonts } = await session.send("CSS.getPlatformFontsForNode", { nodeId: node.nodeId }).catch(() => ({ fonts: [] }));
      for (const font of fonts) if (!font.isCustomFont) found.add(`${font.familyName}: ${text.slice(0, 60)}`);
    }
    for (const child of [...(node.children ?? []), ...(node.shadowRoots ?? []), ...(node.contentDocument ? [node.contentDocument] : [])]) await visit(child);
  };
  await visit(root);
  return [...found];
}
