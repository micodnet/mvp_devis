const crypto = require('crypto');
const { prisma } = require('../services/prisma');

/**
 * Génère une nouvelle API key. Retourne la clé en clair (à afficher UNE fois)
 * et l'enregistre hashée en base.
 */
async function createApiKey({ userId, name, scopes = [] }) {
  const raw = `sk_${crypto.randomBytes(32).toString('hex')}`;
  const hashedKey = crypto.createHash('sha256').update(raw).digest('hex');
  const prefix = raw.slice(0, 11);

  const record = await prisma.apiKey.create({
    data: { hashedKey, prefix, name, userId, scopes },
  });

  return { raw, record };
}

/**
 * Retrouve l'utilisateur associé à une clé en clair, ou null.
 * Met à jour lastUsedAt en passant.
 */
async function resolveApiKey(rawKey) {
  const hashed = crypto.createHash('sha256').update(rawKey).digest('hex');
  const apiKey = await prisma.apiKey.findUnique({
    where: { hashedKey: hashed },
    include: { user: true },
  });
  if (!apiKey || apiKey.revokedAt) return null;

  // Fire-and-forget, ne bloque pas la requête
  prisma.apiKey
    .update({ where: { id: apiKey.id }, data: { lastUsedAt: new Date() } })
    .catch(() => {});

  return apiKey;
}

module.exports = { createApiKey, resolveApiKey }