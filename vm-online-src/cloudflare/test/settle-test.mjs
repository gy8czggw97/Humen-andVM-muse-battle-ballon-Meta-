// 結算實測：直接建 Room DO，把逃亡者推到終點前，驗 winner+排行榜寫入。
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
const prof = { guestId: "guest-settle01", name: "結算甲", color: "#ffb340", icon: "🍮", kind: "human", faction: "escape" };
const a = await act("createRoom", prof);
await act("startRace", { roomId: a.roomId, guestId: prof.guestId });
// 把房間狀態推到終點前（模擬跑了 50 秒、進度 5900，上限 128/秒內）
const roomInst = env.ROOM.get(a.code).inst;
await roomInst.load();
roomInst.room.startAt = Date.now() - 50000;
roomInst.room.nodeTick = Date.now();
const me = roomInst.room.players.find(p => !p.isNpc);
me.progress = 5900; me.posAt = Date.now() - 1000;
for (const p of roomInst.room.players) if (p.isNpc) p.npcSpeed = 200; // NPC 已衝線，結算不被 NPC 拖住
// 勝負看節點：逃亡佔 3 點、守門 1 點，Balloon 應剩 1.535 GiB（奪回 75%）
roomInst.room.nodes = [{owner:"escape",esc:100,grd:0},{owner:"escape",esc:100,grd:0},
  {owner:"escape",esc:100,grd:0},{owner:"guard",esc:0,grd:100}];
await roomInst.save();
const snap = await act("updatePos", { roomId: a.roomId, guestId: prof.guestId, progress: 6000, lane: 0, speed: 128, madness: 50 });
console.log("status=", snap.status, "winner=", snap.winner, "balloonGiB=", snap.balloonGiB, "reclaimPct=", snap.reclaimPct);
if (snap.status !== "finished" || snap.winner !== "escape") throw new Error("FAIL settle");
if (snap.balloonGiB !== 1.535 || snap.reclaimPct !== 75) throw new Error("FAIL balloon reclaim");
if (!snap.rankings.some(r=>r.name==="結算甲"&&r.rank>=1) || !snap.firstFinisher) throw new Error("FAIL rankings");
const board = await act("leaderboard");
console.log("board human=", JSON.stringify(board.human), "escapeWins=", board.escapeWins);
if (!board.human.length || board.human[0].name !== "結算甲" || !board.human[0].bestMs || board.escapeWins !== 1)
  throw new Error("FAIL leaderboard");
console.log("SETTLE PASS bestMs=", board.human[0].bestMs);
