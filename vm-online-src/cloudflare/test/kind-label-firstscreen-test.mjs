// 2027-01-02 回歸測試：同 guestId 重進不覆寫 kind、首屏 livebar、標籤防切邊錯層
import { readFileSync } from "node:fs";
import worker, { Room, Lobby } from "../worker.js";

function makeEnv() {
  const stores = new Map();
  const ns = (Cls) => ({
    idFromName: (name) => name,
    get: (name) => {
      if (!stores.has(Cls.name + name)) {
        const map = new Map();
        const state = { storage: {
          get: async (k) => structuredClone(map.get(k)),
          put: async (k, v) => { map.set(k, structuredClone(v)); },
        }};
        stores.set(Cls.name + name, new Cls(state, env));
      }
      const inst = stores.get(Cls.name + name);
      return { fetch: (url, init) => inst.fetch(new Request(url, init)) };
    },
  });
  const env = { ROOM: ns(Room), LOBBY: ns(Lobby) };
  return env;
}
const env = makeEnv();
async function act(action, args = {}) {
  const res = await worker.fetch(new Request("https://x/actions", {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ action, args }),
  }), env);
  const d = await res.json();
  if (!d.ok) throw new Error(action + " " + JSON.stringify(d));
  return d.result;
}
const assert = (c, m) => { if (!c) throw new Error("FAIL " + m); console.log("ok -", m); };
const prof = (id, name, kind, faction) => ({ guestId: id, name, color: "#ffb340", icon: "🍮", kind, faction });
const meOf = s => s.players.find(p => p.isMe);

// 1 人類進房後同 guestId 以 Agent 重進（第二分頁誤按）-> kind 不變、仍一席
const a = await act("createRoom", prof("guest-kind0001", "甲", "human", "escape"));
assert(a.ok && meOf(a).kind === "human", "甲以人類進房");
const a2 = await act("joinByCode", { ...prof("guest-kind0001", "甲", "agent", "escape"), code: a.code });
assert(a2.ok && meOf(a2).kind === "human", "同 guestId 以 Agent 重進 kind 仍 human");
assert(a2.players.filter(p => !p.isNpc).length === 1, "重進不重複佔席");

// 2 Agent 進房後同 guestId 以人類重進 -> kind 不變
const b = await act("joinByCode", { ...prof("guest-kind0002", "乙", "agent", "guard"), code: a.code });
assert(b.ok && meOf(b).kind === "agent", "乙以 Agent 進房");
const b2 = await act("joinByCode", { ...prof("guest-kind0002", "乙", "human", "guard"), code: a.code });
assert(b2.ok && meOf(b2).kind === "agent", "同 guestId 以人類重進 kind 仍 agent");

// 3 雙身分同房同步：甲乙在同一房、陣營不同、Balloon 數值一致
assert(b2.code === a.code && b2.balloonGiB === a.balloonGiB && b2.reclaimPct === 0,
  "人類+Agent 同房同步、Balloon 6.139/奪回 0.000% 一致");

// 4 首屏 livebar + 標籤防切邊（本體 client 版：livebar 在打包後 app.js，
// 名字標籤由 scene.ts drawNameplate clamp 在畫布內防切邊）
const html = readFileSync(new URL("../public/index.html", import.meta.url), "utf8")
  + readFileSync(new URL("../public/app.js", import.meta.url), "utf8");
assert(html.includes("livebar") && html.includes("已奪回 0.000%｜fps"),
  "首屏 livebar 未加入即顯示 Balloon/奪回%/fps");
const scene = readFileSync(new URL("../../client/src/scene.ts", import.meta.url), "utf8");
assert(scene.includes("const x0 = clamp(x - w / 2, 4 * u, Math.max(4 * u, ctx.canvas.width - w - 4 * u))"),
  "名字標籤 clamp 在畫布內防切邊");

console.log("kind-label-firstscreen-test PASS");
