'use strict';
const guard = require('./invoice-guard');
module.exports = function register(router,pool,auth,role,calculate) {
    const edit = guard(pool,'edit',(db,req)=>{
        const {items,client,vatRegime,dueDate,notes}=req.body;
        const {subtotal,vatAmount,total}=req.invoiceTotals;
        return db.query(`UPDATE invoices SET items=$1,subtotal=$2,vat_amount=$3,total=$4,
            vat_regime=$5,due_date=$6,client_name=$7,client_address=$8,client_vat=$9,
            client_email=$10,notes=$11,amount_due=$4,updated_at=NOW()
            WHERE id=$12 AND user_id=$13 RETURNING id`,
            [JSON.stringify(items),subtotal,vatAmount,total,vatRegime,dueDate,
             client?.name || null,client?.address || null,client?.vat || null,
             client?.email || null,notes || null,req.params.id,req.user.id]);
    });
    router.put('/:id',auth,(req,res)=>{
        const {items,vatRegime,vatRate}=req.body || {};
        if (!Array.isArray(items) || !items.length)
            return res.status(400).json({error:'Au moins un article est requis.'});
        try {
            const totals=calculate(items,vatRegime,vatRate);
            totals.items.forEach((v,i)=>Object.assign(items[i],v));
            req.invoiceTotals=totals;
        } catch(e) {
            return res.status(400).json({error:'Calcul invalide.',code:'INVALID_INVOICE_CALCULATION'});
        }
        return edit(req,res);
    });
    const settle=require('./invoice-payment')(pool,undefined,true);
    const statusChange=guard(pool,'status',(db,req)=>db.query(
        'UPDATE invoices SET status=$1,updated_at=NOW() WHERE id=$2 AND user_id=$3 RETURNING id,status',
        [req.body.status,req.params.id,req.user.id]));
    router.put('/:id/status',auth,(req,res)=>{
        if(req.body?.status==='paid') return settle(req,res);
        if (!['draft','sent','paid','overdue','cancelled'].includes(req.body?.status))
            return res.status(400).json({error:'Statut invalide.'});
        return statusChange(req,res);
    });
    router.delete('/:id',auth,role('owner','admin'),guard(pool,'delete',(db,req)=>
        db.query('DELETE FROM invoices WHERE id=$1 AND user_id=$2 RETURNING id',[req.params.id,req.user.id])));
};
