// Offline regression tests. PGlite may be installed in a temporary directory:
// CURATION_TEST_PGLITE=<absolute path to @electric-sql/pglite/dist/index.js>
// node --experimental-strip-types --import 'data:text/javascript,globalThis.Deno={env:{get:()=>undefined}}' --test scripts/curate-v2-queue-test.mts
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import ts from 'typescript';
import { normalizeUrl, mapPool, calcScheduledRun } from '../supabase/functions/curate-v2/lib/util.ts';
import { normalizeUrl as appNormalize } from '../src/lib/normalize-url.ts';
import { claimBatch, nextWindow, retryWork, queueCounts } from '../supabase/functions/curate-v2/lib/queue.ts';
import { runCuration } from '../supabase/functions/curate-v2/lib/pipeline.ts';
import { fetchWebList } from '../supabase/functions/curate-v2/lib/fetchers.ts';

test('web list cancellation aborts the real request without retry or render fallback', async t => {
  const originalFetch=globalThis.fetch;let calls=0,aborted=false;
  t.after(()=>{globalThis.fetch=originalFetch;});
  globalThis.fetch=async(_input,init)=>{
    calls++;
    return await new Promise<Response>((_resolve,reject)=>{
      init!.signal!.addEventListener('abort',()=>{aborted=true;reject(init!.signal!.reason);},{once:true});
    });
  };
  const controller=new AbortController();
  const pending=fetchWebList('https://fixture.test/list',{render:true},{},controller.signal);
  controller.abort(new Error('collection budget exhausted'));
  assert.match((await pending).error ?? '',/collection budget exhausted/);
  assert.equal(aborted,true);assert.equal(calls,1);
});

test('web sections checkpoint independently, resume failures only, dedupe and limit host concurrency', async t => {
  const originalFetch=globalThis.fetch,originalNow=Date.now;
  t.after(()=>{globalThis.fetch=originalFetch;Date.now=originalNow;});
  let now=Date.parse('2026-12-10T00:00:00Z'),first=true,active=0,maxActive=0;
  Date.now=()=>now;
  const requests:string[]=[];const snapshots:any[]=[];
  const urls=Array.from({length:6},(_,i)=>`https://fixture.test/list/${i+1}`);
  const source={id:'web',source_name:'Web fixture',source_type:'web_list',url:urls[0],is_active:true,
    default_category:'MICE',weight:8,fetch_config:{render:false,urls:[...urls.slice(1),urls[0]],link_pattern:'/article/'}};
  const db:any={rpc:async(name:string,args:any)=>{
    assert.equal(name,'save_curation_work');snapshots.push(structuredClone(args.p_snapshot));return {error:null};
  },from:(table:string)=>{
    const q:any={select(){return this;},eq(){return this;},gte(){return this;},order(){return this;},range(){return this;},limit(){return this;},update(){return this;},
      single:async()=>({data:{auto_schedule:{days:[2,4],hour:8}},error:null}),
      then(resolve:any){resolve({data:table==='rss_sources'?[source]:[],error:null});}};
    return q;
  }};
  globalThis.fetch=async(input)=>{
    const url=String(input);assert.ok(urls.includes(url),'only public-list mock requests allowed');
    requests.push(url);active++;maxActive=Math.max(maxActive,active);
    await new Promise(resolve=>setTimeout(resolve,2));active--;
    if(url===urls[1]){if(first){now+=65000;first=false;}return new Response('slow source',{status:503});}
    const n=url.split('/').at(-1);
    const common=(n==='1'||n==='3')?'<a href="/article/common">공통 국제회의 개최 소식</a>':'';
    return new Response(`${common}<a href="/article/${n}">국제회의 전시회 ${n} 개최 소식</a>`);
  };
  const batch:any={id:'batch',lease:'lease',window_start:'2026-12-07T23:00:00Z',window_end:'2026-12-09T23:00:00Z',snapshot:null};
  const deps={supabase:db,env:(k:string)=>k==='GOOGLE_AI_API_KEY'?'fake':undefined,log:()=>{}};
  const options={dry:true,stopAfter:1,writeLog:false,budgetMs:105000,batch};
  const firstResult:any=await runCuration(deps,options);
  assert.equal(firstResult.phase,'collecting');assert.equal(firstResult.fetched,2);
  assert.equal(snapshots.at(-1).collection.length,2,'first good section survives a failed peer and budget deferral');
  batch.snapshot=snapshots.at(-1);
  const second:any=await runCuration(deps,options);
  assert.equal(second.phase,'collecting','failed URL still has a bounded final retry');
  batch.snapshot=snapshots.at(-1);
  const final:any=await runCuration(deps,options);
  assert.equal(final.stopped_after,1);assert.equal(final.fetched,6,'cross-section duplicate counted once');
  assert.equal(requests.filter(u=>u===urls[0]).length,1,'saved successful section never requested again');
  assert.equal(requests.filter(u=>u===urls[1]).length,3,'only failed section retried, at most three times');
  assert.ok(urls.filter(u=>u!==urls[1]).every(u=>requests.filter(v=>v===u).length===1));
  assert.equal(maxActive,2,'six sections do not cause six simultaneous requests to one host');
  assert.equal(snapshots.at(-1).collection.find((x:any)=>x.t.listUrl===urls[1]).attempts,3);
});

test('URL identity: tracking removed, article parameters and encoded separators retained', () => {
  const variants = ['https://www.example.com/news?id=123&utm_source=google', 'http://example.com/news?id=123#naver'];
  assert.equal(normalizeUrl(variants[0]), normalizeUrl(variants[1]));
  assert.notEqual(normalizeUrl('https://example.com/?id=123'), normalizeUrl('https://example.com/?id=124'));
  assert.notEqual(normalizeUrl('https://example.com/?id=a%26b%3D2'), normalizeUrl('https://example.com/?id=a&b=2'));
  assert.match(normalizeUrl('https://example.com/?share_id=42'), /share_id=42/);
  for (const v of variants) assert.equal(normalizeUrl(v), appNormalize(v));
});
test('window expiry and bounded retries', () => {
  const tue = Date.parse('2026-10-19T23:00:00Z');
  assert.equal(nextWindow([2,4], 8, tue), Date.parse('2026-10-21T23:00:00Z'));
  const row: any = { attempts: 0, state: 'pending' };
  retryWork(row, 'HTTP 429'); assert.equal(row.state, 'retry');
  retryWork(row, 'HTTP 429'); retryWork(row, 'HTTP 429'); assert.equal(row.state, 'failed');
  assert.equal(queueCounts([row]).pending, 0);
});
test('pool drains in-flight writes before releasing a failed batch', async () => {
  let completed = false;
  await assert.rejects(mapPool([0,1,2],2, async i => {
    if (i===0) { await new Promise(r=>setTimeout(r,5)); throw new Error('checkpoint failed'); }
    await new Promise(r=>setTimeout(r,15)); completed=true;
  }), /checkpoint failed/);
  assert.equal(completed,true);
});

test('Edge handler acknowledges durable acceptance and records a rejected continuation', async t => {
  const originalFetch=globalThis.fetch;
  const globals=globalThis as any;
  const pending: Promise<unknown>[]=[];
  const updates:any[]=[];
  let handler:any;
  const db={from:()=>{
    const query:any={select(){return this;},eq(){return this;},gte(){return this;},order(){return this;},limit(){return this;},
      update(value:any){updates.push(value);return this;},then(resolve:any){resolve({data:[{id:'log',details:{chain:0}}],count:0,error:null});}};
    return query;
  }};
  globals.__curationTest={createClient:()=>db,claimBatch:async()=>({id:'batch',lease:'lease'}),
    runCuration:async()=>({ok:true,deferred:2,progress:0,batch_id:'batch',window_end:123,status:'partial'}),
    sendAlert:async()=>{},sendCompletionSummary:async()=>{},previewSource:async()=>{},classifyPending:async()=>{}};
  globals.Deno={env:{get:(k:string)=>({SUPABASE_URL:'https://fixture.test',SUPABASE_SERVICE_ROLE_KEY:'test-key',CRON_SECRET:'test-secret'} as any)[k]},serve:(fn:any)=>{handler=fn;}};
  globals.EdgeRuntime={waitUntil:(p:Promise<unknown>)=>pending.push(p)};
  globalThis.fetch=async()=>Response.json({error:'Unauthorized'},{status:401});
  t.after(()=>{globalThis.fetch=originalFetch;delete globals.Deno;delete globals.EdgeRuntime;delete globals.__curationTest;});
  const source=(await readFile(new URL('../supabase/functions/curate-v2/index.ts',import.meta.url),'utf8')).replace(/^import .*;\r?$/gm,'');
  const js=ts.transpileModule(`const {createClient,claimBatch,runCuration,sendAlert,sendCompletionSummary,previewSource,classifyPending}=globalThis.__curationTest;\n${source}`,{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.ESNext}}).outputText;
  await import('data:text/javascript;base64,'+Buffer.from(js).toString('base64'));
  const response=await handler(new Request('https://fixture.test/curate-v2',{method:'POST',headers:{Authorization:'Bearer test-key'},body:JSON.stringify({live:true})}));
  assert.equal(response.status,202);assert.equal((await response.json()).batch_id,'batch');
  await Promise.all(pending);
  assert.equal(updates.at(-1).details.continuation.status,'failed');
  assert.match(updates.at(-1).details.continuation.error,/401/);
});

test('watcher identifies the KST edition, deduplicates alerts and retries failed delivery', async t => {
  const globals=globalThis as any;const originalNow=Date.now;
  Date.now=()=>Date.parse('2026-11-02T00:00:00Z'); // Monday, checking last Thursday
  const edition='2026-10-28T23:00:00.000Z';
  let logs:any[]=[],batches:any[]=[],queryError=false,delivery=true;
  const sent:any[]=[],claims=new Map<string,string>();
  const db:any={rpc:async(_n:string,args:any)=>{
    if(claims.has(args.p_key))return {data:null,error:null};
    const token=crypto.randomUUID();claims.set(args.p_key,token);return {data:token,error:null};
  },from:(table:string)=>{
    let key='',op='select';const filters:any[]=[];
    const q:any={select(){return this;},gte(){return this;},order(){return this;},limit(){return this;},
      eq(k:string,v:any){filters.push([k,v]);if(k==='notification_key')key=v;return this;},
      update(){op='update';return this;},delete(){op='delete';return this;},
      then(resolve:any){
        if(table==='curation_notifications'&&op==='delete')claims.delete(key);
        resolve({data:table==='curation_logs'?logs:table==='curation_batches'?batches:[],error:queryError?{message:'query failed'}:null});
      }};return q;
  }};
  globals.__watchTest={createAdminClient:()=>db,verifyCronAuth:()=>null,
    calcLastScheduledRun:()=>new Date(edition),NextResponse:{json:Response.json},
    sendDiscordAlert:async(a:any)=>{sent.push(a);return delivery;}};
  t.after(()=>{Date.now=originalNow;delete globals.__watchTest;});
  const source=(await readFile(new URL('../src/app/api/cron/auto-curation/route.ts',import.meta.url),'utf8')).replace(/^import .*;\r?$/gm,'');
  const js=ts.transpileModule('const {createAdminClient,verifyCronAuth,calcLastScheduledRun,NextResponse,sendDiscordAlert}=globalThis.__watchTest;\n'+source+'\nexport {checkMissedRun};',{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.ESNext}}).outputText;
  const {checkMissedRun}=await import('data:text/javascript;base64,'+Buffer.from(js).toString('base64'));
  const watch=()=>checkMissedRun(db,{days:[2,4],hour:8});
  await watch();await watch();assert.equal(sent.length,1);
  assert.match(sent[0].description,/10월 29일/);assert.match(sent[0].description,/한국시간/);assert.match(sent[0].description,/조치:/);
  batches=[{id:'b',status:'partial',attempts:2,retry_blocked_reason:'UPDATE requires a WHERE clause'}];
  delivery=false;await watch();assert.equal(sent.length,2);
  delivery=true;await watch();await watch();assert.equal(sent.length,3,'failed send retried, successful send deduplicated');
  assert.match(sent[2].description,/UPDATE requires a WHERE clause/);
  batches=[{id:'b',status:'done'}];await watch();assert.equal(sent.length,3);
  batches=[];logs=[{details:{batch_id:'old',status:'done'}}];claims.clear();
  await watch();assert.equal(sent.length,4,'old batch completion cannot mask missing edition');
  queryError=true;claims.clear();await watch();assert.equal(sent.length,4,'query failure is not a missing-run alert');
});

const runtime = process.env.CURATION_TEST_PGLITE;
test('PostgreSQL queue + real pipeline integration (no external APIs)', { skip: !runtime }, async t => {
  const { PGlite } = await import(pathToFileURL(runtime!).href);
  const pg = new PGlite();
  t.after(()=>pg.close());
  await pg.exec(`
    create role anon; create role authenticated; create role service_role;
    create schema vault; create schema net;
    create table vault.decrypted_secrets(name text,decrypted_secret text);
    create table net.requests(id bigserial primary key,url text,body jsonb);
    create table net._http_response(id bigint,status_code int,error_msg text);
    create function net.http_post(url text,headers jsonb,body jsonb,timeout_milliseconds int) returns bigint language sql as
      $$insert into net.requests(url,body) values(url,body) returning id$$;
    create table curation_settings(id int primary key,auto_schedule jsonb,quality_thresholds jsonb);
    insert into curation_settings values(1,'{"days":[2,4],"hour":8,"enabled":true}','{"auto_publish":6,"staging":4}');
    create table news(id uuid primary key default gen_random_uuid(),title text not null,summary_short text,content_long text,implications text,
      level text,image_url text,original_url text not null unique,category text not null,quality_score int,quality_criteria jsonb,business_domains text[],
      is_published boolean,priority_score int,display_order int,published_at timestamptz,created_at timestamptz default now(),original_title text,found_via text[],
      coverage_count int,related_event_id uuid,category_reason text,category_edited boolean,fit_reason text);
    create table news_original_text(news_id uuid primary key,original_text text);
    create table convention_events(id uuid primary key,is_ezpmp_pick boolean);
    create table curation_seen(url_key text primary key,original_url text,reason text,seen_at timestamptz,source_name text,title text);
    create table curation_logs(id uuid primary key default gen_random_uuid(), run_at timestamptz default now(),run_mode text,details jsonb,
      duration_ms int,fetched int,published int,staged int,skipped int,failed int,score_dist jsonb,source_stats jsonb,errors jsonb);
    create table rss_sources(id uuid primary key default gen_random_uuid(),url text,source_name text,source_type text,weight int,default_category text,
      is_active boolean,max_items int,last_run_at timestamptz,last_status text,last_fetched int,zero_streak int,last_error text,last_alerted_at timestamptz);
  `);
  const migration = await readFile(new URL('../supabase/revamp/12_curation_queue.sql', import.meta.url),'utf8');
  await pg.exec(migration);
  await pg.exec(migration); // idempotent migration
  const fix = await readFile(new URL('../supabase/revamp/13_curation_reliability.sql', import.meta.url),'utf8');
  await pg.exec(fix); await pg.exec(fix);
  const q = async (sql: string, params: any[] = []) => (await pg.query(sql,params)).rows;
  const claim = async () => (await q(`select claim_curation_batch(now()-interval '3 days',now()-interval '1 day',now()+interval '1 day') as b`))[0].b;
  const b = await claim();
  assert.ok(b.lease);
  assert.equal((await claim()).skipped,true,'overlapping workers rejected');
  const row = { url_key:'example.com/news?id=1',position:0,state:'pending',attempts:0,payload:{text:'source'},article:{title:'Test',original_url:'https://example.com/news?id=1',category:'MICE',level:'Intermediate'} };
  const save = async (r: any, lease=b.lease) => q('select save_curation_work($1,$2,$3::jsonb)',[b.id,lease,JSON.stringify([r])]);
  await assert.rejects(save(row,crypto.randomUUID()),/잠금/);
  await save(row);
  await save(row);
  assert.equal((await q('select count(*)::int as n from curation_work'))[0].n,1);
  const oldBoundary=(await q('select active_curation_window from curation_settings'))[0].active_curation_window;
  const finish=async()=> (await q('select finish_curation_batch($1,$2) as result',[b.id,b.lease]))[0].result;
  assert.equal((await finish()).status,'partial');
  assert.equal((await q('select count(*)::int as n from news'))[0].n,0,'no partial publication');
  await save({...row,state:'publish'});
  const badRow={...row,url_key:'example.com/broken',position:1,state:'publish',article:{original_url:'https://example.com/broken',category:'MICE'}};
  await save(badRow);
  await assert.rejects(finish(),/null value/);
  assert.equal((await q('select count(*)::int as n from news'))[0].n,0,'failed finalization rolls back all article inserts');
  assert.equal(String((await q('select active_curation_window from curation_settings'))[0].active_curation_window),String(oldBoundary));
  await save({...badRow,state:'excluded'});
  assert.equal((await finish()).published,1);
  assert.equal((await finish()).published,0,'finalization idempotent');
  const boundary=(await q('select active_curation_window from curation_settings'))[0].active_curation_window;
  assert.notEqual(String(boundary),String(oldBoundary));
  assert.equal(new Date(boundary).getTime(),new Date(b.window_end).getTime());
  assert.ok(new Date((await q('select published_at from news'))[0].published_at).getTime()>=new Date(boundary).getTime());
  // A manual boundary from this edition must not be advanced by finalization.
  await q("update curation_settings set active_curation_window=now() where id=1");
  const manualBoundary=(await q('select active_curation_window from curation_settings'))[0].active_curation_window;
  await save({...row,url_key:'example.com/manual-preservation',article:{...row.article,original_url:'https://example.com/manual-preservation'},state:'publish'});
  assert.equal((await finish()).published,1);
  assert.equal(String((await q('select active_curation_window from curation_settings'))[0].active_curation_window),String(manualBoundary));
  assert.equal((await q("select has_function_privilege('anon','finish_curation_batch(uuid,uuid)','execute') as allowed"))[0].allowed,false);

  // Minimal PostgREST adapter over a real local PostgreSQL instance. The pipeline and RPCs are unchanged.
  const db: any = {
    rpc: async (name: string, args: any) => {
      const params=Object.values(args).map(v=>typeof v==='object'&&v!==null?JSON.stringify(v):v);
      try { return {data:(await q(`select ${name}(${Object.keys(args).map((k,i)=>`${k} => $${i+1}`).join(',')}) as result`,params))[0].result,error:null}; }
      catch(e) {return {data:null,error:{message:(e as Error).message,code:(e as any).code}};}
    },
    from: (table: string) => {
      let op='select',value:any, single=false,limit:number|undefined,offset=0,order='';
      const filters:{col:string;op:string;v:any}[]=[];
      const builder:any={
        select(){return this;}, insert(v:any){op='insert';value=v;return this;},update(v:any){op='update';value=v;return this;},
        upsert(v:any){op='upsert';value=v;return this;},delete(){op='delete';return this;},single(){single=true;return this;},
        eq(c:string,v:any){filters.push({col:c,op:'=',v});return this;},gte(c:string,v:any){filters.push({col:c,op:'>=',v});return this;},
        lt(c:string,v:any){filters.push({col:c,op:'<',v});return this;},in(c:string,v:any){filters.push({col:c,op:'= any',v});return this;},
        limit(n:number){limit=n;return this;},range(a:number,b:number){offset=a;limit=b-a+1;return this;},
        order(c:string,o:any){order=` order by ${c} ${o?.ascending===false?'desc':'asc'}`;return this;},
        async then(resolve:any,reject:any){
          try {
            const params:any[]=[];
            const bind=(v:any)=>{params.push(typeof v==='object'&&v!==null&&!Array.isArray(v)?JSON.stringify(v):v);return `$${params.length}`;};
            let sql='';
            if(op==='select')sql=`select * from ${table}`;
            if(op==='delete')sql=`delete from ${table}`;
            if(op==='update')sql=`update ${table} set ${Object.entries(value).map(([k,v])=>`${k}=${bind(v)}`).join(',')}`;
            if(op==='insert'||op==='upsert'){
              const list=Array.isArray(value)?value:[value];const keys=Object.keys(list[0]);
              sql=`insert into ${table}(${keys.join(',')}) values ${list.map(r=>'('+keys.map(k=>bind(Array.isArray(r[k])?JSON.stringify(r[k]):r[k])).join(',')+')').join(',')}`;
              if(op==='upsert')sql+=' on conflict do nothing';
            } else if(filters.length) sql+=' where '+filters.map(f=>`${f.col} ${f.op} ${f.op==='= any'?'('+bind(f.v)+')':bind(f.v)}`).join(' and ');
            if(op==='select'){sql+=order;if(limit!=null)sql+=` limit ${limit} offset ${offset}`;} else sql+=' returning *';
            const rows=await q(sql,params);resolve({data:single?rows[0]:rows,error:null,count:rows.length});
          }catch(e){resolve({data:null,error:{message:(e as Error).message}});}
        },
      };return builder;
    },
  };
  await pg.exec("truncate curation_work,curation_batches,curation_logs,news_original_text,news; insert into rss_sources(url,source_name,source_type,weight,default_category,is_active,max_items) values('https://fixture.test/rss','Fixture','rss',8,'MICE',true,10)");
  const end=calcScheduledRun([2,4],8,Date.now());
  let rssCalls=0,bodyCalls=0,aiCalls=0;
  const originalFetch=globalThis.fetch;
  t.after(()=>{globalThis.fetch=originalFetch;});
  globalThis.fetch=async(input,init)=>{
    const url=String(input);
    if(url==='https://fixture.test/rss'){
      rssCalls++;
      if(rssCalls===1) return new Response('temporary source outage',{status:503});
      return new Response(`<rss><channel><item><title>테스트 국제회의 개최</title><link>https://fixture.test/article?id=1</link><pubDate>${new Date(end-3600000).toUTCString()}</pubDate><description>국제회의 개최 소식</description></item></channel></rss>`);
    }
    if(url.startsWith('https://fixture.test/article')){bodyCalls++;return new Response('<article>'+('국제회의 전시회 개최에 대한 자세한 내용입니다. '.repeat(30))+'</article>');}
    if(url.includes('generativelanguage.googleapis.com')){
      aiCalls++;
      const input=JSON.parse(String(init?.body));
      const result=input.generationConfig?{fit:8,fit_reason:'업계 관련'}:{title:'테스트 국제회의',summary_short:'요약',content_long:'본문',implications:'시사점',level:'Intermediate',quality_score:8,quality_criteria:{fit:8}};
      return Response.json({candidates:[{content:{parts:[{text:JSON.stringify(result)}]}}]});
    }
    throw new Error('Unexpected external request: '+url);
  };
  const deps={supabase:db,env:(k:string)=>k==='GOOGLE_AI_API_KEY'?'fake':undefined,log:()=>{}};
  const first:any=await runCuration(deps,{dry:false,budgetMs:44000});
  assert.equal(first.status,'partial');assert.equal(rssCalls,1);assert.equal(aiCalls,0);
  const collectionRetry:any=await runCuration(deps,{dry:false,budgetMs:44000});
  assert.equal(collectionRetry.status,'partial');assert.equal(rssCalls,2,'failed source retried');
  const second:any=await runCuration(deps,{dry:false,budgetMs:105000});
  assert.equal(second.status,'done');assert.equal(second.published,1);assert.equal(rssCalls,2,'successful source response reused');
  assert.equal(bodyCalls,1);assert.equal(aiCalls,2);
  assert.equal((await runCuration(deps,{dry:false}) as any).skipped,true);
  assert.equal((await q('select count(*)::int as n from news'))[0].n,1);

  // A cached fit/text must survive an AI failure; retry only the unfinished generation.
  const originalRow=(await q('select * from curation_work'))[0];
  const args={p_start:new Date(end).toISOString(),p_end:new Date(end+1).toISOString(),p_expires:new Date(end+7*86400000).toISOString()};
  const retryBatch=(await db.rpc('claim_curation_batch',args)).data;
  const snapshot=(await q('select snapshot from curation_batches where id=$1',[originalRow.batch_id]))[0].snapshot;
  const retryRow={...originalRow,url_key:'fixture.test/article?id=2',state:'pending',attempts:0,article:null,
    payload:{...originalRow.payload,urlKey:'fixture.test/article?id=2',link:'https://fixture.test/article?id=2'}};
  assert.equal((await db.rpc('save_curation_work',{p_batch:retryBatch.id,p_lease:retryBatch.lease,p_rows:[retryRow],p_snapshot:snapshot})).error,null);
  retryBatch.snapshot=snapshot;
  const successfulFetch=globalThis.fetch;
  let retryCalls=0;
  globalThis.fetch=async()=>{retryCalls++;return Response.json({error:'fixture failure'},{status:400});};
  const failed:any=await runCuration(deps,{dry:false,batch:retryBatch,budgetMs:105000});
  assert.equal(failed.status,'partial');assert.equal(failed.queue.retry,1);assert.equal(retryCalls,1);
  globalThis.fetch=successfulFetch;
  const resumed=(await db.rpc('claim_curation_batch',args)).data;
  const aiBefore=aiCalls,bodyBefore=bodyCalls;
  const recovered:any=await runCuration(deps,{dry:false,batch:resumed,budgetMs:105000});
  assert.equal(recovered.published,1);assert.equal(bodyCalls,bodyBefore);assert.equal(aiCalls,aiBefore+1,'saved fit reused');

  // Expiration and an empty completed edition must preserve the current feed.
  await pg.exec("update curation_batches set lease=null,lease_until=null");
  const empty=await db.rpc('claim_curation_batch',{p_start:new Date(end+1).toISOString(),p_end:new Date(end+2).toISOString(),p_expires:new Date(end+86400000*7).toISOString()});
  const before=(await q('select active_curation_window from curation_settings'))[0].active_curation_window;
  const zero=await db.rpc('finish_curation_batch',{p_batch:empty.data.id,p_lease:empty.data.lease});
  assert.equal(zero.data.published,0);
  assert.equal(String((await q('select active_curation_window from curation_settings'))[0].active_curation_window),String(before));
  await q("update curation_batches set expires_at=now()-interval '1 second' where id=$1",[empty.data.id]);
  await assert.rejects(q('select save_curation_work($1,$2,$3::jsonb)',[empty.data.id,empty.data.lease,JSON.stringify([row])]),/만료/);

  // A hard-stopped worker is resumed by the DB dispatcher, independently of self-invocation.
  await q("update curation_batches set status='running',expires_at=now()+interval '1 day',lease_until=now()-interval '1 second' where id=$1",[empty.data.id]);
  await q("insert into curation_logs(run_mode,details) values('live',$1::jsonb)",[JSON.stringify({batch_id:empty.data.id,status:'running'})]);
  await pg.exec('select resume_curation_batches()');
  assert.equal((await q('select count(*)::int as n from net.requests'))[0].n,0);
  assert.match((await q('select dispatch_error from curation_batches where id=$1',[empty.data.id]))[0].dispatch_error,/Vault/);
  await pg.exec("insert into vault.decrypted_secrets values('curation_function_url','https://fixture.test/function'),('curation_cron_secret','fixture-secret'); update curation_batches set last_dispatch_at=null");
  await pg.exec('select resume_curation_batches(); select resume_curation_batches();');
  assert.equal((await q('select count(*)::int as n from net.requests'))[0].n,1,'dispatcher throttles requests');
  await pg.exec("insert into net._http_response select id,401,null from net.requests; update curation_batches set last_dispatch_at=now()-interval '11 minutes'; select resume_curation_batches()");
  assert.match((await q("select details->'continuation'->>'error' as error from curation_logs where details->>'batch_id'=$1 order by run_at desc limit 1",[empty.data.id]))[0].error,/401/);
  await pg.exec("update curation_batches set attempts=8,attempt_day=(now() at time zone 'Asia/Seoul')::date,last_dispatch_at=null; select resume_curation_batches()");
  assert.equal((await q('select count(*)::int as n from net.requests'))[0].n,2,'per-edition cap blocks further automatic retries');
  // Yesterday's attempts remain capped, but cannot consume the next edition's budget.
  await pg.exec("update curation_batches set attempt_day=current_date-1,lease=null,lease_until=null");
  assert.equal((await db.rpc('claim_curation_batch',{p_start:empty.data.window_start,p_end:empty.data.window_end,p_expires:empty.data.expires_at})).data.skipped,true);
  const fresh=(await db.rpc('claim_curation_batch',{...args,p_end:new Date(end+3).toISOString()})).data;
  assert.ok(fresh.lease);assert.equal(fresh.attempts,1);
  await q("update curation_batches set retry_blocked_reason='fixture schema error',lease=null,lease_until=null where id=$1",[fresh.id]);
  const requests=(await q('select count(*)::int as n from net.requests'))[0].n;
  await pg.exec('select resume_curation_batches()');
  assert.equal((await q('select count(*)::int as n from net.requests'))[0].n,requests);
  assert.equal((await db.rpc('claim_curation_batch',{...args,p_end:fresh.window_end})).data.skipped,true);

  // Resume a prepared article after manual publication of a tracking-URL variant.
  await q("update curation_batches set retry_blocked_reason=null where id=$1",[fresh.id]);
  const prepared=(await db.rpc('claim_curation_batch',{...args,p_end:fresh.window_end})).data;
  const preparedRow={...originalRow,state:'publish',article:{...originalRow.article,original_url:'https://www.fixture.test/article?id=manual&utm_source=google'},
    url_key:'fixture.test/article?id=manual',payload:{...originalRow.payload,link:'https://www.fixture.test/article?id=manual&utm_source=google'}};
  await db.rpc('save_curation_work',{p_batch:prepared.id,p_lease:prepared.lease,p_rows:[preparedRow],p_snapshot:snapshot});
  prepared.snapshot=snapshot;
  await q("insert into news(title,original_url,category,is_published,published_at) values('manual','http://fixture.test/article?id=manual#naver','MICE',true,now())");
  const beforeAI=aiCalls;
  const deduped:any=await runCuration(deps,{dry:false,batch:prepared,budgetMs:105000});
  assert.equal(deduped.published,0);assert.equal(aiCalls,beforeAI);
  assert.equal((await q('select state from curation_work where batch_id=$1',[prepared.id]))[0].state,'excluded');

  // A deterministic finalization failure is recorded and cannot be retried automatically.
  const invalid=(await db.rpc('claim_curation_batch',{...args,p_end:new Date(end+4).toISOString()})).data;
  const invalidRow={...preparedRow,url_key:'fixture.test/invalid',article:{original_url:'https://fixture.test/invalid',category:'MICE'}};
  await db.rpc('save_curation_work',{p_batch:invalid.id,p_lease:invalid.lease,p_rows:[invalidRow],p_snapshot:snapshot});
  invalid.snapshot=snapshot;
  await assert.rejects(runCuration(deps,{dry:false,batch:invalid,budgetMs:105000}),/발행 확정 실패/);
  const blocked=(await q('select retry_blocked_reason,lease from curation_batches where id=$1',[invalid.id]))[0];
  assert.match(blocked.retry_blocked_reason,/null value/);assert.equal(blocked.lease,null);
  assert.equal((await db.rpc('claim_curation_batch',{...args,p_end:invalid.window_end})).data.skipped,true);

  // Persistent notification claims: concurrency, failed delivery, stale ownership, state changes.
  const notify=async(key:string)=>(await q('select claim_curation_notification($1) as token',[key]))[0].token;
  const token=await notify('edition:missing');assert.ok(token);
  assert.equal(await notify('edition:missing'),null);
  await q("update curation_notifications set claimed_at=now()-interval '11 minutes' where notification_key='edition:missing'");
  const replacement=await notify('edition:missing');assert.ok(replacement);assert.notEqual(replacement,token);
  await q("delete from curation_notifications where notification_key='edition:missing' and claim_token=$1",[token]);
  assert.equal(await notify('edition:missing'),null,'old sender cannot release new claim');
  await q("update curation_notifications set sent_at=now() where notification_key='edition:missing' and claim_token=$1",[replacement]);
  assert.equal(await notify('edition:missing'),null,'sent alert remains deduplicated');
  assert.ok(await notify('edition:blocked'),'changed state can notify');
  await q("delete from curation_notifications where notification_key='edition:blocked'");
  assert.ok(await notify('edition:blocked'),'failed delivery can retry');

  const archiveMigration=await readFile(new URL('../supabase/revamp/14_manual_archive.sql',import.meta.url),'utf8');
  await pg.exec(archiveMigration);await pg.exec(archiveMigration);
  await q("update curation_batches set lease_until=null where id is not null");
  await q("update curation_settings set active_curation_window=$1 where id=1",[new Date(end-2*86400000).toISOString()]);
  await q("insert into news(title,original_url,category,is_published,published_at) values('previous','https://fixture.test/previous','MICE',true,$1),('current','https://fixture.test/current','MICE',true,$2)",[new Date(end-3600000).toISOString(),new Date(end).toISOString()]);
  const archive=async(action='preview',preview?:any)=>(await q('select manual_archive_curation($1,$2,$3,$4) as result',[action,preview?.cutoff??null,preview?.boundary??null,preview?.count??null]))[0].result;
  const preview=await archive();assert.equal(preview.count,1);assert.equal(preview.available,true);
  assert.equal(new Date(preview.cutoff).getTime(),end);
  await assert.rejects(archive('archive',{...preview,count:2}),/다시 확인/);
  await q("update curation_batches set lease_until=now()+interval '10 minutes' where id=$1",[invalid.id]);
  await assert.rejects(archive('archive',preview),/실행 중/);
  await q("update curation_batches set lease_until=null where id=$1",[invalid.id]);
  const oldCount=(await q('select count(*)::int as n from news'))[0].n;
  assert.equal((await archive('archive',preview)).archived,true);
  assert.equal((await q('select count(*)::int as n from news'))[0].n,oldCount,'no article deleted');
  assert.equal((await q("select count(*)::int as n from news where original_url='https://fixture.test/current' and published_at>=(select active_curation_window from curation_settings)"))[0].n,1,'exact boundary article remains live');
  assert.equal((await archive()).available,false);
  await assert.rejects(archive('archive',preview),/다시 확인/);
  assert.equal((await q("select temporary_archive_control->'last_action'->>'count' as n from curation_settings"))[0].n,'1');
  assert.equal((await archive('disable')).disabled,true);
  await q("update curation_settings set auto_schedule='{\"days\":[2,4],\"hour\":8}' where id=1");
  await assert.rejects(archive(),/종료/);
  assert.equal((await q("select has_function_privilege('anon','manual_archive_curation(text,timestamptz,timestamptz,integer)','execute') as allowed"))[0].allowed,false);

});

test('category slots reserve four, redistribute shortage, cap and remain deterministic', async () => {
  const { selectCategorySlots } = await import('../supabase/functions/curate-v2/lib/queue.ts');
  const rows = (category: string, n: number, fit: number) => Array.from({length:n}, (_,i)=>({category,key:category+i,fit,score:8}));
  const candidates = [...rows('TOURISM',30,10),...rows('MICE',8,9),...rows('AI',8,7)];
  const chosen=selectCategorySlots(candidates,20);
  assert.equal(chosen.size,20);
  for (const cat of ['MICE','TOURISM','AI']) assert.ok(candidates.filter(r=>r.category===cat&&chosen.has(r.key)).length>=4);
  assert.deepEqual([...selectCategorySlots([...candidates].reverse(),20)].sort(),[...chosen].sort());
  const scarce=[...rows('AI',2,7),...rows('TOURISM',30,9)];const freed=selectCategorySlots(scarce,20);
  assert.equal(freed.size,20);assert.equal(scarce.filter(r=>r.category==='AI'&&freed.has(r.key)).length,2);
  assert.equal(selectCategorySlots(rows('AI',2,7),20).size,2);
  assert.equal(selectCategorySlots(candidates,5).size,5);
});
