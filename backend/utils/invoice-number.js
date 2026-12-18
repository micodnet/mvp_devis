// Générateur centralisé de numéros de factures

async function nextInvoiceNumber(
    client,
    userId,
    invoiceType = 'invoice',
    customPrefix = 'FAC',
    issueDate = new Date().toISOString().slice(0, 10)
) {
    if (!client || typeof client.query !== 'function') {
        throw new Error('Connexion PostgreSQL invalide.');
    }

    if (!userId) {
        throw new Error('Utilisateur invalide.');
    }

    const prefixes = {
        invoice: customPrefix || 'FAC',
        credit_note: 'AV',
        deposit: 'DEP',
        final: 'FIN'
    };

    if (!Object.hasOwn(prefixes, invoiceType)) {
        throw new Error('Type de facture invalide.');
    }

    const prefix = String(prefixes[invoiceType]).trim();

    if (!prefix) {
        throw new Error('Préfixe de facture invalide.');
    }

    if (!/^\d{4}-\d{2}-\d{2}$/.test(issueDate)) {
        throw new Error('Date de facture invalide.');
    }

    const year = Number(issueDate.slice(0, 4));

    const result = await client.query(`
        INSERT INTO invoice_sequences (
            user_id,
            prefix,
            fiscal_year,
            last_number,
            updated_at
        )
        VALUES ($1, $2, $3, 1, NOW())

        ON CONFLICT (user_id, prefix, fiscal_year)
        DO UPDATE SET
            last_number = invoice_sequences.last_number + 1,
            updated_at = NOW()

        RETURNING last_number
    `, [userId, prefix, year]);

    const number = result.rows[0].last_number;

    return `${prefix}-${String(number).padStart(4, '0')}-${year}`;
}

async function withInvoiceTransaction(pool, work) {
    const db = await pool.connect();
    let discard = false;

    try {
        await db.query('BEGIN');

        const result = await work(db);

        if (result?.rowCount !== 1) {
            throw new Error(
                'Insertion de facture incomplète.'
            );
        }

        await db.query('COMMIT');

        return result;

    } catch (error) {
        try {
            await db.query('ROLLBACK');
        } catch {
            discard = true;
        }

        throw error;

    } finally {
        db.release(discard);
    }
}

module.exports = {
    nextInvoiceNumber,
    withInvoiceTransaction
};