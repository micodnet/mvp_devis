'use strict';
const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm'),os=require('node:os');
const assert=require('node:assert/strict');
const files=['utils/invoice-payment.js','utils/invoice-writes.js','../frontend/index.html','test-paiements-pg.cjs'];
const old=files.map(f=>fs.readFileSync(f,'utf8'));
let [p,w,h,t]=old;
function replace(s,a,b){
 if(s.split(a).length!==2)throw Error('Version différente, repère absent ou multiple : '+a);
 return s.replace(a,()=>b);
}
p=replace(p,'dispatchEvent(...args)){','dispatchEvent(...args),quick=false){');
p=replace(p,'const key=text(b.requestId);',"const key=text(b.requestId) || (quick ? require('node:crypto').randomUUID() : null);");
p=replace(p,'const amount=cents(b.amount,true);','const requested=quick ? null : cents(b.amount,true);');
p=replace(p,'check(amount>0n','check(quick || requested>0n');
p=replace(p,'method=text(b.paymentMethod)',"method=text(b.paymentMethod) || (quick ? 'manuel' : null)");
p=replace(p,'[decimal(amount),date',"[quick ? 'solde' : decimal(requested),date");
p=replace(p,"check(['sent','partial','overdue']",`if(quick && i.status==='paid'){
            check(cents(i.amount_due??0)===0n && cents(i.amount_paid??0)===cents(i.total),409,'Paiement existant à vérifier.');
            return {rowCount:1,invoice:i,replayed:true};
        }
        check(['sent','partial','overdue']`);
p=replace(p,'paid=cents(audit.paid), next=paid+amount;',`paid=cents(audit.paid);
        const amount=quick ? total-paid : requested;
        check(amount>0n,409,'Aucun solde à encaisser.');
        const next=paid+amount;`);
p=replace(p,'const {request_hash,...payment}=result.payment;',`if(quick) return res.json({success:true,status:inv.status,invoiceState:state(inv),replayed:result.replayed});
    const {request_hash,...payment}=result.payment;`);
const start=w.indexOf("    const statusChange=guard("), end=w.indexOf("        if (!['draft','sent','paid','overdue','cancelled']",start);
assert(start>0&&end>start&&w.slice(start,end).includes('PAYMENT_REQUIRED'),'Version invoice-writes inattendue');
w=w.slice(0,start)+`    const settle=require('./invoice-payment')(pool,undefined,true);
    const statusChange=guard(pool,'status',(db,req)=>db.query(
        'UPDATE invoices SET status=$1,updated_at=NOW() WHERE id=$2 AND user_id=$3 RETURNING id,status',
        [req.body.status,req.params.id,req.user.id]));
    router.put('/:id/status',auth,(req,res)=>{
        if(req.body?.status==='paid') return settle(req,res);
`+w.slice(end);
function block(name,next,edit){
 const a='window.'+name+' = async function', b='window.'+next+' = async function';
 const i=h.indexOf(a), j=h.indexOf(b,i);
 assert(i>=0&&j>i&&h.lastIndexOf(a)===i,name);
 const before=h.slice(i,j),after=edit(before);
 new vm.Script(after);
 h=h.slice(0,i)+after+h.slice(j);
}
block('recordPayment','createCreditNote',s=>{
 const a=s.indexOf('try {'), b=s.indexOf('const pending = window.devisPaymentsPending');
 assert(a>0&&b>a&&s.slice(a,b).includes('// } catch'));
 assert(s.slice(a+5,b).split(/\r?\n/).every(l=>!l.trim()||l.trim().startsWith('//')));
 s=s.slice(0,a)+s.slice(b);
 s=replace(s,"const amount = parseFloat(amountInput.replace(',', '.'));","const amount = amountInput.trim().replace(',', '.');");
 return replace(s,'if (isNaN(amount) || amount <= 0)',String.raw`if (!/^\d{1,10}(?:\.\d{1,2})?$/.test(amount) || Number(amount) <= 0)`);
});
block('changeInvoiceStatus','sendInvoicePeppol',s=>{
 s=replace(s,'const next = order[',"const next = ['partial','overdue'].includes(currentStatus) ? 'paid' : order[");
 s=replace(s,"if (!res.ok) throw new Error('Erreur');","if (!res.ok) { const data=await res.json(); throw new Error(data.error || 'Erreur'); }");
 return s;
});
const pos=h.indexOf('window.recordPayment = async function');
const open=h.lastIndexOf('<script',pos), close=h.indexOf('</script>',pos);
assert(open>=0&&close>pos);
new vm.Script(h.slice(h.indexOf('>',open)+1,close),{filename:'index.html (script paiements)'});
t=replace(t,'const key=uuid();',`const fast=handler(testPool,async(...args)=>events.push(args),true);
 async function settle(){
    const res={code:200,status(n){this.code=n;return this},json(body){this.body=body}};
    await fast({params:{id:'1'},user:{id:1},body:{status:'paid'}},res);
    return res;
 }
 const cash=await pay('40,00');
 assert.equal(cash.body.invoiceState.amountDue,960);
 const settlements=await Promise.all([settle(),settle()]);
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
 const key=uuid();`);
t=replace(t,'const gate = new Promise','let gate=new Promise');
t=replace(t,'if (/FOR UPDATE/i.test(cmd) && waiting < 2)','if (/FOR UPDATE/i.test(cmd) && waiting < 2 && !skipGate)');
t=replace(t,'let waiting = 0','let skipGate=true; let waiting = 0');
t=replace(t,'const settlements=','skipGate=false; const settlements=');
t=replace(t,'body:{amount,requestId}',"body:{amount,requestId,paymentMethod:'espèces'}");
for(const s of [p,w,t])new vm.Script(s);
console.log('Syntaxe vérifiée. Trois fichiers applicatifs et un test prêts.');
if(!process.argv.includes('--appliquer')){console.log('Simulation, aucun fichier modifié.');process.exit(0)}
const dir=fs.mkdtempSync(path.join(os.homedir(),'Devis-avant-paiements-'));
console.log('Sauvegarde : '+dir);
for(const f of files)fs.copyFileSync(f,path.join(dir,path.basename(f)));
try{[p,w,h,t].forEach((s,i)=>fs.writeFileSync(files[i],s))}
catch(e){files.forEach((f,i)=>fs.writeFileSync(f,old[i]));throw e}
console.log('Correctif appliqué.');
