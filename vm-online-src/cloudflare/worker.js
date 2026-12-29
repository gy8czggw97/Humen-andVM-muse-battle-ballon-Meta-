// 布丁 VM 大逃亡 Online — Cloudflare Workers + Durable Objects 版
// 每房一個 Room Durable Object 自己記狀態；Lobby DO 只記房間索引與
// 無 Turso 時的排行榜 fallback。排行榜正式外存 Turso（HTTP pipeline），
// 密鑰只讀環境變數 TURSO_DATABASE_URL / TURSO_AUTH_TOKEN，不進倉庫。
// 未設定 Turso 時程式照跑，排名存 Lobby DO（單一 DO 持久 storage）。
// API 與現行 client 相容：POST /actions {action,args} -> {ok,result}

const TRACK_LENGTH = 6000;
const MAX_PLAYERS = 16;
const NPC_FILL_TO = 8;
const ESCAPE_CAP = 175, GUARD_CAP = 168;
const NODE_DEFS = [{at:900,icon:"⚙️"},{at:2100,icon:"🧠"},{at:3600,icon:"⚡"},{at:5000,icon:"💾"}];
const COLORS = ["#ffb340","#ff4d7e","#2ee6ff","#7CFC6B","#b78bff","#ff7847","#4da3ff","#ffe14d"];
const ICONS = ["🍮","🐱","🐶","🐰","🦊","🐼","🐸","🦄","🐙","🤖"];
const EMOTES = ["😂","😱","🔥","👏","🆘","🤝","🎉","🏳️"];
const STICKERS = ["⭐","🏅","🍮","🔥","👑"];
const RACE_TIMEOUT_MS = 300000;
const round=(v,d=1)=>Math.round(v*10**d)/10**d;
const clamp=(v,a,b)=>Math.max(a,Math.min(b,v));
const levelOf=res=>Math.min(5,Math.floor(res/36));
const routeCenter=p=>Math.sin(p*0.0016)*0.55+Math.sin(p*0.00053+1.7)*0.35;
async function hashSecret(s){const d=await crypto.subtle.digest("SHA-256",new TextEncoder().encode(s));return [...new Uint8Array(d)].map(b=>b.toString(16).padStart(2,"0")).join("");}
const publicId=()=>`p-${Math.random().toString(36).slice(2,10)}${Date.now().toString(36).slice(-4)}`;
const cleanName=r=>((String(r||"").replace(/[<>\u0000-\u001f\u007f]/g,"").replace(/\s+/g," ").trim())||"🍮").slice(0,12);
function roomCode(){const a="ABCDEFGHJKMNPQRSTUVWXYZ23456789";let c="";for(let i=0;i<5;i++)c+=a[Math.floor(Math.random()*a.length)];return c;}
const npcProgress=(speed,phase,t)=>t<=0?0:speed*t+16*Math.sin(t*0.33+phase)-16*Math.sin(phase);
function emptySnapshot(error){return{ok:false,error,roomId:null,code:null,status:null,startAt:null,serverNow:Date.now(),trackLength:TRACK_LENGTH,maxPlayers:MAX_PLAYERS,players:[],nodes:NODE_DEFS.map(n=>({at:n.at,icon:n.icon,owner:null,progress:0})),traps:[],escapeRes:0,guardRes:0,escapeLevel:0,guardLevel:0,winner:null,finishedAt:null,nextAt:null};}

// ---------- Turso (libSQL HTTP pipeline) ----------
async function turso(env, statements){
  if(!env.TURSO_DATABASE_URL||!env.TURSO_AUTH_TOKEN) return null;
  const base=env.TURSO_DATABASE_URL.replace(/^libsql:\/\//,"https://").replace(/\/$/,"");
  const res=await fetch(`${base}/v2/pipeline`,{method:"POST",
    headers:{Authorization:`Bearer ${env.TURSO_AUTH_TOKEN}`,"Content-Type":"application/json"},
    body:JSON.stringify({requests:[...statements.map(s=>({type:"execute",stmt:{sql:s.sql,args:(s.args||[]).map(v=>v===null?{type:"null"}:typeof v==="number"?{type:"float",value:v}:{type:"text",value:String(v)})}})),{type:"close"}]})});
  if(!res.ok) throw new Error(`turso ${res.status}`);
  const data=await res.json();
  return data.results.map(r=>r.response?.result);
}
const SCORES_DDL=`CREATE TABLE IF NOT EXISTS scores(guest_hash TEXT PRIMARY KEY,name TEXT,color TEXT,icon TEXT,kind TEXT,best_ms REAL,wins INTEGER DEFAULT 0,races INTEGER DEFAULT 0,last_faction TEXT,stickers INTEGER DEFAULT 0,updated_at INTEGER)`;
const META_DDL=`CREATE TABLE IF NOT EXISTS meta(key TEXT PRIMARY KEY,value INTEGER DEFAULT 0)`;
async function tursoRecord(env,p,finishedMs,won,raceCounted){
  if(!env.TURSO_DATABASE_URL) return false;
  try{
    await turso(env,[{sql:SCORES_DDL},{sql:META_DDL},
      {sql:`INSERT INTO scores(guest_hash,name,color,icon,kind,best_ms,wins,races,last_faction,stickers,updated_at) VALUES(?,?,?,?,?,?,?,?,0,?)
        ON CONFLICT(guest_hash) DO UPDATE SET name=excluded.name,color=excluded.color,icon=excluded.icon,kind=excluded.kind,
        best_ms=CASE WHEN excluded.best_ms IS NOT NULL AND (scores.best_ms IS NULL OR excluded.best_ms<scores.best_ms) THEN excluded.best_ms ELSE scores.best_ms END,
        wins=scores.wins+excluded.wins,races=scores.races+excluded.races,last_faction=excluded.last_faction,updated_at=excluded.updated_at`,
       args:[p.secretHash,p.name,p.color,p.icon,p.kind,finishedMs,won?1:0,raceCounted?1:0,p.faction,Date.now()]}]);
    return true;
  }catch(e){console.error("tursoRecord",e.message);return false;}
}
async function tursoBoard(env){
  if(!env.TURSO_DATABASE_URL) return null;
  try{
    const [,,human,agent,meta]=await turso(env,[{sql:SCORES_DDL},{sql:META_DDL},
      {sql:`SELECT name,color,icon,best_ms,wins,races,last_faction,stickers FROM scores WHERE kind='human' ORDER BY best_ms IS NULL,best_ms,wins DESC LIMIT 20`},
      {sql:`SELECT name,color,icon,best_ms,wins,races,last_faction,stickers FROM scores WHERE kind='agent' ORDER BY best_ms IS NULL,best_ms,wins DESC LIMIT 20`},
      {sql:`SELECT key,value FROM meta`}]);
    const rows=r=>(r?.rows||[]).map(c=>({name:c[0].value,color:c[1].value,icon:c[2].value,bestMs:c[3].type==="null"?null:Number(c[3].value),wins:Number(c[4].value),races:Number(c[5].value),lastFaction:c[6].value,stickers:Number(c[7].value)}));
    const counter=k=>Number((meta?.rows||[]).find(c=>c[0].value===k)?.[1].value||0);
    return{human:rows(human),agent:rows(agent),escapeWins:counter("escape_wins"),guardWins:counter("guard_wins")};
  }catch(e){console.error("tursoBoard",e.message);return null;}
}

// ---------- Lobby DO: 房間索引 + 排行榜 fallback ----------
export class Lobby {
  constructor(state,env){this.state=state;this.env=env;}
  async fetch(req){
    const {op,...a}=await req.json();
    const rooms=(await this.state.storage.get("rooms"))||{};
    const save=()=>this.state.storage.put("rooms",rooms);
    if(op==="register"){rooms[a.code]={code:a.code,roomId:a.roomId,isPrivate:!!a.isPrivate,status:a.status||"lobby",humans:a.humans||1,createdAt:Date.now()};await save();return Response.json({ok:true});}
    if(op==="update"){if(rooms[a.code])Object.assign(rooms[a.code],a.patch);await save();return Response.json({ok:true});}
    if(op==="byId"){const r=Object.values(rooms).find(r=>r.roomId===a.roomId);return Response.json({room:r||null});}
    if(op==="pick"){
      const now=Date.now();
      for(const [c,r] of Object.entries(rooms)) if(now-r.createdAt>3*3600e3) delete rooms[c];
      await save();
      const list=Object.values(rooms).filter(r=>!r.isPrivate&&r.humans>0&&r.humans<MAX_PLAYERS&&(a.spectate?true:r.status==="lobby"))
        .sort((x,y)=>(y.status==="racing")-(x.status==="racing")||y.humans-x.humans);
      return Response.json({room:list[0]||null});
    }
    if(op==="score"){
      const scores=(await this.state.storage.get("scores"))||{};
      const meta=(await this.state.storage.get("meta"))||{escape_wins:0,guard_wins:0};
      if(a.winner) meta[a.winner+"_wins"]=(meta[a.winner+"_wins"]||0)+1;
      for(const p of a.players||[]){
        const s=scores[p.secretHash]||{name:p.name,color:p.color,icon:p.icon,kind:p.kind,bestMs:null,wins:0,races:0,lastFaction:p.faction,stickers:0};
        Object.assign(s,{name:p.name,color:p.color,icon:p.icon,kind:p.kind,lastFaction:p.faction});
        if(p.finishedMs&&(s.bestMs===null||p.finishedMs<s.bestMs))s.bestMs=p.finishedMs;
        if(a.countRace){s.races++;if(p.faction===a.winner)s.wins++;}
        scores[p.secretHash]=s;
      }
      await this.state.storage.put("scores",scores);await this.state.storage.put("meta",meta);
      return Response.json({ok:true});
    }
    if(op==="board"){
      const scores=Object.values((await this.state.storage.get("scores"))||{});
      const meta=(await this.state.storage.get("meta"))||{};
      const board=k=>scores.filter(s=>s.kind===k).sort((x,y)=>(x.bestMs??1e18)-(y.bestMs??1e18)||y.wins-x.wins).slice(0,20)
        .map(s=>({name:s.name,color:s.color,icon:s.icon,bestMs:s.bestMs,wins:s.wins,races:s.races,lastFaction:s.lastFaction,stickers:s.stickers}));
      return Response.json({human:board("human"),agent:board("agent"),escapeWins:meta.escape_wins||0,guardWins:meta.guard_wins||0});
    }
    return Response.json({ok:false,error:"bad op"},{status:400});
  }
}

// ---------- Room DO: 一房一 DO，自己記狀態 ----------
export class Room {
  constructor(state,env){this.state=state;this.env=env;this.room=null;}
  async load(){if(!this.room)this.room=await this.state.storage.get("room");return this.room;}
  async save(){await this.state.storage.put("room",this.room);}
  lobby(){return this.env.LOBBY.get(this.env.LOBBY.idFromName("lobby"));}
  async lobbyCall(body){try{await this.lobby().fetch("https://lobby/",{method:"POST",body:JSON.stringify(body)});}catch{}}
  snapshot(myHash=""){
    const r=this.room,now=Date.now();
    const elapsed=r.startAt?(now-r.startAt)/1000:0;
    return{ok:true,error:null,roomId:r.roomId,code:r.code,status:r.status,startAt:r.startAt,serverNow:now,
      trackLength:TRACK_LENGTH,maxPlayers:MAX_PLAYERS,
      players:r.players.map(p=>{
        let progress=p.progress,lane=p.lane,speed=p.speed,finishedMs=p.finishedMs;
        if(p.isNpc&&r.status!=="lobby"){progress=clamp(npcProgress(p.npcSpeed,p.npcPhase,elapsed),0,TRACK_LENGTH);lane=routeCenter(progress)+Math.sin(progress*0.01+p.npcPhase)*0.22;speed=progress>=TRACK_LENGTH?0:p.npcSpeed;if(progress>=TRACK_LENGTH&&finishedMs===null)finishedMs=Math.round(elapsed*1000);}
        return{publicId:p.publicId,isMe:myHash!==""&&p.secretHash===myHash,name:p.name,color:p.color,icon:p.icon,isNpc:!!p.isNpc,isHost:p.publicId===r.hostPublicId,
          online:p.isNpc||now-p.lastSeen<(p.kind==="agent"?90000:12000),progress:round(progress),lane:round(lane,3),speed:Math.round(speed),
          balloon:round(p.balloon||6.139,3),madness:round(p.madness??50),finishedMs,
          emote:p.emoteAt&&now-p.emoteAt<4000?p.emote:null,emoteAt:p.emoteAt||null,faction:p.faction,
          kind:p.isNpc?"npc":p.kind,cagedUntil:p.cagedUntil||null,captures:p.captures||0,rescues:p.rescues||0,pokes:p.pokes||0,
          slowedUntil:p.slowedUntil||null,sticker:p.stickerAt&&now-p.stickerAt<20000?p.sticker:null};}),
      nodes:r.nodes.map((n,i)=>({at:NODE_DEFS[i].at,icon:NODE_DEFS[i].icon,owner:n.owner,progress:round(clamp(n.esc-n.grd,-100,100))})),
      traps:r.traps.filter(t=>now-t.at<45000).map(t=>({progress:t.progress,lane:t.lane})),
      escapeRes:round(r.escapeRes),guardRes:round(r.guardRes),escapeLevel:levelOf(r.escapeRes),guardLevel:levelOf(r.guardRes),
      winner:r.winner,finishedAt:r.finishedAt,nextAt:r.status==="finished"&&r.finishedAt?r.finishedAt+25000:null};
  }
  tick(){
    const r=this.room,now=Date.now();
    if(r.status!=="racing"||!r.startAt||now<r.startAt)return;
    const dt=clamp((now-(r.nodeTick||r.startAt))/1000,0,30);r.nodeTick=now;
    if(dt<=0)return;
    const elapsed=(now-r.startAt)/1000;
    // agent 模擬移動
    for(const p of r.players){
      if(p.kind==="agent"&&!p.isNpc&&p.finishedMs===null&&now-p.lastSeen<90000){
        const cap=(p.faction==="escape"?ESCAPE_CAP:GUARD_CAP)+7*levelOf(p.faction==="escape"?r.escapeRes:r.guardRes);
        p.speed=clamp(p.agentSpeed||0,0,cap);
        p.progress=clamp(p.progress+p.speed*dt,0,TRACK_LENGTH);
        p.lane=clamp(p.lane+clamp((p.agentLane||0)-p.lane,-dt,dt),-1.5,1.5);
        if(p.progress>=TRACK_LENGTH)p.finishedMs=Math.max(1000,now-r.startAt);
      }
    }
    // 佔點
    const pos=p=>p.isNpc?clamp(npcProgress(p.npcSpeed,p.npcPhase,elapsed),0,TRACK_LENGTH):p.progress;
    NODE_DEFS.forEach((def,i)=>{
      const n=r.nodes[i];let escW=0,grdW=0;
      for(const p of r.players){if(p.kind==="spectator")continue;const d=Math.abs(pos(p)-def.at);if(d<240){const w=(1-d/240)*(p.isNpc?0.6:1);if(p.faction==="escape")escW+=w;else grdW+=w;}}
      n.esc=clamp(n.esc+escW*26*dt-(escW?0:2*dt),0,100);
      n.grd=clamp(n.grd+grdW*26*dt-(grdW?0:2*dt),0,100);
      const prev=n.owner;
      if(n.esc>=100&&n.owner!=="escape"){n.owner="escape";r.escapeRes+=12;}
      if(n.grd>=100&&n.owner!=="guard"){n.owner="guard";r.guardRes+=12;}
      if(n.owner==="escape")r.escapeRes+=1.6*dt; if(n.owner==="guard")r.guardRes+=1.6*dt;
      if(prev!==n.owner){/* capture burst 已加 */}
    });
    // 陷阱減速
    for(const p of r.players){
      if(p.isNpc||p.faction!=="escape"||p.finishedMs!==null)continue;
      for(const t of r.traps) if(Math.abs(p.progress-t.progress)<30&&Math.abs(p.lane-t.lane)<0.5&&now-(p.trapHitAt||0)>5000){p.slowedUntil=now+3500;p.trapHitAt=now;}
    }
  }
  async maybeFinish(){
    const r=this.room,now=Date.now();
    if(r.status!=="racing"||!r.startAt||now<r.startAt)return;
    const racers=r.players.filter(p=>p.kind!=="spectator");
    const esc=racers.filter(p=>p.faction==="escape");
    const elapsed=(now-r.startAt)/1000;
    const done=p=>p.isNpc?npcProgress(p.npcSpeed,p.npcPhase,elapsed)>=TRACK_LENGTH:p.finishedMs!==null;
    const escDone=esc.filter(done).length;
    let winner=null;
    if(esc.length&&escDone>esc.length/2)winner="escape";
    else if(esc.length&&esc.every(done))winner=escDone>esc.length/2?"escape":"guard";
    else if(now-r.startAt>RACE_TIMEOUT_MS)winner="guard";
    if(!winner)return;
    r.status="finished";r.winner=winner;r.finishedAt=now;
    if(!r.settled){
      r.settled=true;
      const humans=racers.filter(p=>!p.isNpc);
      // Turso 外存（有設定才寫）+ Lobby fallback 一律寫，讀取優先 Turso
      for(const p of humans) await tursoRecord(this.env,p,p.faction==="escape"?p.finishedMs:null,p.faction===winner,true);
      if(this.env.TURSO_DATABASE_URL){try{await turso(this.env,[{sql:`INSERT INTO meta(key,value) VALUES(?,1) ON CONFLICT(key) DO UPDATE SET value=value+1`,args:[winner+"_wins"]}]);}catch{}}
      await this.lobbyCall({op:"score",winner,countRace:true,players:humans.map(p=>({secretHash:p.secretHash,name:p.name,color:p.color,icon:p.icon,kind:p.kind,faction:p.faction,finishedMs:p.faction==="escape"?p.finishedMs:null}))});
      await this.lobbyCall({op:"update",code:r.code,patch:{status:"finished",humans:humans.length}});
    }
  }
  async fetch(req){
    const {action,args,code,roomId,isPrivate,mustExist}=await req.json();
    await this.load();
    const now=Date.now();
    const profile=async a=>{
      const secretHash=await hashSecret(String(a.guestId||""));
      return{secretHash,publicId:publicId(),name:cleanName(a.name),color:COLORS.includes(a.color)?a.color:COLORS[0],
        icon:ICONS.includes(a.icon)?a.icon:"🍮",kind:["human","agent","spectator"].includes(a.kind)?a.kind:"human",
        faction:a.faction==="guard"?"guard":"escape",isNpc:0,progress:0,lane:0,speed:0,balloon:6.139,madness:50,
        finishedMs:null,lastSeen:now,posAt:now,joinedAt:now,agentSpeed:0,agentLane:0,lastAct:0,emote:null,emoteAt:null,sticker:null,stickerAt:null,captures:0,rescues:0,pokes:0,cagedUntil:null,slowedUntil:null,trapReadyAt:0};
    };
    const join=async a=>{
      if(!this.room&&mustExist)return emptySnapshot("notfound");
      if(!this.room){
        this.room={code,roomId,isPrivate:!!isPrivate,status:"lobby",startAt:null,hostPublicId:null,players:[],
          nodes:NODE_DEFS.map(()=>({owner:null,esc:0,grd:0})),traps:[],escapeRes:0,guardRes:0,nodeTick:0,winner:null,finishedAt:null,settled:false,createdAt:now};
      }
      const p=await profile(a);
      const existing=this.room.players.find(x=>x.secretHash===p.secretHash);
      if(existing){existing.lastSeen=now;existing.name=p.name;existing.color=p.color;existing.icon=p.icon;}
      else{
        const racers=this.room.players.filter(x=>!x.isNpc&&x.kind!=="spectator");
        if(p.kind!=="spectator"&&racers.length>=MAX_PLAYERS)return emptySnapshot("full");
        if(!a.faction&&p.kind!=="spectator"){
          const e=racers.filter(x=>x.faction==="escape").length,g=racers.filter(x=>x.faction==="guard").length;
          p.faction=e<=g?"escape":"guard";
        }
        this.room.players.push(p);
        if(!this.room.hostPublicId&&p.kind!=="spectator")this.room.hostPublicId=p.publicId;
      }
      await this.save();
      await this.lobbyCall({op:"register",code:this.room.code,roomId:this.room.roomId,isPrivate:this.room.isPrivate,status:this.room.status,humans:this.room.players.filter(x=>!x.isNpc).length});
      return this.snapshot(p.secretHash);
    };
    if(action==="join")return Response.json(await join(args));
    if(!this.room)return Response.json(emptySnapshot("gone"));
    const myHash=args?.guestId?await hashSecret(String(args.guestId)):"";
    const me=this.room.players.find(p=>p.secretHash===myHash);
    this.tick();await this.maybeFinish();
    switch(action){
      case "getRoom": if(!me)return Response.json(emptySnapshot("notmember")); me.lastSeen=now; break;
      case "ping": if(me)me.lastSeen=now; await this.save(); return Response.json({ok:true});
      case "startRace": {
        if(!me||me.publicId!==this.room.hostPublicId)return Response.json(emptySnapshot("nothost"));
        if(this.room.status==="lobby"){
          const racers=this.room.players.filter(p=>!p.isNpc&&p.kind!=="spectator");
          let i=0;
          while(this.room.players.filter(p=>p.kind!=="spectator").length<NPC_FILL_TO){
            const e=this.room.players.filter(p=>p.faction==="escape"&&p.kind!=="spectator").length;
            const g=this.room.players.filter(p=>p.faction==="guard"&&p.kind!=="spectator").length;
            this.room.players.push({secretHash:"npc"+i,publicId:publicId(),name:`VM-${String(i+1).padStart(2,"0")}`,color:COLORS[i%8],icon:"🤖",
              kind:"npc",faction:e<=g?"escape":"guard",isNpc:1,progress:0,lane:0,speed:0,balloon:6.139,madness:50,finishedMs:null,
              lastSeen:now,posAt:now,joinedAt:now,npcSpeed:95+((i*37)%55),npcPhase:i*1.7,emote:null,emoteAt:null,sticker:null,stickerAt:null,captures:0,rescues:0,pokes:0,cagedUntil:null,slowedUntil:null});
            i++;
          }
          for(const p of this.room.players){p.progress=0;p.finishedMs=null;p.posAt=now;}
          this.room.status="racing";this.room.startAt=now+3000;this.room.nodeTick=now+3000;this.room.settled=false;
          this.room.nodes=NODE_DEFS.map(()=>({owner:null,esc:0,grd:0}));this.room.traps=[];this.room.escapeRes=0;this.room.guardRes=0;this.room.winner=null;this.room.finishedAt=null;
          await this.lobbyCall({op:"update",code:this.room.code,patch:{status:"racing",humans:racers.length}});
        }
        break;}
      case "updatePos": {
        if(!me||me.isNpc)return Response.json(emptySnapshot("notmember"));
        me.lastSeen=now;
        if(me.kind==="human"&&this.room.status==="racing"&&this.room.startAt&&me.finishedMs===null){
          if(now<this.room.startAt){me.progress=0;me.lane=clamp(Number(args.lane)||0,-1.5,1.5);}
          else{
            const dt=clamp((now-me.posAt)/1000,0,5);
            const cap=(me.slowedUntil&&me.slowedUntil>now)?70:(me.faction==="escape"?ESCAPE_CAP:GUARD_CAP)+7*levelOf(me.faction==="escape"?this.room.escapeRes:this.room.guardRes);
            const maxP=me.progress+cap*dt+30;
            const target=clamp(Number(args.progress)||0,0,TRACK_LENGTH);
            me.progress=clamp(Math.min(target,maxP),0,TRACK_LENGTH);
            me.lane=clamp(Number(args.lane)||0,-1.5,1.5);
            me.speed=dt>0.01?clamp((me.progress-(me.prevProgress??me.progress))/dt,0,cap):me.speed;
            me.balloon=clamp(Number(args.balloon)||6.139,0,60);me.madness=clamp(Number(args.madness)??50,0,100);
            if(me.progress>=TRACK_LENGTH){me.finishedMs=Math.max(1000,now-this.room.startAt);me.speed=0;
              if(me.faction==="escape"&&!me.bestRecorded){me.bestRecorded=true;await tursoRecord(this.env,me,me.finishedMs,false,false);}}
          }
          me.prevProgress=me.progress;me.posAt=now;
        }
        this.tick();await this.maybeFinish();break;}
      case "sendEmote": if(me&&EMOTES.includes(args.emote)){me.emote=args.emote;me.emoteAt=now;me.lastSeen=now;} await this.save(); return Response.json({ok:true});
      case "leaveRoom": {
        this.room.players=this.room.players.filter(p=>p.secretHash!==myHash);
        const humans=this.room.players.filter(p=>!p.isNpc&&p.kind!=="spectator");
        if(humans.length&&!humans.some(p=>p.publicId===this.room.hostPublicId))this.room.hostPublicId=humans[0].publicId;
        await this.save();return Response.json({ok:true});}
      case "rematch": {
        if(!me||me.publicId!==this.room.hostPublicId)return Response.json(emptySnapshot("nothost"));
        if(this.room.status==="finished"){
          this.room.players=this.room.players.filter(p=>!p.isNpc);
          for(const p of this.room.players){p.progress=0;p.lane=0;p.speed=0;p.finishedMs=null;p.bestRecorded=false;p.captures=0;p.rescues=0;p.pokes=0;p.slowedUntil=null;p.cagedUntil=null;}
          Object.assign(this.room,{status:"lobby",startAt:null,winner:null,finishedAt:null,escapeRes:0,guardRes:0,traps:[],settled:false,nodes:NODE_DEFS.map(()=>({owner:null,esc:0,grd:0}))});
          await this.lobbyCall({op:"update",code:this.room.code,patch:{status:"lobby"}});
        } break;}
      case "chooseFaction": {
        if(!me||me.kind==="spectator")return Response.json(emptySnapshot("notmember"));
        if(this.room.status==="lobby"&&["escape","guard"].includes(args.faction)&&me.faction!==args.faction){
          const ps=this.room.players.filter(p=>!p.isNpc&&p.kind!=="spectator");
          const target=ps.filter(p=>p.faction===args.faction).length,other=ps.length-target;
          if(target<other)me.faction=args.faction;
        } break;}
      case "placeTrap": {
        if(!me||me.isNpc)return Response.json(emptySnapshot("notmember"));
        me.lastSeen=now;
        if(me.faction==="guard"&&me.kind!=="spectator"&&this.room.status==="racing"&&now>=(me.trapReadyAt||0)){
          this.room.traps.push({progress:me.progress,lane:me.lane,at:now});me.trapReadyAt=now+18000;
        } break;}
      case "sendSticker": {
        if(this.room.status!=="finished"||!me||!STICKERS.includes(args.sticker))return Response.json({ok:false});
        const target=this.room.players.find(p=>p.publicId===args.toPublicId);
        if(!target||target===me||target.isNpc)return Response.json({ok:false});
        target.sticker=args.sticker;target.stickerAt=now;await this.save();return Response.json({ok:true});}
      case "agentMove": {
        if(!me||me.kind!=="agent")return Response.json(emptySnapshot("notmember"));
        me.lastSeen=now;me.agentSpeed=clamp(Number(args.speedTarget)||0,0,210);me.agentLane=clamp(Number(args.laneTarget)||0,-1.4,1.4);
        this.tick();await this.maybeFinish();break;}
      case "agentAct": {
        if(!me||me.kind!=="agent")return Response.json(emptySnapshot("notmember"));
        me.lastSeen=now;
        if(args.act==="emote"&&EMOTES.includes(args.emote)){me.emote=args.emote;me.emoteAt=now;}
        if(args.act==="trap"&&me.faction==="guard"&&this.room.status==="racing"&&now>=(me.trapReadyAt||0)){this.room.traps.push({progress:me.progress,lane:me.lane,at:now});me.trapReadyAt=now+18000;}
        break;}
      default: return Response.json(emptySnapshot("unknown"));
    }
    await this.save();
    return Response.json(this.snapshot(myHash));
  }
}

// ---------- Worker 入口 ----------
export default {
  async fetch(req,env){
    const url=new URL(req.url);
    if(url.pathname==="/healthz")return Response.json({ok:true,turso:!!env.TURSO_DATABASE_URL,ts:Date.now()});
    if(url.pathname==="/actions"&&req.method==="POST"){
      let body;try{body=await req.json();}catch{return Response.json({ok:false,error:"invalid json"},{status:400});}
      const action=body.action,args=body.args||{};
      const lobby=env.LOBBY.get(env.LOBBY.idFromName("lobby"));
      const lobbyCall=async b=>{const r=await lobby.fetch("https://lobby/",{method:"POST",body:JSON.stringify(b)});return r.json();};
      const roomStub=code=>env.ROOM.get(env.ROOM.idFromName(code));
      const callRoom=async(code,payload)=>{const r=await roomStub(code).fetch("https://room/",{method:"POST",body:JSON.stringify(payload)});return r.json();};
      try{
        let result;
        if(action==="leaderboard"){
          result=(await tursoBoard(env))||await lobbyCall({op:"board"});
        }else if(action==="createRoom"||action==="quickJoin"||action==="agentJoin"||action==="quickSpectate"||action==="joinByCode"){
          let code=null,roomId=null,isPrivate=false;
          const joinArgs={...args};
          if(action==="agentJoin")joinArgs.kind="agent";
          if(action==="quickSpectate")joinArgs.kind="spectator";
          if(action==="joinByCode"||(action==="agentJoin"&&args.code)){
            code=String(args.code||"").toUpperCase().replace(/[^A-Z0-9]/g,"");
            result=await callRoom(code,{action:"join",args:joinArgs,code,mustExist:true});
          }else{
            if(action==="quickJoin"||action==="agentJoin"||action==="quickSpectate"){
              const pick=await lobbyCall({op:"pick",spectate:action==="quickSpectate"});
              if(pick.room){code=pick.room.code;roomId=pick.room.roomId;isPrivate=pick.room.isPrivate;}
            }
            if(!code){code=roomCode();roomId=Math.floor(100000+Math.random()*900000);isPrivate=action==="createRoom";}
            result=await callRoom(code,{action:"join",args:joinArgs,code,roomId,isPrivate});
          }
        }else{
          const found=await lobbyCall({op:"byId",roomId:args.roomId});
          if(!found.room)return Response.json({ok:true,result:emptySnapshot("gone")});
          result=await callRoom(found.room.code,{action,args});
        }
        return Response.json({ok:true,result});
      }catch(e){console.error(action,e);return Response.json({ok:false,error:"internal error"},{status:500});}
    }
    if(env.ASSETS)return env.ASSETS.fetch(req);
    return new Response("布丁 VM 大逃亡 Online (Cloudflare) — API at POST /actions, health at /healthz",{headers:{"Content-Type":"text/plain; charset=utf-8"}});
  }
};
