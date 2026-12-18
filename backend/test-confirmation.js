require('dotenv').config();

const { pool } = require('./db');
const { ACTIONS } = require('./utils/assistant/actions');

async function testConfirmation() {
    try {
        const confirmationId = process.argv[2];

        if (!confirmationId) {
            throw new Error('Identifiant de confirmation manquant.');
        }

        const query = await pool.query(`
            SELECT id, user_id, status
            FROM assistant_confirmations
            WHERE id = $1
              AND action_type = 'create_quote_simple'
              AND status = 'pending'
              AND expires_at > NOW()
        `, [confirmationId]);

        if (!query.rows.length) {
            throw new Error('Confirmation indisponible.');
        }

        const userId = query.rows[0].user_id;

        console.log('Début du test simultané...');

        const results = await Promise.allSettled([
            ACTIONS.create_quote_simple.execute(
                null, userId, confirmationId
            ),
            ACTIONS.create_quote_simple.execute(
                null, userId, confirmationId
            )
        ]);

        console.dir(results, { depth: null });

        const success = results.every(
            r => r.status === 'fulfilled'
        );

        if (
            success &&
            results[0].value?.id &&
            results[0].value.id === results[1].value?.id
        ) {
            console.log('✅ Même devis retourné deux fois.');
        } else {
            console.error('❌ Test échoué, vérification nécessaire.');
            process.exitCode = 1;
        }

    } catch (err) {
        console.error('Erreur :', err.message);
        process.exitCode = 1;
    } finally {
        await pool.end();
    }
}

testConfirmation();