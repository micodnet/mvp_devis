'use strict';
const {createHash}=require('node:crypto');
const {withInvoiceTransaction}=require('./invoice-number');
class Refusal extends Error {
    constructor(status,message){super(message);this.status=status;}
}
function check(ok,status,message){if(!ok) throw new Refusal(status,message)}
function text(v){
    if(v==null) return null;
    check(typeof v==='string' && !v.includes('\0'),400,'Texte invalide.');
    return v.trim() || null;
}
function cents(v,input=false){
    const s=['string','number'].includes(typeof v)?String(v).trim().replace(',','.'):'';
    const match=/^(\d{1,10})(?:\.(\d{1,2}))?$/.exec(s);
    check(match,input?400:409,input?'Montant invalide.':'Solde à vérifier.');
    return BigInt(match[1])*100n+BigInt((match[2]||'').padEnd(2,'0'));
}
const decimal=n=>String(n/100n)+'.'+String(n%100n).padStart(2,'0');
function state(i){
    return {amountPaid:Number(i.amount_paid),amountDue:Number(i.amount_due),status:i.status};
}
module.exports=function payment(pool,emit=(...args)=>require('./webhooks/dispatcher').dispatchEvent(...args),quick=false){
 return async (req,res)=>{
  try {
    const id=req.params.id, uid=req.user.id, b=req.body||{};
    check(/^[1-9]\d{0,9}$/.test(id)&&Number(id)<=2147483647,400,'Identifiant invalide.');
    const key=text(b.requestId) || (quick ? require('node:crypto').randomUUID() : null);
    check(key&&/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(key),400,'Identifiant de paiement requis.');
    const requested=quick ? null : cents(b.amount,true);
    check(quick || requested>0n,400,'Montant positif requis.');
    const date=text(b.paymentDate), method=text(b.paymentMethod) || (quick ? 'manuel' : null), ref=text(b.reference), notes=text(b.notes);
    if(date){
        const d=new Date(date+'T00:00:00Z');
        check(/^[1-9]\d{3}-\d\d-\d\d$/.test(date)&&Number.isFinite(+d)&&d.toISOString().slice(0,10)===date,400,'Date invalide.');
    }
    const hash=createHash('sha256').update(JSON.stringify([quick ? 'solde' : decimal(requested),date,method,ref,notes])).digest('hex');
    const result=await withInvoiceTransaction(pool,async db=>{
        await db.query('SET TRANSACTION ISOLATION LEVEL READ COMMITTED');
        const {rows:[i]}=await db.query('SELECT * FROM invoices WHERE id=$1 AND user_id=$2 FOR UPDATE',[id,uid]);
        check(i,404,'Facture introuvable.');
        const prior=await db.query('SELECT * FROM invoice_payments WHERE invoice_id=$1 AND user_id=$2 AND request_id=$3',[id,uid,key]);
        if(prior.rowCount){
            check(prior.rows[0].request_hash===hash,409,'Identifiant déjà utilisé pour un autre paiement.');
            return {rowCount:1,payment:prior.rows[0],invoice:i,replayed:true};
        }
        if(quick && i.status==='paid'){
            check(cents(i.amount_due??0)===0n && cents(i.amount_paid??0)===cents(i.total),409,'Paiement existant à vérifier.');
            return {rowCount:1,invoice:i,replayed:true};
        }
        check(['sent','partial','overdue'].includes(i.status)&&['invoice','deposit','final'].includes(i.invoice_type)&&!i.paid_at,409,'Document non encaissable.');
        const {rows:[audit]}=await db.query(`SELECT
          COALESCE(SUM(amount),0) AS paid,
          EXISTS(SELECT 1 FROM invoices WHERE parent_invoice_id=$1 AND user_id=$2 AND invoice_type='credit_note') AS credit
          FROM invoice_payments WHERE invoice_id=$1 AND user_id=$2`,[id,uid]);
        check(!audit.credit,409,'Avoir associé. Vérifier le solde avant encaissement.');
        const total=cents(i.total), paid=cents(audit.paid);
        const amount=quick ? total-paid : requested;
        check(amount>0n,409,'Aucun solde à encaisser.');
        const next=paid+amount;
        check(paid===cents(i.amount_paid??0)&&(i.amount_due==null||cents(i.amount_due)===total-paid),409,'Historique et solde à rapprocher.');
        check(next<=total,409,'Le paiement dépasse le solde restant.');
        const p=await db.query(`INSERT INTO invoice_payments
          (user_id,invoice_id,amount,payment_date,payment_method,reference,notes,request_id,request_hash)
          VALUES ($1,$2,$3,COALESCE($4::date,CURRENT_DATE),$5,$6,$7,$8,$9) RETURNING *`,
          [uid,id,decimal(amount),date,method,ref,notes,key,hash]);
        check(p.rowCount===1,500,'Paiement non enregistré.');
        const update=await db.query(`UPDATE invoices SET amount_paid=$1, amount_due=$2,status=$3::varchar,
          paid_at=CASE WHEN $3::varchar='paid' THEN NOW() ELSE NULL END,
          payment_date=COALESCE($4::date,CURRENT_DATE),payment_method=$5,updated_at=NOW()
          WHERE id=$6 AND user_id=$7 RETURNING *`,
          [decimal(next),decimal(total-next),next===total?'paid':'partial',date,method,id,uid]);
        return {rowCount:update.rowCount,payment:p.rows[0],invoice:update.rows[0],replayed:false};
    });
    const inv=result.invoice;
    if(!result.replayed&&inv.status==='paid'){
        try{await emit(uid,'invoice.paid',{invoiceId:inv.id,invoiceNumber:inv.invoice_number,
            clientName:inv.client_name,total:Number(inv.total),amountPaid:Number(inv.amount_paid),
            currency:inv.currency||'EUR',paidAt:new Date(inv.paid_at).toISOString()})}
        catch{console.warn('Webhook invoice.paid non confirmé',inv.id)}
    }
    if(quick) return res.json({success:true,status:inv.status,invoiceState:state(inv),replayed:result.replayed});
    const {request_hash,...payment}=result.payment;
    return res.json({success:true,payment,invoiceState:state(inv),replayed:result.replayed});
  }catch(e){
    if(e instanceof Refusal)return res.status(e.status).json({error:e.message});
    console.error('Paiement',e.code);
    return res.status(500).json({error:'Paiement non confirmé. Réessayer avec le même identifiant.'});
  }
 };
};
