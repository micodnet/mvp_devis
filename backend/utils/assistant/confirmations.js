const { pool } = require('../../db');
const { randomUUID } = require('node:crypto');

/**
 * Enregistre une proposition de Clara.
 * Expiration automatique après 15 minutes.
 */
async function createConfirmation(userId, actionType, payload) {
    if (!userId || !actionType || !payload) {
        throw new Error('Données de confirmation invalides.');
    }

    const confirmationId = randomUUID();

    const result = await pool.query(`
        INSERT INTO assistant_confirmations (
            id,
            user_id,
            action_type,
            payload
        )
        VALUES ($1, $2, $3, $4::jsonb)
        RETURNING id, expires_at
    `, [
        confirmationId,
        userId,
        actionType,
        JSON.stringify(payload)
    ]);

    return result.rows[0];
}

async function lockConfirmation(client, confirmationId, userId) {
    if (!confirmationId || typeof confirmationId !== 'string') {
        throw new Error('Identifiant de confirmation manquant.');
    }

    const result = await client.query(`
        SELECT *,
               expires_at <= clock_timestamp() AS expired
        FROM assistant_confirmations
        WHERE id = $1
          AND user_id = $2
          AND action_type = 'create_quote_simple'
        FOR UPDATE
    `, [confirmationId, userId]);

    if (result.rows.length === 0) {
        throw new Error('Confirmation introuvable.');
    }

    const confirmation = result.rows[0];

    if (confirmation.status === 'completed') {
        return {
            alreadyCompleted: true,
            result: confirmation.result
        };
    }

    if (confirmation.status !== 'pending') {
        throw new Error('Cette action est indisponible.');
    }

    if (confirmation.expired) {
        throw new Error(
            'Cette proposition a expiré. Veuillez en créer une nouvelle.'
        );
    }

    await client.query(`
        UPDATE assistant_confirmations
        SET status = 'processing'
        WHERE id = $1 AND user_id = $2
    `, [confirmationId, userId]);

    return {
        alreadyCompleted: false,
        payload: confirmation.payload
    };
}

async function completeConfirmation(
    client,
    confirmationId,
    userId,
    result
) {
    const updated = await client.query(`
        UPDATE assistant_confirmations
        SET status = 'completed',
            executed_at = NOW(),
            result = $3::jsonb
        WHERE id = $1
          AND user_id = $2
          AND status = 'processing'
    `, [
        confirmationId,
        userId,
        JSON.stringify(result)
    ]);

    if (updated.rowCount !== 1) {
        throw new Error(
            'Impossible de finaliser la confirmation.'
        );
    }
}

async function cleanupConfirmations() {
    const result = await pool.query(`
        WITH expired AS (
            SELECT id
            FROM assistant_confirmations
            WHERE
                (status = 'pending'
                    AND expires_at < NOW() - INTERVAL '24 hours')
                OR
                (status = 'cancelled'
                    AND created_at < NOW() - INTERVAL '24 hours')
                OR
                (status = 'failed'
                    AND created_at < NOW() - INTERVAL '7 days')
                OR
                (status = 'completed'
                    AND executed_at < NOW() - INTERVAL '30 days')
            ORDER BY created_at
            LIMIT 1000
            FOR UPDATE SKIP LOCKED
        )
        DELETE FROM assistant_confirmations
        WHERE id IN (SELECT id FROM expired)
    `);

    return result.rowCount;
}

module.exports = {
    createConfirmation,
    lockConfirmation,
    completeConfirmation,
    cleanupConfirmations
};