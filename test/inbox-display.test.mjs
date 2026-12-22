import test from "node:test";
import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";
import vm from "node:vm";
const text=await readFile(new URL("../public/app.js",import.meta.url),"utf8");
const functions=text.slice(text.indexOf("function sampleResult("),text.indexOf("async function loadInbox("));
const ctx=vm.createContext({});
vm.runInContext(functions,ctx);
const lead={sample_message_id:"wamid.test",sample_sent_at:"2026-12-22T12:00:00Z"};
const event=(status,id="wamid.test")=>({event_type:"status",message_id:id,status});
test("acceptance alone is not delivery",()=>{
  assert.equal(ctx.sampleResult(lead,[]).label,"Submitted · delivery unconfirmed");
});
test("failed message with exact ID visible",()=>{
  assert.equal(ctx.sampleResult(lead,[event("failed")]).label,"Failed");
});
test("other message ID cannot establish delivery",()=>{
  assert.equal(ctx.sampleResult(lead,[event("delivered","wamid.other")]).label,"Submitted · delivery unconfirmed");
});
test("out-of-order status events cannot regress confirmed delivery",()=>{
  assert.equal(ctx.sampleResult(lead,[event("sent"),event("delivered")]).label,"Delivered");
  assert.equal(ctx.sampleResult(lead,[event("failed"),event("read")]).label,"Read");
});

test("second sample is independent of first",()=>{
 const statuses=[event("read"),event("failed","wamid.second")];
 assert.equal(ctx.sampleResult(lead,statuses).label,"Read");
 assert.equal(ctx.sampleResult({sample_message_id:"wamid.second"},statuses).label,"Failed");
});
