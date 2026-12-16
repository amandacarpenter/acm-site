import { chromium } from "playwright-core";
import binary from "@sparticuz/chromium";
import express from "express";
import { once } from "node:events";
import { readFile, writeFile } from "node:fs/promises";
import { SITE_URL } from "../shared/seo";

// Render anonymous, public pages only. Never connect the build to Clerk,
// analytics, the production database, or other remote services.
export async function prerender() {
  const xml = await readFile("dist/public/sitemap.xml", "utf8");
  const routes = Array.from(xml.matchAll(/<loc>([^<]+)<\/loc>/g), m => {
    const url = new URL(m[1]);
    if (url.origin !== SITE_URL || url.search || url.hash) throw Error(m[1]);
    return url.pathname;
  });
  const app = express();
  app.use(express.static("dist/public", {index: false}));
  app.get("/{*path}", (_,res) => res.sendFile("index.html", {root:"dist/public"}));
  const server = app.listen(0, "127.0.0.1");
  try {
    await once(server, "listening");
    const address = server.address();
    if (!address || typeof address === "string") throw Error("Missing preview port");
    const origin = "http://127.0.0.1:" + address.port;
    const browser = await chromium.launch({
      executablePath: process.env.PRERENDER_CHROME || await binary.executablePath(),
      args: ["--disable-dev-shm-usage", "--disable-gpu"],
    });
    try {
      const page = await browser.newPage({reducedMotion:"reduce", serviceWorkers:"block"});
      page.on("pageerror", e => console.warn(e.message.slice(0,150)));
      await page.route("**/*", route => {
        const url = new URL(route.request().url());
        if (url.origin !== origin || url.pathname.startsWith("/api/") ||
            !["document","script","stylesheet"].includes(route.request().resourceType()))
          return route.abort();
        return route.continue();
      });
      const pages: Record<string,string> = {};
      for (const path of routes) {
        // Knowledge base pages are rendered from live data in Express.
        if (path.startsWith("/accessibility-guides")) continue;
        await page.goto(origin + path, {waitUntil:"domcontentloaded"});
        await page.waitForFunction(() => {
          const root = document.querySelector("#root");
          return root?.querySelector("h1") && root.querySelector("a[href]") &&
            (root.textContent?.trim().length ?? 0) > 200;
        }, undefined, {timeout:8000}).catch(() => {throw Error("Incomplete HTML: "+path)});
        pages[path] = await page.locator("#root").evaluate(root => {
          const clone = root.cloneNode(true) as HTMLElement;
          clone.querySelectorAll("script,iframe,object,embed").forEach(node => node.remove());
          return clone.innerHTML;
        });
        if (pages[path].includes(origin)) throw Error("Local preview URL in "+path);
      }
      if (!pages["/accessibility-checker"]) throw Error("Missing public checker");
      await writeFile("dist/public-pages.json", JSON.stringify(pages));
      console.log("Pre-rendered", Object.keys(pages).length, "public pages");
    } finally { await browser.close(); }
  } finally { server.close(); }
}
