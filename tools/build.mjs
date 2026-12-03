// Builds the app into single self-contained HTML files:
//   dist/index.html            the full app (served by server/server.js, installable PWA)
//   dist/manifest.webmanifest, dist/sw.js, dist/icons/*   PWA wrapper
//   dist/SokolChess-offline.html  the same app for opening as a plain file (no server needed)
//   router/chess.html          compact build for the D-Link DIR-300 router (see tools/build-router.mjs)
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { fileURLToPath } from "node:url";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const rd = p => fs.readFileSync(path.join(root, p), "utf8");
const dist = path.join(root, "dist");
fs.mkdirSync(path.join(dist, "icons"), { recursive: true });

// order matters: each script uses what the previous ones put on the Sokol namespace
const SCRIPTS = [
  ["src-board", "engine/board.js"], ["src-eval", "engine/eval.js"], ["src-search", "engine/search.js"],
  ["src-notation", "engine/notation.js"], ["src-book-data", "engine/book-data.js"], ["src-bot", "engine/bot.js"],
  ["src-worker", "engine/worker.js"],
  ["app-util", "app/util.js"], ["app-engine", "app/engine-client.js"], ["app-net", "app/net.js"],
  ["app-gl3d", "app/gl3d.js"], ["app-classic", "app/classic.js"], ["app-multi", "app/multi.js"],
  ["app-nd", "app/nd.js"], ["app-main", "app/main.js"],
];
const safe = js => js.replace(/<\/script/gi, "<\\/script").replace(/<!--/g, "<\\!--");
const iconData = name => "data:image/png;base64," + fs.readFileSync(path.join(root, "assets/icons", name)).toString("base64");

function page({ manifest }) {
  const scripts = SCRIPTS.filter(([, f]) => fs.existsSync(path.join(root, f)))
    .map(([id, f]) => `<script id="${id}">\n${safe(rd(f))}\n</script>`);
  scripts.splice(scripts.length - 1, 0, `<script>Sokol.ICON_URL = ${JSON.stringify(iconData("icon-192.png"))};</script>`);
  return rd("app/index.html")
    .replace("<!--MANIFEST-->", manifest ? '<link rel="manifest" href="manifest.webmanifest">\n<link rel="apple-touch-icon" href="icons/icon-180.png">' : "")
    .replace("{{ICON64}}", () => iconData("icon-64.png"))
    .replace("{{CSS}}", () => rd("app/style.css"))
    .replace("{{SCRIPTS}}", () => scripts.join("\n"));
}

const html = page({ manifest: true });
fs.writeFileSync(path.join(dist, "index.html"), html);
fs.writeFileSync(path.join(dist, "SokolChess-offline.html"), page({ manifest: false }));
for (const f of fs.readdirSync(path.join(root, "assets/icons"))) fs.copyFileSync(path.join(root, "assets/icons", f), path.join(dist, "icons", f));
fs.copyFileSync(path.join(root, "assets/icons/favicon.ico"), path.join(dist, "favicon.ico"));

const manifest = {
  name: "Sokol Chess", short_name: "Sokol Chess", lang: "ru",
  description: "Шахматы против движка Sokol: бот, игра по сети, 3D, на четверых, на троих, 4D",
  start_url: "./", scope: "./", display: "standalone", orientation: "any",
  background_color: "#12141c", theme_color: "#12141c",
  icons: [
    { src: "icons/icon-192.png", sizes: "192x192", type: "image/png" },
    { src: "icons/icon-512.png", sizes: "512x512", type: "image/png" },
    { src: "icons/maskable-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
  ],
};
fs.writeFileSync(path.join(dist, "manifest.webmanifest"), JSON.stringify(manifest, null, 2));

const version = crypto.createHash("sha1").update(html).digest("hex").slice(0, 10);
const sw = `// Offline cache for Sokol Chess (generated, version ${version})
const CACHE = "sokol-${version}";
const FILES = ["./", "index.html", "manifest.webmanifest", "icons/icon-192.png", "icons/icon-512.png", "icons/maskable-512.png", "icons/icon-180.png", "favicon.ico"];
self.addEventListener("install", e => { e.waitUntil(caches.open(CACHE).then(c => c.addAll(FILES)).then(() => self.skipWaiting())); });
self.addEventListener("activate", e => { e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim())); });
self.addEventListener("fetch", e => {
  const u = new URL(e.request.url);
  if (e.request.method !== "GET" || u.origin !== location.origin || u.pathname.startsWith("/api/") || u.pathname === "/ws") return;
  // network first (fresh version when the server is reachable), cache as fallback
  e.respondWith(fetch(e.request).then(r => { if (r.ok) { const c = r.clone(); caches.open(CACHE).then(x => x.put(e.request, c)); } return r; })
    .catch(() => caches.match(e.request, { ignoreSearch: true }).then(r => r || caches.match("index.html"))));
});
`;
fs.writeFileSync(path.join(dist, "sw.js"), sw);

const kb = f => (fs.statSync(path.join(dist, f)).size / 1024).toFixed(0) + " КБ";
console.log(`dist/index.html ${kb("index.html")}, SokolChess-offline.html ${kb("SokolChess-offline.html")}, sw ${version}`);

// router build
if (fs.existsSync(path.join(root, "tools/build-router.mjs"))) await import("./build-router.mjs");
