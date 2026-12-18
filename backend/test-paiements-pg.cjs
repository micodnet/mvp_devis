'use strict';
// Placer dans backend. Utiliser uniquement une base de developpement.
const assert = require('node:assert/strict');
const {randomBytes} = require('node:crypto');
const {pool} = require('./db');
const handler = require('./utils/invoice-payment');
const schema = 'test_pay_' + randomBytes(12).toString('hex');
let created = false;
let skipGate=true; let waiting = 0, open;
let gate=new Promise(resolve => {open=resolve});
const testPool = {
    async connect(){
        const c = await pool.connect();
        let scoped = false;
        return {
            release: discard => c.release(discard),
            async query(sql,args){
                const cmd = sql.trim();
                if (cmd === 'BEGIN') {
                    const result = await c.query(cmd);
                    await c.query('SET LOCAL search_path TO pg_catalog, '+schema+', pg_temp');
                    scoped = true;
                    return result;
                }
                if (!scoped && cmd !== 'ROLLBACK') throw Error('Transaction requise');
                if (/FOR UPDATE/i.test(cmd) && waiting < 2 && !skipGate) {
                    if (++waiting === 2) open();
                    let timer;
                    try {
                        await Promise.race([gate,new Promise((_,reject)=>{
                            timer=setTimeout(()=>reject(Error('Deux connexions requises')),15000);
                        })]);
                    } finally {clearTimeout(timer)}
                }
                try { return await c.query(sql,args); } catch (e) {
                    console.error("SQL test",cmd.slice(0,55),e.code,e.message,e.detail,e.position);
                    throw e;
                }
            }
        };
    }
};
const events=[];
const route=handler(testPool,async(...args)=>events.push(args));
const uuid=()=>require('node:crypto').randomUUID();
async function pay(amount,requestId=uuid(),uid=1){
 const res={code:200,status(n){this.code=n;return this},json(body){this.body=body}};
 await route({params:{id:'1'},user:{id:uid},body:{amount,requestId,paymentMethod:'espèces'}},res);
 return res;
}
async function run(){
 await pool.query('CREATE SCHEMA '+schema); created=true;
 await pool.query(`
 CREATE TABLE ${schema}.invoices(id int PRIMARY KEY,user_id int,total numeric(12,2),amount_paid numeric(12,2) DEFAULT 0,amount_due numeric(12,2),status varchar,invoice_type varchar,parent_invoice_id int,paid_at timestamp,payment_date timestamp,payment_method varchar,updated_at timestamp);
 CREATE TABLE ${schema}.invoice_payments(id serial PRIMARY KEY,user_id int,invoice_id int,amount numeric(12,2),payment_date date,payment_method varchar,reference varchar,notes text,request_id uuid,request_hash text, UNIQUE(user_id,invoice_id,request_id));
 INSERT INTO ${schema}.invoices(id,user_id,total,status,invoice_type) VALUES(1,1,1000,'sent','invoice')`);
 const fast=handler(testPool,async(...args)=>events.push(args),true);
 async function settle(){
    const res={code:200,status(n){this.code=n;return this},json(body){this.body=body}};
    await fast({params:{id:'1'},user:{id:1},body:{status:'paid'}},res);
    return res;
 }
 const cash=await pay('40,00');
 assert.equal(cash.body.invoiceState.amountDue,960);
 skipGate=false; const settlements=await Promise.all([settle(),settle()]);
 assert.deepEqual(settlements.map(x=>x.code),[200,200]);
 assert.equal(settlements.filter(x=>x.body.replayed).length,1);
 assert.equal(events.length,1);
 const check=await pool.query("SELECT amount::text AS amount FROM "+schema+".invoice_payments WHERE payment_method='manuel'");
 assert.deepEqual(check.rows,[{amount:'960.00'}]);
 console.log('OK : 40 EUR en espèces + solde manuel unique de 960 EUR');
 events.length=0;
 await pool.query("TRUNCATE "+schema+".invoice_payments; UPDATE "+schema+".invoices SET amount_paid=0,amount_due=NULL,status='sent',paid_at=NULL");
 waiting=0;
 open=null;
 gate=new Promise(resolve=>{open=resolve});
 const key=uuid();
 const pair=await Promise.all([pay('100,00',key),pay(100,key)]);
 assert.deepEqual(pair.map(r=>r.code),[200,200]);
 assert.equal(pair[0].body.payment.id,pair[1].body.payment.id);
 assert.equal(pair.filter(r=>r.body.replayed).length,1);
 assert.equal((await pay(99,key)).code,409);
 assert.equal((await pay(1,uuid(),2)).code,404);
 assert.equal((await pay('10abc')).code,400);
 const race=await Promise.all([pay(800),pay(800)]);
 assert.deepEqual(race.map(r=>r.code).sort(),[200,409]);
 const partial=await pay('99.99');
 assert.equal(partial.body.invoiceState.amountDue,0.01);
 assert.equal(partial.body.invoiceState.status,'partial');
 assert.equal(events.length,0);
 const last=uuid();
 assert.equal((await pay('0.01',last)).body.invoiceState.amountDue,0);
 assert.equal((await pay('0.01',last)).body.replayed,true);
 assert.equal((await pay('0.01')).code,409);
 assert.equal(events.length,1);
 const r=await pool.query('SELECT count(*)::int AS n,sum(amount)=1000 AS ok FROM '+schema+'.invoice_payments');
 assert.deepEqual(r.rows[0],{n:4,ok:true});
 console.log('OK : 4 paiements, 1000 EUR, solde 0, 1 evenement simule');
}
(async()=>{
 try {await run()} finally {
  try {if(created){await pool.query('DROP SCHEMA '+schema+' CASCADE'); console.log('Schema de test supprime')}}
  finally {await pool.end()}
 }
})().catch(e=>{console.error(schema,e.code||'',e.message);process.exitCode=1});
