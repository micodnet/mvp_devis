require('dotenv').config();

const { pool } = require('./db');
const {
    nextInvoiceNumber
} = require('./utils/invoice-number');

async function test() {
    const client = await pool.connect();

    try {
        await client.query('BEGIN');

        const types = [
            'invoice',
            'invoice',
            'deposit',
            'credit_note',
            'final'
        ];

        for (const type of types) {
            const number = await nextInvoiceNumber(
                client,
                1,
                type,
                'FAC',
                '2026-12-17'
            );

            console.log(type, '→', number);
        }

        console.log('Test terminé.');

    } finally {
        try {
            await client.query('ROLLBACK');
            console.log('Compteurs restaurés.');
        } finally {
            client.release();
            await pool.end();
        }
    }
}

test().catch(err => {
    console.error(err.message);
    process.exitCode = 1;
});