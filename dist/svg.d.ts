/** Text in an SVG image can only use fonts that are inside the image, so this puts the ones that it needs there. */
import { type Embed } from "./css/rewrite";
import type { PageOptions } from "./page/runtime";
export declare function changeImage(svg: string, options: PageOptions, embed: Embed): string;
