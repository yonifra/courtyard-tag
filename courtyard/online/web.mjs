import {mkdir,readFile,writeFile} from 'node:fs/promises';
import {httpsOrigin} from './origin.mjs';

const backend=httpsOrigin(process.env.RAILWAY_ORIGIN,'RAILWAY_ORIGIN');
const endpoint=`wss://${new URL(backend).host}/play`;
const template=await readFile(new URL('game.html',import.meta.url),'utf8');
const marker='<!-- ROOM SERVER -->';
if(!template.includes(marker))throw new Error('Missing room server marker in game.html.');
const page=template.replace(marker,`<meta name="room-server" content="${endpoint}">`);
await mkdir(new URL('public/',import.meta.url),{recursive:true});
await writeFile(new URL('public/index.html',import.meta.url),page);
