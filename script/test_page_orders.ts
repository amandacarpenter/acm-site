import assert from "node:assert/strict";
import fs from "node:fs";import path from "node:path";import os from "node:os";import {randomUUID} from "node:crypto";import {setTimeout as wait} from "node:timers/promises";
import DB from "better-sqlite3";import {PDFDocument,StandardFonts} from "pdf-lib";import express from "express";
import {execFileSync} from "node:child_process";
import {TrialLedger} from "../server/trialCredits";import {LargeDocuments} from "../server/largeDocuments";import {PageOrders,registerPageOrders} from "../server/pageOrders";
const root=fs.mkdtempSync(path.join(os.tmpdir(),"page-order-qa-")),db=new DB(":memory:"),ledger=new TrialLedger(db);
const sessions=new Map<string,any>(),pis=new Map<string,any>();let captures=0,returns=0,p:PageOrders;
const stripe:any={checkout:{sessions:{create:async(a:any)=>{assert.equal(a.mode,"payment");assert.equal(a.payment_intent_data.capture_method,"manual");const id=randomUUID(),s={id,status:"open",currency:"usd",url:"https://checkout.stripe.invalid/"+id,amount_total:a.line_items[0].price_data.unit_amount,metadata:a.metadata,client_reference_id:a.client_reference_id};sessions.set(id,s);return s;},retrieve:async(id:string)=>sessions.get(id),expire:async(id:string)=>Object.assign(sessions.get(id),{status:"expired"})}},paymentIntents:{retrieve:async(id:string)=>pis.get(id),capture:async(id:string)=>{captures++;return Object.assign(pis.get(id),{status:"succeeded",amount_received:pis.get(id).amount});},cancel:async(id:string)=>{returns++;return Object.assign(pis.get(id),{status:"canceled"});}},refunds:{create:async()=>{returns++;}}};
const worker=new LargeDocuments({root:path.join(root,"jobs"),pipeline:path.resolve("server/pdf_pipelines"),model:"offline-test",fake:true,billing:{charge:async(_,owner,n)=>p.admit(owner,n),refund:async()=>{}}});
// Start with an actual pre-format order schema, as on first production boot.
db.exec("CREATE TABLE page_orders(id TEXT PRIMARY KEY,owner TEXT NOT NULL,name TEXT NOT NULL,hash TEXT NOT NULL,pages INTEGER NOT NULL,credits INTEGER NOT NULL,cents INTEGER NOT NULL,created INTEGER NOT NULL,state TEXT NOT NULL,sid TEXT,pid TEXT,job TEXT)");
db.prepare("INSERT INTO page_orders(id,owner,name,hash,pages,credits,cents,created,state) VALUES(?,?,?,?,?,?,?,?,?)").run("legacy","legacy-user","old.pdf","old-hash",2,0,100,Date.now(),"closed");
p=new PageOrders(db,ledger,stripe,worker,path.join(root,"inbox"),async owner=>ledger.hasGrant(owner)?ledger.balance(owner,10).remaining:0);
const app=express();const timer=registerPageOrders(app,p,(q,r,next)=>{if(!q.headers.authorization)return void r.sendStatus(401);r.locals.creditUserId=q.headers.authorization;next();});const server=app.listen(0,"127.0.0.1");await new Promise(r=>server.once("listening",r));const base="http://127.0.0.1:"+(server.address() as any).port+"/api/page-orders";const as=(u:string)=>({Authorization:u});
const doc=await PDFDocument.create(),font=await doc.embedFont(StandardFonts.Helvetica);for(let n=0;n<3;n++)doc.addPage().drawText("Order test page "+(n+1),{font,x:50,y:600});const bytes=Buffer.from(await doc.save()),blob=new Blob([bytes],{type:"application/pdf"});
const start=async(user:string,cents:number,attempt=randomUUID())=>{const body=new FormData();body.append("file",blob,"sample.pdf");body.append("attempt",attempt);body.append("cents",String(cents));return fetch(base,{method:"POST",headers:as(user),body});};
const authorize=(id:string)=>{const s=sessions.get(p.get(id)!.sid!),pi={id:randomUUID(),amount:s.amount_total,currency:"usd",amount_capturable:s.amount_total,status:"requires_capture",metadata:s.metadata};pis.set(pi.id,pi);Object.assign(s,{status:"complete",payment_intent:pi});};
const ready=async(id:string)=>{for(let i=0;i<320;i++){const o=await p.advance(id);if(o.state==="ready")return;assert.notEqual(o.state,"closed");await wait(150);}throw Error("Timed out waiting for real worker output");};
try{
  assert.equal(p.public(p.get("legacy")!).mode,"pdf");
  const bad=new FormData();bad.append("file",new Blob(["PK not a word document"]),"invalid.docx");
  assert.equal((await fetch(base+"/quote",{method:"POST",headers:as("alice"),body:bad})).status,422);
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
  execFileSync("python3",["-c",`import sys
from docx import Document
from docx.shared import Inches
from PIL import Image,ImageDraw
from pathlib import Path
r=Path(sys.argv[1]); im=Image.new("RGB",(250,170),"white"); ImageDraw.Draw(im).ellipse((15,15,160,160),fill="red"); im.save(r/"figure.png")
d=Document(); d.add_heading("Orientation",0); d.add_paragraph("Format test first page."); d.add_picture(str(r/"figure.png"),width=Inches(2)); d.add_page_break(); d.add_paragraph("Format test second page."); d.save(r/"sample.docx")`,root]);
  const word=fs.readFileSync(path.join(root,"sample.docx"));
  const pdf=execFileSync("python3",["server/pdf_pipelines/page_order_layout.py"],{input:word});
  const form=(input:string,mode:string,attempt:string,pg=2)=>{const b=new FormData();b.append("file",new Blob([input==="docx"?word:pdf]),"orientation."+input);b.append("mode",mode);b.append("pages",String(pg));b.append("cents","0");b.append("attempt",attempt);return b;};
  for(const input of ["pdf","docx"])for(const mode of ["docx","pdf"]){
    const user=input+"-"+mode,key=randomUUID();ledger.balance(user,3);
    const send=(suffix:string,body:FormData)=>fetch(base+suffix,{method:"POST",headers:as(user),body});
    const quote=await send("/quote",form(input,mode,key));assert.equal((await quote.json()).pages,2);
    assert.equal((await send("",form(input,mode,key,1))).status,409);
    const order=await(await send("",form(input,mode,key))).json();assert.equal(order.mode,mode);assert.equal(order.pages,2);
    assert.equal((await send("",form(input,mode==="pdf"?"docx":"pdf",key))).status,409);
    await ready(order.id);const history=await(await fetch(base,{headers:as(user)})).json();assert.equal(history.orders[0].mode,mode);
    const dl=await fetch(base+"/"+order.id+"/download",{headers:as(user)});assert.equal(dl.status,200);assert(dl.headers.get("content-disposition")?.includes("."+mode));
    const artifact=Buffer.from(await dl.arrayBuffer());
    execFileSync("python3",["-c",`import sys,io,zipfile,fitz
from xml.etree import ElementTree as E
b=sys.stdin.buffer.read()
if sys.argv[1]=="pdf":
 d=fitz.open(stream=b,filetype="pdf"); t=" ".join(p.get_text() for p in d); assert any(p.get_images() for p in d)
else:
 z=zipfile.ZipFile(io.BytesIO(b)); t=" ".join(E.fromstring(z.read("word/document.xml")).itertext()); assert any(n.startswith("word/media/") for n in z.namelist())
assert "first page" in t and "second page" in t,t`,mode],{input:artifact});
    console.log("PASS",input,"to",mode,"quoted pages, selected output, filename, image and both pages of text");
  }
}finally{clearInterval(timer);server.closeAllConnections();server.close();worker.close();db.close();fs.rmSync(root,{recursive:true,force:true});}
