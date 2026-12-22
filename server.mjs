import {createServer} from "node:http";
import {randomBytes} from "node:crypto";
import {readFile} from "node:fs/promises";
import {fileURLToPath} from "node:url";

const files = {"/":["index.html","text/html; charset=utf-8"],"/app.js":["app.js","text/javascript; charset=utf-8"],"/styles.css":["styles.css","text/css; charset=utf-8"]};
const allowed = new Set(["shop_name","town","phone","address","batch","call_eligible","eligibility_note","do_not_contact","call_outcome","last_called_at","sample_consent","consent_note","sample_sent_at","trial_started_at","first_card_delivered_at","paid_at","follow_up_at","notes"]);
const outcomes = new Set(["pending","interested","not_interested","callback","no_answer","failed","wrong_number"]);
const idPattern=/^CK-\d+$/;
const slotPattern=/^[12]$/;
const error = (status,msg)=>Object.assign(new Error(msg),{status});
const json = (res,status,obj)=>{res.writeHead(status,{"Content-Type":"application/json; charset=utf-8"});res.end(JSON.stringify(obj));};
const parseCookie = req => (req.headers.cookie||"").split(";").map(s=>s.trim()).find(s=>s.startsWith("ckcrm="))?.slice(6);
async function body(req, max) {
  let n=0;const chunks=[];
  for await(const chunk of req){n+=chunk.length;if(n>max)throw error(413,"File or request is too large.");chunks.push(chunk);}
  return Buffer.concat(chunks);
}
async function readJson(req){try{return JSON.parse((await body(req,65536)).toString());}catch(e){if(e.status)throw e;throw error(400,"Invalid JSON.");}}
const safeDate = v=>v===null||(typeof v==="string"&&v.length<40&&!Number.isNaN(Date.parse(v)));

export function createApp({url,key,origin,secure=true,fetcher=fetch}){
  const base=new URL(url); if(base.protocol!=="https:"&&!(secure===false&&base.protocol==="http:"))throw Error("SUPABASE_URL must use HTTPS.");
  if(!key||!origin)throw Error("Set SUPABASE_ANON_KEY and APP_ORIGIN.");
  // Reject obvious privileged keys. Use only an anon/publishable key.
  if(key.startsWith("sb_secret_")) throw Error("Do not use a secret/service role key.");
  if(key.split(".").length===3){try{if(JSON.parse(Buffer.from(key.split(".")[1],"base64url")).role==="service_role")throw Error("Do not use service role.");}catch(e){if(e.message==="Do not use service role.")throw e;}}
  const sessions=new Map(); const attempts=new Map();
  const ttl=8*60*60*1000;
  const cookie = (sid,maxAge=28800)=>`ckcrm=${sid}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${maxAge}${secure?"; Secure":""}`;
  const upstream=async(path,{method="GET",token,headers={},payload,raw=false}={})=>{
    const r=await fetcher(new URL(path,base),{method,headers:{apikey:key,...(token?{Authorization:"Bearer "+token}:{}),...headers},body:payload,signal:AbortSignal.timeout(30000)});
    if(!r.ok){let e;try{e=await r.json();}catch{};throw error(r.status===401?401:r.status===403?403:r.status>=500?502:400, e?.msg||e?.message||e?.error_description||e?.error||"Supabase request failed.");}
    return raw?r:r.status===204?null:await r.json();
  };
  const post=(path,data,token)=>upstream(path,{method:"POST",token,headers:{"Content-Type":"application/json"},payload:JSON.stringify(data)});
  const admin=async token=>(await post("/rest/v1/rpc/ck_sales_is_admin",{},token))===true;
  const refresh=async(s)=>{
    if(s.expires>Date.now()+30000)return;
    if(!s.refreshing)s.refreshing=(async()=>{
      const next=await post("/auth/v1/token?grant_type=refresh_token",{refresh_token:s.refresh});
      s.access=next.access_token;s.refresh=next.refresh_token;s.expires=Date.now()+Number(next.expires_in||3600)*1000;
    })().finally(()=>{s.refreshing=null;});
    await s.refreshing;
  };
  const session=async req=>{
    const sid=parseCookie(req),s=sessions.get(sid);
    if(!s||s.until<Date.now()){if(sid)sessions.delete(sid);throw error(401,"Please sign in again.");}
    try{await refresh(s);}catch{sessions.delete(sid);throw error(401,"Session expired. Please sign in again.");}
    // Check every request; RLS also checks every row and storage object.
    if(!await admin(s.access)){sessions.delete(sid);throw error(403,"CRM access is restricted to administrators.");}
    return s;
  };
  const leadPath=id=>"/rest/v1/sales_leads?id=eq."+encodeURIComponent(id);
  const getLead=async(id,token)=>{
    const rows=await upstream(leadPath(id)+"&select=*",{token});
    if(!rows.length)throw error(404,"Lead not found.");
    return rows[0];
  };
  const update=async(id,data,token)=>{
    const rows=await upstream(leadPath(id),{method:"PATCH",token,headers:{"Content-Type":"application/json",Prefer:"return=representation"},payload:JSON.stringify({...data,updated_at:new Date().toISOString()})});
    if(!rows.length)throw error(404,"Lead not found."); return rows[0];
  };
  const server=createServer(async(req,res)=>{
    res.setHeader("Cache-Control","no-store");res.setHeader("X-Content-Type-Options","nosniff");res.setHeader("X-Frame-Options","DENY");res.setHeader("Referrer-Policy","no-referrer");
    res.setHeader("Content-Security-Policy","default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' blob:; connect-src 'self'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'");
    try{
      const p=new URL(req.url,"http://local").pathname,m=req.method;
      if(m==="GET"&&p==="/health"){return json(res,200,{ok:true});}
      if(m==="GET"&&Object.hasOwn(files,p)){const [name,type]=files[p];res.writeHead(200,{"Content-Type":type});return res.end(await readFile(new URL("./public/"+name,import.meta.url)));}
      if(!p.startsWith("/api/"))throw error(404,"Not found.");
      if(!["GET","HEAD"].includes(m)&&req.headers.origin!==origin)throw error(403,"Invalid request origin.");
      if(m==="POST"&&p==="/api/login"){
        // Bounded global per-process throttle (not bypassed by spoofed forwarded IPs).
        const now=Date.now();
        for(const [k,v] of attempts)if(v.until<now)attempts.delete(k);
        for(const [k,v] of sessions)if(v.until<now)sessions.delete(k);
        const {email,password}=await readJson(req);if(typeof email!=="string"||typeof password!=="string"||email.length>254||password.length>1024)throw error(400,"Enter your email and password.");
        const k=email.toLowerCase().trim();const a=attempts.get(k)||{n:0,until:now+600000};a.n++;attempts.set(k,a);
        if(a.n>8||attempts.size>1000)throw error(429,"Too many attempts. Try again later.");
        let auth;try{auth=await post("/auth/v1/token?grant_type=password",{email:k,password});}catch{throw error(401,"Sign-in failed. Check your credentials.");}
        if(!await admin(auth.access_token))throw error(403,"CRM access is restricted to administrators.");
        const sid=randomBytes(32).toString("hex");const previous=parseCookie(req);if(previous)sessions.delete(previous);
        sessions.set(sid,{access:auth.access_token,refresh:auth.refresh_token,expires:now+Number(auth.expires_in||3600)*1000,until:now+ttl,email:k});
        attempts.delete(k);res.setHeader("Set-Cookie",cookie(sid));return json(res,200,{email:k});
      }
      if(m==="POST"&&p==="/api/logout"){const sid=parseCookie(req);if(sid)sessions.delete(sid);res.setHeader("Set-Cookie",cookie("",0));return json(res,200,{ok:true});}
      const s=await session(req), token=s.access;
      if(m==="GET"&&p==="/api/session")return json(res,200,{email:s.email});
      if(m==="GET"&&p==="/api/leads"){
        const out=[];for(let offset=0;;offset+=500){
          const rows=await upstream(`/rest/v1/sales_leads?select=*&order=id.asc&limit=500&offset=${offset}`,{token});
          out.push(...rows);if(rows.length<500)break;
        }return json(res,200,out);
      }
      // Read-only WhatsApp inbox; existing authenticated admin session + Supabase RLS.
      const inboxMatch=p.match(/^\/api\/whatsapp\/(CK-\d+)$/);
      if(m==="GET"&&inboxMatch){
        const id=inboxMatch[1],lead=await getLead(id,token);
        const base="/rest/v1/sales_whatsapp_events?lead_id=eq."+encodeURIComponent(id)+
          "&select=event_key,message_id,event_type,phone,status,message_text,error_code,error_detail,event_at";
        const events=await upstream(base+"&order=event_at.desc,event_key.desc&limit=100",{token});
        const sampleStatuses=(await Promise.all([lead.sample_message_id,lead.sample_2_message_id]
          .filter(id=>typeof id==="string"&&id.startsWith("wamid."))
          .map(id=>upstream(base+"&event_type=eq.status&message_id=eq."+encodeURIComponent(id)+
            "&order=event_at.desc,event_key.desc&limit=100",{token})))).flat();
        return json(res,200,{lead_id:id,events,sample_statuses:sampleStatuses});
      }
      const leadMatch=p.match(/^\/api\/leads\/(CK-\d+)$/);
      if(m==="PATCH"&&leadMatch){
        const id=leadMatch[1],data=await readJson(req);if(!data||Array.isArray(data)||typeof data!=="object")throw error(400,"Invalid lead update.");
        for(const [k,v] of Object.entries(data)){
          if(!allowed.has(k))throw error(400,"Unsupported lead field.");
          if(["call_eligible","do_not_contact","sample_consent"].includes(k)){if(typeof v!=="boolean")throw error(400,"Invalid checkbox value.");}
          else if(k.endsWith("_at")){if(!safeDate(v))throw error(400,"Invalid date.");}
          else if(typeof v!=="string"||v.length>12000)throw error(400,"Invalid text value.");
        }
        const merged={...await getLead(id,token),...data};
        if(!outcomes.has(merged.call_outcome))throw error(400,"Invalid call result.");
        if(merged.do_not_contact)data.call_eligible=false;
        else if(merged.call_eligible&&!merged.eligibility_note.trim())throw error(400,"Record the approved route and eligibility evidence.");
        if(merged.sample_consent&&!merged.consent_note.trim())throw error(400,"Record the sample permission evidence.");
        if(data.sample_sent_at&&!merged.sample_consent)throw error(400,"Record WhatsApp permission before marking samples sent.");
        if((merged.first_card_delivered_at||merged.paid_at)&&!merged.trial_started_at)throw error(400,"Mark trial start before activation or payment.");
        return json(res,200,await update(id,data,token));
      }
      const sm=p.match(/^\/api\/samples\/(CK-\d+)\/([12])$/);
      if(sm){
        const [,id,slot]=sm;if(!idPattern.test(id)||!slotPattern.test(slot))throw error(400,"Invalid sample.");
        const lead=await getLead(id,token),field=`sample_${slot}_path`,name=`${id}/sample_${slot}.jpg`;
        if(m==="GET"){
          if(!lead[field])throw error(404,"Sample not uploaded.");
          if(lead[field]!==name)throw error(403,"Unexpected sample path.");
          const r=await upstream("/storage/v1/object/authenticated/sales-samples/"+name,{token,raw:true});
          res.writeHead(200,{"Content-Type":"image/jpeg"});return res.end(Buffer.from(await r.arrayBuffer()));
        }
        if(m==="PUT"){
          const bytes=await body(req,6*1024*1024);
          if(bytes.length<4||bytes[0]!==0xff||bytes[1]!==0xd8||bytes[2]!==0xff)throw error(400,"JPEG file required.");
          await upstream("/storage/v1/object/sales-samples/"+name,{method:"POST",token,headers:{"Content-Type":"image/jpeg","x-upsert":"true"},payload:bytes});
          return json(res,200,await update(id,{[field]:name},token));
        }
      }
      throw error(404,"Not found.");
    }catch(e){if(!res.headersSent)json(res,e.status||500,{error:e.status?e.message:"Unexpected server error."});else res.end();}
  });
  return server;
}
if(process.argv[1]&&fileURLToPath(import.meta.url)===process.argv[1]){
  const {SUPABASE_URL:url,SUPABASE_ANON_KEY:key,APP_ORIGIN:origin,PORT=3000,NODE_ENV}=process.env;
  if(!url||!key||!origin)throw Error("Set SUPABASE_URL, SUPABASE_ANON_KEY and APP_ORIGIN.");
  const secure=NODE_ENV==="production"||origin.startsWith("https:");
  if(NODE_ENV==="production"&&!origin.startsWith("https://"))throw Error("APP_ORIGIN must use HTTPS in production.");
  createApp({url,key,origin,secure}).listen(Number(PORT),"0.0.0.0",()=>console.log("CRM listening on port "+PORT));
}
