import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { spawn } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { MODELS } from '../explorer.js';

test('HTTP backend retains MCP sessions, gates final actions and records gateway usage without real services', async () => {
  const tools = JSON.parse(readFileSync('mcp-tools.snapshot.json','utf8')).result.tools;
  const requests: any[] = [];
  let listings = 0, initialized = 0;
  const mock = createServer(async (req,res) => {
    if (req.method === 'GET' || req.method === 'DELETE') { res.writeHead(405);res.end();return; }
    let text='';for await (const chunk of req)text+=chunk;
    const data=JSON.parse(text);requests.push({data,session:req.headers['mcp-session-id']});
    res.setHeader('Content-Type','application/json');
    if(req.url?.endsWith('/chat/completions')) {
      res.end(JSON.stringify({id:'mock',object:'chat.completion',created:1,model:data.model,choices:[{index:0,finish_reason:'stop',message:{role:'assistant',content:'Mock response'}}],usage:{prompt_tokens:100,completion_tokens:50,total_tokens:150}}));return;
    }
    if(!('id' in data)){res.writeHead(202);res.end();return;}
    let result;
    if(data.method==='initialize') { initialized++;res.setHeader('Mcp-Session-Id','mock-session');result={protocolVersion:data.params.protocolVersion,capabilities:{tools:{}},serverInfo:{name:'mock',version:'1'},instructions:'Use exact returned IDs.'}; }
    else if(data.method==='tools/list'){listings++;result={tools};}
    else if(data.method==='tools/call') {
      let payload: unknown={locations:[{location_id:'BRANCH:11'}]};
      if(data.params.name==='GetBookingSummary')payload={total_price:'42 EUR',terms:[{consent_id:'terms',required:true,confirmation:'required'}]};
      result={content:[{type:'text',text:JSON.stringify(payload)}]};
    } else result={};
    res.end(JSON.stringify({jsonrpc:'2.0',id:data.id,result}));
  });
  await new Promise<void>(resolve=>mock.listen(0,'127.0.0.1',resolve));
  const mockPort=(mock.address() as {port:number}).port;
  const reserve=createServer();await new Promise<void>(resolve=>reserve.listen(0,'127.0.0.1',resolve));
  const port=(reserve.address() as {port:number}).port;await new Promise<void>(resolve=>reserve.close(()=>resolve()));
  const dir=mkdtempSync(join(tmpdir(),'explorer-http-'));
  const child=spawn(process.execPath,['--import','tsx','server.ts'],{cwd:resolve('.'),env:{...process.env,PORT:String(port),OPEN_BROWSER:'0',MCP_URL:`http://127.0.0.1:${mockPort}/mcp`,MCP_API_KEY:'test-mcp-secret',LLM_BASE_URL:`http://127.0.0.1:${mockPort}/v1`,LLM_GW_API_KEY:'test-gateway-secret',EXPLORER_DATA_DIR:dir},stdio:'pipe'});
  let stdout='';child.stdout.on('data',chunk=>stdout+=chunk);child.stderr.on('data',chunk=>stdout+=chunk);
  const base=`http://127.0.0.1:${port}`;
  try {
    let ready=false;
    for(let i=0;i<100;i++){if(stdout.includes('SIXT Explorer')){ready=true;break;}if(child.exitCode!==null)break;await delay(50);}
    assert.ok(ready,stdout);
    const demo = await fetch(`${base}/demo`);
    assert.equal(demo.status, 200);
    assert.match(await demo.text(), /SEVENT/);
    const bot = await fetch(`${base}/alex-bot.png`);
    assert.equal(bot.status, 200);
    assert.match(bot.headers.get('content-type')!, /image\/png/);
    assert.equal(Buffer.from(await bot.arrayBuffer()).subarray(1, 4).toString(), 'PNG');
    const linai = await fetch(`${base}/linai`);
    assert.equal(linai.status, 200);
    assert.match(await linai.text(), /LinAI/);
    const auction = await (await fetch(`${base}/api/linai`)).json() as any;
    assert.equal(auction.compensation, 35);
    assert.equal(auction.winner, 'leo');
    assert.equal(auction.agents.some((agent: any) => 'minimum' in agent), false);
    const demoData = await fetch(`${base}/api/demo`);
    assert.equal(demoData.status, 200);
    const demoScenario = await demoData.json() as any;
    assert.equal(demoScenario.customers.length, 3);
    assert.equal(demoScenario.events.filter((e: any) => e.kind === 'approval').length, 2);
    assert.equal(requests.length, 0, 'demo must not call MCP or the gateway');
    const boot=await fetch(`${base}/api/state`),cookie=boot.headers.get('set-cookie')!.split(';')[0],initial=await boot.json() as any;
    assert.equal(initial.models.length,4);assert.equal(requests.length,0);
    const post=async(path:string,data:unknown,extra:Record<string,string>={})=>fetch(`${base}/api/${path}`,{method:'POST',headers:{cookie,origin:base,'Content-Type':'application/json','X-Explorer-Token':initial.csrf,...extra},body:JSON.stringify(data)});
    assert.equal((await fetch(`${base}/.env`)).status,404);
    assert.equal((await post('connect',{}, {origin:'https://untrusted.example'})).status,403);
    assert.equal((await post('connect',{})).status,200);
    assert.equal((await post('connect',{})).status,200);
    assert.equal(initialized,1);assert.equal(listings,2);
    assert.equal((await post('call',{name:'SuggestLocations',arguments:{query:'Munich'}})).status,200);
    const calls=requests.filter(r=>r.data.method==='tools/call');assert.equal(calls[0].session,'mock-session');
    const args={booking_id:'actual-booking',confirmed:true,agreed_total_price:'42 EUR',consent_ids:['terms']};
    assert.equal((await post('call',{name:'ConfirmBooking',arguments:args})).status,400);
    assert.equal((await post('call',{name:'GetBookingSummary',arguments:{booking_id:'actual-booking'}})).status,200);
    const preparation=await post('prepare',{name:'ConfirmBooking',arguments:args});assert.equal(preparation.status,200);
    const approval=(await preparation.json() as any).token;
    assert.equal((await post('call',{name:'ConfirmBooking',arguments:args,approval})).status,200);
    assert.equal((await post('prepare',{name:'ConfirmBooking',arguments:args})).status,400);
    const rates=Object.fromEntries(MODELS.map(m=>[m,{input:2,output:10}]));
    assert.equal((await post('settings',{budget:25,startingSpend:1,rates})).status,200);
    const chat=await post('chat',{model:MODELS[3],prompt:'A test prompt',maxTokens:512});assert.equal(chat.status,200);
    const response=await chat.json() as any;
    assert.equal(response.text,'Mock response');assert.equal(response.ledger.spent,1.0007);
    assert.equal(response.ledger.entries[0].input,100);
    assert.ok(!JSON.stringify(response).includes('test-gateway-secret'));
    assert.equal((await post('settings',{budget:1,startingSpend:1,rates})).status,200);
    assert.equal((await post('chat',{model:MODELS[0],prompt:'Blocked',maxTokens:32})).status,400);
  } finally {
    child.kill('SIGTERM');
    await new Promise<void>(resolve=>{if(child.exitCode!==null)resolve();else child.once('exit',()=>resolve());});
    mock.closeAllConnections();await new Promise<void>(resolve=>mock.close(()=>resolve()));rmSync(dir,{recursive:true,force:true});
  }
});
