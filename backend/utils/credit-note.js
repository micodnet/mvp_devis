'use strict';
const { nextInvoiceNumber, withInvoiceTransaction } = require('./invoice-number');

class Refus extends Error {
    constructor(status, message) { super(message); this.status = status; }
}
function cents(value, input = false) {
    const s = typeof value === 'string' || typeof value === 'number'
        ? String(value).trim().replace(',', '.') : '';
    const m = /^(-?)([0-9]{1,24})(?:\.([0-9]{1,2})0*)?$/.exec(s);
    if (!m || (input && (m[1] || /\.\d{3}/.test(s)))) {
        throw new Refus(input ? 400 : 409, input ? 'Montant invalide.' : 'Montants enregistrés invalides.');
    }
    return (m[1] ? -1n : 1n) * (BigInt(m[2])*100n + BigInt((m[3] || '').padEnd(2,'0')));
}
function negative(n) {
    return n === 0n ? '0.00' : '-' + (n/100n) + '.' + String(n%100n).padStart(2,'0');
}
function split(original, previous, requested) {
    let ht = cents(original.subtotal), vat = cents(original.vat_amount);
    if (ht < 0n || vat < 0n || ht + vat !== cents(original.total))
        throw new Refus(409, 'Facture incohérente.');
    for (const note of previous) {
        const h = cents(note.subtotal), v = cents(note.vat_amount);
        if (h > 0n || v > 0n || h + v !== cents(note.total) || note.currency !== original.currency)
            throw new Refus(409, 'Avoir antérieur incohérent ou devise différente.');
        ht += h;
        vat += v;
    }
    const balance = ht + vat;
    if (ht < 0n || vat < 0n) throw new Refus(409, 'Solde incohérent.');
    if (!balance) throw new Refus(409, 'Aucun solde disponible.');
    const total = requested ?? balance;
    if (total > balance) throw new Refus(409, 'Le montant dépasse le solde disponible.');
    const net = (total * ht + balance / 2n) / balance;
    return [negative(net), negative(total-net), negative(total)];
}
module.exports = function creditNote(pool) {
    return async (req, res) => {
        try {
            const id = req.params.id, uid = req.user.id;
            if (!/^[1-9]\d{0,9}$/.test(id) || Number(id) > 2147483647)
                throw new Refus(400, 'Identifiant invalide.');
            const { reason = 'Annulation', amount, fullCredit } = req.body || {};
            if (typeof fullCredit !== 'boolean' || typeof reason !== 'string')
                throw new Refus(400, 'Préciser fullCredit (true ou false) et un motif valide.');
            const requested = fullCredit ? null : cents(amount, true);
            if (requested !== null && requested <= 0n) throw new Refus(400, 'Montant positif requis.');
            const result = await withInvoiceTransaction(pool, async db => {
                await db.query('SET TRANSACTION ISOLATION LEVEL READ COMMITTED');
                const { rows: [o] } = await db.query(
                    'SELECT * FROM invoices WHERE id=$1 AND user_id=$2 FOR UPDATE', [id,uid]);
                if (!o) throw new Refus(404, 'Facture introuvable.');
                if (o.invoice_type === 'credit_note' || ['cancelled','canceled','void'].includes(o.status))
                    throw new Refus(409, 'Document incompatible avec un avoir.');
                // Lecture distincte après acquisition du verrou. Tous les statuts sont réservés.
                const { rows } = await db.query(
                    `SELECT subtotal,vat_amount,total,currency FROM invoices
                     WHERE parent_invoice_id=$1 AND user_id=$2 AND invoice_type='credit_note'`, [id,uid]);
                const [ht,vat,ttc] = split(o,rows,requested);
                const date = new Date().toISOString().slice(0,10);
                const number = await nextInvoiceNumber(db,uid,'credit_note','AV',date);
                const label = 'Avoir sur facture ' + o.invoice_number;
                // Une ligne d'ajustement négative, exprimée en HT.
                const items = [{name:label,qty:1,unitPrice:Number(ht),total:Number(ht)}];
                if (cents(items[0].total) !== cents(ht)) throw new Refus(409,'Montant hors précision.');
                return db.query(`INSERT INTO invoices
                    (user_id,invoice_number,invoice_type,parent_invoice_id,issue_date,due_date,
                     subtotal,vat_amount,total,vat_regime,status,items,client_id,client_name,
                     client_address,client_vat,client_email,notes,amount_due,currency,exchange_rate)
                    VALUES ($1,$2,'credit_note',$3,$4,$4,$5,$6,$7,$8,'draft',$9,$10,$11,
                            $12,$13,$14,$15,$7,$16,$17) RETURNING *`,
                    [uid,number,id,date,ht,vat,ttc,o.vat_regime,JSON.stringify(items),
                     o.client_id,o.client_name,o.client_address,o.client_vat,o.client_email,
                     label+' : '+reason.trim(),o.currency,o.exchange_rate]);
            });
            return res.json({success:true,creditNote:result.rows[0]});
        } catch (e) {
            if (e instanceof Refus) return res.status(e.status).json({error:e.message});
            console.error('Erreur credit-note',e.code);
            return res.status(500).json({error:'Création de l’avoir impossible.'});
        }
    };
};
