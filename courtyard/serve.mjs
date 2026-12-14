import {readFileSync} from 'node:fs';
import {dirname,join} from 'node:path';
import {networkInterfaces} from 'node:os';
import {gameServer} from './rooms.mjs';
import {levelFrom} from './world.mjs';
import ground from './.build/ground.json' with {type:'json'};

const lan=process.argv.includes('--lan');
const roomsOnly=process.argv.includes('--rooms-only');
const host=lan?'0.0.0.0':process.env.HOST||(roomsOnly?'0.0.0.0':'127.0.0.1');
const port=Number(process.env.PORT||8080);
const publicOrigin=process.env.PUBLIC_ORIGIN;
if (!Number.isInteger(port)||port<1||port>65535) throw new Error('PORT must be between 1 and 65535.');
const root=dirname(process.argv[1]);
const html=roomsOnly?undefined:readFileSync(join(root,'Giborei_Israel.html'));
const hostCode=roomsOnly?process.env.ROOM_HOST_CODE:undefined;
const server=gameServer({level:levelFrom(ground),html,publicOrigin,hostCode});
server.listen(port,host,()=>{
  if(roomsOnly) {
    console.log(`Room server listening on ${host}:${port} for ${publicOrigin}`);
    if(!hostCode)console.warn('ROOM_HOST_CODE is unset. Any visitor can create a room.');
    return;
  }
  const addresses=host==='0.0.0.0'?Object.values(networkInterfaces()).flat()
    .filter(o=>!o.internal&&o.family==='IPv4').map(o=>o.address):[host];
  const links=publicOrigin?[publicOrigin]:addresses.map(address=>`http://${address}:${port}`);
  if(!links.length)console.error('No active local network. Connect to Wi-Fi or start without --lan.');
  for(const link of links)console.log(`Open ${link} and select Create room.`);
});
for (const sig of ['SIGINT','SIGTERM'])process.once(sig,()=>server.stop());
