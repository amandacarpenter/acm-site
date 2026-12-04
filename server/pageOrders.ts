import {execFile} from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { randomUUID,createHash } from "node:crypto";
import type Stripe from "stripe";
import type DB from "better-sqlite3";
import type { Express,RequestHandler } from "express";
import multer from "multer";
import { PDFDocument } from "pdf-lib";
import type { LargeDocuments } from "./largeDocuments";
import type { TrialLedger } from "./trialCredits";
import { withCreditLock } from "./creditLock";

type Mode="pdf"|"docx";
let layingOut=false;
async function layout(f:Express.Multer.File){
  if(/\.pdf$/i.test(f.originalname)&&f.buffer.subarray(0,1024).includes(Buffer.from("%PDF-")))return f.buffer;
  if(!/\.docx$/i.test(f.originalname)||f.buffer.length<4||f.buffer.readUInt16LE(0)!==0x4b50)throw fail("Choose an unlocked PDF or Word (.docx) document.",400);
  if(layingOut)throw fail("Another Word document is being counted. Please try again in a moment.",429);
  layingOut=true;try{return await new Promise<Buffer>((resolve,reject)=>{
    const script=path.resolve(process.env.NODE_ENV==="production"?"dist/pdf_pipelines":"server/pdf_pipelines","page_order_layout.py");
    const child=execFile("python3",[script],{encoding:"buffer",timeout:60000,maxBuffer:26*1024*1024,killSignal:"SIGKILL"},(err,out)=>err?reject(fail("Could not lay out this Word document. Try saving a fresh .docx or upload a PDF.",422)):resolve(out));
    child.stdin!.on("error",()=>{});child.stdin!.end(f.buffer);
  });}finally{layingOut=false;}
}
async function count(bytes:Buffer){let pdf;try{pdf=await PDFDocument.load(bytes,{updateMetadata:false});}catch{throw fail("Choose an unlocked, readable document.",400);}const n=pdf.getPageCount();if(n<1||n>400)throw fail("Choose a document with 1 to 400 pages.",400);return n;}
type Order={mode:Mode;render_hash:string|null;id:string;owner:string;name:string;hash:string;pages:number;credits:number;cents:number;created:number;state:string;sid:string|null;pid:string|null;job:string|null};
const ACTIVE="('creating','checkout','authorized','working','releasing')";
const fail=(message:string,status=409)=>Object.assign(new Error(message),{status,publicMessage:message});
export const ppOwner=(s:string)=>/^pp:[a-f0-9-]{36}$/.test(s);
export class PageOrders {
  constructor(readonly db:DB.Database,readonly ledger:TrialLedger,readonly stripe:Stripe,readonly worker:LargeDocuments,readonly root:string,readonly available:(owner:string)=>Promise<number>){
    fs.mkdirSync(root,{recursive:true,mode:0o700});
    db.exec(`CREATE TABLE IF NOT EXISTS page_orders(id TEXT PRIMARY KEY,owner TEXT NOT NULL,name TEXT NOT NULL,hash TEXT NOT NULL,pages INTEGER NOT NULL,credits INTEGER NOT NULL,cents INTEGER NOT NULL,created INTEGER NOT NULL,state TEXT NOT NULL,sid TEXT,pid TEXT,job TEXT);
      CREATE UNIQUE INDEX IF NOT EXISTS page_order_open ON page_orders(owner) WHERE state IN ${ACTIVE};
      CREATE TABLE IF NOT EXISTS page_order_attempts(owner TEXT NOT NULL,attempt TEXT NOT NULL,id TEXT NOT NULL,PRIMARY KEY(owner,attempt));`);
    const cols=db.pragma("table_info(page_orders)") as {name:string}[];
    if(!cols.some(c=>c.name==="mode"))db.exec("ALTER TABLE page_orders ADD COLUMN mode TEXT NOT NULL DEFAULT 'pdf'");
    if(!cols.some(c=>c.name==="render_hash"))db.exec("ALTER TABLE page_orders ADD COLUMN render_hash TEXT");
  }
  get(id:string){return this.db.prepare("SELECT * FROM page_orders WHERE id=?").get(id) as Order|undefined;}
  public(o:Order){const expired=o.state==="ready"&&!this.worker.result(o.job!,"pp:"+o.id);return {mode:o.mode,id:o.id,name:o.name,pages:o.pages,credits:o.credits,cents:o.cents,state:expired?"expired":o.state,created:o.created};}
  state(id:string,state:string){this.db.prepare("UPDATE page_orders SET state=? WHERE id=?").run(state,id);}
  source(id:string){return path.join(this.root,id+".pdf");}
  // Called only inside admission of the internally namespaced worker job.
  admit(owner:string,pages:number){const o=this.get(owner.slice(3));if(!o||o.state!=="authorized"||o.pages!==pages)throw fail("The document no longer matches the authorized order.",403);}
  async start(owner:string,f:Express.Multer.File,expected:number,attempt:string,mode:Mode="pdf",quotedPages?:number){
    if(!/^[a-f0-9-]{36}$/.test(attempt))throw fail("Refresh your quote and try again.",400);
    if(!["docx","pdf"].includes(mode)||!f.buffer.length)throw fail("Select a document and output format.",400);
    const hash=createHash("sha256").update(f.buffer).digest("hex");
    return withCreditLock("pp-start:"+owner,async()=>{
      const saved=this.db.prepare("SELECT id FROM page_order_attempts WHERE owner=? AND attempt=?").get(owner,attempt) as {id:string}|undefined;
      if(saved){if(this.get(saved.id)?.hash!==hash||this.get(saved.id)?.mode!==mode)throw fail("Choose the original document or start a new quote.");return this.advance(saved.id);}
      const prev=this.db.prepare(`SELECT * FROM page_orders WHERE owner=? AND state IN ${ACTIVE}`).get(owner) as Order|undefined;
      if(prev){if(prev.hash!==hash||prev.mode!==mode)throw fail("Finish or cancel your existing order first.");return this.advance(prev.id);}
      if((this.db.prepare(`SELECT count(*) n FROM page_orders WHERE state IN ${ACTIVE}`).get() as any).n>=8)throw fail("Document processing is busy. Please try again later.",503);
      const bytes=await layout(f),pages=await count(bytes);
      if((quotedPages!==undefined || /\.docx$/i.test(f.originalname)) && quotedPages!==pages)throw fail("Page count changed. Select the file again to review a fresh quote.");
      const credits=Math.min(pages,await this.available(owner)),cents=50*(pages-credits);
      if(!Number.isSafeInteger(cents)||cents<0||expected!==cents)throw fail("Your quote changed. Refresh your credit balance and review the total again.");
      const id=randomUUID(),created=Date.now();fs.writeFileSync(this.source(id),bytes,{mode:0o600,flag:"wx"});
      try{this.db.transaction(()=>{
        if(credits)this.ledger.reserve(owner,"pp:"+id,credits);
        this.db.prepare("INSERT INTO page_orders(id,owner,name,hash,pages,credits,cents,created,state,mode,render_hash) VALUES(?,?,?,?,?,?,?,?,?,?,?)").run(id,owner,path.basename(f.originalname).replace(/[\x00-\x1f<>]/g,"").slice(0,140)||"document.pdf",hash,pages,credits,cents,created,cents?"creating":"authorized",mode,createHash("sha256").update(bytes).digest("hex"));
        this.db.prepare("INSERT INTO page_order_attempts VALUES(?,?,?)").run(owner,attempt,id);
      }).immediate();}catch(e){fs.rmSync(this.source(id),{force:true});throw e;}
      return this.advance(id);
    });
  }
  async advance(id:string,cancel=false){
    return withCreditLock("pp-order:"+id,async()=>{
    const o=this.get(id)!;const key="pp:"+id;
      if(o.state==="creating"){
        // A creation retry reuses exactly the same arguments and idempotency key.
        if(Date.now()>o.created+86400000){this.state(id,"releasing");o.state="releasing";}
        else{
          const back="https://remedy508.com/pricing?pageOrder="+id;
          const s=await this.stripe.checkout.sessions.create({mode:"payment",payment_method_types:["card"],client_reference_id:id,metadata:{plan:"page_order",order:id},payment_intent_data:{capture_method:"manual",metadata:{plan:"page_order",order:id}},line_items:[{quantity:1,price_data:{currency:"usd",unit_amount:o.cents,product_data:{name:"Remedy Docs: Pay by the Page",description:o.pages+" source pages; "+o.credits+" trial credits applied."}}}],success_url:back,cancel_url:back},{idempotencyKey:"pp-session-"+id});
          this.db.prepare("UPDATE page_orders SET sid=?,state='checkout' WHERE id=?").run(s.id,id);o.sid=s.id;o.state="checkout";
        }
      }
      if(o.state==="checkout"){
        let s=await this.stripe.checkout.sessions.retrieve(o.sid!,{expand:["payment_intent"]});
        if(s.metadata?.order!==id||s.client_reference_id!==id||s.amount_total!==o.cents||s.currency!=="usd")throw Error("Order reconciliation mismatch");
        if(s.status==="open"&&(cancel||Date.now()-o.created>32*60000))s=await this.stripe.checkout.sessions.expire(o.sid!);
        if(s.status==="open")return {...this.public(o),checkoutUrl:s.url};
        if(s.status==="expired"){this.state(id,"releasing");o.state="releasing";}
        else if(s.status==="complete"){
          const p=typeof s.payment_intent==="string"?await this.stripe.paymentIntents.retrieve(s.payment_intent):s.payment_intent;
          if(!p||p.metadata.order!==id||p.amount!==o.cents||p.currency!=="usd")throw Error("Authorization mismatch");
          const next=p.status==="requires_capture"&&p.amount_capturable===o.cents?"authorized":"releasing";
          this.db.prepare("UPDATE page_orders SET pid=?,state=? WHERE id=?").run(p.id,next,id);o.pid=p.id;o.state=next;
        }
      }
      if(o.state==="authorized"){
        try{
          const bytes=fs.readFileSync(this.source(id));if(createHash("sha256").update(bytes).digest("hex")!==(o.render_hash||o.hash))throw Error("Source changed");
          const j=await this.worker.create(key,o.name.replace(/\.docx$/i,".pdf"),o.mode,bytes);
          this.db.prepare("UPDATE page_orders SET job=?,state='working' WHERE id=?").run(j.id,id);o.job=j.id;o.state="working";
          fs.rmSync(this.source(id),{force:true});
        }catch{this.state(id,"releasing");o.state="releasing";}
      }
      if(o.state==="working"){
        const status=this.worker.status(o.job!,key);
        if(status?.state==="ready"&&this.worker.result(o.job!,key)&&fs.existsSync(this.worker.result(o.job!,key)!.path)){
          if(o.cents){
            const p=await this.stripe.paymentIntents.retrieve(o.pid!);
            if(p.status==="requires_capture"){const c=await this.stripe.paymentIntents.capture(p.id,{amount_to_capture:o.cents},{idempotencyKey:"pp-capture-"+id});if(c.status!=="succeeded"||c.amount_received!==o.cents)throw Error("Capture pending");}
            else if(p.status==="canceled"){this.state(id,"releasing");o.state="releasing";}
            else if(p.status!=="succeeded"||p.amount_received!==o.cents)throw Error("Capture unverified");
          }
          if(o.state==="working"){this.state(id,"ready");o.state="ready";}
        }else if(!status||["ready","failed","interrupted","paused"].includes(status.state)){this.state(id,"releasing");o.state="releasing";}
      }
      if(o.state==="releasing"){
        if(o.pid){const p=await this.stripe.paymentIntents.retrieve(o.pid);
          if(p.status==="succeeded"){const ref=await this.stripe.refunds.create({payment_intent:p.id},{idempotencyKey:"pp-refund-"+id});const settled=ref.status==="succeeded"?ref:await this.stripe.refunds.retrieve(ref.id);if(settled.status!=="succeeded")throw Error("Refund awaiting settlement");}
          else if(p.status!=="canceled")await this.stripe.paymentIntents.cancel(p.id,{}, {idempotencyKey:"pp-cancel-"+id});
        }
        this.db.transaction(()=>{if(o.credits)this.ledger.refund(key,o.owner);this.state(id,"closed");}).immediate();
        fs.rmSync(this.source(id),{force:true});o.state="closed";
      }
      return this.public(o);
    });
  }
  async sweep(){for(const r of this.db.prepare(`SELECT id FROM page_orders WHERE state IN ${ACTIVE}`).all() as {id:string}[]){try{await this.advance(r.id);}catch{console.error("[Pay by the Page] Reconciliation will retry",r.id);}}}
}
export function registerPageOrders(app:Express,p:PageOrders,auth:RequestHandler,accept=()=>true){
  const base="/api/page-orders";app.get(base+"/available",(_q,r)=>r.set("Cache-Control","no-store").json({available:accept()}));
  app.use(base,auth);const upload=multer({storage:multer.memoryStorage(),limits:{fileSize:25*1024*1024,files:1,fields:4,parts:6}}).single("file");
  app.get(base,async(_q,r)=>{const owner=r.locals.creditUserId;r.json({credits:await p.available(owner),orders:(p.db.prepare("SELECT * FROM page_orders WHERE owner=? AND (created>? OR state NOT IN ('ready','closed')) ORDER BY created DESC LIMIT 10").all(owner,Date.now()-2*86400000) as Order[]).map(o=>p.public(o))});});
  app.post(base+"/quote",(q,r,next)=>{if(!accept())return void r.status(503).json({error:"New document orders are paused."});next();},upload,async(q,r)=>{if(!q.file)return void r.status(400).json({error:"Choose a Word or PDF document."});r.json({pages:await count(await layout(q.file))});});
  app.post(base,(q,r,next)=>{if(!accept())return void r.status(503).json({error:"New document orders are temporarily paused."});next();},upload,async(q,r)=>{if(!q.file)return void r.status(400).json({error:"Choose a Word or PDF document."});r.json(await p.start(r.locals.creditUserId,q.file,Number(q.body.cents),String(q.body.attempt),q.body.mode??"pdf",q.body.pages==null?undefined:Number(q.body.pages)));});
  app.use(base+"/:id",(q,r,next)=>{const o=p.get(String(q.params.id));if(o?.owner!==r.locals.creditUserId)return void r.status(404).json({error:"Order not found."});next();});
  app.get(base+"/:id",async(q,r)=>{r.json(await p.advance(String(q.params.id)));});
  app.post(base+"/:id/cancel",async(q,r)=>{r.json(await p.advance(String(q.params.id),true));});
  app.get(base+"/:id/download",(q,r)=>{const o=p.get(String(q.params.id))!,result=o.state==="ready"&&p.worker.result(o.job!,"pp:"+o.id);if(!result)return void r.status(410).json({error:"This download is not available."});r.setHeader("X-Content-Type-Options","nosniff");r.download(result.path,result.filename);});
  app.use(base,(err:any,_q:any,r:any,_n:any)=>{r.status(err.status|| (err.code==="LIMIT_FILE_SIZE"?413:503)).json({error:err.publicMessage||"Unable to complete that step. Check your recent order before trying again."});});
  let busy=false;const timer=setInterval(()=>{if(!busy){busy=true;void p.sweep().finally(()=>busy=false).catch(()=>{});}},30000);timer.unref();return timer;
}
