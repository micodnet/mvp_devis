const { pool } = require('../db');
const { randomUUID } = require('node:crypto');

async function acquireSlot(userId, actionType) {
    const requestId = randomUUID();

    const result = await pool.query(`
        INSERT INTO ai_active_requests (
            user_id,
            action_type,
            request_id,
            started_at,
            expires_at
        )
        VALUES (
            $1, $2, $3,
            NOW(),
            NOW() + INTERVAL '120 seconds'
        )

        ON CONFLICT (user_id, action_type)
        DO UPDATE SET
            request_id = EXCLUDED.request_id,
            started_at = NOW(),
            expires_at = NOW() + INTERVAL '120 seconds'

        WHERE ai_active_requests.expires_at <= NOW()

        RETURNING request_id
    `, [userId, actionType, requestId]);

    return result.rowCount === 1 ? requestId : null;
}

async function releaseSlot(userId, actionType, requestId) {
    await pool.query(`
        DELETE FROM ai_active_requests
        WHERE user_id = $1
          AND action_type = $2
          AND request_id = $3
    `, [userId, actionType, requestId]);
}

module.exports = {
    acquireSlot,
    releaseSlot
};