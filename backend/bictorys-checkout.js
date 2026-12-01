/**
 * Module d'intégration Checkout Bictorys API v1 pour SunuSchool Express
 * Création de session de paiement sécurisée (Hosted Checkout : Wave, Orange Money, Free Money, Carte).
 * Documentation officielle : https://docs.bictorys.com/docs/integration
 */

const BICTORYS_API_TEST = 'https://api.test.bictorys.com';
const BICTORYS_API_PROD = 'https://api.bictorys.com';

function normalizeSenegalPhone(phone) {
  const digits = String(phone || '').replace(/[^0-9]/g, '');
  if (!digits) return '+221770000000';
  if (digits.startsWith('221') && digits.length >= 12) return `+${digits}`;
  if (digits.length === 9) return `+221${digits}`;
  return phone.startsWith('+') ? phone : `+${digits}`;
}

/**
 * Prépare et appelle l'API Bictorys (POST /pay/v1/charges) pour générer un lien de paiement hébergé.
 * @param {Object} attempt - Paramètres du paiement ({ mode, request, session })
 * @param {Function} saveSession - Callback pour persister l'identifiant de charge en base
 * @returns {Promise<Object>} Session créée ({ id, checkoutUrl, provider, mode })
 */
async function createBictorysCheckout(attempt, saveSession) {
  if (attempt.session) {
    return { status: 200, data: attempt.session };
  }

  const apiKey = process.env.BICTORYS_API_KEY || process.env.BICTORYS_SECRET_KEY;
  if (!apiKey) {
    return {
      status: 503,
      error: {
        code: 'BICTORYS_NOT_CONFIGURED',
        message: 'La clé BICTORYS_API_KEY n\'est pas configurée dans les variables d\'environnement du serveur.'
      }
    };
  }

  const mode = String(attempt.mode || process.env.BICTORYS_MODE || 'test').toLowerCase();
  const isProd = mode === 'prod' || mode === 'production' || mode === 'live';
  const baseUrl = isProd ? BICTORYS_API_PROD : BICTORYS_API_TEST;

  const reqData = attempt.request || {};
  const payload = {
    amount: Number(reqData.amount) || 5000,
    currency: reqData.currency || 'XOF',
    paymentReference: reqData.reference,
    successRedirectUrl: reqData.successUrl,
    errorRedirectUrl: reqData.cancelUrl,
    orderDetails: [
      {
        name: reqData.title || 'Adhésion SunuSchool Express',
        price: Number(reqData.amount) || 5000,
        quantity: 1
      }
    ],
    customerObject: {
      name: reqData.customerName || 'Direction Établissement',
      phone: normalizeSenegalPhone(reqData.customerPhone),
      email: reqData.customerEmail || 'direction@sunuschoolexpress.com',
      country: reqData.country || 'SN'
    }
  };

  try {
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 12000);

    const response = await fetch(`${baseUrl}/pay/v1/charges`, {
      method: 'POST',
      headers: {
        'X-Api-Key': apiKey,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify(payload),
      signal: controller.signal
    });

    clearTimeout(timeoutId);

    const result = await response.json().catch(() => null);

    if (!response.ok) {
      const code = result?.error?.code || result?.code || 'BICTORYS_UNAVAILABLE';
      const message = result?.error?.message || result?.message || 'Erreur lors de l\'initialisation du paiement Bictorys.';
      return {
        status: [401, 403].includes(response.status) ? 503 : response.status,
        error: { code, message }
      };
    }

    const checkoutUrl = result?.link || result?.redirectUrl || result?.checkoutUrl || result?.data?.link || result?.data?.redirectUrl;
    const chargeId = String(result?.chargeId || result?.id || result?.data?.chargeId || result?.data?.id || reqData.reference || '');

    if (!checkoutUrl || typeof checkoutUrl !== 'string' || !/^https?:\/\//i.test(checkoutUrl)) {
      console.warn('[BICTORYS CHECKOUT] Réponse inattendue du serveur Bictorys:', result);
      return {
        status: 502,
        error: {
          code: 'INVALID_BICTORYS_RESPONSE',
          message: 'Réponse inattendue de l\'API Bictorys (lien de paiement manquant).'
        }
      };
    }

    const session = {
      id: chargeId,
      checkoutUrl,
      provider: 'BICTORYS',
      mode: isProd ? 'production' : 'test'
    };

    if (typeof saveSession === 'function') {
      await saveSession(session);
    }

    return { status: 201, data: session };
  } catch (err) {
    console.error('[BICTORYS CHECKOUT] Échec de communication:', err.message);
    return {
      status: 503,
      error: {
        code: 'BICTORYS_UNREACHABLE',
        message: 'Délai d\'attente dépassé ou coupure réseau vers Bictorys.'
      }
    };
  }
}

module.exports = {
  createBictorysCheckout
};
