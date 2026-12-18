require('dotenv').config();

const { randomUUID } = require('node:crypto');
const { pool } = require('./db');
const {
    nextInvoiceNumber,
    withInvoiceTransaction
} = require('./utils/invoice-number');

const USER_ID = 1;
const TOTAL_REQUESTS = 100;
const PREFIX = 'TEST-' + randomUUID();
const ISSUE_DATE = '2026-12-17';

async function generateNumber() {
    const result = await withInvoiceTransaction(
        pool,
        async (db) => {
            const number = await nextInvoiceNumber(
                db,
                USER_ID,
                'invoice',
                PREFIX,
                ISSUE_DATE
            );

            return db.query(
                'SELECT $1::text AS number, pg_backend_pid() AS pid',
                [number]
            );
        }
    );

    return result.rows[0];
}

async function runTest() {
    try {
        console.log('=== TEST DE CONCURRENCE ===');
        console.log('Demandes :', TOTAL_REQUESTS);

        const start = Date.now();

        const results = await Promise.allSettled(
            Array.from(
                { length: TOTAL_REQUESTS },
                () => generateNumber()
            )
        );

        const duration = Date.now() - start;

        const successes = results
            .filter(r => r.status === 'fulfilled')
            .map(r => r.value);

        const errors = results.filter(
            r => r.status === 'rejected'
        );

        const numbers = successes.map(r => r.number);
        const uniqueNumbers = new Set(numbers);
        const connections = new Set(
            successes.map(r => r.pid)
        );

        const duplicates =
            numbers.length - uniqueNumbers.size;

        const missing = [];

        for (let i = 1; i <= TOTAL_REQUESTS; i++) {
            const expected =
                `${PREFIX}-${String(i).padStart(4, '0')}-2026`;

            if (!uniqueNumbers.has(expected)) {
                missing.push(i);
            }
        }

        console.log('Durée :', duration, 'ms');
        console.log('Réussites :', successes.length);
        console.log('Erreurs :', errors.length);
        console.log('Numéros uniques :', uniqueNumbers.size);
        console.log('Doublons :', duplicates);
        console.log('Numéros manquants :', missing.length);
        console.log('Connexions PostgreSQL :', connections.size);

        if (errors.length > 0) {
            console.error(
                'Première erreur :',
                errors[0].reason.message
            );
        }

        if (
            duplicates !== 0 ||
            errors.length !== 0 ||
            missing.length !== 0
        ) {
            throw new Error('Échec du test de numérotation.');
        }

        if (connections.size < 2) {
            throw new Error(
                'Une seule connexion utilisée : concurrence non démontrée.'
            );
        }

        console.log('✅ Numérotation concurrente réussie.');

        // Simulation d'une erreur après attribution
        // d'un numéro, avant validation.
        try {
            await withInvoiceTransaction(pool, async db => {
                await nextInvoiceNumber(
                    db,
                    USER_ID,
                    'invoice',
                    PREFIX,
                    ISSUE_DATE
                );

                throw new Error('ROLLBACK_TEST');
            });
        } catch (err) {
            if (err.message !== 'ROLLBACK_TEST') {
                throw err;
            }
        }

        const next = await generateNumber();

        const expectedNext =
            `${PREFIX}-0101-2026`;

        if (next.number !== expectedNext) {
            throw new Error(
                'Le numéro annulé a été consommé.'
            );
        }

        console.log('✅ Rollback réussi.');
        console.log('✅ Tous les tests sont réussis.');

    } catch (err) {
        console.error('❌', err.message);
        process.exitCode = 1;

    } finally {
        try {
            await pool.query(`
                DELETE FROM invoice_sequences
                WHERE user_id = $1
                  AND prefix = $2
                  AND fiscal_year = 2026
            `, [USER_ID, PREFIX]);

            console.log('Nettoyage du compteur de test terminé.');

        } finally {
            await pool.end();
        }
    }
}

runTest().catch(err => {
    console.error(err.message);
    process.exitCode = 1;
});