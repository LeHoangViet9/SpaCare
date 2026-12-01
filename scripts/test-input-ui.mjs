import {build} from 'esbuild';
import {createServer} from 'node:http';
import {readFile} from 'node:fs/promises';
import {resolve} from 'node:path';
const port=Number(process.env.SPACARE_UI_PORT||3219);
if(!Number.isInteger(port)||port<1024||port>65535)throw new Error('Invalid local UI fixture port');
const bundle=await build({entryPoints:['tests/input-ui-fixture.tsx'],bundle:true,write:false,format:'iife',jsx:'automatic',define:{'process.env.NODE_ENV':'"development"'},alias:{'next/navigation':resolve('tests/input-ui-navigation.tsx'),'next/link':resolve('tests/input-ui-link.tsx')},tsconfig:'tsconfig.json'});
const css=await Promise.all(['ui','globals','public','platform'].map(name=>readFile('src/app/'+name+'.css','utf8')));
const server=createServer((req,res)=>{
 if(req.url==='/fixture.js'){res.setHeader('Content-Type','text/javascript; charset=utf-8');res.end(bundle.outputFiles[0].text);return;}
 res.setHeader('Content-Type','text/html; charset=utf-8');res.end('<!doctype html><html lang="vi"><meta name="viewport" content="width=device-width,initial-scale=1"><title>SpaCare input regression fixture</title><style>'+css.join('\n')+'</style><div id="root"></div><script src="/fixture.js"></script></html>');
});
server.listen(port,'127.0.0.1',()=>console.log(`UI fixture http://127.0.0.1:${port}/workspace/packages (in-memory only)`));
