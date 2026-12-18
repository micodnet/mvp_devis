'use strict';
// Placer dans backend. Utiliser uniquement une base de developpement.
const assert = require('node:assert/strict');
const {randomBytes} = require('node:crypto');
const {pool} = require('./db');
const handler = require('./utils/credit-note');
const schema = 'test_av_' + randomBytes(12).toString('hex');
let created = false;
let waiting = 0, open;
const gate = new Promise(resolve => {open=resolve});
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
                if (/FOR UPDATE/i.test(cmd) && waiting < 2) {
                    if (++waiting === 2) open();
                    let timer;
                    try {
                        await Promise.race([gate,new Promise((_,reject)=>{
                            timer=setTimeout(()=>reject(Error('Deux connexions requises')),15000);
                        })]);
                    } finally {clearTimeout(timer)}
                }
                return c.query(sql,args);
            }
        };
    }
};
const route=handler(testPool);
async function request(amount, uid=1){
    const res={statusCode:200,status(n){this.statusCode=n;return this},
        json(payload){this.body=payload;return this}};
    await route({params:{id:'1'},user:{id:uid},body:{amount,fullCredit:amount===null,reason:'Test'}},res);
    return res.statusCode;
}
async function run(){
    await pool.query('CREATE SCHEMA '+schema);
    created=true;
    await pool.query(`
      CREATE TABLE ${schema}.invoice_sequences(user_id int,prefix text,fiscal_year int,last_number int,updated_at timestamptz, PRIMARY KEY(user_id,prefix,fiscal_year));
      CREATE TABLE ${schema}.invoices(id serial PRIMARY KEY,user_id int,invoice_number text,invoice_type text,parent_invoice_id int,issue_date date,due_date date,subtotal numeric,vat_amount numeric,total numeric,vat_regime text,status text,items jsonb,client_id int,client_name text,client_address text,client_vat text,client_email text,notes text,amount_due numeric,currency text,exchange_rate numeric,UNIQUE(user_id,invoice_number));
      INSERT INTO ${schema}.invoices(user_id,invoice_number,invoice_type,subtotal,vat_amount,total,vat_regime,status,currency,exchange_rate)
      VALUES(1,'FAC-TEST','invoice',826.45,173.55,1000,'assujetti','paid','EUR',1)`);
    const codes=await Promise.all([request(800),request(800)]);
    console.log('Deux demandes de 800 EUR',codes);
    assert.deepEqual(codes.sort(),[200,409]);
    assert.equal(await request(1,2),404);
    assert.equal(await request('10abc'),400);
    assert.equal(await request(null),200);
    assert.equal(await request(null),409);
    const {rows}=await pool.query(`SELECT count(*)::int AS n, sum(total)=-1000 AND sum(subtotal)=-826.45 AND sum(vat_amount)=-173.55 AND bool_and(subtotal+vat_amount=total) AS correct FROM ${schema}.invoices WHERE parent_invoice_id=1 AND invoice_type='credit_note'`);
    assert.deepEqual(rows,[{n:2,correct:true}]);
    const seq=await pool.query("SELECT last_number FROM "+schema+".invoice_sequences WHERE prefix='AV'");
    assert.equal(seq.rows[0].last_number,2);
    console.log('OK - 800 + 200 EUR, HT, TVA, compteur et isolation utilisateur');
}
(async()=>{
    try {await run()}
    finally {
        try {
            if(created){
                await pool.query('DROP SCHEMA '+schema+' CASCADE');
                console.log('Schema de test supprime');
            }
        } finally {await pool.end()}
    }
})().catch(err=>{console.error(schema,err.code || '',err.message);process.exitCode=1});
