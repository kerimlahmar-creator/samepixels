// A small web server for the test pages.
import { createReadStream, existsSync, statSync } from "node:fs";
import { createServer } from "node:http";
import { dirname, extname, join, normalize } from "node:path";
import { fileURLToPath } from "node:url";

const root = dirname(fileURLToPath(import.meta.url));
const TYPES = { ".html": "text/html", ".css": "text/css", ".js": "text/javascript", ".woff2": "font/woff2", ".svg": "image/svg+xml" };

createServer((request, response) => {
  const { pathname } = new URL(request.url, "http://localhost");
  const [, folder] = pathname.split("/");
  if (folder === "redirect") return response.writeHead(302, { location: pathname.slice("/redirect".length) }).end();
  const file = join(folder === "node_modules" ? dirname(root) : root, normalize(decodeURIComponent(pathname)));
  if (!existsSync(file) || !statSync(file).isFile()) return response.writeHead(404).end();
  response.setHeader("content-type", TYPES[extname(file)] ?? "application/octet-stream");
  createReadStream(file).pipe(response);
}).listen(Number(process.env.PORT ?? 4181));
