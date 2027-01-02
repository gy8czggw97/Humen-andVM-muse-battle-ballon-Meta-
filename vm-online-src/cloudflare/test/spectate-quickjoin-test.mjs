// 2027-01-01 試玩兩 bug 回歸測試：觀戰被丟進空大廳、快速加入進無主房開不了局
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
const prof = (id, name, faction) => ({ guestId: id, name, color: "#ffb340", icon: "🍮", kind: "human", faction });
const meOf = s => s.players.find(p => p.isMe);

// 1 沒任何房間觀戰 -> norace，不新建空房
const s0 = await act("quickSpectate", prof("guest-spec0001", "觀眾"));
assert(!s0.ok && s0.error === "norace", "無比賽觀戰回 norace");

// 2 只有大廳房時觀戰 -> 仍 norace，不被丟進大廳
const a = await act("quickJoin", prof("guest-aaaa1111", "甲", "escape"));
assert(a.ok && meOf(a).isHost, "甲快速加入成房主");
const s1 = await act("quickSpectate", prof("guest-spec0001", "觀眾"));
assert(!s1.ok && s1.error === "norace", "只有大廳房觀戰回 norace");

// 3 開局後觀戰 -> 進同一房、kind=spectator、看得到比賽
const started = await act("startRace", { roomId: a.roomId, guestId: "guest-aaaa1111" });
assert(started.ok && started.status === "racing", "甲開局 racing");
const s2 = await act("quickSpectate", prof("guest-spec0001", "觀眾"));
assert(s2.ok && s2.code === a.code && s2.status === "racing" && meOf(s2).kind === "spectator",
  "觀戰進進行中比賽房");

// 4 房主離開大廳房 -> 下一個進房選手接房主、能開局
const b = await act("createRoom", prof("guest-bbbb2222", "乙", "guard"));
assert(b.ok && meOf(b).isHost, "乙建房成房主");
await act("leaveRoom", { roomId: b.roomId, guestId: "guest-bbbb2222" });
const c = await act("joinByCode", { ...prof("guest-cccc3333", "丙", "escape"), code: b.code });
assert(c.ok && meOf(c).isHost, "房主離開後丙接房主");
const cStart = await act("startRace", { roomId: c.roomId, guestId: "guest-cccc3333" });
assert(cStart.ok && cStart.status === "racing", "接房主後能開局");

console.log("spectate-quickjoin-test PASS");
