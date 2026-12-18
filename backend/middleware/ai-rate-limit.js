const { pool } = require('../db');

function aiRateLimit(actionType, maxRequests, windowSeconds = 60) {
    if (
        !Number.isInteger(maxRequests) ||
        maxRequests <= 0 ||
        !Number.isInteger(windowSeconds) ||
        windowSeconds <= 0
    ) {
        throw new Error('Configuration du limiteur invalide.');
    }

    return async (req, res, next) => {
        try {
            const userId = req.user?.id;

            if (!userId) {
                return res.status(401).json({
                    error: 'Authentification requise.'
                });
            }

            const result = await pool.query(`
                INSERT INTO api_rate_limits (
                    user_id,
                    action_type,
                    request_count,
                    window_start
                )
                VALUES ($1, $2, 1, NOW())

                ON CONFLICT (user_id, action_type)
                DO UPDATE SET
                    request_count = CASE
                        WHEN api_rate_limits.window_start
                            <= NOW() - ($3 * INTERVAL '1 second')
                        THEN 1
                        ELSE api_rate_limits.request_count + 1
                    END,

                    window_start = CASE
                        WHEN api_rate_limits.window_start
                            <= NOW() - ($3 * INTERVAL '1 second')
                        THEN NOW()
                        ELSE api_rate_limits.window_start
                    END

                WHERE
                    api_rate_limits.request_count < $4
                    OR api_rate_limits.window_start
                        <= NOW() - ($3 * INTERVAL '1 second')

                RETURNING request_count
            `, [
                userId,
                actionType,
                windowSeconds,
                maxRequests
            ]);

            if (result.rowCount === 0) {
                res.setHeader('Retry-After', String(windowSeconds));

                return res.status(429).json({
                    error: 'Trop de demandes. Réessayez dans quelques instants.',
                    code: 'AI_RATE_LIMIT',
                    retryAfter: windowSeconds
                });
            }

            return next();

        } catch (err) {
            console.error(
                '[AI Rate Limit] Erreur :',
                err.message
            );

            return res.status(503).json({
                error: 'Service temporairement indisponible.'
            });
        }
    };
}

module.exports = { aiRateLimit };