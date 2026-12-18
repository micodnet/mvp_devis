const assert=require('node:assert/strict');
const fs=require('node:fs');
const notes=[];
let lock=Promise.resolve();
const fake={
 nextInvoiceNumber:async()=> 'AV-'+(notes.length+1),
 async withInvoiceTransaction(pool,work){
  let unlock;
  try{return await work({async query(sql,p){
   if(sql.startsWith('SET TRANSACTION'))return;
   if(sql.includes('FOR UPDATE')){
    const prior=lock;lock=new Promise(r=>unlock=r);await prior;
    return {rows:p[1]===1?[{subtotal:'826.45',vat_amount:'173.55',total:'1000',currency:'EUR',invoice_type:'invoice'}]:[]};
   }
   if(sql.includes('SELECT subtotal'))return {rows:notes.slice()};
   assert.match(sql,/INSERT INTO invoices/);
   const note={subtotal:p[4],vat_amount:p[5],total:p[6],currency:p[15]};
   notes.push(note);return {rows:[note],rowCount:1};
  }})}finally{unlock?.()}
 }
};
const mod={};
require('node:vm').runInNewContext(fs.readFileSync(__dirname+'/credit-note.js','utf8'),{module:mod,require:()=>fake,console});
const run=mod.exports({});
async function send(amount,fullCredit=false,id=1){
 const res={code:200,status(n){this.code=n;return this},json(){return this.code}};
 return run({user:{id},params:{id:'1'},body:{amount,fullCredit}},res);
}
(async()=>{
 assert.equal(await send('10abc'),400);
 assert.equal(await send('0.001'),400);
 assert.equal(await send(1,'false'),400);
 assert.equal(await send(1,false,2),404);
 assert.deepEqual(await Promise.all([send(800),send(800)]),[200,409]);
 assert.equal(await send(null,true),200);
 assert.equal(notes[1].total,'-200.00');
 assert.equal(await send(null,true),409);
 for(const [k,v] of Object.entries({subtotal:-82645,vat_amount:-17355,total:-100000}))
  assert.equal(notes.reduce((a,n)=>a+Math.round(Number(n[k])*100),0),v);
 console.log('OK - simulation avec verrou en memoire, sans PostgreSQL');
})().catch(e=>{console.error(e);process.exitCode=1});
