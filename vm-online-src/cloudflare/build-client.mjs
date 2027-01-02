// 把本體 client（React）打包進 cloudflare/public：app.js + app.css + index.html
// 用法：bun vm-online-src/cloudflare/build-client.mjs（需先 bun install）
import { mkdir, writeFile } from "node:fs/promises";
import tailwind from "bun-plugin-tailwind";

const out = new URL("./public/", import.meta.url).pathname;
await mkdir(out, { recursive: true });
const r = await Bun.build({
  entrypoints: [new URL("../client/src/main.tsx", import.meta.url).pathname],
  outdir: out,
  naming: "app.[ext]",
  minify: true,
  target: "browser",
  define: { "process.env.NODE_ENV": '"production"' },
  plugins: [tailwind],
});
if (!r.success) { console.error(r.logs); process.exit(1); }
await writeFile(out + "index.html", `<!doctype html>
<html lang="zh-Hant"><head><meta charset="utf-8"/>
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover, user-scalable=no"/>
<meta name="color-scheme" content="dark"/><link rel="icon" href="data:,"/>
<title>布丁 VM 大逃亡 Online</title>
<link rel="stylesheet" href="./app.css"/></head>
<body><div data-generated-space-root=""><p style="color:#fff;font-family:sans-serif;text-align:center;padding:2rem">🍮 載入中… 逃亡佔🟢🟢🟢（3點以上）勝・守門守住🔴🔴（2:2 也勝）・勝負只看節點，資源不判勝負</p></div>
<script src="./app.js" type="module"></script></body></html>
`);
console.log("built", r.outputs.map(o => o.path.split("/").pop() + " " + o.size));
