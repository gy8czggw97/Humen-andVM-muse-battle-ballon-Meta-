// 排行榜身分鍵驗證：同名不同身分兩筆、同身分改名不分裂、無鍵不進房。
// 鍵 = client localStorage guestId 的 SHA-256（伺服器不回傳原鍵/hash），
// 顯示名只顯示、取最新一次。舊名鍵資料不遷移（試玩期），新鍵起算。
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
const prof = (guestId, name) => ({ guestId, name, color: "#ffb340", icon: "🍮", kind: "human", faction: "escape" });

// 打一場逃亡勝（節點 3:1、時間到結算），回傳結算 snapshot
async function winOnce(guestId, name) {
  const a = await act("createRoom", prof(guestId, name));
  await act("startRace", { roomId: a.roomId, guestId });
  const inst = env.ROOM.get(a.code).inst; await inst.load();
  inst.room.nodes = [{owner:"escape",esc:100,grd:0},{owner:"escape",esc:100,grd:0},
    {owner:"escape",esc:100,grd:0},{owner:"guard",esc:0,grd:100}];
  inst.room.startAt = Date.now() - 181000; inst.room.nodeTick = Date.now();
  await inst.save();
  const snap = await act("getRoom", { roomId: a.roomId, guestId });
  assert(snap.status === "finished" && snap.winner === "escape", `${name}(${guestId}) 逃亡勝結算`);
}

// 同名「布丁」兩個不同身分各勝一場 → 榜上兩筆各勝 1
await winOnce("guest-ident001", "布丁");
await winOnce("guest-ident002", "布丁");
let board = await act("leaderboard");
let puddings = board.human.filter(r => r.name === "布丁");
assert(puddings.length === 2 && puddings.every(r => r.wins === 1 && r.races === 1),
  `同名不同身分兩筆各勝1：${JSON.stringify(puddings)}`);
assert(board.human.every(r => !("guestId" in r) && !("secretHash" in r) && !("guest_hash" in r)),
  "榜單不回傳身分鍵/hash");

// 同身分改名再勝一場 → 不新增筆，名字更新、勝場累計同一筆
await winOnce("guest-ident001", "布丁改名");
board = await act("leaderboard");
const renamed = board.human.filter(r => r.name === "布丁改名");
puddings = board.human.filter(r => r.name === "布丁");
assert(renamed.length === 1 && renamed[0].wins === 2 && renamed[0].races === 2,
  `同身分改名不分裂：${JSON.stringify(renamed)}`);
assert(puddings.length === 1 && puddings[0].wins === 1, "另一同名者不受影響");

// 無身分鍵/壞鍵不進房，不共用 hash("") 一筆
const noId = await act("createRoom", { name: "布丁", color: "#ffb340", icon: "🍮", kind: "human", faction: "escape" });
assert(noId.ok === false && noId.error === "needid", "無 guestId 拒絕進房 needid");
const badId = await act("createRoom", prof("x", "布丁"));
assert(badId.ok === false && badId.error === "needid", "壞 guestId 拒絕進房 needid");
board = await act("leaderboard");
assert(board.human.length === 2, `無鍵未入榜，榜仍2筆：${board.human.length}`);

console.log("LEADERBOARD IDENTITY PASS");
