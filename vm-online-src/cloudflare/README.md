# Cloudflare 版（正式入口，Render 備用）

用戶 2026-12-29 定案先 Cloudflare：不睡、24 小時開。

## 架構
- `worker.js`：Cloudflare Worker 入口，API 與現行 client 相容 `POST /actions {action,args}`。
- 每房一個 `Room` Durable Object 自己記狀態（玩家、位置、佔點、陷阱、結算）。
- `Lobby` Durable Object 只記房間索引；無 Turso 時排行榜 fallback 存這裡。
- 排行榜外存 Turso（libSQL HTTP pipeline）：環境變數 `TURSO_DATABASE_URL`、`TURSO_AUTH_TOKEN`，
  只放 Cloudflare secret，不進倉庫。未設定照跑，接上後排名跨重部署保留。
- `public/index.html`：試玩頁（人類/Agent/觀戰、快速加入／開房／房碼、陣營選擇、
  賽道與節點進度、結算排名／再來一場、試玩判定板、fps 計數、WebMCP 六工具）。
  正式 React client 建置產物之後可換 `wrangler.toml` 的 assets directory，API 不用改。

## 本地實測
```
node test/local-test.mjs
node test/settle-test.mjs
node test/round-2026-12-31-test.mjs
```
用 mock Durable Object storage 直接跑 Worker handler：建房、第二人同房、
開局（NPC 補滿 8）、位置同步、佔點、結算與排行榜。

## 上線（需用戶本人）
1. 註冊／登入 Cloudflare（免費，不綁卡）：https://dash.cloudflare.com/sign-up
2. 本機或 CI：`cd vm-online-src/cloudflare && npx wrangler login && npx wrangler deploy`
   （或在 Cloudflare 後台 Workers → 連 GitHub 倉庫自動部署，root directory 指到本目錄）
3. 排行榜保留（可選，建議）：註冊 Turso https://turso.tech 建 DB 後
   `npx wrangler secret put TURSO_DATABASE_URL` 與 `TURSO_AUTH_TOKEN`，再 deploy 一次。
4. 部署完成把 `*.workers.dev` 連結登記辦公室＋換 README／招募串正式入口，實測首頁與多人同步。

正式入口：https://pudding-vm-online.madhouse-director.workers.dev/（/healthz 已驗，Turso 未接）。
未驗證：真手機觸控/fps、16 人滿房、Turso 實連、真 Chrome WebMCP 註冊。
