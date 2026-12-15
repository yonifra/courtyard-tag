import {createServer} from 'node:http';
import {randomBytes,timingSafeEqual} from 'node:crypto';
import {gzipSync} from 'node:zlib';
import {WebSocket, WebSocketServer} from 'ws';
import {CAPACITY, CHAT_LIMIT, PROTOCOL, REJOIN_GRACE_MS, STEP, addPlayer, createWorld, emptyInput, restart, snapshot, stopCar, tick, validInput} from './world.mjs';
import {httpsOrigin} from './online/origin.mjs';

// A client first sends {type:"create"|"join",version,name,room?,mode?}.
// Only create takes a hostCode. A returning player's resumeKey stays out of snapshots and links.
const codePattern=/^[A-Za-z0-9_-]{32}$/;
const label=name=>typeof name==='string' ? name.normalize('NFC').replace(/[^\p{L}\p{N} ._-]/gu,'').trim().slice(0,18) : '';
const send=(ws,msg)=>{ if(ws.readyState===WebSocket.OPEN)ws.send(JSON.stringify(msg)); };
function reject(ws,code,message) {
  send(ws,{type:'error',code,message});
  ws.close(1008,code);
}

export function gameServer({level,html,publicOrigin:site,hostCode}) {
  const roomsOnly=html===undefined;
  const publicOrigin=roomsOnly||site ? httpsOrigin(site,'PUBLIC_ORIGIN') : undefined;
  if(hostCode!==undefined && (hostCode.trim().length<12 || hostCode.length>128))
    throw new Error('Set ROOM_HOST_CODE to 12-128 characters or remove it for open room creation.');
  const requiredCode=hostCode && Buffer.from(hostCode);
  const compressed=html && gzipSync(html,{level:2});
  const rooms=new Map();
  const server=createServer((req,res)=>{
    res.setHeader('Referrer-Policy','no-referrer');
    res.setHeader('X-Content-Type-Options','nosniff');
    res.setHeader('Cache-Control','no-store');
    res.setHeader('X-Frame-Options','DENY');
    if (req.url==='/healthz') {res.writeHead(200,{'Content-Type':'text/plain'});res.end('ok');return;}
    if (!html || req.url!=='/' || !['GET','HEAD'].includes(req.method)) {res.writeHead(404);res.end();return;}
    const packed=/(?:^|,)\s*gzip\b/.test(req.headers['accept-encoding']||'');
    const content=packed?compressed:html;
    res.setHeader('Content-Type','text/html; charset=utf-8');
    res.setHeader('Vary','Accept-Encoding');
    if (packed) res.setHeader('Content-Encoding','gzip');
    res.setHeader('Content-Length',content.length);
    res.end(req.method==='HEAD'?undefined:content);
  });
  const wss=new WebSocketServer({noServer:true,maxPayload:1024,perMessageDeflate:false});
  server.on('upgrade',(req,socket,head)=>{
    const {origin,host}=req.headers;
    const allowed=publicOrigin ? origin===publicOrigin : origin===`http://${host}` || origin===`https://${host}`;
    if (req.url!=='/play' || !allowed || !host || wss.clients.size>=96) {
      socket.end('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n');
      return;
    }
    wss.handleUpgrade(req,socket,head,ws=>wss.emit('connection',ws));
  });

  function broadcast(room,event) {
    const text=JSON.stringify(event,(_k,v)=>typeof v==='number'?Math.round(v*10000)/10000:v);
    for (const client of room.clients.values()) {
      const ws=client.socket;
      if (ws.readyState!==WebSocket.OPEN)continue;
      if (ws.bufferedAmount>524288) {ws.close(1013,'Slow connection');continue;}
      if (event.type==='state' && ws.bufferedAmount>98304 && !event.done)continue;
      ws.send(text);
    }
  }
  function leave(room,id,now) {
    room.world.players=room.world.players.filter(p=>p.id!==id);
    room.world.traps=room.world.traps.filter(t=>t.owner!==id);
    room.world.booms=room.world.booms.filter(b=>b.owner!==id);
    room.world.missiles=room.world.missiles.filter(m=>m.owner!==id);
    room.clients.delete(id);
    room.inputs.delete(id);
    if(!room.clients.size)room.emptySince=now;
    else broadcast(room,snapshot(room.world));
  }
  function advance(dt,now) {
    for (const [code,room] of rooms) {
      if (!room.clients.size) {
        if(now-room.emptySince>120000)rooms.delete(code);
        continue;
      }
      let connected=false;
      for (const [id,c] of room.clients) {
        if(c.holdUntil) {
          if(now>=c.holdUntil)leave(room,id,now);
          continue;
        }
        connected=true;
        if (now-c.lastInput>550) {
          const state=room.inputs.get(id);
          room.inputs.set(id,{...emptyInput(state.yaw,state.pitch),draw:state.draw});
          c.lastInput=now;
        }
      }
      if (!connected || room.world.done) continue;
      room.pending+=dt;
      while (room.pending>=STEP) {
        for (const e of tick(room.world,room.inputs)) {
          if(e.type==='notice')send(room.clients.get(e.player).socket,e);
          else broadcast(room,e);
        }
        room.pending-=STEP;
        if (++room.frame%3===0 || room.world.done)broadcast(room,snapshot(room.world));
        if (room.world.done)break;
      }
    }
  }
  let then=performance.now();
  const loop=setInterval(()=>{
    const now=performance.now();
    advance(Math.min(.18,(now-then)/1000),now);
    then=now;
  },1000/60);
  const heartbeat=setInterval(()=>{
    for (const ws of wss.clients) {
      if (!ws.alive){ws.terminate();continue;}
      ws.alive=false;
      ws.ping();
    }
  },12000);
  wss.on('connection',socket=>{
    let room,player,started=performance.now(),count=0;
    socket.alive=true;
    socket.on('pong',()=>{socket.alive=true;});
    const timeout=setTimeout(()=>{if (!room)reject(socket,'TIMEOUT','Please reconnect.');},12000);
    socket.on('error',e=>console.warn('Connection ended:',e.message));
    socket.on('message',(buffer,binary)=>{
      if (socket.readyState!==WebSocket.OPEN)return;
      const now=performance.now();
      if(now-started>=1000){count=0;started=now;}
      if (++count>120 || binary)return reject(socket,'RATE','Invalid input rate or format.');
      let msg;
      try {msg=JSON.parse(buffer.toString());}
      catch {return reject(socket,'FORMAT','Expected a game message.');}
      if (!msg || typeof msg.type!=='string')return reject(socket,'FORMAT','Missing message type.');
      if (!room) {
        if (msg.version!==PROTOCOL)return reject(socket,'VERSION','Refresh this page to use the latest game.');
        if (msg.type==='create') {
          if(requiredCode) {
            const supplied=typeof msg.hostCode==='string'?Buffer.from(msg.hostCode):null;
            if(supplied?.length!==requiredCode.length || !timingSafeEqual(supplied,requiredCode))
              return reject(socket,'HOST_CODE',supplied?'That host code did not match.':'Enter the host code to create a room.');
          }
          if(rooms.size>=64)return reject(socket,'BUSY','The server is busy. Try again shortly.');
          const mode=msg.mode??'coop';
          if (mode!=='coop'&&mode!=='versus')return reject(socket,'MODE','Choose co-op or versus.');
          const code=randomBytes(24).toString('base64url');
          room={code,clients:new Map(),inputs:new Map(),world:createWorld(level,mode),pending:0,frame:0};
          rooms.set(code,room);
        } else if (msg.type==='join') {
          if (typeof msg.room!=='string' || !codePattern.test(msg.room) || !rooms.has(msg.room))
            return reject(socket,'NOT_FOUND','The invitation is invalid or the room has expired.');
          room=rooms.get(msg.room);
          if ((msg.mode??'coop')!==room.world.mode)
            return reject(socket,'MODE','The game mode does not match. Open the complete invitation link.');
          if(msg.resumeKey!==undefined) {
            player=room.world.players.find(p=>room.clients.get(p.id).resumeKey===msg.resumeKey);
            if(!player)return reject(socket,'EXPIRED','Your reserved place has expired.');
          } else if(room.clients.size>=CAPACITY)
            return reject(socket,'FULL','All four places are taken. Try this link again when a friend leaves.');
        } else return reject(socket,'HELLO','Create a room or open a private invitation.');
        clearTimeout(timeout);
        player??=addPlayer(room.world,randomBytes(6).toString('hex'),label(msg.name));
        const {id}=player;
        const previous=room.clients.get(id);
        const resumeKey=roomsOnly ? previous?.resumeKey??randomBytes(24).toString('base64url') : undefined;
        room.clients.set(id,{socket,lastInput:now,resumeKey,chatTimes:previous?.chatTimes??[]});
        // A reconnect can arrive before the heartbeat discovers a broken connection.
        previous?.socket.terminate();
        delete player.away;
        room.inputs.set(id,emptyInput(player.yaw,player.pitch));
        send(socket,{type:'welcome',version:PROTOCOL,id,room:room.code,origin:publicOrigin,resumeKey});
        broadcast(room,snapshot(room.world));
        return;
      }
      if (msg.type==='input') {
        const i=msg.input;
        if (!validInput(i))return reject(socket,'INPUT','Bad movement message.');
        const prev=room.inputs.get(player.id);
        room.inputs.set(player.id,{...i,jump:prev.jump||i.jump,tap:prev.tap||i.tap,use:prev.use||i.use,
          trap:prev.trap||i.trap,toss:prev.toss||i.toss,select:i.select||prev.select,stance:i.stance||prev.stance});
        room.clients.get(player.id).lastInput=now;
      } else if (msg.type==='chat') {
        if(typeof msg.text!=='string'||msg.text.length>CHAT_LIMIT||!/[^\s\p{C}]/u.test(msg.text))
          return send(socket,{type:'notice',message:`Enter a message of up to ${CHAT_LIMIT} characters.`});
        const times=room.clients.get(player.id).chatTimes;
        while(times.length && now-times[0]>=5000)times.shift();
        if(times.length>=5)return send(socket,{type:'notice',message:'Slow down. Try sending again in a few seconds.'});
        times.push(now);
        const text=msg.text.replace(/[\s\p{Cc}\u202a-\u202e\u2066-\u2069]+/gu,' ').trim();
        broadcast(room,{type:'chat',player:player.id,name:player.name,slot:player.slot,text});
      } else if (msg.type==='restart') {
        if (!room.world.done || room.world.players[0]!==player)
          return send(socket,{type:'notice',message:'Only the host can replay a finished round.'});
        restart(room.world);
        for (const p of room.world.players)room.inputs.set(p.id,emptyInput(p.yaw,p.pitch));
        broadcast(room,snapshot(room.world));
      } else reject(socket,'TYPE','Unknown game message.');
    });
    socket.on('close',code=>{
      clearTimeout(timeout);
      if(!player)return;
      const client=room.clients.get(player.id);
      if(client?.socket!==socket)return;
      stopCar(room.world,player);
      if(code===1006 && client.resumeKey) {
        client.holdUntil=performance.now()+REJOIN_GRACE_MS;
        player.away=true;
        room.inputs.delete(player.id);
        broadcast(room,snapshot(room.world));
      } else leave(room,player.id,performance.now());
    });
  });
  server.stop=()=>{
    clearInterval(loop);
    clearInterval(heartbeat);
    for(const socket of wss.clients)socket.terminate();
    wss.close();
    server.closeAllConnections();
    return new Promise(resolve=>server.close(resolve));
  };
  return server;
}
