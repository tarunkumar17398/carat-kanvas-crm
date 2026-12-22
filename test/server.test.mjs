import test from "node:test";
import assert from "node:assert/strict";
import {once} from "node:events";
import {createApp} from "../server.mjs";
const origin="http://crm.test";
test("standalone CRM server protects data, handles admin lead updates and private sample upload",async()=>{
 const row={id:"CK-001",shop_name:"Test jewellery",town:"Test",phone:"+919876543210",call_outcome:"pending",call_eligible:false,eligibility_note:"",do_not_contact:false,sample_consent:false,consent_note:"",trial_started_at:null,first_card_delivered_at:null,paid_at:null,sample_message_id:"wamid.test",sample_2_message_id:"wamid.second"};
 let image=null;
 const mock=async(url,opts)=>{
  const p=url.pathname,token=opts.headers.Authorization;
  assert.equal(opts.headers.apikey,"public-test-key");
  if(p==="/auth/v1/token"){
    const b=JSON.parse(opts.body);return Response.json({access_token:b.email==="admin@test.in"?"admin-token":"user-token",refresh_token:"refresh",expires_in:3600});
  }
  if(p==="/rest/v1/rpc/ck_sales_is_admin")return Response.json(token==="Bearer admin-token");
  assert.equal(token,"Bearer admin-token");
  if(p==="/rest/v1/sales_leads"){
    if(opts.method==="PATCH"){Object.assign(row,JSON.parse(opts.payload||opts.body));return Response.json([row]);}
    return Response.json([row]);
  }
  if(p==="/rest/v1/sales_whatsapp_events"){
    assert.equal(url.searchParams.get("lead_id"),"eq.CK-001");
    assert.equal(url.searchParams.get("limit"),"100");
    const status={event_key:"status:wamid.test:failed:1",message_id:"wamid.test",event_type:"status",status:"failed",error_code:"131049",event_at:"2026-12-22T12:00:00Z"};
    if(url.searchParams.has("message_id")){
      assert.ok(["eq.wamid.test","eq.wamid.second"].includes(url.searchParams.get("message_id")));
      assert.equal(url.searchParams.get("event_type"),"eq.status");
      return Response.json([url.searchParams.get("message_id")==="eq.wamid.second"?{...status,message_id:"wamid.second",status:"delivered"}:status]);
    }
    return Response.json([status,{event_key:"incoming:wamid.in",message_id:"wamid.in",event_type:"incoming",message_text:"Please send samples",event_at:"2026-12-22T12:01:00Z"}]);
  }
  if(p==="/storage/v1/object/sales-samples/CK-001/sample_1.jpg"){image=opts.body;return Response.json({Key:"sales-samples/CK-001/sample_1.jpg"});}
  if(p==="/storage/v1/object/authenticated/sales-samples/CK-001/sample_1.jpg"){return new Response(image,{headers:{"Content-Type":"image/jpeg"}});}
  throw Error("Unexpected mock request "+p);
 };
 const server=createApp({url:"http://supabase.test",key:"public-test-key",origin,secure:false,fetcher:mock}).listen(0,"127.0.0.1");
 await once(server,"listening");
 const root="http://127.0.0.1:"+server.address().port;
 const request=(p,opts={})=>fetch(root+p,opts);
 const post=(p,data,cookie,from=origin)=>request(p,{method:"POST",headers:{"Content-Type":"application/json",Origin:from,...(cookie?{Cookie:cookie}:{})},body:JSON.stringify(data)});
 try{
  assert.equal((await request("/health")).status,200);
  assert.equal((await request("/")).status,200);
  assert.equal((await request("/app.js")).status,200);
  assert.equal((await request("/api/leads")).status,401);
  assert.equal((await request("/api/whatsapp/CK-001")).status,401);
  assert.equal((await post("/api/login",{email:"user@test.in",password:"secret"})).status,403);
  assert.equal((await post("/api/login",{email:"admin@test.in",password:"secret"},null,"http://evil.test")).status,403);
  const login=await post("/api/login",{email:"admin@test.in",password:"secret"});
  assert.equal(login.status,200);assert.match(login.headers.get("set-cookie"),/HttpOnly; SameSite=Strict/);
  const cookie=login.headers.get("set-cookie").split(";")[0];
  const get=p=>request(p,{headers:{Cookie:cookie}});
  const patch=data=>request("/api/leads/CK-001",{method:"PATCH",headers:{Cookie:cookie,Origin:origin,"Content-Type":"application/json"},body:JSON.stringify(data)});
  assert.equal((await get("/api/leads")).status,200);
  const inbox=await get("/api/whatsapp/CK-001");assert.equal(inbox.status,200);
  const inboxData=await inbox.json();assert.equal(inboxData.lead_id,"CK-001");
  assert.equal(inboxData.events.length,2);assert.equal(inboxData.sample_statuses[0].status,"failed");assert.equal(inboxData.sample_statuses[1].message_id,"wamid.second");assert.equal(inboxData.sample_statuses[1].status,"delivered");
  assert.equal((await request("/api/whatsapp/CK-001",{method:"POST",headers:{Cookie:cookie,Origin:origin}})).status,404);
  assert.equal((await patch({call_eligible:true})).status,400);
  assert.equal((await patch({sample_sent_at:new Date().toISOString()})).status,400);
  assert.equal((await patch({first_card_delivered_at:new Date().toISOString()})).status,400);
  assert.equal((await patch({call_eligible:true,eligibility_note:"Test route reviewed"})).status,200);
  assert.equal((await patch({do_not_contact:true})).status,200);assert.equal(row.call_eligible,false);
  assert.equal((await patch({sample_1_path:"unexpected"})).status,400);
  assert.equal((await get("/api/samples/CK-001/1")).status,404);
  const bytes=Buffer.from([255,216,255,0,255,217]);
  const put=await request("/api/samples/CK-001/1",{method:"PUT",headers:{Cookie:cookie,Origin:origin},body:bytes});
  assert.equal(put.status,200);assert.equal(row.sample_1_path,"CK-001/sample_1.jpg");
  assert.deepEqual(Buffer.from(await (await get("/api/samples/CK-001/1")).arrayBuffer()),bytes);
  assert.equal((await request("/api/samples/CK-001/1")).status,401);
  assert.equal((await post("/api/logout",{},cookie)).status,200);
  assert.equal((await get("/api/leads")).status,401);
  assert.equal((await get("/api/whatsapp/CK-001")).status,401);
 }finally{server.close();await once(server,"close");}
});
test("refuses privileged keys",()=>{assert.throws(()=>createApp({url:"https://test.supabase.co",key:"sb_secret_test",origin}),/service role/);});
