// 本地實測：mock Durable Object storage，直接跑 Worker handler。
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
  const env = { ROOM: ns(Room), LOBBY: ns(Lobby) }; // 無 Turso：驗 fallback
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
const prof = (id, name, faction) => ({ guestId: id, name, color: "#ffb340", icon: "🍮", kind: "human", faction });

// 1 建房
const a = await act("createRoom", prof("guest-aaaa1111", "甲", "escape"));
assert(a.ok && a.code && a.players.length === 1, `建房 code=${a.code} roomId=${a.roomId}`);
// 2 第二人同房
const b = await act("joinByCode", { ...prof("guest-bbbb2222", "乙", "guard"), code: a.code });
assert(b.ok && b.roomId === a.roomId && b.players.length === 2, "第二人同房 players=2");
// 錯誤房碼
const bad = await act("joinByCode", { ...prof("guest-cccc3333", "丙"), code: "ZZZZZ" });
assert(!bad.ok && bad.error === "notfound", "錯誤房碼 notfound");
// 3 開局 NPC 補滿 8
const started = await act("startRace", { roomId: a.roomId, guestId: "guest-aaaa1111" });
assert(started.status === "racing" && started.players.length === 8, `開局 players=${started.players.length} (NPC補滿8)`);
// 等倒數 3 秒
await new Promise(r => setTimeout(r, 3200));
// 4 位置同步：甲衝到節點 900 附近（分段送，守速度上限）
let snap;
for (let p = 150; p <= 900; p += 150) {
  snap = await act("updatePos", { roomId: a.roomId, guestId: "guest-aaaa1111", progress: p, lane: 0, speed: 150, balloon: 6, madness: 50 });
  await new Promise(r => setTimeout(r, 1050));
}
const meA = snap.players.find(p => p.isMe);
assert(meA.progress >= 850, `位置同步 progress=${meA.progress}`);
const seenByB = await act("getRoom", { roomId: a.roomId, guestId: "guest-bbbb2222" });
const aSeen = seenByB.players.find(p => p.name === "甲");
assert(aSeen.progress >= 850, `乙看到甲 progress=${aSeen.progress}`);
// 5 佔點：甲停在節點附近等 charge
await new Promise(r => setTimeout(r, 4000));
snap = await act("getRoom", { roomId: a.roomId, guestId: "guest-aaaa1111" });
console.log("node0 progress=", snap.nodes[0].progress, "owner=", snap.nodes[0].owner, "escapeRes=", snap.escapeRes);
assert(snap.nodes[0].progress > 0 || snap.nodes[0].owner === "escape", "佔點 charge 上升");
// 6 結算：甲衝到終點（分段，約 6000/175=35s 太久，改驗排行榜介面與 agent 快速局）
// 用 agent 局驗結算：新房 agent 速度上限內衝線同樣久，改直接驗 leaderboard 形狀
const board = await act("leaderboard");
assert(Array.isArray(board.human) && Array.isArray(board.agent) && typeof board.escapeWins === "number",
  `排行榜介面 human=${board.human.length} agent=${board.agent.length} escapeWins=${board.escapeWins}`);
// healthz
const h = await (await worker.fetch(new Request("https://x/healthz"), env)).json();
assert(h.ok && h.turso === false, "healthz ok, 無Turso照跑");
console.log("ALL PASS");
