// 試玩組工單 34/19/15/26 補修驗證：0守門、NPC不卡、勝負說明、
// 節點百分比、結算倒數自動回大廳、試玩頁載入/標籤靜態檢查。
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
const prof = (id, name, faction) => ({ guestId: id, name, color: "#ffb340", icon: "🍮", kind: "human", faction });

// 1) 工單19：8 個真人全指定逃亡（無 NPC 補位空間）→ 開局必有守門
const host = prof("guest-zero0000", "房主", "escape");
const a = await act("createRoom", host);
for (let i = 1; i < 8; i++)
  await act("joinByCode", { ...prof("guest-zero000" + i, "逃" + i, "escape"), code: a.code });
let snap = await act("startRace", { roomId: a.roomId, guestId: host.guestId });
const guards = snap.players.filter(p => p.faction === "guard").length;
const escapes = snap.players.filter(p => p.faction === "escape").length;
assert(guards >= 1 && escapes >= 1, `0守門被擋：逃亡${escapes} 守門${guards}`);
assert(new Set(snap.players.map(p => p.lane)).size === snap.players.length, "起跑車道攤開不重疊");

// 2) 工單34：NPC 不卡左緣（進度單調、位置分散）
const b = await act("createRoom", prof("guest-npc00001", "觀察員", "escape"));
await act("joinByCode", { ...prof("guest-npc00002", "守門員", "guard"), code: b.code });
snap = await act("startRace", { roomId: b.roomId, guestId: "guest-npc00001" });
const inst = env.ROOM.get(b.code).inst; await inst.load();
inst.room.startAt = Date.now() - 20000; inst.room.nodeTick = Date.now() - 4000; // 4秒佔點charge
await inst.save();
snap = await act("getRoom", { roomId: b.roomId, guestId: "guest-npc00001" });
const npcs = snap.players.filter(p => p.isNpc);
assert(npcs.length === 6 && npcs.every(p => p.progress > 1000),
  `NPC 全在動 progress=${npcs.map(p => p.progress).join(",")}`);
assert(npcs.every(p => p.name && p.faction), "NPC 有名字標籤與陣營");
assert(snap.nodes.some(n => n.esc > 0 || n.grd > 0),
  `節點即時百分比 esc/grd=${snap.nodes.map(n => n.esc + "/" + n.grd).join(" ")}`);

// 3) 工單34：守門資源遠高、逃亡節點 3:1 → 逃亡勝且有說明
inst.room.escapeRes = 62.2; inst.room.guardRes = 294.6;
inst.room.nodes = [{owner:"escape",esc:100,grd:0},{owner:"escape",esc:100,grd:0},
  {owner:"escape",esc:100,grd:0},{owner:"guard",esc:0,grd:100}];
inst.room.startAt = Date.now() - 181000; inst.room.nodeTick = Date.now();
await inst.save();
snap = await act("getRoom", { roomId: b.roomId, guestId: "guest-npc00001" });
assert(snap.status === "finished" && snap.winner === "escape" &&
  snap.winReason.code === "escape_majority" && snap.winReason.escapeNodes === 3 &&
  snap.winReason.guardNodes === 1 && snap.winReason.byNodes === true,
  `勝負說明 winner=${snap.winner} code=${snap.winReason.code} 節點3:1 資源62.2<294.6`);
assert(snap.nextAt && snap.nextAt > Date.now(), "結算有自動回大廳倒數 nextAt");
assert(snap.rankings.length === 8 && snap.rankings[0].rank === 1, "結算排名");

// 4) 結算 25 秒後自動回大廳（倒數不是假的）
inst.room.finishedAt = Date.now() - 26000; await inst.save();
snap = await act("getRoom", { roomId: b.roomId, guestId: "guest-npc00001" });
assert(snap.status === "lobby" && snap.players.every(p => !p.isNpc), "25秒自動回大廳");

// 5) 試玩頁靜態：載入骨架、你標記、勝負說明、GiB標籤、節點百分比、判定板
const html = readFileSync(new URL("../public/index.html", import.meta.url), "utf8") + readFileSync(new URL("../public/app.js", import.meta.url), "utf8");
for (const needle of ["載入中", "資源不判勝負", "硬碟 149.982 GiB", "記憶體 7.810 GiB",
  "Balloon 佔走 6.139 GiB", "秒後自動回大廳", "試玩判定板", "2:2 也勝", "esc", "grd"])
  assert(html.includes(needle), `試玩頁含「${needle}」`);
console.log("ALL PASS");
