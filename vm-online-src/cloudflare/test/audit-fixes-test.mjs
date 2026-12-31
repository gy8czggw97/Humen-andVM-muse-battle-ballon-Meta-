// 2026-12-31 patch 審查必修驗證：勝負門檻≥3點、陷阱減速不往回傳、
// token bucket 清理、WebMCP leave 清畫面（靜態檢查）。
import { readFileSync } from "node:fs";
import worker, { Room, Lobby } from "../worker.js";
const stores = new Map();
const ns = (Cls) => ({ idFromName: n => n, get: (name) => {
  if (!stores.has(Cls.name + name)) {
    const map = new Map();
    stores.set(Cls.name + name, new Cls({ storage: {
      get: async k => structuredClone(map.get(k)),
      put: async (k, v) => map.set(k, structuredClone(v)),
    }}, env));
  }
  const inst = stores.get(Cls.name + name);
  return { fetch: (u, i) => inst.fetch(new Request(u, i)), inst };
}});
const env = { ROOM: ns(Room), LOBBY: ns(Lobby) };
async function act(action, args = {}) {
  const res = await worker.fetch(new Request("https://x/actions", { method: "POST",
    headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action, args }) }), env);
  return (await res.json()).result;
}
const assert = (c, m) => { if (!c) throw new Error("FAIL " + m); console.log("ok -", m); };
const prof = (id, faction) => ({ guestId: id, name: id, color: "#ffb340", icon: "🍮", kind: "human", faction });
const node = owner => owner === "escape" ? { owner, esc: 100, grd: 0 }
  : owner === "guard" ? { owner, esc: 0, grd: 100 } : { owner: null, esc: 0, grd: 0 };

// 1) 勝負門檻：1:0/2:1 時間到守門勝（guard_hold），3:1 逃亡勝，2:2 守門險勝
async function settleWith(owners, tag) {
  const host = prof(`guest-win-${tag}`, "escape");
  const a = await act("createRoom", host);
  await act("joinByCode", { ...prof(`guest-win-${tag}g`, "guard"), code: a.code });
  await act("startRace", { roomId: a.roomId, guestId: host.guestId });
  const inst = env.ROOM.get(a.code).inst; await inst.load();
  inst.room.nodes = owners.map(node);
  inst.room.startAt = Date.now() - 181000; inst.room.nodeTick = Date.now();
  await inst.save();
  return act("getRoom", { roomId: a.roomId, guestId: host.guestId });
}
let s = await settleWith(["escape", null, null, null], "10");
assert(s.winner === "guard" && s.winReason.code === "guard_hold" &&
  s.winReason.escapeNodes === 1 && s.winReason.guardNodes === 0,
  `1:0 不判逃亡勝 winner=${s.winner} code=${s.winReason.code}`);
s = await settleWith(["escape", "escape", "guard", null], "21");
assert(s.winner === "guard" && s.winReason.code === "guard_hold",
  `2:1 不判逃亡勝 winner=${s.winner} code=${s.winReason.code}`);
s = await settleWith(["escape", "escape", "escape", "guard"], "31");
assert(s.winner === "escape" && s.winReason.code === "escape_majority",
  `3:1 逃亡勝 winner=${s.winner} code=${s.winReason.code}`);
s = await settleWith(["escape", "escape", "guard", "guard"], "22");
assert(s.winner === "guard" && s.winReason.code === "guard_tiebreak",
  `2:2 守門險勝 winner=${s.winner} code=${s.winReason.code}`);
s = await settleWith(["escape", "guard", "guard", "guard"], "13");
assert(s.winner === "guard" && s.winReason.code === "guard_majority",
  `1:3 守門過半勝 winner=${s.winner} code=${s.winReason.code}`);

// 2) 中陷阱減速：進度 3000、開跑 30 秒、減速中送 updatePos 不得倒退
const host = prof("guest-trap0001", "escape");
const a = await act("createRoom", host);
await act("joinByCode", { ...prof("guest-trap0002", "guard"), code: a.code });
await act("startRace", { roomId: a.roomId, guestId: host.guestId });
const inst = env.ROOM.get(a.code).inst; await inst.load();
const now = Date.now();
inst.room.startAt = now - 30000; inst.room.nodeTick = now;
const me = inst.room.players.find(p => !p.isNpc && p.faction === "escape");
me.progress = 3000; me.prevProgress = 3000; me.posAt = now - 1000;
me.slowedUntil = now + 3500; me.lastMoveAt = now;
await inst.save();
s = await act("updatePos", { roomId: a.roomId, guestId: host.guestId,
  progress: 6000, lane: 0, speed: 70, madness: 50 });
const meSnap = s.players.find(p => p.isMe);
assert(meSnap.progress >= 3000,
  `陷阱減速進度不倒退 progress=${meSnap.progress}（舊版會傳回 2112）`);
assert(meSnap.progress <= 3000 + 70 + 2 + 1,
  `減速增量仍受夾 progress=${meSnap.progress} ≤3073`);

// 3) token bucket 清理：塞 200 個過期 bucket，takeToken 後被清掉
for (let i = 0; i < 200; i++)
  inst.buckets.set(`stale${i}:high`, { tokens: 20, at: now - 700000 });
inst.takeToken("fresh", "high", now);
assert(![...inst.buckets.keys()].some(k => k.startsWith("stale")),
  `過期 bucket 清理 size=${inst.buckets.size}`);

// 4) 試玩頁靜態：guard_hold 說明、WebMCP leave 共用清理、join 失敗回 error
const html = readFileSync(new URL("../public/index.html", import.meta.url), "utf8");
for (const needle of ["guard_hold", "未佔滿3點", "clearRoomUI(r&&r.settlement)",
  'return{ok:false,error:"network"}', "return join(\"agentJoin\")"])
  assert(html.includes(needle), `試玩頁含「${needle}」`);
console.log("ALL PASS");
