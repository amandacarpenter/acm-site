import assert from "node:assert/strict";
import fs from "node:fs";import path from "node:path";import os from "node:os";import {randomUUID} from "node:crypto";import {setTimeout as wait} from "node:timers/promises";
import DB from "better-sqlite3";import {PDFDocument,StandardFonts} from "pdf-lib";import express from "express";
import {execFileSync} from "node:child_process";
import {TrialLedger} from "../server/trialCredits";import {LargeDocuments} from "../server/largeDocuments";import {PageOrders,registerPageOrders} from "../server/pageOrders";
const root=fs.mkdtempSync(path.join(os.tmpdir(),"page-order-qa-")),db=new DB(":memory:"),ledger=new TrialLedger(db);
const sessions=new Map<string,any>(),pis=new Map<string,any>();let captures=0,returns=0,p:PageOrders;
const stripe:any={checkout:{sessions:{create:async(a:any)=>{assert.equal(a.mode,"payment");assert.equal(a.payment_intent_data.capture_method,"manual");const id=randomUUID(),s={id,status:"open",currency:"usd",url:"https://checkout.stripe.invalid/"+id,amount_total:a.line_items[0].price_data.unit_amount,metadata:a.metadata,client_reference_id:a.client_reference_id};sessions.set(id,s);return s;},retrieve:async(id:string)=>sessions.get(id),expire:async(id:string)=>Object.assign(sessions.get(id),{status:"expired"})}},paymentIntents:{retrieve:async(id:string)=>pis.get(id),capture:async(id:string)=>{captures++;return Object.assign(pis.get(id),{status:"succeeded",amount_received:pis.get(id).amount});},cancel:async(id:string)=>{returns++;return Object.assign(pis.get(id),{status:"canceled"});}},refunds:{create:async()=>{returns++;}}};
const worker=new LargeDocuments({root:path.join(root,"jobs"),pipeline:path.resolve("server/pdf_pipelines"),model:"offline-test",fake:true,billing:{charge:async(_,owner,n)=>p.admit(owner,n),refund:async()=>{}}});
p=new PageOrders(db,ledger,stripe,worker,path.join(root,"inbox"),async owner=>ledger.hasGrant(owner)?ledger.balance(owner,10).remaining:0);
const app=express();const timer=registerPageOrders(app,p,(q,r,next)=>{if(!q.headers.authorization)return void r.sendStatus(401);r.locals.creditUserId=q.headers.authorization;next();});const server=app.listen(0,"127.0.0.1");await new Promise(r=>server.once("listening",r));const base="http://127.0.0.1:"+(server.address() as any).port+"/api/page-orders";const as=(u:string)=>({Authorization:u});
const doc=await PDFDocument.create(),font=await doc.embedFont(StandardFonts.Helvetica);for(let n=0;n<3;n++)doc.addPage().drawText("Order test page "+(n+1),{font,x:50,y:600});const bytes=Buffer.from(await doc.save()),blob=new Blob([bytes],{type:"application/pdf"});
const start=async(user:string,cents:number,attempt=randomUUID())=>{const body=new FormData();body.append("file",blob,"sample.pdf");body.append("attempt",attempt);body.append("cents",String(cents));return fetch(base,{method:"POST",headers:as(user),body});};
const authorize=(id:string)=>{const s=sessions.get(p.get(id)!.sid!),pi={id:randomUUID(),amount:s.amount_total,currency:"usd",amount_capturable:s.amount_total,status:"requires_capture",metadata:s.metadata};pis.set(pi.id,pi);Object.assign(s,{status:"complete",payment_intent:pi});};
const ready=async(id:string)=>{for(let i=0;i<320;i++){const o=await p.advance(id);if(o.state==="ready")return;assert.notEqual(o.state,"closed");await wait(150);}throw Error("Timed out waiting for real worker output");};
try{
  assert.equal((await fetch(base)).status,401);assert.equal((await start("alice",0)).status,409);
  ledger.balance("alice",1);const attempt=randomUUID(),a=await (await start("alice",100,attempt)).json();assert.equal(a.state,"checkout");assert.equal(a.credits,1);assert.equal((await (await start("alice",100,attempt)).json()).id,a.id);
  assert.equal((await fetch(base+"/"+a.id,{headers:as("bob")})).status,404);assert.equal((await fetch(base+"/"+a.id+"/download",{headers:as("alice")})).status,410);
  assert.equal((await p.advance(a.id,true)).state,"closed");assert.equal(ledger.balance("alice",1).remaining,1);assert.equal(captures,0);
  const b=await(await start("alice",100)).json();authorize(b.id);await ready(b.id);await p.advance(b.id);assert.equal(captures,1);
  const out=await fetch(base+"/"+b.id+"/download",{headers:as("alice")});assert.equal(out.status,200);const output=Buffer.from(await out.arrayBuffer());assert((await PDFDocument.load(output)).getPageCount()>0);
  const text=execFileSync("pdftotext",["-","-"],{input:output}).toString();for(let i=1;i<=3;i++)assert(text.includes("Order test page "+i),"Missing source content "+i);
  assert.equal((await fetch(base+"/"+b.id+"/download",{headers:as("bob")})).status,404);
  ledger.balance("bob",4);const z=await(await start("bob",0)).json();await ready(z.id);assert.equal(captures,1);assert.equal(ledger.balance("bob",4).remaining,1);
  ledger.balance("carol",2);const f=await(await start("carol",50)).json();authorize(f.id);fs.unlinkSync(p.source(f.id));assert.equal((await p.advance(f.id)).state,"closed");await p.advance(f.id);assert.equal(returns,1);assert.equal(captures,1);assert.equal(ledger.balance("carol",2).remaining,2);
  console.log("PASS HTTP ownership, server pricing, duplicate submissions, checkout cancellation, mixed payment, PDF download containing all source text with offline model, credit-only, failure reversal and no duplicate capture/refund. Stripe simulated.");
}finally{clearInterval(timer);server.closeAllConnections();server.close();worker.close();db.close();fs.rmSync(root,{recursive:true,force:true});}
