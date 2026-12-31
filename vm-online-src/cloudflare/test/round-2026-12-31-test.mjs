// 2026-12-31 輪驗證：速度公平、Balloon 奪回、節點勝負、結算時機、
// token bucket、離開快照、中途加入觀戰、人類+Agent 同房同步。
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
  const d = await res.json();
  if (!d.ok) throw new Error(action + " " + JSON.stringify(d));
  return d.result;
}
const assert = (c, m) => { if (!c) throw new Error("FAIL " + m); console.log("ok -", m); };
const sleep = ms => new Promise(r => setTimeout(r, ms));
const roomOf = async code => { const i = env.ROOM.get(code).inst; await i.load(); return i; };
const getRoomRetry = async guestId => { // 等 token 回填，丟棄的 poll 回舊 snapshot 不算數
  for (let i = 0; i < 20; i++) {
    const r = await act("getRoom", { roomId: a.roomId, guestId });
    if (!r.dropped) return r;
    await sleep(250);
  }
  throw new Error("getRoom 一直被丟棄");
};

// 1 人類逃亡 + Agent 守門同房
const human = { guestId: "guest-human001", name: "人類甲", color: "#ffb340", icon: "🍮", kind: "human", faction: "escape" };
const a = await act("createRoom", human);
const agentJoin = await act("agentJoin", { guestId: "guest-agent001", name: "Agent乙", color: "#2ee6ff", icon: "🤖", faction: "guard", code: a.code });
assert(agentJoin.ok && agentJoin.roomId === a.roomId && agentJoin.players.length === 2, "人類+Agent 同房");
assert(agentJoin.balloonGiB === 6.139 && agentJoin.reclaimPct === 0, `開局 Balloon ${agentJoin.balloonGiB} GiB 奪回 ${agentJoin.reclaimPct}%`);
assert(agentJoin.caps.escape === 128 && agentJoin.caps.guard === 122, "速度上限 128/122");

// 2 開局，NPC 補滿 8，NPC 速度不超陣營上限
const started = await act("startRace", { roomId: a.roomId, guestId: human.guestId });
assert(started.status === "racing" && started.players.length === 8, "開局 8 人");
const inst = await roomOf(a.code);
assert(inst.room.players.filter(p => p.isNpc).every(p =>
  p.npcSpeed <= (p.faction === "escape" ? 128 : 122)), "NPC 速度不超上限");

// 3 比賽中新加入先觀戰
const late = await act("joinByCode", { guestId: "guest-late0001", name: "晚到丙", color: "#ffb340", icon: "🍮", kind: "human", code: a.code });
assert(late.players.find(p => p.isMe).kind === "spectator", "比賽中加入先觀戰");

// 等倒數
await sleep(3200);

// 4 Agent 送 speedTarget=210，實際被夾到守門上限 122
await act("agentMove", { roomId: a.roomId, guestId: "guest-agent001", speedTarget: 210, laneTarget: 0 });
await sleep(1100);
let snap = await act("getRoom", { roomId: a.roomId, guestId: human.guestId });
const agentSeen = snap.players.find(p => p.name === "Agent乙");
assert(agentSeen.speed <= 122 && agentSeen.progress > 50,
  `Agent 速度夾住 speed=${agentSeen.speed} progress=${agentSeen.progress}（人類看得到）`);

// 5 人類連發 updatePos 瞬移被擋（舊版每 call +30）
for (let i = 0; i < 30; i++)
  snap = await act("updatePos", { roomId: a.roomId, guestId: human.guestId, progress: 6000, lane: 0, speed: 128, madness: 50 });
const me = snap.players.find(p => p.isMe);
assert(me.progress < 240, `連發瞬移被擋 progress=${me.progress}`);

// 6 佔點奪回 Balloon：把人類放節點 900、時間快轉 10 秒 charge
inst.room.nodeTick = Date.now() - 10000;
const meState = inst.room.players.find(p => p.name === "人類甲");
meState.progress = 900; meState.posAt = Date.now();
for (const p of inst.room.players) if (p.isNpc) p.npcSpeed = 1; // NPC 別來攪局
await inst.save();
for (let i = 0; i < 20; i++) { // 連發後 token 回填中，丟棄的 poll 回舊 snapshot
  snap = await act("getRoom", { roomId: a.roomId, guestId: human.guestId });
  if (!snap.dropped) break;
  await sleep(250);
}
assert(snap.nodes[0].owner === "escape" && snap.balloonGiB === 4.604 && snap.reclaimPct === 25,
  `佔 1 點 Balloon ${snap.balloonGiB} GiB 奪回 ${snap.reclaimPct}%`);

// 7 主動跑的 Agent 擋 NPC-only 結算；閒置後結算，勝負看節點 2:2 守門險勝
inst.room.nodes = [{owner:"escape",esc:100,grd:0},{owner:"escape",esc:100,grd:0},
  {owner:"guard",esc:0,grd:100},{owner:"guard",esc:0,grd:100}];
inst.room.startAt = Date.now() - 40000; inst.room.nodeTick = Date.now();
for (const p of inst.room.players) if (p.isNpc) p.npcSpeed = 200; // NPC 全衝線
const agentState = inst.room.players.find(p => p.name === "Agent乙");
agentState.progress = 3000; agentState.finishedMs = null; agentState.lastMoveAt = Date.now();
meState.progress = 6000; meState.finishedMs = 39000;
await inst.save();
snap = await getRoomRetry(human.guestId);
assert(snap.status === "racing", "主動 Agent 未衝線，NPC 全衝線不切結算");
agentState.agentSpeed = 0; agentState.lastMoveAt = Date.now() - 26000; // 停下且閒置不拖局
await inst.save();
snap = await getRoomRetry(human.guestId);
assert(snap.status === "finished" && snap.winner === "guard" && snap.escapeNodes === 2 && snap.guardNodes === 2,
  `2:2 守門險勝 winner=${snap.winner}`);
assert(snap.rankings.length >= 8 && snap.firstFinisher, "結算排名與第一衝線");
const board1 = await act("leaderboard");
snap = await getRoomRetry(human.guestId);
const board2 = await act("leaderboard");
assert(board1.guardWins === 1 && board2.guardWins === 1, "重複 poll 不重計陣營勝場");

// 8 token bucket：洪水只丟棄不踢人，離開豁免且回結算快照
let dropped = 0;
for (let i = 0; i < 60; i++) {
  const r = await act("getRoom", { roomId: a.roomId, guestId: "guest-agent001" });
  if (r.dropped) dropped++;
}
assert(dropped > 0, `洪水被丟棄 dropped=${dropped}/60`);
const leave = await act("leaveRoom", { roomId: a.roomId, guestId: "guest-agent001" });
assert(leave.ok && leave.settlement && leave.settlement.balloonGiB === 3.07 && leave.settlement.escapeNodes === 2,
  `離開快照 balloon=${leave.settlement.balloonGiB} rank=${leave.settlement.rank}`);

// 9 再來一場：晚到觀戰者恢復人類身分
snap = await act("rematch", { roomId: a.roomId, guestId: human.guestId });
const lateAfter = snap.players.find(p => p.name === "晚到丙");
assert(snap.status === "lobby" && lateAfter.kind === "human", "再來一場觀戰者恢復身分");

// fps：試玩頁已加 rAF 計數器（三位小數），真機顯示 fps 待實測，不拿模擬數字充數
console.log("ALL PASS");
