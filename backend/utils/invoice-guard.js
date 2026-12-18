'use strict';
const {withInvoiceTransaction} = require('./invoice-number');

class Refusal extends Error {
    constructor(status, message) { super(message); this.status = status; }
}

module.exports = function guard(pool, action, handler) {
    if (!['edit','delete','status'].includes(action)) throw Error('Action inconnue');
    return async (req,res) => {
        const id = req.params.id;
        if (!/^[1-9]\d{0,9}$/.test(id) || Number(id)>2147483647)
            return res.status(400).json({error:'Identifiant invalide.'});
        try {
            const result = await withInvoiceTransaction(pool, async db => {
                await db.query('SET TRANSACTION ISOLATION LEVEL READ COMMITTED');
                const params = [id,req.user.id];
                const {rows:[doc]} = await db.query(
                    'SELECT * FROM invoices WHERE id=$1 AND user_id=$2 FOR UPDATE',params);
                if (!doc) throw new Refusal(404,'Facture introuvable.');
                const credit = doc.invoice_type === 'credit_note';
                const target = req.body?.status;
                // if (action === 'status') {
                //     if (target === doc.status) return {rowCount:1,rows:[doc]};
                //     if (target === 'draft' || ['paid','cancelled'].includes(doc.status))
                //         throw new Refusal(409,'Transition de statut interdite.');
                //     if (credit && ['paid','overdue','cancelled'].includes(target))
                //         throw new Refusal(409,'Statut interdit pour un avoir.');
                // } else {
                if (action === 'status') {
                    // Autoriser les changements manuels de statut
                    if (target === doc.status) {
                        return { rowCount: 1, rows: [doc] };
                    }

                    // Conserver les protections spécifiques aux avoirs
                    if (credit && ['paid','overdue','cancelled'].includes(target)) {
                        throw new Refusal(409, 'Statut interdit pour un avoir.');
                    }
                } else {
                    if (doc.status !== 'draft' || (action === 'edit' && (credit || ['deposit','final'].includes(doc.invoice_type))))
                        throw new Refusal(409,'Modification ou suppression interdite.');
                }
                if (action !== 'status' || target === 'cancelled') {
                    if (doc.paid_at || Number(doc.amount_paid || 0) !== 0 ||
                        doc.peppol_sent_at || doc.peppol_order_id)
                        throw new Refusal(409,'Document transmis ou paiement enregistré.');
                    const {rows:[links]} = await db.query(
                        `SELECT EXISTS (SELECT 1 FROM invoices WHERE parent_invoice_id=$1)
                         OR EXISTS (SELECT 1 FROM invoice_payments WHERE invoice_id=$1)
                         AS blocked`,[id]);
                    if (links.blocked) throw new Refusal(409,'Document lié à une facture, un avoir ou un paiement.');
                }
                return handler(db,req,doc);
            });
            return res.json(action === 'status' ? {success:true,status:result.rows[0].status} : {success:true});
        } catch(e) {
            if (e instanceof Refusal) return res.status(e.status).json({error:e.message});
            console.error('invoice-guard',action,e.code);
            return res.status(500).json({error:'Opération impossible.'});
        }
    };
};
