const crypto = require('crypto');

/**
 * Vérifie l'en-tête X-Secret-Key d'un webhook Bictorys en temps constant
 * Documentation officielle : https://docs.bictorys.com
 * @param {string} secret - Secret configuré côté dashboard Bictorys (BICTORYS_WEBHOOK_SECRET)
 * @param {string} headerSecret - Valeur reçue dans l'en-tête HTTP X-Secret-Key
 * @returns {boolean}
 */
function verifyBictorysSecret(secret, headerSecret) {
  if (!secret || !headerSecret || typeof secret !== 'string' || typeof headerSecret !== 'string') {
    return false;
  }

  const expected = Buffer.from(secret.trim(), 'utf8');
  const received = Buffer.from(headerSecret.trim(), 'utf8');

  if (expected.length === 0 || expected.length !== received.length) {
    return false;
  }

  return crypto.timingSafeEqual(received, expected);
}

/**
 * Normalise la structure d'événement webhook Bictorys
 * @param {Object} payload
 */
function parseBictorysWebhookEvent(payload) {
  if (!payload || typeof payload !== 'object') return null;

  const data = (payload.data && typeof payload.data === 'object') ? payload.data : payload;
  const eventName = String(payload.event || payload.type || '').toLowerCase().trim();
  const statusRaw = String(data.status || payload.status || '').toLowerCase().trim();

  const isSuccess =
    eventName === 'charge.successful' ||
    eventName === 'payment.succeeded' ||
    statusRaw === 'succeeded' ||
    statusRaw === 'success' ||
    statusRaw === 'succès' ||
    statusRaw === 'paid';

  const chargeId = String(data.id || data.chargeId || data.transactionId || payload.id || '');
  const reference = String(
    data.paymentReference ||
    payload.paymentReference ||
    data.merchantReference ||
    payload.merchantReference ||
    data.reference ||
    ''
  ).trim();

  const amount = Number(data.amount ?? payload.amount ?? 0);
  const currency = String(data.currency || payload.currency || 'XOF').toUpperCase();
  const paymentType = String(data.paymentType || data.payment_type || data.operator || 'Wave / OM').trim();
  const eventId = String(payload.id || `${eventName || statusRaw}:${chargeId || reference}`);

  return {
    eventId,
    eventName,
    statusRaw,
    isSuccess,
    chargeId,
    reference,
    amount,
    currency,
    paymentType,
    customer: data.customerObject || data.customer || {}
  };
}

module.exports = {
  verifyBictorysSecret,
  parseBictorysWebhookEvent
};
