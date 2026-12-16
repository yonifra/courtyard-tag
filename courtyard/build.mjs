import {build} from 'esbuild';
import {readFile,writeFile,mkdir,copyFile} from 'node:fs/promises';
import {gzipSync} from 'node:zlib';
import {fileURLToPath} from 'node:url';
import {execFileSync} from 'node:child_process';
import {CHARACTERS} from './world.mjs';

process.chdir(fileURLToPath(new URL('.',import.meta.url)));
const folder='.build/host';
await mkdir(folder,{recursive:true});
const raw=path=>readFile(path,'utf8');
const pack=async name=>gzipSync(await readFile(`.build/${name}.glb`),{level:9}).toString('base64');
const actors=CHARACTERS.map(name=>name.toLowerCase());
const [html,css,cast,park,sky,portraits,cards,font,notices,app]=await Promise.all([
  raw('shell.html'),raw('style.css'),Promise.all(actors.map(pack)),pack('park'),
  readFile('.build/maps/april.jpg','base64'),
  readFile('.build/portraits.png','base64'),
  readFile('.build/cards.webp','base64'),
  readFile('node_modules/@fontsource/barlow-condensed/files/barlow-condensed-latin-900-italic.woff2','base64'),
  Promise.all(['three','ws','@fontsource/barlow-condensed'].map(async lib=>lib+'\n'+await raw(`node_modules/${lib}/LICENSE`))),
  build({entryPoints:['game.mjs'],bundle:true,minify:true,write:false,format:'iife',target:'es2022',legalComments:'inline'}),
  build({entryPoints:['serve.mjs'],bundle:true,platform:'node',target:'node22',format:'cjs',outfile:`${folder}/server.cjs`,
    define:{'process.env.WS_NO_BUFFER_UTIL':'"1"','process.env.WS_NO_UTF_8_VALIDATE':'"1"'}}),
  copyFile('HOSTING.txt',`${folder}/START-HERE.txt`)
]);
const data=[['park',park],...actors.map((id,i)=>[id,cast[i]]),['sky',sky]]
  .map(([id,s])=>`<script id="${id}" type="application/octet-stream">${s}</script>`).join('\n');
const client=app.outputFiles[0].text.replaceAll(/<\/script/gi,'<\\/script');
const game=html.replace('/* CSS */',()=>css.replace('FONT_DATA',font).replace('CAST_DATA',portraits).replace('CARDS_DATA',cards))
  .replace('<!-- DATA -->',()=>data).replace('/* PLAY */',()=>client)
  .replace('</body>',()=>`<script type="text/plain" id="licenses">${notices.join('\n\n')}</script>\n</body>`);
if(game.includes('FONT_DATA')||!game.includes('id="park"'))throw new Error('Game bundle incomplete');
await Promise.all([
  writeFile('../Giborei_Israel.html',game),
  writeFile(`${folder}/Giborei_Israel.html`,game),
  writeFile(`${folder}/LICENSES.txt`,notices.join('\n\n'))
]);
execFileSync('zip',['-q','-X','-9','../../../Giborei_Israel_Host.zip','server.cjs','Giborei_Israel.html','START-HERE.txt','LICENSES.txt'],{cwd:folder});
console.log(`Offline HTML and private host built (${(game.length/1048576).toFixed(1)} MiB game).`);

const online='.build/online';
const files={
  'START-HERE.txt':'online/START-HERE.txt',
  'railway/package.json':'online/railway.package.json',
  'railway/server.cjs':`${folder}/server.cjs`,
  'railway/LICENSES.txt':`${folder}/LICENSES.txt`,
  'vercel/game.html':`${folder}/Giborei_Israel.html`,
  'vercel/origin.mjs':'online/origin.mjs',
  'vercel/web.mjs':'online/web.mjs',
  'vercel/vercel.json':'online/vercel.json'
};
await Promise.all(['railway','vercel'].map(dir=>mkdir(`${online}/${dir}`,{recursive:true})));
await Promise.all(Object.entries(files).map(([out,source])=>copyFile(source,`${online}/${out}`)));
// Build a fresh archive from an allowlist, never from a linked service directory.
const archive=execFileSync('zip',['-q','-X','-9','-',...Object.keys(files)],{cwd:online,maxBuffer:64*1024*1024});
await writeFile('../Giborei_Israel_Online.zip',archive);
console.log('Railway room server and Vercel game packaged in Giborei_Israel_Online.zip.');
