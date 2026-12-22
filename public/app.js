const $=(q,root=document)=>root.querySelector(q);
const esc=v=>String(v??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
const outcomes={pending:"Not called",interested:"Interested",not_interested:"Not interested",callback:"Callback requested",no_answer:"No answer",failed:"Failed",wrong_number:"Wrong number"};
const stage=l=>l.do_not_contact?"Do not contact":l.paid_at?"Paid":l.first_card_delivered_at?"Activated":l.trial_started_at?"Trial started":l.sample_sent_at?"Sample submitted":outcomes[l.call_outcome]||"Not called";
const ready=l=>!!(l.sample_1_path&&l.sample_2_path);
const eligible=l=>!l.do_not_contact&&l.call_eligible&&l.eligibility_note?.trim()&&l.call_outcome==="pending"&&ready(l)&&/^\+?\d{10,15}$/.test(l.phone.replace(/[\s()-]/g,""));
const fmt=v=>v?new Date(v).toLocaleString("en-IN",{dateStyle:"medium",timeStyle:"short",timeZone:"Asia/Kolkata"}):"—";
const state={leads:[],view:"overview",q:"",town:"",status:"",batch:"",limit:5,busy:false,authenticated:false,inboxId:"",inboxData:null,inboxBusy:false,inboxError:"",inboxEpoch:0};
const api=async(path,{method="GET",data,raw}={})=>{
  const res=await fetch("/api/"+path,{method,headers:data?{"Content-Type":"application/json"}:undefined,body:raw??(data?JSON.stringify(data):undefined),credentials:"same-origin"});
  const result=await res.json();
  if(!res.ok){if(res.status===401&&state.authenticated)showLogin();throw Error(result.error||"Request failed");}
  return result;
};
function showLogin(){state.authenticated=false;state.leads=[];state.inboxEpoch++;state.inboxData=null;state.inboxId="";state.inboxBusy=false;state.inboxError="";$("#workspace").hidden=true;$("#login").hidden=false;$("#content").replaceChildren();$("#detail-content").replaceChildren();if($("#details").open)$("#details").close();$("#status").hidden=true;}
function showWorkspace(){state.authenticated=true;$("#login").hidden=true;$("#workspace").hidden=false;}
function notice(text,bad=false){const x=$("#status");x.textContent=text;x.classList.toggle("bad",bad);x.hidden=!text;}
async function load(){try{state.busy=true;render();state.leads=await api("leads");if(state.view==="inbox"&&state.authenticated)await loadInbox(false);}catch(e){notice(e.message,true);}finally{state.busy=false;render();}}
$("#login-form").addEventListener("submit",async e=>{e.preventDefault();const btn=e.target.querySelector("button");btn.disabled=true;$("#login-error").textContent="";try{const f=new FormData(e.target);await api("login",{method:"POST",data:{email:f.get("email"),password:f.get("password")}});e.target.reset();showWorkspace();await load();}catch(err){$("#login-error").textContent=err.message;}finally{btn.disabled=false;}});
$("#logout").onclick=async()=>{try{await api("logout",{method:"POST"});}catch{}showLogin();};
$("#reload").onclick=()=>{notice("");return load();};
document.querySelectorAll("[data-view]").forEach(b=>b.onclick=()=>{state.view=b.dataset.view;notice("");if(state.view==="inbox")void loadInbox();else render();});
const num=(n,d)=>d?Math.round(n/d*100)+"%":"—";
function metric(label,n,sub){return `<article class="metric"><p>${esc(label)}</p><strong>${n}</strong><small>${esc(sub)}</small></article>`;}
function overview(){
 const l=state.leads,n=l.length,trial=l.filter(x=>x.trial_started_at).length,activation=l.filter(x=>x.first_card_delivered_at).length,paid=l.filter(x=>x.paid_at).length,sent=l.filter(x=>x.sample_sent_at).length;
 const stats=[["Total leads",n,"Selected jewellery shops"],["Samples uploaded",l.reduce((a,x)=>a+Number(!!x.sample_1_path)+Number(!!x.sample_2_path),0),l.filter(ready).length+" shops with two designs"],["Contacted",l.filter(x=>x.last_called_at||x.call_outcome!=="pending").length,"At least one recorded attempt"],["Interested",l.filter(x=>x.call_outcome==="interested").length,"Latest call outcome"],["Trials started",trial,activation+" first cards delivered"],["Paid shops",paid,num(paid,trial)+" trial-to-paid"]];
 const follow=l.filter(x=>x.follow_up_at&&!x.do_not_contact&&!x.paid_at).sort((a,b)=>a.follow_up_at.localeCompare(b.follow_up_at)).slice(0,8);
 return `<div class="grid metrics">${stats.map(x=>metric(...x)).join("")}</div><div class="grid two"><section class="panel"><h2>Conversion funnel</h2><div class="funnel">${[["Leads",n],["Samples submitted",sent],["Trials started",trial],["First card delivered",activation],["Paid",paid]].map(([k,v])=>`<div class="track"><div class="row between"><span>${k}</span><strong>${v}</strong></div><progress value="${v}" max="${Math.max(n,1)}" aria-label="${k}"></progress></div>`).join("")}</div><div class="ratios"><div><small>Trial → activated</small><strong>${num(activation,trial)}</strong></div><div><small>Trial → paid</small><strong>${num(paid,trial)}</strong></div></div></section><section class="panel"><div class="row between"><h2>Follow-ups</h2><button class="secondary" data-go="leads">All leads</button></div><div class="follow">${follow.length?follow.map(x=>`<button data-open="${esc(x.id)}"><span>${esc(x.shop_name)}<small>${esc(stage(x))}</small></span><span>${esc(x.follow_up_at)}</span></button>`).join(""):'<p class="empty">No follow-ups scheduled.</p>'}</div></section></div>`;
}
function options(values,selected,placeholder){return `<option value="">${esc(placeholder)}</option>`+values.map(v=>`<option value="${esc(v)}" ${v===selected?"selected":""}>${esc(v)}</option>`).join("");}
function filtered(){return state.leads.filter(l=>(!state.town||l.town===state.town)&&(!state.status||stage(l)===state.status)&&[l.shop_name,l.phone,l.id,l.town].join(" ").toLowerCase().includes(state.q.trim().toLowerCase()));}
function rows(){const list=filtered();$("#lead-count").textContent=list.length+" shops";$("#lead-rows").innerHTML=list.length?list.map(l=>`<tr><td>${esc(l.shop_name)}<small>${esc(l.id)}</small></td><td>${esc(l.town)}</td><td>${esc(l.phone)}</td><td><span class="pill ${ready(l)?"good":""}">${Number(!!l.sample_1_path)+Number(!!l.sample_2_path)}/2</span></td><td><span class="pill ${l.do_not_contact?"danger":l.paid_at||l.first_card_delivered_at?"good":""}">${esc(stage(l))}</span></td><td>${esc(l.follow_up_at||"—")}</td><td><button data-open="${esc(l.id)}">Open →</button></td></tr>`).join(""):'<tr><td colspan="7" class="empty">No matching leads.</td></tr>';}
function leads(){const towns=[...new Set(state.leads.map(l=>l.town))].sort(),stages=[...new Set(state.leads.map(stage))].sort();return `<section class="panel"><div class="row between"><div><h2>Jewellery shops</h2><small id="lead-count"></small></div><button class="secondary" id="upload-button">Upload sample folder</button><input hidden type="file" id="sample-folder" webkitdirectory multiple accept=".jpg,.jpeg"></div><div class="filters"><input id="search" aria-label="Search leads" placeholder="Search shop, phone or lead ID" value="${esc(state.q)}"><select id="town" aria-label="Town">${options(towns,state.town,"All towns")}</select><select id="stage" aria-label="Status">${options(stages,state.status,"All statuses")}</select></div><div class="table-wrap"><table><thead><tr><th>Shop / ID</th><th>Town</th><th>Phone</th><th>Samples</th><th>Status</th><th>Follow-up</th><th></th></tr></thead><tbody id="lead-rows"></tbody></table></div></section>`;}
function queue(){return state.leads.filter(l=>eligible(l)&&(!state.batch||l.batch===state.batch)).slice(0,state.limit);}
function campaigns(){const q=queue(),batches=[...new Set(state.leads.map(l=>l.batch))].sort();return `<section class="panel"><div><h2>Prepare a reviewed batch</h2><p class="smalltext muted">Export contacts only after confirming approved calling eligibility. This does not place calls or send messages.</p></div><div class="fieldpair"><label>Batch<select id="batch">${options(batches,state.batch,"All batches")}</select></label><label>Maximum contacts<select id="limit">${[5,10,20,40].map(n=>`<option ${n===state.limit?"selected":""}>${n}</option>`).join("")}</select></label></div><strong>${q.length} reviewed contacts ready</strong><div class="queue">${q.map(l=>`<div><span>${esc(l.shop_name)}</span><small>${esc(l.id)}</small></div>`).join("")||'<p class="empty">No contacts approved yet. Review eligibility in the individual lead record.</p>'}</div><div><button class="primary" id="export" ${q.length?"":"disabled"}>Export reviewed CSV</button></div></section>`;}

// Only the exact Meta sample message ID establishes delivery of a sample.
function sampleResult(lead,statuses){
  const s=statuses.filter(x=>x.event_type==="status"&&x.message_id===lead.sample_message_id);
  const latest=kind=>s.find(x=>x.status===kind);
  if(latest("read"))return {label:"Read",tone:"good",event:latest("read")};
  if(latest("delivered"))return {label:"Delivered",tone:"good",event:latest("delivered")};
  if(latest("failed"))return {label:"Failed",tone:"danger",event:latest("failed")};
  if(latest("sent"))return {label:"Sent · delivery unconfirmed",tone:"",event:latest("sent")};
  if(lead.sample_message_id||lead.sample_sent_at)return {label:"Submitted · delivery unconfirmed",tone:""};
  if(lead.sample_delivery_state==="sending")return {label:"Sending · confirmation pending",tone:""};
  return {label:"Not submitted",tone:""};
}
async function loadInbox(redraw=true){
  if(!state.authenticated)return;
  if(!state.leads.some(l=>l.id===state.inboxId))state.inboxId=state.leads.find(l=>l.id==="CK-000")?.id??state.leads[0]?.id??"";
  const id=state.inboxId,epoch=++state.inboxEpoch;
  state.inboxBusy=!!id;state.inboxData=null;state.inboxError="";
  if(redraw&&state.view==="inbox")render();
  try{
    if(!id)return;
    const data=await api("whatsapp/"+encodeURIComponent(id));
    if(state.authenticated&&state.inboxEpoch===epoch&&data.lead_id===id)state.inboxData=data;
  }catch(e){if(state.inboxEpoch===epoch)state.inboxError=e.message;}
  finally{if(state.inboxEpoch===epoch){state.inboxBusy=false;if(redraw&&state.authenticated&&state.view==="inbox")render();}}
}
function inbox(){
  const lead=state.leads.find(l=>l.id===state.inboxId);
  if(!lead)return '<section class="panel"><p class="empty">No leads available.</p></section>';
  const data=state.inboxData?.lead_id===lead.id?state.inboxData:null;
  const events=Array.isArray(data?.events)?data.events:[];
  const statuses=Array.isArray(data?.sample_statuses)?data.sample_statuses:[];
  const result=sampleResult(lead,statuses);
  const second=sampleResult({sample_message_id:lead.sample_2_message_id,sample_sent_at:lead.sample_2_sent_at,sample_delivery_state:lead.sample_2_delivery_state},statuses);
  const sampleStatus=(slot,r)=>'<div class="wa-sample-row"><small>Sample '+slot+'</small><span class="pill '+r.tone+'">'+esc(r.label)+'</span>'+(r.event?'<small>'+esc(fmt(r.event.event_at))+'</small>':'')+(r.event?.error_code||r.event?.error_detail?'<p class="wa-error">'+esc([r.event.error_code,r.event.error_detail].filter(Boolean).join(" · "))+'</p>':'')+'</div>';
  const sampleCards=[1,2].flatMap(slot=>{
    const id=slot===1?lead.sample_message_id:lead.sample_2_message_id;
    const at=slot===1?lead.sample_sent_at:lead.sample_2_sent_at;
    if(!id||!at)return [];
    return [{event_key:"sample:"+slot,event_type:"sample",message_id:id,event_at:at,slot}];
  });
  const timeline=[...events.filter(e=>e.event_type!=="status"||![lead.sample_message_id,lead.sample_2_message_id].includes(e.message_id)),...sampleCards].sort((a,b)=>Date.parse(a.event_at)-Date.parse(b.event_at));
  const replies=events.filter(e=>e.event_type==="incoming");
  const label={incoming:"Incoming",outgoing:"Outgoing",status:"Delivery event"};
  const eventCard=e=>{
    if(e.event_type==="sample"){
      const r=e.slot===1?result:second;
      return '<article class="wa-event wa-outgoing"><div class="row between"><small>Outgoing · Sample '+e.slot+'</small><time>'+esc(fmt(e.event_at))+'</time></div><p>Personalised rate card</p><span class="pill '+r.tone+'">'+esc(r.label)+'</span></article>';
    }
    const isStatus=e.event_type==="status";
    return '<article class="wa-event '+(isStatus?'wa-status':'wa-message')+'"><div class="row between"><small>'+esc(label[e.event_type]??e.event_type)+'</small><time>'+esc(fmt(e.event_at))+'</time></div>'+
      (isStatus?'<div class="row"><span class="pill '+(e.status==="failed"?"danger":e.status==="read"||e.status==="delivered"?"good":"")+'">'+esc(e.status??"Unknown")+'</span>'+(e.message_id!==lead.sample_message_id?'<small>Other message ID</small>':'')+'</div>':'<p class="wa-text">'+esc(e.message_text||"[No text]")+'</p>')+
      (e.error_code||e.error_detail?'<p class="wa-error">'+esc([e.error_code,e.error_detail].filter(Boolean).join(" · "))+'</p>':'')+'</article>';
  };
  const sorted=[...state.leads].sort((a,b)=>a.id.localeCompare(b.id));
  return '<div class="inbox-grid"><section class="panel inbox-list"><h2>Jewellery conversations</h2><label>Choose a lead<select id="inbox-lead">'+sorted.map(l=>'<option value="'+esc(l.id)+'" '+(l.id===lead.id?'selected':'')+'>'+esc(l.shop_name)+' · '+esc(l.id)+'</option>').join("")+'</select></label><div class="wa-summary"><small>Sample delivery</small>'+sampleStatus(1,result)+sampleStatus(2,second)+'<small>'+esc(replies.length)+' incoming messages in recent history</small></div><button class="secondary" data-open="'+esc(lead.id)+'">Open lead details</button><p class="smalltext muted">Read-only inbox. Sample statuses are matched to each individual message.</p></section>'+
    '<section class="panel inbox-thread"><div class="row between"><div><h2>'+esc(lead.shop_name)+'</h2><small>'+esc(lead.id)+' · '+esc(lead.phone)+'</small></div><button id="inbox-refresh" class="secondary" '+(state.inboxBusy?'disabled':'')+'>Refresh messages</button></div>'+
    (state.inboxBusy?'<p class="empty">Loading messages…</p>':state.inboxError?'<p class="wa-error" role="alert">'+esc(state.inboxError)+'</p>':timeline.length?'<small>Conversation · latest recorded activity</small><div class="wa-timeline">'+timeline.map(eventCard).join("")+'</div>':'<p class="empty">No recorded messages yet. Wait for a new signed webhook event and refresh.</p>')+
    '</section></div>';
}
function render(){
 if(!state.authenticated)return;
 document.querySelectorAll("[data-view]").forEach(b=>b.classList.toggle("active",b.dataset.view===state.view));
 $("#page-title").textContent={overview:"Overview",leads:"Jewellery leads",campaigns:"Campaigns",inbox:"WhatsApp Inbox"}[state.view];
 $("#content").innerHTML=state.busy?'<section class="panel"><p class="empty">Loading sales data…</p></section>':state.view==="overview"?overview():state.view==="leads"?leads():state.view==="inbox"?inbox():campaigns();
 if(state.busy)return;
 if(state.view==="leads"){rows();$("#search").oninput=e=>{state.q=e.target.value;rows();};$("#town").onchange=e=>{state.town=e.target.value;rows();};$("#stage").onchange=e=>{state.status=e.target.value;rows();};$("#upload-button").onclick=()=>$("#sample-folder").click();$("#sample-folder").onchange=e=>uploadSamples([...e.target.files]);}
 if(state.view==="inbox"){const select=$("#inbox-lead");if(select)select.onchange=e=>{state.inboxId=e.target.value;void loadInbox();};const b=$("#inbox-refresh");if(b)b.onclick=()=>load();}
 if(state.view==="campaigns"){$("#batch").onchange=e=>{state.batch=e.target.value;render();};$("#limit").onchange=e=>{state.limit=Number(e.target.value);render();};$("#export").onclick=exportQueue;}
}
$("#content").onclick=e=>{const b=e.target.closest("[data-open],[data-go]");if(!b)return;if(b.dataset.open)openLead(b.dataset.open);else{state.view=b.dataset.go;render();}};
const csvCell=v=>'"'+(/^[=+\-@\t\r]/.test(v)?"'":"")+v.replaceAll('"','""')+'"';
function exportQueue(){const q=queue();if(!q.length)return;const csv=["lead_id,shop_name,phone,town",...q.map(l=>[csvCell(l.id),csvCell(l.shop_name),l.phone.replace(/[^+\d]/g,""),csvCell(l.town)].join(","))].join("\r\n");const url=URL.createObjectURL(new Blob([csv],{type:"text/csv"}));const a=document.createElement("a");a.href=url;a.download="ck-reviewed-campaign.csv";a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);}
async function uploadSamples(files){
 if(!files.length)return;const ids=new Set(state.leads.map(l=>l.id));const matching=files.flatMap(f=>{const m=f.webkitRelativePath.match(/(?:^|\/)(CK-\d+)[^/]*\/Sample_([12])\.jpg$/i);return m&&ids.has(m[1].toUpperCase())?[{f,id:m[1].toUpperCase(),slot:m[2]}]:[];});
 if(!matching.length){notice("No matching lead folders found. Select the extracted ZIP folder.",true);return;}
 if(new Set(matching.map(x=>x.id+"/"+x.slot)).size!==matching.length){notice("Duplicate samples found. Select just the original pilot folder.",true);return;}
 let done=0,fail=0,last="";state.busy=true;render();
 for(const m of matching){notice(`Uploading sample ${done+fail+1} of ${matching.length}…`);try{await api("samples/"+m.id+"/"+m.slot,{method:"PUT",raw:m.f});done++;}catch(e){fail++;last=e.message;if(!state.authenticated)break;}}
 state.busy=false;if(state.authenticated){await load();notice(`Uploaded ${done} images. ${fail?fail+" failed; retry the folder. "+last:"All selected files processed."}`,!!fail);}
}
const field=(l,k,label,multi=false)=>`<label>${esc(label)}${multi?`<textarea name="${k}">${esc(l[k])}</textarea>`:`<input name="${k}" value="${esc(l[k])}">`}</label>`;
const check=(k,label,v)=>`<label class="check"><input type="checkbox" name="${k}" ${v?"checked":""}>${esc(label)}</label>`;
const safeLink=s=>{try{const u=new URL(s);return u.protocol==="https:"?u.href:"";}catch{return "";}};
function openLead(id){
 const l=state.leads.find(x=>x.id===id);if(!l)return;const d=$("#details");const rec=safeLink(l.recording_url);
 $("#detail-content").innerHTML=`<div class="dialoghead row between"><div><h2>${esc(l.shop_name)}</h2><small>${esc(l.id)} · ${esc(l.town)}</small></div><button class="secondary" id="close-detail">Close</button></div><form id="edit-lead"><div class="dialogbody"><section><h3>Personalised samples</h3><small>Private previews · ${esc(l.sample_date||"Date not recorded")} · refresh rates before sharing.</small><div class="samples">${[1,2].map(i=>`<div class="sample">${l["sample_"+i+"_path"]?`<a href="/api/samples/${esc(id)}/${i}" target="_blank" rel="noopener noreferrer"><img src="/api/samples/${esc(id)}/${i}" alt="Personalised sample ${i}"></a>`:"Not uploaded"}</div>`).join("")}</div><h3>Latest call</h3><small>${esc(fmt(l.last_called_at))} ${l.call_duration_seconds!=null?" · "+esc(l.call_duration_seconds)+" seconds":""}</small><p class="smalltext">${esc(l.call_summary||"No call summary recorded.")}</p>${rec?`<a href="${esc(rec)}" target="_blank" rel="noopener noreferrer">Open recording</a>`:""}${l.call_transcript?`<details><summary>Transcript</summary><p class="transcript">${esc(l.call_transcript)}</p></details>`:""}</section><section><h3>Shop details</h3><div class="fieldpair">${field(l,"shop_name","Name")}${field(l,"town","Town")}${field(l,"phone","Phone")}${field(l,"batch","Batch")}</div>${field(l,"address","Address")}<label>Call outcome<select name="call_outcome">${Object.entries(outcomes).map(([k,v])=>`<option value="${k}" ${k===l.call_outcome?"selected":""}>${v}</option>`).join("")}</select></label><div class="checkgroup">${check("do_not_contact","Do not contact / opted out",l.do_not_contact)}${check("call_eligible","Calling eligibility reviewed",l.call_eligible)}${field(l,"eligibility_note","Approved route / eligibility evidence",true)}${check("sample_consent","WhatsApp sample permission recorded",l.sample_consent)}${field(l,"consent_note","Permission evidence",true)}</div><h3>Progress</h3><div class="checkgroup">${check("sample_sent_at","Sample submitted (not delivery confirmation)",l.sample_sent_at)}${check("trial_started_at","Trial registered",l.trial_started_at)}${check("first_card_delivered_at","First trial card delivered (activated)",l.first_card_delivered_at)}${check("paid_at","Paid subscription confirmed",l.paid_at)}</div><label>Follow-up date<input name="follow_up_at" type="date" value="${esc(l.follow_up_at||"")}"></label>${field(l,"notes","Notes",true)}</section></div><div class="dialogfoot"><p id="edit-error" class="error" role="alert"></p><div class="row"><button id="cancel-detail" type="button" class="secondary">Cancel</button><button type="submit" class="primary">Save changes</button></div></div></form>`;
 $("#close-detail").onclick=$("#cancel-detail").onclick=()=>d.close();if(!d.open)d.showModal();
 $("#edit-lead").onsubmit=async e=>{e.preventDefault();const f=new FormData(e.target),data={};for(const k of ["shop_name","town","phone","address","batch","call_outcome","eligibility_note","consent_note","notes"])data[k]=f.get(k);for(const k of ["do_not_contact","call_eligible","sample_consent"])data[k]=f.has(k);for(const k of ["sample_sent_at","trial_started_at","first_card_delivered_at","paid_at"])data[k]=f.has(k)?(l[k]||new Date().toISOString()):null;data.follow_up_at=f.get("follow_up_at")||null;if(data.call_outcome!=="pending"&&data.call_outcome!==l.call_outcome)data.last_called_at=new Date().toISOString();const btn=e.target.querySelector('[type="submit"]');btn.disabled=true;try{const changed=await api("leads/"+id,{method:"PATCH",data});state.leads=state.leads.map(x=>x.id===id?changed:x);d.close();render();notice("Lead updated.");}catch(err){const target=$("#edit-error");if(target)target.textContent=err.message;}finally{btn.disabled=false;}};
}
(async()=>{try{await api("session");showWorkspace();await load();}catch{showLogin();}})();
