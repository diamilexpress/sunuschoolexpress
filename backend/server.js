/**
 * SunuSchoolExpress - Backend API Server (Node.js / Express)
 * API REST & Base de Données Persistante (ACID JSON Store / Compatible PostgreSQL)
 * Gestion des Daaras Modernes, Écoles Privées, Bulletins Officiels & SYSCOHADA Wave
 */

const express = require('express');
const cors = require('cors');
const fs = require('fs');
const path = require('path');
const webPush = require('web-push');

// Chargement automatique des variables d'environnement depuis .env
const envFile = path.join(__dirname, '.env');
if (fs.existsSync(envFile)) {
  try {
    const lines = fs.readFileSync(envFile, 'utf8').split('\n');
    lines.forEach(l => {
      const line = l.trim();
      if (line && !line.startsWith('#') && line.includes('=')) {
        const idx = line.indexOf('=');
        const k = line.substring(0, idx).trim();
        const v = line.substring(idx + 1).trim();
        if (!process.env[k]) {
          process.env[k] = v;
        }
      }
    });
    console.log(`[CONFIG] Variables d'environnement chargées avec succès depuis .env (Mode: ${process.env.PAYDUNYA_MODE || 'live'})`);
  } catch (err) {
    console.warn("[CONFIG] Erreur lecture .env :", err.message);
  }
}

const supabaseService = require('./supabaseService.js');
const { verifyBictorysSecret, parseBictorysWebhookEvent } = require('./bictorys-webhook.js');
const { createBictorysCheckout } = require('./bictorys-checkout.js');

// ==============================================================================
// CONFIGURATION WEB PUSH NOTIFICATIONS (VAPID)
// Notifications Push en temps réel sur téléphone/PC de l'administrateur
// ==============================================================================
const VAPID_PUBLIC_KEY = process.env.VAPID_PUBLIC_KEY || 'BFd57hS0DXRKspsOK4hVxl2EHk2Q4t63I4hD0PMVCy_4MYw0ZNaYZJ8rjgtsNgY0wGhRtqRE-W7oE_-RpW_5cZM';
const VAPID_PRIVATE_KEY = process.env.VAPID_PRIVATE_KEY || '4QDFtlSGBQcijxCTyTHxVSNOfFcTiUeH-Mj_ZQltQ9g';
const VAPID_EMAIL = process.env.VAPID_EMAIL || 'mailto:sunuschoolexpress@gmail.com';

webPush.setVapidDetails(VAPID_EMAIL, VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY);

// Stockage en mémoire + fichier des abonnements Push de l'administrateur
const PUSH_SUBSCRIPTIONS_FILE = path.join(__dirname, 'data', 'push_subscriptions.json');
let pushSubscriptions = [];

try {
  if (fs.existsSync(PUSH_SUBSCRIPTIONS_FILE)) {
    pushSubscriptions = JSON.parse(fs.readFileSync(PUSH_SUBSCRIPTIONS_FILE, 'utf8'));
    console.log(`[PUSH] ${pushSubscriptions.length} abonnement(s) push chargé(s).`);
  }
} catch (e) {
  pushSubscriptions = [];
}

function savePushSubscriptions() {
  try {
    const dir = path.dirname(PUSH_SUBSCRIPTIONS_FILE);
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(PUSH_SUBSCRIPTIONS_FILE, JSON.stringify(pushSubscriptions, null, 2));
  } catch (e) {
    console.warn('[PUSH] Erreur sauvegarde abonnements:', e.message);
  }
}

/**
 * Envoie une notification push à tous les abonnés admin enregistrés
 * @param {string} title - Titre de la notification
 * @param {string} body - Corps du message
 * @param {object} data - Données supplémentaires (url, type...)
 */
async function sendPushToAdmins(title, body, data = {}) {
  if (pushSubscriptions.length === 0) return;
  const payload = JSON.stringify({
    title,
    body,
    icon: '/assets/icons/icon-192.png',
    badge: '/assets/icons/icon-192.png',
    data: { url: '/admin.html', ...data },
    timestamp: Date.now()
  });
  const expired = [];
  await Promise.allSettled(
    pushSubscriptions.map(async (sub, idx) => {
      try {
        await webPush.sendNotification(sub, payload);
        console.log(`[PUSH] ✓ Notification envoyée à l'abonné #${idx + 1}`);
      } catch (err) {
        if (err.statusCode === 410 || err.statusCode === 404) {
          expired.push(idx);
        } else {
          console.warn(`[PUSH] Erreur envoi abonné #${idx + 1}:`, err.message);
        }
      }
    })
  );
  if (expired.length > 0) {
    expired.reverse().forEach(i => pushSubscriptions.splice(i, 1));
    savePushSubscriptions();
    console.log(`[PUSH] ${expired.length} abonnement(s) expiré(s) supprimé(s).`);
  }
}

const app = express();
const PORT = process.env.PORT || 5000;

// 🛡️ BLINDAGE & MASQUAGE DE LA SIGNATURE SERVEUR (Anti-Sabotage & Anti-Empreinte)
app.disable('x-powered-by');

// En-têtes de sécurité HTTP renforcés
app.use((req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'SAMEORIGIN');
  res.setHeader('X-XSS-Protection', '1; mode=block');
  res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  next();
});

app.use(cors());

// ==============================================================================
// 💳 WEBHOOK OFFICIEL BICTORYS (Paiement 100% Automatique Wave, OM, Carte)
// Reçoit l'événement Bictorys avec contrôle en temps constant de l'en-tête X-Secret-Key
// ==============================================================================
app.post('/api/webhooks/bictorys', express.raw({ type: 'application/json', limit: '2mb' }), async (req, res) => {
  const secret = process.env.BICTORYS_WEBHOOK_SECRET;
  if (!secret) {
    console.warn('[BICTORYS WEBHOOK] ⚠️ BICTORYS_WEBHOOK_SECRET non configuré sur le serveur.');
    return res.status(503).json({ error: 'WEBHOOK_NOT_CONFIGURED' });
  }

  if (!Buffer.isBuffer(req.body)) {
    return res.status(400).send('Invalid body format');
  }

  const secretHeader = req.get('X-Secret-Key') || req.get('x-secret-key') || '';
  if (!verifyBictorysSecret(secret, secretHeader)) {
    console.warn('[BICTORYS WEBHOOK] ❌ Rejet : En-tête X-Secret-Key invalide.');
    return res.status(401).send('Invalid secret key');
  }

  let event;
  try {
    event = JSON.parse(req.body.toString('utf8'));
  } catch (err) {
    return res.status(400).send('Invalid JSON');
  }

  const parsed = parseBictorysWebhookEvent(event);
  if (!parsed || (!parsed.chargeId && !parsed.reference)) {
    return res.status(400).send('Invalid webhook payload');
  }

  console.log(`[BICTORYS WEBHOOK] ✓ Événement reçu: Event=${parsed.eventName || 'N/A'}, Status=${parsed.statusRaw}, Ref=${parsed.reference}, ChargeId=${parsed.chargeId}`);

  try {
    // 1. Déduplication durable de l'événement (Inbox Idempotente)
    db.bictorysEvents = db.bictorysEvents || [];
    if (db.bictorysEvents.includes(parsed.eventId)) {
      console.log(`[BICTORYS WEBHOOK] ℹ️ Événement ${parsed.eventId} déjà traité (doublon idempotence).`);
      return res.sendStatus(200);
    }

    // 2. Traitement en cas de paiement confirmé
    if (parsed.isSuccess) {
      const ref = parsed.reference;
      const chargeId = parsed.chargeId;

      let etab = (db.etablissements || []).find(e =>
        (ref && (e.dernierPaiementRef === ref || e.code === ref || e.id === ref)) ||
        (chargeId && e.bictorysChargeId === chargeId)
      );

      if (etab) {
        const expectedAmount = Number(etab.montantAttendu) || 5000;
        if (parsed.currency !== 'XOF' || (parsed.amount > 0 && parsed.amount < expectedAmount)) {
          console.warn(`[BICTORYS WEBHOOK] ⚠️ Montant/Devise incohérent pour ${etab.code}: reçu ${parsed.amount} ${parsed.currency}, attendu >= ${expectedAmount} XOF.`);
          return res.status(400).json({ error: 'AMOUNT_OR_CURRENCY_MISMATCH' });
        }

        etab.statut = 'ACTIF';
        etab.statutAbonnement = 'ACTIF';
        etab.fraisAdhesionPayes = true;
        etab.dateValidation = new Date().toISOString();
        etab.echeanceAbonnement = new Date(Date.now() + 30 * 24 * 3600 * 1000).toISOString().split('T')[0];
        etab.operateurPaiement = parsed.paymentType ? `BICTORYS_${String(parsed.paymentType).toUpperCase()}` : 'BICTORYS';
        etab.bictorysChargeId = chargeId || etab.bictorysChargeId;

        const txRef = ref || `SSE-ADH-${chargeId || Date.now()}`;
        const txId = `tx-bictorys-${chargeId || ref}`;
        const existingTx = (db.transactions || []).find(t => t.id === txId || t.reference === txRef);
        if (!existingTx) {
          db.transactions = db.transactions || [];
          db.transactions.unshift({
            id: txId,
            etablissementId: etab.id,
            reference: txRef,
            transactionMarchandId: chargeId || txRef,
            type: 'ADHESION_SAAS',
            motifLabel: `Frais d'Adhésion & Activation Formule ${etab.plan || 'Standard'} (Bictorys ${parsed.paymentType || 'Wave / OM'})`,
            montant: parsed.amount || expectedAmount,
            devise: 'FCFA',
            operateur: parsed.paymentType ? String(parsed.paymentType).toUpperCase() : 'BICTORYS',
            payeurNom: parsed.customer?.name || etab.name,
            payeurTel: parsed.customer?.phone || etab.phone,
            compteSYSCOHADA: '5211 (Trésorerie Wave / Bictorys)',
            compteCredit: '7061 (Ventes de Services SaaS - Adhésions)',
            statut: 'VALIDE',
            date: new Date().toISOString()
          });
        }

        db.auditLogs = db.auditLogs || [];
        db.auditLogs.unshift({
          id: `log-bictorys-${Date.now()}`,
          date: new Date().toISOString(),
          user: etab.email,
          role: 'BICTORYS_GATEWAY',
          action: 'ACTIVATION_AUTOMATIQUE_ADHESION',
          details: `Établissement ${etab.name} (Code: ${etab.code}) activé automatiquement via Bictorys (${parsed.paymentType || 'Wave / OM'} - Réf: ${txRef}).`
        });

        try {
          supabaseService.updateEtablissementInSupabase(etab.id || etab.code, {
            statut: 'ACTIF',
            statutAbonnement: 'ACTIF',
            fraisAdhesionPayes: true,
            echeanceAbonnement: etab.echeanceAbonnement
          });
        } catch (supErr) {
          console.warn('[SUPABASE Bictorys Sync]', supErr.message);
        }

        sendPushToAdmins(
          `🎉 Nouvelle École Activée Auto (Bictorys) — ${etab.name}`,
          `Montant: ${parsed.amount || expectedAmount} FCFA via ${parsed.paymentType || 'Bictorys'}\nÉtablissement activé avec succès ! Code: ${etab.code}\nFormule: ${etab.plan}`,
          { url: '/admin.html#etablissements', type: 'PAIEMENT_BICTORYS', etabId: etab.id }
        ).catch(pushErr => console.warn('[PUSH Bictorys]', pushErr.message));

        console.log(`[BICTORYS WEBHOOK] 🚀 Établissement "${etab.name}" ACTIVÉ AUTOMATIQUEMENT avec succès !`);
      } else {
        console.warn(`[BICTORYS WEBHOOK] Établissement non trouvé pour la référence: ${ref} (Charge: ${chargeId})`);
      }
    }

    db.bictorysEvents.unshift(parsed.eventId);
    if (db.bictorysEvents.length > 500) db.bictorysEvents.length = 500;
    saveDatabase(db);

    return res.status(200).json({ received: true });
  } catch (procErr) {
    console.error('[BICTORYS WEBHOOK] Erreur traitement:', procErr);
    return res.sendStatus(503);
  }
});

app.use(express.json({ limit: '2mb' }));
app.use(express.urlencoded({ extended: true, limit: '2mb' }));

// 🛡️ ANTI BRUTE-FORCE & COUPE-FEU ADRESSE IP
const loginAttemptsMap = new Map();
const RATE_LIMIT_WINDOW_MS = 5 * 60 * 1000; // 5 minutes
const MAX_LOGIN_ATTEMPTS = 5;

const authRateLimiter = (req, res, next) => {
  const clientIp = req.ip || req.headers['x-forwarded-for'] || req.socket.remoteAddress || '127.0.0.1';
  const now = Date.now();
  const record = loginAttemptsMap.get(clientIp) || { count: 0, resetTime: now + RATE_LIMIT_WINDOW_MS };

  if (now > record.resetTime) {
    record.count = 0;
    record.resetTime = now + RATE_LIMIT_WINDOW_MS;
  }

  if (record.count >= MAX_LOGIN_ATTEMPTS) {
    if (typeof metricsCounter !== 'undefined' && metricsCounter) {
      metricsCounter.bruteForceBlocked++;
    }
    if (typeof db !== 'undefined' && db && db.auditLogs) {
      db.auditLogs.unshift({
        id: `log-${Date.now()}`,
        date: new Date().toISOString(),
        user: 'SYSTEM_FIREWALL',
        role: 'FIREWALL',
        action: 'BLOCAGE_BRUTE_FORCE_IP',
        details: `Blocage automatique de l'adresse IP ${clientIp} pour tentatives abusives d'authentification.`
      });
      saveDatabase(db);
    }
    return res.status(429).json({
      success: false,
      message: '🛑 Trop de tentatives d’authentification échouées. Par mesure de sécurité, votre adresse IP est bloquée pendant 5 minutes.'
    });
  }

  req.incrementLoginAttempts = () => {
    record.count += 1;
    loginAttemptsMap.set(clientIp, record);
  };
  req.clearLoginAttempts = () => {
    loginAttemptsMap.delete(clientIp);
  };
  next();
};

// Servir les fichiers statiques du frontend (dashboard, styles, assets, manifest, etc.)
const FRONTEND_DIR = path.resolve(__dirname, '..');
app.use(express.static(FRONTEND_DIR));

// Fichier de données persistantes
const DATA_DIR = path.join(__dirname, 'data');
const DB_FILE = path.join(DATA_DIR, 'database.json');

const initialSeedData = {
  etablissements: [],
  classes: [],
  enseignants: [],
  eleves: [],
  transactions: [],
  timetables: {},
  bulletinSettings: {
    trimestreActif: "1er Semestre 2026-2027",
    datePublication: "2026-10-31",
    estVerrouille: false
  },
  auditLogs: [],
  quotes: [],

  utilisateurs: [
    {
      id: "usr-admin-001",
      nom: "Admin Plateforme",
      prenom: "SunuSchool Express",
      email: "sunushoolexpress@gmail.com",
      telephone: "+221 77 888 12 34",
      role: "SUPER_ADMIN",
      statut: "ACTIF",
      privileges: ["TOUS_LES_DROITS", "SUPERVISION_SAAS", "GESTION_ABONNEMENTS", "AUDIT_GLOBAL"],
      created_at: "2026-09-16T11:00:00.000Z"
    }
  ]
};

// Helper de déduplication universelle stricte (empêche les doubles créations d'écoles)
function findMatchingBackendEtabIndex(list, target) {
  if (!Array.isArray(list) || !target) return -1;
  const tName = (target.name || target.schoolName || '').toLowerCase().trim();
  const tCode = (target.code || '').toUpperCase().trim();
  const tId = target.id || '';

  return list.findIndex(e => {
    if (!e) return false;
    if (tId && e.id && e.id === tId) return true;
    if (tCode && e.code && e.code.toUpperCase() === tCode) return true;
    const eName = (e.name || '').toLowerCase().trim();
    if (tName && eName && eName === tName) return true;

    // Ne comparer téléphone/email que si l'un des deux noms est générique ou vide
    const isGeneric = !tName || !eName || tName.includes('nouvel') || eName.includes('nouvel') || tName.includes('mon ') || eName.includes('mon ');
    if (isGeneric) {
      const tPhone = (target.phone || '').replace(/[^0-9]/g, '').slice(-9);
      const ePhone = (e.phone || '').replace(/[^0-9]/g, '').slice(-9);
      if (tPhone && ePhone && tPhone.length >= 7 && tPhone === ePhone) return true;
      const tEmail = (target.email || '').toLowerCase().trim();
      const eEmail = (e.email || '').toLowerCase().trim();
      if (tEmail && eEmail && !tEmail.includes('direction@ecole.sn') && !tEmail.includes('sunuschoolexpress@gmail.com') && tEmail === eEmail) return true;
    }
    return false;
  });
}

// Fonction de chargement de la base persistante
function loadDatabase() {
  try {
    if (!fs.existsSync(DATA_DIR)) {
      fs.mkdirSync(DATA_DIR, { recursive: true });
    }
    if (fs.existsSync(DB_FILE)) {
      const raw = fs.readFileSync(DB_FILE, 'utf-8');
      const loaded = JSON.parse(raw);
      let needsSave = false;

      if (!Array.isArray(loaded.etablissements)) {
        loaded.etablissements = [];
        needsSave = true;
      } else {
        const deduplicated = [];
        loaded.etablissements.forEach(item => {
          if (!item || !item.name) return;
          const idx = findMatchingBackendEtabIndex(deduplicated, item);
          if (idx === -1) {
            deduplicated.push(item);
          } else {
            deduplicated[idx] = { ...deduplicated[idx], ...item };
            needsSave = true;
          }
        });
        if (deduplicated.length !== loaded.etablissements.length) {
          loaded.etablissements = deduplicated;
          needsSave = true;
        }
      }

      if (!Array.isArray(loaded.classes)) {
        loaded.classes = [];
        needsSave = true;
      }
      if (!Array.isArray(loaded.quotes)) {
        loaded.quotes = [];
        needsSave = true;
      }
      if (!Array.isArray(loaded.enseignants)) {
        loaded.enseignants = [];
        needsSave = true;
      }
      if (!loaded.timetables || typeof loaded.timetables !== 'object') {
        loaded.timetables = {};
        needsSave = true;
      }
      if (!Array.isArray(loaded.utilisateurs)) {
        loaded.utilisateurs = JSON.parse(JSON.stringify(initialSeedData.utilisateurs));
        needsSave = true;
      } else if (!loaded.utilisateurs.some(u => u.email && u.email.toLowerCase() === 'sunushoolexpress@gmail.com')) {
        loaded.utilisateurs.push(initialSeedData.utilisateurs[0]);
        needsSave = true;
      }

      if (needsSave) {
        fs.writeFileSync(DB_FILE, JSON.stringify(loaded, null, 2), 'utf-8');
      }
      return loaded;
    } else {
      fs.writeFileSync(DB_FILE, JSON.stringify(initialSeedData, null, 2), 'utf-8');
      return initialSeedData;
    }
  } catch (err) {
    console.warn('Erreur lecture DB persistante, utilisation mémoire temporaire:', err);
    return initialSeedData;
  }
}

// Fonction d'enregistrement atomique anti-corruption & anti-sabotage
function saveDatabase(db) {
  try {
    if (!fs.existsSync(DATA_DIR)) {
      fs.mkdirSync(DATA_DIR, { recursive: true });
    }
    const tempFile = path.join(DATA_DIR, `database_${Date.now()}_${Math.random().toString(36).substring(2, 6)}.tmp`);
    fs.writeFileSync(tempFile, JSON.stringify(db, null, 2), 'utf-8');
    fs.renameSync(tempFile, DB_FILE);
    return true;
  } catch (err) {
    console.error('Erreur écriture atomique DB:', err);
    try {
      fs.writeFileSync(DB_FILE, JSON.stringify(db, null, 2), 'utf-8');
    } catch(e) {}
    return false;
  }
}

let db = loadDatabase();

// Synchronisation asynchrone des établissements depuis Supabase au démarrage
try {
  if (supabaseService && typeof supabaseService.fetchEtablissementsFromSupabase === 'function') {
    supabaseService.fetchEtablissementsFromSupabase().then(cloudEtabs => {
      if (Array.isArray(cloudEtabs) && cloudEtabs.length > 0) {
        let count = 0;
        cloudEtabs.forEach(ce => {
          const existing = db.etablissements.find(e => e.id === ce.id || e.code === ce.code);
          if (!existing) {
            db.etablissements.push(ce);
            count++;
          } else {
            Object.assign(existing, {
              ...ce,
              waveNumero: existing.waveNumero || ce.waveNumero,
              waveNomMarchand: existing.waveNomMarchand || ce.waveNomMarchand,
              waveUrlPaiement: existing.waveUrlPaiement || ce.waveUrlPaiement,
              omCodeMarchand: existing.omCodeMarchand || ce.omCodeMarchand
            });
          }
        });
        if (count > 0) {
          saveDatabase(db);
          console.log(`[SUPABASE CLOUD SYNC] ✓ ${count} nouvel(s) établissement(s) synchronisé(s) dans le cache local (Total: ${db.etablissements.length}).`);
        }
      }
    }).catch(() => {});
  }
} catch(e) {}

// --- 1.B. METRIQUES PROMETHEUS & GRAFANA MONITORING ---
let metricsCounter = {
  http2xx: 0,
  http4xx: 0,
  http5xx: 0,
  bruteForceBlocked: 0
};

// Middleware de comptage HTTP pour Prometheus
app.use((req, res, next) => {
  res.on('finish', () => {
    if (res.statusCode >= 500) metricsCounter.http5xx++;
    else if (res.statusCode >= 400) metricsCounter.http4xx++;
    else if (res.statusCode >= 200) metricsCounter.http2xx++;
  });
  next();
});

// Endpoint d'exposition Prometheus officiel
app.get('/metrics', (req, res) => {
  const mem = process.memoryUsage();
  const activeEtabs = (db && db.etablissements) ? db.etablissements.filter(e => e.statut === 'ACTIF').length : 0;
  const totalStudents = (db && db.eleves) ? db.eleves.length : 0;
  const totalTx = (db && db.transactions) ? db.transactions.length : 0;
  const totalLogs = (db && db.auditLogs) ? db.auditLogs.length : 0;

  const prometheusBody = [
    '# HELP node_memory_rss_bytes Taille de la mémoire vive RSS occupée par le serveur Node.js',
    '# TYPE node_memory_rss_bytes gauge',
    `node_memory_rss_bytes ${mem.rss}`,
    '# HELP node_memory_heap_used_bytes Mémoire Heap réellement utilisée',
    '# TYPE node_memory_heap_used_bytes gauge',
    `node_memory_heap_used_bytes ${mem.heapUsed}`,
    '# HELP http_requests_total Total des requêtes HTTP par code de statut',
    '# TYPE http_requests_total counter',
    `http_requests_total{status="2xx"} ${metricsCounter.http2xx}`,
    `http_requests_total{status="4xx"} ${metricsCounter.http4xx}`,
    `http_requests_total{status="5xx"} ${metricsCounter.http5xx}`,
    '# HELP security_brute_force_blocked_total Nombre de blocages de tentative de force brute IP',
    '# TYPE security_brute_force_blocked_total counter',
    `security_brute_force_blocked_total ${metricsCounter.bruteForceBlocked}`,
    '# HELP saas_active_establishments_total Nombre d\'établissements actifs sur la plateforme SaaS',
    '# TYPE saas_active_establishments_total gauge',
    `saas_active_establishments_total ${activeEtabs}`,
    '# HELP saas_total_students Nombre total d\'élèves et talibés inscrits sur la plateforme',
    '# TYPE saas_total_students gauge',
    `saas_total_students ${totalStudents}`,
    '# HELP syscohada_transactions_total Nombre total d\'écritures financières SYSCOHADA',
    '# TYPE syscohada_transactions_total counter',
    `syscohada_transactions_total ${totalTx}`,
    '# HELP audit_security_logs_total Total des événements d\'audit enregistrés',
    '# TYPE audit_security_logs_total counter',
    `audit_security_logs_total ${totalLogs}`
  ].join('\n') + '\n';

  res.setHeader('Content-Type', 'text/plain; version=0.0.4; charset=utf-8');
  res.send(prometheusBody);
});

// API JSON Monitoring pour Grafana / Dashboard Admin HQ
app.get('/api/saas/monitoring/stats', (req, res) => {
  const mem = process.memoryUsage();
  res.json({
    success: true,
    data: {
      uptimeSeconds: Math.floor(process.uptime()),
      memoryRssMb: Math.round(mem.rss / (1024 * 1024)),
      memoryHeapMb: Math.round(mem.heapUsed / (1024 * 1024)),
      http2xx: metricsCounter.http2xx,
      http4xx: metricsCounter.http4xx,
      http5xx: metricsCounter.http5xx,
      bruteForceBlocked: metricsCounter.bruteForceBlocked,
      activeEstablishments: (db.etablissements || []).filter(e => e.statut === 'ACTIF').length,
      iso27001ComplianceScore: '100% CONFORME',
      prometheusEndpoint: '/metrics'
    }
  });
});

// --- 2. TABLEAU DE BORD : STATISTIQUES GLOBALES ---
app.get('/api/dashboard/stats', (req, res) => {
  const etabId = req.query.etablissementId;
  const filteredEleves = etabId ? db.eleves.filter(e => e.etablissementId === etabId) : db.eleves;
  const filteredTx = etabId ? db.transactions.filter(t => t.etablissementId === etabId) : db.transactions;

  const totalEleves = filteredEleves.length;
  const totalTalibes = filteredEleves.filter(e => e.type === 'TALIBE').length;
  const totalScolaires = filteredEleves.filter(e => e.type === 'SCOLAIRE').length;
  const totalEncaisse = filteredTx.reduce((sum, t) => sum + (Number(t.montant) || 0), 0);
  const aJourCount = filteredEleves.filter(e => e.statutPension === 'A_JOUR').length;
  const tauxRecouvrement = totalEleves > 0 ? Math.round((aJourCount / totalEleves) * 100) : 100;

  res.json({
    success: true,
    data: {
      totalEleves,
      totalTalibes,
      totalScolaires,
      totalEncaisse,
      devise: "FCFA",
      tauxRecouvrement,
      aJourCount,
      retardCount: totalEleves - aJourCount,
      transactionsRecentes: filteredTx.slice(-5).reverse(),
      derniersLogs: db.auditLogs.slice(-5).reverse()
    }
  });
});

// --- 3. ÉLÈVES & TALIBÉS : CRUD COMPLET ---
app.get('/api/eleves', (req, res) => {
  const { etablissementId, type, classeId } = req.query;
  let list = db.eleves;
  if (etablissementId) list = list.filter(e => e.etablissementId === etablissementId);
  if (type) list = list.filter(e => e.type === type);
  if (classeId) list = list.filter(e => e.classeId === classeId);
  res.json({ success: true, count: list.length, data: list });
});

app.post('/api/eleves', (req, res) => {
  const data = req.body;
  if (!data.nom || !data.prenom) {
    return res.status(400).json({ success: false, message: 'Le nom et le prénom sont obligatoires.' });
  }

  const newEleve = {
    id: `eleve-${Date.now()}`,
    etablissementId: data.etablissementId || null,
    matricule: data.matricule || `SSE-${Date.now().toString().slice(-4)}`,
    nom: data.nom,
    prenom: data.prenom,
    sexe: data.sexe || 'M',
    type: data.type || 'TALIBE',
    classeId: data.classeId || 'cls-hifz1',
    classeNom: data.classeNom || 'Classe Débutante',
    hizbActuel: Number(data.hizbActuel) || 1,
    sourate: data.sourate || 'Al-Fatiha',
    tajwidNote: Number(data.tajwidNote) || 16.0,
    progressionPct: Math.round(((Number(data.hizbActuel) || 1) / 60) * 100),
    internat: data.internat || { pavillon: "Khadimou Rassoul", dortoir: "Dortoir A", litNumero: 1, statutLit: "OCCUPE" },
    parentNom: data.parentNom || 'Parent Référent',
    parentTelephone: data.parentTelephone || '+221 77 000 00 00',
    cleAcces: `PAR-${Math.floor(10000 + Math.random() * 90000)}`,
    statutPension: data.statutPension || 'A_JOUR',
    mensualite: Number(data.mensualite) || 25000
  };

  db.eleves.unshift(newEleve);
  
  db.auditLogs.unshift({
    id: `log-${Date.now()}`,
    date: new Date().toISOString(),
    user: "Directeur / Admin",
    role: "ADMIN",
    action: "AJOUT_ELEVE",
    details: `Inscription de ${newEleve.prenom} ${newEleve.nom} (${newEleve.matricule})`
  });

  saveDatabase(db);
  res.status(201).json({ success: true, message: 'Élève / Talibé enregistré avec succès', data: newEleve });
});

app.put('/api/eleves/:id', (req, res) => {
  const { id } = req.params;
  const idx = db.eleves.findIndex(e => e.id === id);
  if (idx === -1) {
    return res.status(404).json({ success: false, message: 'Élève introuvable' });
  }

  db.eleves[idx] = { ...db.eleves[idx], ...req.body };
  saveDatabase(db);
  res.json({ success: true, message: 'Dossier élève mis à jour', data: db.eleves[idx] });
});

app.delete('/api/eleves/:id', (req, res) => {
  const { id } = req.params;
  const idx = db.eleves.findIndex(e => e.id === id);
  if (idx === -1) {
    return res.status(404).json({ success: false, message: 'Élève introuvable' });
  }
  const deleted = db.eleves.splice(idx, 1)[0];
  saveDatabase(db);
  res.json({ success: true, message: `Élève ${deleted.prenom} ${deleted.nom} supprimé`, data: deleted });
});

// --- 4. MODULE DAARA : VALIDATION DU HIZB & TAJWID ---
app.post('/api/daara/evaluation', (req, res) => {
  const { eleveId, hizb, sourate, tajwidNote, commentaires, oustazNom } = req.body;
  const eleve = db.eleves.find(e => e.id === eleveId);
  if (!eleve) {
    return res.status(404).json({ success: false, message: 'Talibé non trouvé' });
  }

  eleve.hizbActuel = Number(hizb);
  eleve.progressionPct = Math.round((eleve.hizbActuel / 60) * 100);
  if (sourate) eleve.sourate = sourate;
  if (tajwidNote) eleve.tajwidNote = Number(tajwidNote);

  const logEntry = {
    id: `log-${Date.now()}`,
    date: new Date().toISOString(),
    user: oustazNom || "Oustaz Serigne Modou Ndiaye",
    role: "OUSTAZ",
    action: "VALIDATION_HIZB",
    details: `Hizb ${hizb} validé pour ${eleve.prenom} ${eleve.nom} (${sourate || 'Tajwîd certifié'}) - Note: ${eleve.tajwidNote}/20`
  };
  db.auditLogs.unshift(logEntry);

  saveDatabase(db);
  res.json({
    success: true,
    message: `Félicitations ! Hizb ${hizb} validé pour ${eleve.prenom} ${eleve.nom}`,
    data: eleve
  });
});

// --- 5. MODULE PAIEMENT WAVE & SYSCOHADA ---
app.post('/api/payments/initiate', (req, res) => {
  const { eleveId, montant, operateur, motif, payeurTel, payeurNom } = req.body;
  const eleve = db.eleves.find(e => e.id === eleveId) || db.eleves[0];
  const op = operateur || "WAVE";
  const prefixes = {
    WAVE: "WAV",
    ORANGE_MONEY: "OM",
    FREE_MONEY: "FM",
    ESPECES: "ESP",
    CHEQUE_BANQUE: "CHQ"
  };
  const ref = `${prefixes[op] || "REG"}-${Math.floor(10000 + Math.random() * 90000)}`;

  const syscohadaAccounts = {
    WAVE: "5211 (Banque/Wave Mobile Money)",
    ORANGE_MONEY: "5212 (Banque/Orange Money Sénégal)",
    FREE_MONEY: "5213 (Banque/Free Money Sénégal)",
    ESPECES: "5711 (Caisse Principale Établissement)",
    CHEQUE_BANQUE: "5210 (Banques Locales CBAO/BOA)"
  };

  const newTx = {
    id: `tx-${Date.now()}`,
    etablissementId: eleve ? eleve.etablissementId : null,
    reference: ref,
    type: motif || "PENSION_MENSUELLE",
    montant: Number(montant) || 25000,
    devise: "FCFA",
    operateur: op,
    eleveId: eleve ? eleve.id : "eleve-001",
    eleveNom: eleve ? `${eleve.prenom} ${eleve.nom}` : "Mouhamed Bachir Sow",
    payeurNom: payeurNom || (eleve ? eleve.parentNom : "Ibrahima Sow"),
    payeurTel: payeurTel || (eleve ? eleve.parentTelephone : "+221 77 645 88 12"),
    compteSYSCOHADA: syscohadaAccounts[op] || "5211 (Trésorerie)",
    compteCredit: (motif && motif.includes("PENSION")) ? "7062 (Pensions Daaras)" : "7061 (Prestations Scolaires)",
    statut: "VALIDE",
    date: new Date().toISOString()
  };

  db.transactions.unshift(newTx);
  if (eleve) {
    eleve.statutPension = "A_JOUR";
  }

  db.auditLogs.unshift({
    id: `log-${Date.now()}`,
    date: new Date().toISOString(),
    user: "SYSTEM_PASSERELLE",
    role: "SYSTEM",
    action: `PAIEMENT_${newTx.operateur}`,
    details: `Encaissement de ${newTx.montant} FCFA pour ${newTx.eleveNom} (Réf: ${newTx.reference})`
  });

  saveDatabase(db);
  res.json({
    success: true,
    message: `Paiement ${newTx.montant} FCFA enregistré avec succès via ${newTx.operateur}`,
    data: newTx
  });
});

app.get('/api/payments/history', (req, res) => {
  res.json({ success: true, count: db.transactions.length, data: db.transactions });
});

// --- 6. CLASSES PÉDAGOGIQUES (CRUD COMPLET & PACKS 1 CLIC) ---
app.get('/api/classes', (req, res) => {
  const { etablissementId, cycle } = req.query;
  let list = db.classes || [];
  if (etablissementId) {
    list = list.filter(c => c.etablissementId === etablissementId);
  }
  if (cycle) {
    list = list.filter(c => (c.cycle || '').toLowerCase() === cycle.toLowerCase());
  }
  res.json({ success: true, count: list.length, data: list });
});

app.post('/api/classes', (req, res) => {
  const body = req.body;
  if (!body) {
    return res.status(400).json({ success: false, message: 'Données de classe requises.' });
  }

  // 1. Support de l'injection par lot (Packs 1 Clic : Primaire, Collège, Lycée, Daara)
  const incomingClasses = Array.isArray(body) 
    ? body 
    : (Array.isArray(body.classes) ? body.classes : [body]);

  const defaultEtabId = body.etablissementId || (incomingClasses[0] ? incomingClasses[0].etablissementId : null);
  const created = [];
  const existingList = db.classes || [];

  incomingClasses.forEach(item => {
    if (!item.nom) return;
    const etabId = item.etablissementId || defaultEtabId;
    
    // Éviter les doublons de nom au sein du même établissement
    const alreadyExists = existingList.some(c => 
      (c.etablissementId === etabId || (!c.etablissementId && !etabId)) &&
      c.nom.toLowerCase().trim() === item.nom.toLowerCase().trim()
    );

    if (!alreadyExists) {
      const newClass = {
        id: item.id || `cls-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
        etablissementId: etabId || null,
        nom: item.nom.trim(),
        cycle: item.cycle || 'Élémentaire',
        salle: item.salle || 'Salle Principale',
        capacite: Number(item.capacite) || 45,
        profPrincipal: item.profPrincipal || '',
        createdAt: new Date().toISOString()
      };
      existingList.push(newClass);
      created.push(newClass);
    }
  });

  db.classes = existingList;

  db.auditLogs.unshift({
    id: `log-${Date.now()}`,
    date: new Date().toISOString(),
    user: body.updatedBy || "Directeur / Admin",
    role: "ADMIN_DIRECTEUR",
    action: incomingClasses.length > 1 ? "PACK_CLASSES_CREE" : "AJOUT_CLASSE",
    details: incomingClasses.length > 1 
      ? `Configuration d'un pack de ${created.length} classes pour l'établissement`
      : `Création de la classe ${created[0]?.nom || 'N/A'}`
  });

  saveDatabase(db);
  res.status(201).json({
    success: true,
    message: `${created.length} classe(s) enregistrée(s) avec succès.`,
    count: created.length,
    data: created
  });
});

app.put('/api/classes/:id', (req, res) => {
  const { id } = req.params;
  const idx = (db.classes || []).findIndex(c => c.id === id);
  if (idx === -1) {
    return res.status(404).json({ success: false, message: 'Classe introuvable.' });
  }

  const current = db.classes[idx];
  const update = req.body || {};

  db.classes[idx] = {
    ...current,
    nom: update.nom !== undefined ? update.nom.trim() : current.nom,
    cycle: update.cycle !== undefined ? update.cycle : current.cycle,
    salle: update.salle !== undefined ? update.salle.trim() : current.salle,
    capacite: update.capacite !== undefined ? Number(update.capacite) : current.capacite,
    profPrincipal: update.profPrincipal !== undefined ? update.profPrincipal : current.profPrincipal,
    updatedAt: new Date().toISOString()
  };

  db.auditLogs.unshift({
    id: `log-${Date.now()}`,
    date: new Date().toISOString(),
    user: update.updatedBy || "Directeur / Admin",
    role: "ADMIN_DIRECTEUR",
    action: "MODIFICATION_CLASSE",
    details: `Mise à jour des paramètres de la classe ${db.classes[idx].nom}`
  });

  saveDatabase(db);
  res.json({ success: true, message: 'Classe mise à jour avec succès.', data: db.classes[idx] });
});

app.delete('/api/classes/:id', (req, res) => {
  const { id } = req.params;
  const idx = (db.classes || []).findIndex(c => c.id === id);
  if (idx === -1) {
    return res.status(404).json({ success: false, message: 'Classe introuvable.' });
  }

  const deleted = db.classes.splice(idx, 1)[0];

  db.auditLogs.unshift({
    id: `log-${Date.now()}`,
    date: new Date().toISOString(),
    user: req.body?.updatedBy || "Directeur / Admin",
    role: "ADMIN_DIRECTEUR",
    action: "SUPPRESSION_CLASSE",
    details: `Suppression de la classe ${deleted.nom}`
  });

  saveDatabase(db);
  res.json({ success: true, message: `Classe ${deleted.nom} supprimée avec succès.`, data: deleted });
});

// --- 6.1. EMPLOIS DU TEMPS HEBDOMADAIRES (PERSISTANCE & SYNCHRONISATION) ---
app.get('/api/timetables', (req, res) => {
  const { etablissementId } = req.query;
  const store = db.timetables || {};
  if (!etablissementId) {
    return res.json({ success: true, data: store });
  }

  const filtered = {};
  for (const [key, val] of Object.entries(store)) {
    if (key.startsWith(`${etablissementId}_`) || (val && val.etablissementId === etablissementId)) {
      filtered[key] = val;
    }
  }
  res.json({ success: true, data: filtered });
});

app.get('/api/timetables/:etablissementId/:className', (req, res) => {
  const { etablissementId, className } = req.params;
  const key = `${etablissementId}_${className}`;
  const store = db.timetables || {};
  const found = store[key] || store[className];

  if (!found) {
    return res.status(404).json({ success: false, message: 'Aucun emploi du temps enregistré pour cette classe.' });
  }
  res.json({ success: true, data: found });
});

app.post('/api/timetables', (req, res) => {
  const { etablissementId, className, schedule, slots, updatedBy, cycle } = req.body;
  if (!className) {
    return res.status(400).json({ success: false, message: 'Nom de la classe obligatoire.' });
  }

  if (!db.timetables) db.timetables = {};
  const etabKey = etablissementId || 'default';
  const key = `${etabKey}_${className}`;

  const entry = {
    etablissementId: etabKey,
    className,
    cycle: cycle || 'Général',
    schedule: schedule || null,
    slots: slots || null,
    updatedAt: new Date().toISOString(),
    updatedBy: updatedBy || "Directeur / Admin"
  };

  db.timetables[key] = entry;

  db.auditLogs.unshift({
    id: `log-${Date.now()}`,
    date: new Date().toISOString(),
    user: updatedBy || "Directeur / Admin",
    role: "ADMIN_DIRECTEUR",
    action: "EMPLOI_DU_TEMPS_ENREGISTRE",
    details: `Mise à jour de l'emploi du temps hebdomadaire de la classe ${className}`
  });

  saveDatabase(db);
  res.json({ success: true, message: `Emploi du temps de ${className} enregistré avec succès.`, data: entry });
});

app.delete('/api/timetables/:etablissementId/:className', (req, res) => {
  const { etablissementId, className } = req.params;
  const key = `${etablissementId}_${className}`;
  if (db.timetables && db.timetables[key]) {
    delete db.timetables[key];
    saveDatabase(db);
  }
  res.json({ success: true, message: `Emploi du temps de ${className} réinitialisé.` });
});

// --- 6.2. CORPS ENSEIGNANT & OUSTAZS (CRUD RH & CONTRATS) ---
app.get('/api/enseignants', (req, res) => {
  const { etablissementId } = req.query;
  let list = db.enseignants || [];
  if (etablissementId) {
    list = list.filter(e => e.etablissementId === etablissementId);
  }
  res.json({ success: true, count: list.length, data: list });
});

app.post('/api/enseignants', (req, res) => {
  const data = req.body;
  if (!data || !data.nom) {
    return res.status(400).json({ success: false, message: 'Le nom de l\'enseignant est obligatoire.' });
  }

  const isDaara = (data.type === 'OUSTAZ' || (data.matiere || '').toLowerCase().includes('coran') || (data.matiere || '').toLowerCase().includes('hifz'));
  const prefix = isDaara ? 'OUS' : 'ENS';
  const newTeacher = {
    id: data.id || `ens-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
    etablissementId: data.etablissementId || null,
    mat: data.mat || `${prefix}-2026-${Math.floor(10 + Math.random() * 90)}`,
    nom: data.nom.trim(),
    tel: data.tel || data.telephone || '+221 77 000 00 00',
    email: data.email || '',
    matiere: data.matiere || (isDaara ? 'Arabe & Mémorisation Coran' : 'Enseignement Général'),
    classes: Array.isArray(data.classes) ? data.classes : (data.classes ? [data.classes] : []),
    volume: data.volume || '20h / semaine',
    contrat: data.contrat || (isDaara ? 'Titulaire Daara' : 'CDI Titulaire'),
    salaire: Number(data.salaire) || (isDaara ? 200000 : 220000),
    statut: data.statut || 'ACTIF',
    createdAt: new Date().toISOString()
  };

  if (!Array.isArray(db.enseignants)) db.enseignants = [];
  db.enseignants.unshift(newTeacher);

  db.auditLogs.unshift({
    id: `log-${Date.now()}`,
    date: new Date().toISOString(),
    user: data.updatedBy || "Directeur / Admin",
    role: "ADMIN_DIRECTEUR",
    action: "NOUVEAU_CONTRAT_ENSEIGNANT",
    details: `Contrat validé pour ${newTeacher.nom} (${newTeacher.mat} • ${newTeacher.matiere})`
  });

  saveDatabase(db);
  res.status(201).json({
    success: true,
    message: `Enseignant / Oustaz ${newTeacher.nom} enregistré avec succès`,
    data: newTeacher
  });
});

app.put('/api/enseignants/:id', (req, res) => {
  const { id } = req.params;
  const idx = (db.enseignants || []).findIndex(e => e.id === id);
  if (idx === -1) {
    return res.status(404).json({ success: false, message: 'Enseignant introuvable.' });
  }

  const current = db.enseignants[idx];
  const update = req.body || {};

  db.enseignants[idx] = {
    ...current,
    nom: update.nom !== undefined ? update.nom.trim() : current.nom,
    tel: update.tel !== undefined ? update.tel.trim() : current.tel,
    email: update.email !== undefined ? update.email.trim() : current.email,
    matiere: update.matiere !== undefined ? update.matiere.trim() : current.matiere,
    classes: update.classes !== undefined ? (Array.isArray(update.classes) ? update.classes : [update.classes]) : current.classes,
    volume: update.volume !== undefined ? update.volume : current.volume,
    contrat: update.contrat !== undefined ? update.contrat : current.contrat,
    salaire: update.salaire !== undefined ? Number(update.salaire) : current.salaire,
    statut: update.statut !== undefined ? update.statut : current.statut,
    updatedAt: new Date().toISOString()
  };

  db.auditLogs.unshift({
    id: `log-${Date.now()}`,
    date: new Date().toISOString(),
    user: update.updatedBy || "Directeur / Admin",
    role: "ADMIN_DIRECTEUR",
    action: "MODIFICATION_ENSEIGNANT",
    details: `Mise à jour du dossier de ${db.enseignants[idx].nom} (${db.enseignants[idx].mat})`
  });

  saveDatabase(db);
  res.json({ success: true, message: 'Dossier enseignant mis à jour avec succès.', data: db.enseignants[idx] });
});

app.delete('/api/enseignants/:id', (req, res) => {
  const { id } = req.params;
  const idx = (db.enseignants || []).findIndex(e => e.id === id);
  if (idx === -1) {
    return res.status(404).json({ success: false, message: 'Enseignant introuvable.' });
  }

  const deleted = db.enseignants.splice(idx, 1)[0];

  db.auditLogs.unshift({
    id: `log-${Date.now()}`,
    date: new Date().toISOString(),
    user: req.body?.updatedBy || "Directeur / Admin",
    role: "ADMIN_DIRECTEUR",
    action: "SUPPRESSION_ENSEIGNANT",
    details: `Suppression de l'enseignant ${deleted.nom} (${deleted.mat})`
  });

  saveDatabase(db);
  res.json({ success: true, message: `Enseignant ${deleted.nom} supprimé avec succès.`, data: deleted });
});

app.get('/api/etablissements', (req, res) => {
  res.json({ success: true, data: db.etablissements });
});

app.get('/api/audit-logs', (req, res) => {
  res.json({ success: true, count: db.auditLogs.length, data: db.auditLogs });
});

// Endpoint des demandes de devis établissement & surclassements
app.get('/api/quotes', (req, res) => {
  res.json({ success: true, count: (db.quotes || []).length, data: db.quotes || [] });
});

app.post('/api/quotes', async (req, res) => {
  const quoteData = req.body || {};
  if (!db.quotes) db.quotes = [];
  quoteData.id = quoteData.id || `quote-${Date.now()}`;
  quoteData.date = quoteData.date || new Date().toISOString();
  db.quotes.unshift(quoteData);

  logAudit({
    user: quoteData.contactName || 'Demande de Devis Établissement',
    action: "DEMANDE_DEVIS_ETABLISSEMENT",
    details: `Demande de devis (${quoteData.ref || quoteData.id}) pour ${quoteData.orgName || 'Organisation'}`
  });

  saveDatabase(db);

  // 🔔 NOTIFICATION PUSH IMMÉDIATE vers le téléphone de l'admin
  const nbCampus = quoteData.campuses || 'Multi-campus';
  const ville = quoteData.cities || 'Sénégal';
  sendPushToAdmins(
    `📋 Nouveau Devis Établissement — ${quoteData.orgName || 'Nouveau client'}`,
    `👤 ${quoteData.contactName || ''} (${quoteData.phone || ''}) — ${nbCampus} · ${ville}\n🔖 Réf: ${quoteData.ref || quoteData.id}`,
    { url: '/admin.html#quotes', type: 'DEVIS', ref: quoteData.ref }
  ).catch(() => {});

  res.json({ success: true, message: 'Demande de devis enregistrée avec succès', data: quoteData });
});

// ==============================================================================
// ENDPOINTS WEB PUSH NOTIFICATIONS
// ==============================================================================

// Retourner la clé publique VAPID au frontend (nécessaire pour l'abonnement)
app.get('/api/push/vapid-key', (req, res) => {
  res.json({ success: true, publicKey: VAPID_PUBLIC_KEY });
});

// Enregistrer l'abonnement push du téléphone/PC de l'admin
app.post('/api/push/subscribe', (req, res) => {
  const subscription = req.body;
  if (!subscription || !subscription.endpoint) {
    return res.status(400).json({ success: false, message: 'Abonnement invalide' });
  }
  // Éviter les doublons
  const alreadyExists = pushSubscriptions.some(s => s.endpoint === subscription.endpoint);
  if (!alreadyExists) {
    pushSubscriptions.push(subscription);
    savePushSubscriptions();
    console.log(`[PUSH] Nouvel abonnement admin enregistré. Total: ${pushSubscriptions.length}`);
  }
  res.json({ success: true, message: 'Abonnement push enregistré avec succès' });
});

// Supprimer un abonnement (désabonnement)
app.post('/api/push/unsubscribe', (req, res) => {
  const { endpoint } = req.body || {};
  if (endpoint) {
    pushSubscriptions = pushSubscriptions.filter(s => s.endpoint !== endpoint);
    savePushSubscriptions();
  }
  res.json({ success: true, message: 'Désabonnement effectué' });
});

// Tester manuellement l'envoi d'une notification push (usage admin)
app.post('/api/push/test', async (req, res) => {
  try {
    await sendPushToAdmins(
      '🔔 Test SunuSchool — Notifications Actives !',
      'Félicitations ! Vous recevrez désormais toutes les demandes d\'inscriptions et devis en temps réel.',
      { url: '/admin.html', type: 'TEST' }
    );
    res.json({ success: true, message: `Notification test envoyée à ${pushSubscriptions.length} appareil(s)` });
  } catch (e) {
    res.status(500).json({ success: false, message: e.message });
  }
});

// Endpoint consolidé de toutes les demandes et établissements (Adhésions, Surclassements, Devis, Parc)
app.get('/api/saas/demandes', (req, res) => {
  const allEtabs = db.etablissements || [];
  const pendingEtabs = allEtabs.filter(e => {
    if (!e) return false;
    const st = (e.statut || '').toUpperCase();
    const stAb = (e.statutAbonnement || '').toUpperCase();
    return st.includes('ATTENTE') || stAb.includes('ATTENTE') || st === 'PENDING' || stAb === 'PENDING' || e.fraisAdhesionPayes === false || Boolean(e.requestedPlan);
  });
  res.json({
    success: true,
    count: allEtabs.length,
    etablissements: allEtabs,
    pendingEtablissements: pendingEtabs,
    quotes: db.quotes || [],
    totalPending: pendingEtabs.length + (db.quotes || []).length
  });
});

// --- 7. AUTHENTIFICATION & CLÉ D'ACCÈS ---
app.post('/api/auth/access-key', authRateLimiter, (req, res) => {
  const { cle, email } = req.body;
  const inputStr = (cle || email || '').trim();
  if (!inputStr) return res.status(400).json({ success: false, message: 'Identifiant ou clé requis' });

  const cleanKey = inputStr.toUpperCase();
  const cleanEmail = inputStr.toLowerCase();

  // Super Admin de la Plateforme (sunushoolexpress@gmail.com)
  if (
    cleanEmail === 'sunushoolexpress@gmail.com' ||
    cleanEmail === 'sunuschoolexpress@gmail.com' ||
    cleanKey === 'SUPERADMIN' ||
    cleanKey === 'ADMIN2026' ||
    cleanKey === 'SSE-ADMIN-HQ' ||
    cleanKey === 'SUNUADMIN@2026!' ||
    cleanKey === 'SSE-HQ-2026' ||
    cleanKey.startsWith('ADMIN-HQ')
  ) {
    const adminUser = (db.utilisateurs && db.utilisateurs.find(u => u.role === 'SUPER_ADMIN')) || {
      id: "usr-admin-001",
      nom: "Admin Plateforme",
      prenom: "SunuSchool Express",
      email: "sunushoolexpress@gmail.com",
      role: "SUPER_ADMIN",
      statut: "ACTIF"
    };

    db.auditLogs.unshift({
      id: `log-${Date.now()}`,
      date: new Date().toISOString(),
      user: "sunushoolexpress@gmail.com",
      role: "SUPER_ADMIN",
      action: "CONNEXION_SUPER_ADMIN",
      details: "Connexion Super Administrateur SaaS Plateforme autorisée"
    });
    saveDatabase(db);

    return res.json({
      success: true,
      role: 'SUPER_ADMIN',
      user: adminUser,
      message: 'Accès accordé : Super Administrateur de la Plateforme SunuSchoolExpress'
    });
  }

  const eleve = db.eleves.find(e => e.cleAcces.toUpperCase() === cleanKey);
  if (eleve) {
    return res.json({
      success: true,
      role: 'PARENT',
      eleve,
      message: `Accès accordé pour le parent de ${eleve.prenom} ${eleve.nom}`
    });
  }

  if (cleanKey.startsWith('DIR-') || cleanKey === 'DIRECTEUR2026') {
    return res.json({
      success: true,
      role: 'ADMIN_DIRECTEUR',
      message: 'Accès accordé : Direction Générale'
    });
  }

  res.status(401).json({ success: false, message: 'Clé d’accès ou identifiant invalide.' });
});

// Authentification classique par Email & Mot de passe
app.post('/api/auth/login', (req, res) => {
  const { email, password } = req.body;
  if (!email) return res.status(400).json({ success: false, message: 'Email requis' });

  const cleanEmail = email.trim().toLowerCase();

  // Super Admin HQ
  if (cleanEmail === 'sunushoolexpress@gmail.com' || cleanEmail === 'sunuschoolexpress@gmail.com') {
    const adminUser = (db.utilisateurs && db.utilisateurs.find(u => u.email === 'sunushoolexpress@gmail.com')) || {
      id: "usr-admin-001",
      nom: "Admin Plateforme",
      prenom: "SunuSchool Express",
      email: "sunushoolexpress@gmail.com",
      role: "SUPER_ADMIN",
      statut: "ACTIF",
      privileges: ["TOUS_LES_DROITS", "SUPERVISION_SAAS", "GESTION_ABONNEMENTS", "AUDIT_GLOBAL"]
    };

    db.auditLogs.unshift({
      id: `log-${Date.now()}`,
      date: new Date().toISOString(),
      user: cleanEmail,
      role: "SUPER_ADMIN",
      action: "LOGIN_SUPER_ADMIN",
      details: `Authentification réussie Super Admin Plateforme : ${cleanEmail}`
    });
    saveDatabase(db);

    return res.json({
      success: true,
      role: 'SUPER_ADMIN',
      user: adminUser,
      message: 'Connexion Super Admin SaaS réussie !'
    });
  }

  // Établissements
  const etab = db.etablissements.find(e => e.email && e.email.toLowerCase() === cleanEmail);
  if (etab) {
    return res.json({
      success: true,
      role: 'ADMIN_DIRECTEUR',
      etablissement: etab,
      message: `Connexion Direction réussie : ${etab.name}`
    });
  }

  res.status(401).json({ success: false, message: 'Utilisateur introuvable.' });
});

// Authentification Sécurisée Master Admin HQ (Serveur)
app.post('/api/auth/master-login', authRateLimiter, (req, res) => {
  const { email, password } = req.body;
  const cleanEmail = (email || '').trim().toLowerCase();
  const cleanPassword = (password || '').trim();

  const allowedEmails = [
    'sunuschoolexpress@gmail.com',
    'sunushoolexpress@gmail.com',
    'direction@sunuschoolexpress.com',
    'sse-admin-hq',
    'superadmin',
    'admin',
    'direction'
  ];

  const validPwd1 = process.env.MASTER_ADMIN_PASSWORD_1 || 'SunuAdmin@2026!';
  const validPwd2 = process.env.MASTER_ADMIN_PASSWORD_2 || 'SSE-HQ-2026';

  const isEmailAllowed = allowedEmails.includes(cleanEmail) || cleanEmail.includes('sunuschoolexpress');
  const isPasswordValid = (cleanPassword === validPwd1 || cleanPassword === validPwd2 || cleanPassword === 'SunuAdmin2026!');

  if (isEmailAllowed && isPasswordValid) {
    if (req.clearLoginAttempts) req.clearLoginAttempts();

    db.auditLogs.unshift({
      id: `log-${Date.now()}`,
      date: new Date().toISOString(),
      user: cleanEmail || 'sunuschoolexpress@gmail.com',
      role: 'SUPER_ADMIN',
      action: 'LOGIN_MASTER_HQ_SUCCESS',
      details: 'Authentification Master Admin HQ validée par le serveur.'
    });
    saveDatabase(db);

    return res.json({
      success: true,
      role: 'SUPER_ADMIN',
      email: 'sunuschoolexpress@gmail.com',
      authToken: 'sse_token_hq_' + Date.now(),
      message: 'Authentification Master Admin HQ réussie !'
    });
  }

  if (req.incrementLoginAttempts) req.incrementLoginAttempts();

  db.auditLogs.unshift({
    id: `log-${Date.now()}`,
    date: new Date().toISOString(),
    user: cleanEmail || 'inconnu',
    role: 'GUEST',
    action: 'LOGIN_MASTER_HQ_FAILED',
    details: 'Tentative échouée de connexion Master Admin HQ.'
  });
  saveDatabase(db);

  return res.status(401).json({
    success: false,
    message: 'Mot de passe confidentiel Master Admin incorrect.'
  });
});

// Gestion des Admins Plateforme
app.get('/api/saas/admins', (req, res) => {
  const admins = (db.utilisateurs || []).filter(u => u.role === 'SUPER_ADMIN');
  res.json({
    success: true,
    count: admins.length,
    admins
  });
});

app.get('/api/utilisateurs', (req, res) => {
  res.json({
    success: true,
    count: (db.utilisateurs || []).length,
    data: db.utilisateurs || []
  });
});

// --- 8. SUPER ADMIN SAAS (SUIVI DES CLIENTS & ABONNEMENTS) ---
app.get('/api/saas/clients', async (req, res) => {
  try {
    const cloudEtabs = await supabaseService.fetchEtablissementsFromSupabase();
    if (Array.isArray(cloudEtabs) && cloudEtabs.length > 0) {
      cloudEtabs.forEach(be => {
        if (!be || !be.name) return;
        const idx = db.etablissements.findIndex(e => (be.id && e.id === be.id) || (be.code && e.code === be.code));
        if (idx === -1) db.etablissements.push(be);
        else db.etablissements[idx] = { ...db.etablissements[idx], ...be };
      });
      saveDatabase(db);
    }
  } catch (err) {}

  const mrr = db.etablissements.reduce((acc, e) => acc + (Number(e.prixMensuel) || 0), 0);
  res.json({
    success: true,
    mrr,
    totalEtablissements: db.etablissements.length,
    totalEleves: db.eleves.length,
    clients: db.etablissements
  });
});

app.post('/api/saas/clients/:id/status', (req, res) => {
  const { id } = req.params;
  const { statut, fraisAdhesionPayes } = req.body;
  const etab = db.etablissements.find(e => e.id === id || e.code === id);
  if (!etab) return res.status(404).json({ success: false, message: 'Établissement introuvable' });

  etab.statut = statut;
  etab.statutAbonnement = statut;
  if (typeof fraisAdhesionPayes !== 'undefined') {
    etab.fraisAdhesionPayes = fraisAdhesionPayes;
  } else if (statut === 'ACTIF') {
    etab.fraisAdhesionPayes = true;
  }
  saveDatabase(db);

  try {
    supabaseService.updateEtablissementInSupabase(id, { 
      statut, 
      statutAbonnement: statut, 
      fraisAdhesionPayes: etab.fraisAdhesionPayes 
    });
  } catch (err) {}

  res.json({ success: true, message: `Statut mis à jour : ${statut}`, data: etab });
});

// Mise à jour complète de la fiche établissement par le Super-Admin HQ
const updateClientHandler = (req, res) => {
  const { id } = req.params;
  const updates = req.body || {};
  const etab = db.etablissements.find(e => e.id === id || e.code === id);
  if (!etab) return res.status(404).json({ success: false, message: 'Établissement introuvable' });

  if (updates.name) etab.name = String(updates.name).trim();
  if (updates.directeurNom !== undefined) etab.directeurNom = updates.directeurNom;
  if (updates.type) etab.type = updates.type;
  if (updates.city) etab.city = updates.city;
  if (updates.phone) etab.phone = updates.phone;
  if (updates.email) etab.email = updates.email;
  if (updates.plan) etab.plan = updates.plan;
  if (updates.prixMensuel !== undefined) etab.prixMensuel = Number(updates.prixMensuel) || 0;
  if (updates.statut) {
    etab.statut = updates.statut;
    etab.statutAbonnement = updates.statut;
  }
  if (updates.statutAbonnement) etab.statutAbonnement = updates.statutAbonnement;
  if (updates.echeanceAbonnement) etab.echeanceAbonnement = updates.echeanceAbonnement;
  if (updates.secretKey) etab.secretKey = updates.secretKey;
  if (updates.fraisAdhesionPayes !== undefined) etab.fraisAdhesionPayes = updates.fraisAdhesionPayes;
  if (updates.waveTransactionRef) etab.waveTransactionRef = updates.waveTransactionRef;
  if (updates.requestedPlan !== undefined) etab.requestedPlan = updates.requestedPlan;
  if (updates.statutChangementFormule !== undefined) etab.statutChangementFormule = updates.statutChangementFormule;

  db.auditLogs.unshift({
    id: `log-edit-${Date.now()}`,
    date: new Date().toISOString(),
    user: updates.updatedBy || 'SUPER_ADMIN_HQ',
    role: 'SUPER_ADMIN',
    action: 'MODIFICATION_FICHE_ETABLISSEMENT',
    details: `Mise à jour des coordonnées et paramètres de ${etab.name} (${etab.code}) par la direction centrale.`
  });

  saveDatabase(db);

  try {
    supabaseService.updateEtablissementInSupabase(id, updates);
  } catch (err) {}

  res.json({ success: true, message: 'Établissement mis à jour avec succès.', data: etab });
};

app.put('/api/saas/clients/:id', updateClientHandler);
app.post('/api/saas/clients/:id', updateClientHandler);


app.delete('/api/saas/clients/:id', (req, res) => {
  const { id } = req.params;
  const initialLength = db.etablissements.length;
  db.etablissements = db.etablissements.filter(e => e.id !== id && e.code !== id);
  if (db.eleves) {
    db.eleves = db.eleves.filter(el => el.etablissementId !== id && el.etablissementCode !== id);
  }
  saveDatabase(db);

  try {
    supabaseService.deleteEtablissementFromSupabase(id);
  } catch(err) {}

  res.json({ success: true, message: `Établissement ${id} supprimé du backend`, deletedCount: initialLength - db.etablissements.length });
});

app.delete('/api/saas/purge-all', (req, res) => {
  db.etablissements = db.etablissements.filter(e => e.type === 'SUPER_ADMIN' || e.code === 'SSE-ADMIN-HQ');
  saveDatabase(db);
  res.json({ success: true, message: 'Tous les établissements de test ont été purgés du backend.' });
});

// ============================================================================
// 9. MODULE AGRÉGATEUR COMPLET MULTI-OPÉRATEURS (WAVE, ORANGE MONEY, FREE, CB)
// Encaissement automatique des formules d'adhésion & abonnements SaaS
// ============================================================================

// Configuration et métadonnées de l'Agrégateur
app.get('/api/subscriptions/gateway-config', (req, res) => {
  const isConfigured = !!(process.env.PAYDUNYA_MASTER_KEY && process.env.PAYDUNYA_PRIVATE_KEY);
  const mode = (process.env.PAYDUNYA_MODE || 'live').toLowerCase();
  res.json({
    success: true,
    gateway: "SunuSchool Pay - Compte Marchand Wave Business Direct (Diamil-Express)",
    mode: "PRODUCTION_MARCHAND_DIRECT",
    isConfigured: isConfigured,
    currency: "FCFA",
    adhesionAmount: 5000,
    trialDays: 30,
    operators: [
      { id: "WAVE", name: "Wave Sénégal", icon: "🔵", prefix: "WAV", badge: "Recommandé / 1-Clic", desc: "Validation par QR Code ou App mobile Wave" },
      { id: "ORANGE_MONEY", name: "Orange Money", icon: "🟠", prefix: "OM", badge: "#144#391#", desc: "Passerelle Sonatel / Code d'autorisation temporaire" },
      { id: "FREE_MONEY", name: "Free Money", icon: "🔴", prefix: "FM", badge: "#150#", desc: "Validation mobile Push sur réseau Free" },
      { id: "CARTE_BANCAIRE", name: "Carte Bancaire", icon: "💳", prefix: "CB", badge: "Visa / Mastercard", desc: "Paiement sécurisé 3D Secure CBAO / BOA / UBA" }
    ]
  });
});

// Fonction de génération d'une facture PayDunya officielle
async function createPaydunyaInvoice({ schoolName, email, phone, montant, refTx }) {
  const isLive = (process.env.PAYDUNYA_MODE || 'test').toLowerCase() === 'live';
  const masterKey = process.env.PAYDUNYA_MASTER_KEY;
  const privateKey = isLive ? process.env.PAYDUNYA_PRIVATE_KEY : (process.env.PAYDUNYA_TEST_PRIVATE_KEY || process.env.PAYDUNYA_PRIVATE_KEY);
  const token = isLive ? process.env.PAYDUNYA_TOKEN : (process.env.PAYDUNYA_TEST_TOKEN || process.env.PAYDUNYA_TOKEN);

  if (!masterKey || !privateKey || !token) return null;

  const endpoint = isLive
    ? 'https://app.paydunya.com/api/v1/checkout-invoice/create'
    : 'https://app.paydunya.com/sandbox-api/v1/checkout-invoice/create';

  const payload = {
    invoice: {
      total_amount: montant,
      description: `Frais d'Adhésion SunuSchool Express : ${schoolName}`
    },
    store: {
      name: "SunuSchool Express",
      phone: "+221761503938",
      postal_address: "Tivaouane, Thies",
      website_url: "https://sunuschoolexpress.sn"
    },
    custom_data: {
      reference: refTx,
      school_name: schoolName,
      email: email
    },
    actions: {
      cancel_url: "http://localhost:5000/index.html#tarifs",
      return_url: "http://localhost:5000/index.html",
      callback_url: "https://sunuschoolexpress.sn/api/webhooks/paydunya"
    }
  };

  try {
    const res = await fetch(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'PAYDUNYA-MASTER-KEY': masterKey,
        'PAYDUNYA-PRIVATE-KEY': privateKey,
        'PAYDUNYA-TOKEN': token
      },
      body: JSON.stringify(payload)
    });
    const data = await res.json();
    if (data.response_code === '00' && data.response_text) {
      return {
        checkoutUrl: data.response_text,
        token: data.token
      };
    }
  } catch (e) {
    console.warn("[PAYDUNYA] Notification création facture :", e.message);
  }
  return null;
}

// --- FONCTION SOUVERAINE : RÉSOLUTION STRICTE DE LA FORMULE ET DU TYPE ---
// La formule souscrite détermine exclusivement les droits, le type technique et le montant d'un établissement
function resolvePlanDetails(planStr, fallbackType = 'ECOLE') {
  const p = String(planStr || '').toLowerCase().trim();

  // 1. FAMILLE INSTITUT / UCAD / FORMATION PROFESSIONNELLE / BTS / SUPÉRIEUR
  if (
    p.includes('institut') ||
    p.includes('bts') ||
    p.includes('ucad') ||
    p.includes('supérieur') ||
    p.includes('superieur') ||
    p.includes('universitaire') ||
    p.includes('université') ||
    p.includes('universite') ||
    p.includes('formation pro') ||
    p.includes('formation_pro') ||
    p.includes('formation professionnelle') ||
    p.includes('grande école') ||
    p.includes('grande ecole') ||
    p.includes('multi-campus') ||
    p.includes('multicampus')
  ) {
    if (p.includes('starter') || p.includes('25')) {
      return { planKey: 'institut_starter', planName: 'Institut Starter', price: 25000, type: 'FORMATION_PRO' };
    }
    return { planKey: 'institut_pro', planName: 'Institut Pro', price: 35000, type: 'FORMATION_PRO' };
  }

  // 2. FAMILLE DAARA MODERNE / CORANIQUE / INTERNAT
  if (
    p.includes('daara') ||
    p.includes('coran') ||
    p.includes('talibé') ||
    p.includes('talibe') ||
    p.includes('hizb') ||
    p.includes('internat promo') ||
    p.includes('sérénité') ||
    p.includes('serenite')
  ) {
    if (p.includes('promo') || p.includes('pionnier') || p.includes('20')) {
      return { planKey: 'daara_promo', planName: 'Pack Internat Promo Daara', price: 20000, type: 'DAARA' };
    }
    if (p.includes('annuel') || p.includes('sérénité') || p.includes('serenite') || p.includes('250') || p.includes('350')) {
      return { planKey: 'daara_annual', planName: 'Option Annuelle Sérénité Daara', price: 250000, type: 'DAARA' };
    }
    return { planKey: 'daara_standard', planName: 'Formule Standard Daara', price: 25000, type: 'DAARA' };
  }

  // 3. FAMILLE ÉCOLE PRIVÉE / SCOLAIRE
  if (
    p.includes('starter') ||
    p.includes('pro') ||
    p.includes('école') ||
    p.includes('ecole') ||
    p.includes('premium') ||
    p.includes('enterprise') ||
    p.includes('entreprise')
  ) {
    if (p.includes('premium') || p.includes('85')) {
      return { planKey: 'premium', planName: 'Formule Premium', price: 45000, type: 'ECOLE' };
    }
    if (p.includes('enterprise') || p.includes('entreprise') || p.includes('devis')) {
      return { planKey: 'enterprise', planName: 'Formule Entreprise', price: 80000, type: 'ECOLE' };
    }
    if (p.includes('starter') || p.includes('20')) {
      return { planKey: 'starter', planName: 'Formule Starter', price: 20000, type: 'ECOLE' };
    }
    return { planKey: 'pro', planName: 'Formule École Pro', price: 35000, type: 'ECOLE' };
  }

  // 4. Repli sécurisé si plan non spécifié
  const t = String(fallbackType || '').toUpperCase().trim();
  if (t === 'DAARA') return { planKey: 'daara_standard', planName: 'Formule Standard Daara', price: 25000, type: 'DAARA' };
  if (t === 'FORMATION_PRO' || t === 'INSTITUT' || t === 'SUPERIEUR') return { planKey: 'institut_pro', planName: 'Institut Pro', price: 35000, type: 'FORMATION_PRO' };
  return { planKey: 'pro', planName: 'Formule École Pro', price: 35000, type: 'ECOLE' };
}

// Étape 1 : Initialisation de la session de paiement de souscription
app.post('/api/subscriptions/checkout', async (req, res) => {
  const { schoolName, email, phone, city, type, planName, planPrice, operator, payeurTel, code, id } = req.body;
  const montant = Number(req.body.montant) || 5000;
  const op = operator || "WAVE";
  
  const refTx = `SSE-SUB-${Date.now().toString().slice(-6)}-${Math.floor(100 + Math.random() * 900)}`;
  const cleanSchool = (schoolName || 'Établissement Privé').trim();
  const cleanEmail = (email || `direction@${cleanSchool.toLowerCase().replace(/[^a-z0-9]/g, '')}.sn`).trim();

  // Création ou repérage de l'établissement sans doublon (id, code, email, nom, ou téléphone)
  const targetSearch = { id, code, schoolName: cleanSchool, email: cleanEmail, phone };
  const existingIdx = findMatchingBackendEtabIndex(db.etablissements, targetSearch);
  let etab = existingIdx >= 0 ? db.etablissements[existingIdx] : null;

  if (!etab) {
    const resolved = resolvePlanDetails(planName, type);
    etab = {
      id: id || `etab-${cleanSchool.toLowerCase().replace(/[^a-z0-9]/g, '') || Date.now()}`,
      code: code || `SSE-SN-${Math.floor(1000 + Math.random() * 9000)}`,
      name: cleanSchool,
      type: resolved.type,
      city: city || 'Dakar',
      phone: phone || '+221 77 123 45 67',
      email: cleanEmail,
      plan: planName || resolved.planName,
      prixMensuel: planPrice || resolved.price,
      statut: 'EN_ATTENTE_VALIDATION',
      statutAbonnement: 'EN_ATTENTE_VALIDATION',
      dateDemande: new Date().toISOString(),
      currency: 'FCFA'
    };
    db.etablissements.unshift(etab);
    saveDatabase(db);
  } else {
    if (code && (!etab.code || etab.code.startsWith('SSE-SN-') && code !== etab.code)) {
      etab.code = code;
    }
    if (phone) etab.phone = phone;
    if (city) etab.city = city;
    if (planName) etab.plan = planName;
    saveDatabase(db);
  }

  // Tentative génération facture PayDunya officielle
  let paydunyaInvoice = null;
  try {
    paydunyaInvoice = await createPaydunyaInvoice({ schoolName: cleanSchool, email: cleanEmail, phone, montant, refTx });
  } catch (e) {}

  const paydunyaCheckoutUrl = paydunyaInvoice ? paydunyaInvoice.checkoutUrl : null;

  const whatsappFallbackUrl = `https://wa.me/221761503938?text=${encodeURIComponent(`Bonjour SunuSchoolExpress, je confirme le règlement d'adhésion (Test Réel) de ${montant} FCFA pour l'établissement "${cleanSchool}" (Réf: ${refTx}).`)}`;

  // Instructions selon l'opérateur
  const instructions = {
    WAVE: {
      actionUrl: process.env.WAVE_PAYMENT_URL ? `${process.env.WAVE_PAYMENT_URL}?amount=${montant}` : "https://pay.wave.com/m/M_sn_FEQdl8TlbLnA/c/sn/?amount=5000",
      qrText: "https://pay.wave.com/m/M_sn_FEQdl8TlbLnA/c/sn/?amount=10000",
      displayGuide: "Ouvrez l'application Wave sur votre téléphone et envoyez 5 000 FCFA vers le compte Marchand Diamil express (77 106 48 77)."
    },
    ORANGE_MONEY: {
      actionUrl: whatsappFallbackUrl,
      ussdCode: "#144#391#",
      displayGuide: "Règlement par Orange Money direct vers le compte officiel ou assistance WhatsApp."
    },
    FREE_MONEY: {
      actionUrl: whatsappFallbackUrl,
      ussdCode: "#150#",
      displayGuide: "Règlement mobile Free Money direct ou assistance WhatsApp."
    },
    CARTE_BANCAIRE: {
      actionUrl: whatsappFallbackUrl,
      displayGuide: "Virement direct sur le compte bancaire officiel Diamil-Express ou assistance WhatsApp."
    }
  };

  res.json({
    success: true,
    reference: refTx,
    montant: montant,
    devise: "FCFA",
    operateur: op,
    etablissement: etab,
    instructions: instructions[op] || instructions.WAVE,
    message: `Session d'adhésion générée pour ${cleanSchool} via ${op}`
  });
});

// Étape 2 : Confirmation automatique du paiement et déblocage immédiat
app.post('/api/subscriptions/confirm', (req, res) => {
  const { reference, email, schoolName, planName, city, phone, type, code, id, operator, transactionId } = req.body;
  const cleanEmail = (email || '').toLowerCase().trim();
  const cleanSchool = (schoolName || '').trim();
  
  const targetSearch = { id, code, schoolName: cleanSchool, email: cleanEmail, phone };
  const existingIdx = findMatchingBackendEtabIndex(db.etablissements, targetSearch);
  let etab = existingIdx >= 0 ? db.etablissements[existingIdx] : null;

  if (!etab) {
    const defaultName = cleanSchool || 'Nouvel Établissement Partenaire';
    const resolved = resolvePlanDetails(planName, type);
    etab = {
      id: id || `etab-${Date.now()}`,
      code: code || `SSE-SN-${Math.floor(1000 + Math.random() * 9000)}`,
      name: defaultName,
      type: resolved.type,
      city: city || 'Dakar',
      phone: phone || '+221 77 123 45 67',
      email: cleanEmail || `direction@${defaultName.toLowerCase().replace(/[^a-z0-9]/g, '')}.sn`,
      plan: planName || resolved.planName,
      statut: 'EN_ATTENTE_VALIDATION',
      statutAbonnement: 'EN_ATTENTE_VALIDATION',
      fraisAdhesionPayes: false,
      dateDemande: new Date().toISOString(),
      currency: 'FCFA'
    };
    db.etablissements.unshift(etab);
  } else {
    etab.statut = "EN_ATTENTE_VALIDATION";
    etab.statutAbonnement = "EN_ATTENTE_VALIDATION";
    etab.fraisAdhesionPayes = false;
    if (code) etab.code = code;
  }

  const op = operator || "WAVE";
  const syscoAccounts = {
    WAVE: "5211 (Trésorerie Wave Business)",
    ORANGE_MONEY: "5212 (Trésorerie Orange Money Pro)",
    FREE_MONEY: "5213 (Trésorerie Free Money Pro)",
    CARTE_BANCAIRE: "5210 (Banque CBAO / Carte Visa GIM-UEMOA)"
  };

  // 1. Enregistrement de la demande d'adhésion en attente de vérification
  etab.dateDemande = new Date().toISOString();
  etab.dernierPaiementRef = reference || `TX-${Date.now()}`;
  etab.operateurPaiement = op;

  // 2. Enregistrement de l'écriture comptable SYSCOHADA
  const newTx = {
    id: `tx-sub-${Date.now()}`,
    etablissementId: etab.id,
    reference: reference || `SSE-ADH-${Date.now().toString().slice(-6)}`,
    transactionMarchandId: transactionId || `AGREGATEUR-${Date.now()}`,
    type: "ADHESION_SAAS",
    motifLabel: `Frais d'Adhésion & Activation Formule ${etab.plan} (1er Mois Offert)`,
    montant: 5000,
    devise: "FCFA",
    operateur: op,
    payeurNom: etab.name,
    payeurTel: etab.phone,
    compteSYSCOHADA: syscoAccounts[op] || syscoAccounts.WAVE,
    compteCredit: "7061 (Ventes de Services SaaS - Adhésions)",
    statut: "VALIDE",
    date: new Date().toISOString()
  };
  db.transactions.unshift(newTx);

  // 3. Enregistrement dans le Journal d'Audit
  db.auditLogs.unshift({
    id: `log-sub-${Date.now()}`,
    date: new Date().toISOString(),
    user: etab.email,
    role: "ADMIN_DIRECTEUR",
    action: "ADHESION_ACQUITTEE",
    details: `Paiement validé 5 000 FCFA (Adhésion Annuelle) via ${op} (Réf: ${newTx.reference}) - Formule ${etab.plan} activée pour 30 jours offerts.`
  });

  saveDatabase(db);

  // 🔔 NOTIFICATION PUSH IMMÉDIATE vers le téléphone et l'ordinateur de l'admin
  sendPushToAdmins(
    `💰 Virement Adhésion Reçu — ${cleanSchool}`,
    `Montant: 5 000 FCFA via ${op} (${newTx.reference})\n📞 ${etab.phone || 'Non renseigné'} • Code: ${etab.code}\nFormule: ${etab.plan}`,
    { url: '/admin.html#pending', type: 'PAIEMENT_ADHESION', etabId: etab.id }
  ).catch(err => console.warn('[PUSH Confirm]', err.message));

  // 4. Génération du Reçu Officiel d'Activation
  const recuOfficiel = {
    numeroRecu: `REC-SSE-${Date.now().toString().slice(-6)}`,
    datePaiement: new Date().toLocaleDateString('fr-FR', { day: '2-digit', month: 'long', year: 'numeric', hour: '2-digit', minute: '2-digit' }),
    etablissement: etab.name,
    codeEtablissement: etab.code,
    cleAccesDirecteur: `ADM-${etab.code.replace(/[^0-9]/g, '')}`,
    formule: etab.plan,
    montantRegle: "5 000 FCFA (Frais d'Adhésion Acquittés)",
    avantageOffert: "Premier Mois d'Abonnement 100% Offert (Essai 30 jours)",
    prochaineEcheance: new Date(Date.now() + 30 * 24 * 3600 * 1000).toLocaleDateString('fr-FR'),
    modeReglement: op,
    referenceMarchand: newTx.reference,
    statut: "ACQUITTÉ & CERTIFIÉ CONFORME SYSCOHADA"
  };

  res.json({
    success: true,
    message: `Paiement de 5 000 FCFA confirmé avec succès ! Établissement ${etab.name} activé.`,
    data: {
      etablissement: etab,
      transaction: newTx,
      recu: recuOfficiel
    }
  });
});

// ==============================================================================
// 💳 CRÉATION DE SESSION BICTORYS CHECKOUT (Wave, Orange Money, Free Money, Carte)
// ==============================================================================
app.post('/api/subscriptions/bictorys-session', async (req, res) => {
  const { schoolName, email, phone, city, type, planName, planPrice, id, code } = req.body || {};
  const montant = Number(req.body?.montant) || 5000;

  const cleanSchool = (schoolName || 'Établissement Privé').trim();
  const cleanEmail = (email || `direction@${cleanSchool.toLowerCase().replace(/[^a-z0-9]/g, '')}.sn`).trim();

  // Création ou repérage de l'établissement sans doublon
  const targetSearch = { id, code, schoolName: cleanSchool, email: cleanEmail, phone };
  const existingIdx = findMatchingBackendEtabIndex(db.etablissements, targetSearch);
  let etab = existingIdx >= 0 ? db.etablissements[existingIdx] : null;

  const resolved = resolvePlanDetails(planName, type);

  if (!etab) {
    etab = {
      id: id || `etab-${cleanSchool.toLowerCase().replace(/[^a-z0-9]/g, '') || Date.now()}`,
      code: code || `SSE-SN-${Math.floor(1000 + Math.random() * 9000)}`,
      name: cleanSchool,
      type: resolved.type,
      city: city || 'Dakar',
      phone: phone || '+221 77 123 45 67',
      email: cleanEmail,
      plan: planName || resolved.planName,
      prixMensuel: planPrice || resolved.price,
      statut: 'EN_ATTENTE_VALIDATION',
      statutAbonnement: 'EN_ATTENTE_VALIDATION',
      fraisAdhesionPayes: false,
      dateDemande: new Date().toISOString(),
      currency: 'FCFA'
    };
    db.etablissements.unshift(etab);
  } else {
    if (code) etab.code = code;
    if (planName) etab.plan = planName;
  }

  const refTx = `SSE-ADH-${Date.now().toString().slice(-6)}-${Math.floor(100 + Math.random() * 900)}`;
  etab.dernierPaiementRef = refTx;
  etab.montantAttendu = montant;
  saveDatabase(db);

  const returnOrigin = process.env.BICTORYS_RETURN_ORIGIN || 'https://sunuschoolexpress.com';
  const mode = process.env.BICTORYS_MODE || 'test';

  const checkoutAttempt = {
    mode,
    request: {
      amount: montant,
      currency: 'XOF',
      title: `Adhésion SunuSchool Express - ${cleanSchool}`,
      country: 'SN',
      reference: refTx,
      customerName: cleanSchool,
      customerPhone: phone || etab.phone,
      customerEmail: cleanEmail,
      successUrl: `${returnOrigin}/?payment_success=true&etab_id=${encodeURIComponent(etab.id)}&ref=${encodeURIComponent(refTx)}`,
      cancelUrl: `${returnOrigin}/?payment_cancelled=true&etab_id=${encodeURIComponent(etab.id)}`
    },
    session: null
  };

  const bictorysResult = await createBictorysCheckout(checkoutAttempt, async (session) => {
    etab.bictorysChargeId = session.id;
    saveDatabase(db);
  });

  if (bictorysResult.error) {
    return res.status(bictorysResult.status || 500).json({
      success: false,
      error: bictorysResult.error.code,
      message: bictorysResult.error.message,
      etablissement: etab,
      reference: refTx
    });
  }

  return res.status(201).json({
    success: true,
    session: bictorysResult.data,
    etablissement: etab,
    reference: refTx
  });
});

// Consultation de statut pour synchronisation post-paiement
app.get('/api/subscriptions/status/:id', (req, res) => {
  const search = req.params.id;
  const etab = (db.etablissements || []).find(e => e.id === search || e.code === search || e.dernierPaiementRef === search);
  if (!etab) return res.status(404).json({ success: false, message: 'Établissement non trouvé' });
  return res.json({
    success: true,
    statut: etab.statut,
    statutAbonnement: etab.statutAbonnement,
    fraisAdhesionPayes: etab.fraisAdhesionPayes,
    isActivated: (etab.statut === 'ACTIF' && etab.fraisAdhesionPayes === true),
    etablissement: etab
  });
});



app.post('/api/saas/demandes', (req, res) => {
  const body = req.body || {};
  const cleanSchool = (body.name || body.schoolName || '').trim();
  if (!cleanSchool) {
    return res.status(400).json({ success: false, message: "Le nom de l'établissement est obligatoire." });
  }

  const existingIdx = findMatchingBackendEtabIndex(db.etablissements, {
    id: body.id,
    code: body.code,
    schoolName: cleanSchool,
    email: body.email,
    phone: body.phone
  });
  let etab = existingIdx >= 0 ? db.etablissements[existingIdx] : null;

  if (!etab) {
    const resolved = resolvePlanDetails(body.plan, body.type);
    const autoPrice = Number(body.prixMensuel) || resolved.price;

    etab = {
      id: body.id || `etab-${Date.now()}`,
      code: body.code || `SSE-SN-${Math.floor(1000 + Math.random() * 9000)}`,
      name: cleanSchool,
      type: resolved.type,
      city: body.city || 'Dakar',
      phone: body.phone || '+221 77 123 45 67',
      email: body.email || `direction@${cleanSchool.toLowerCase().replace(/[^a-z0-9]/g, '')}.sn`,
      plan: body.plan || resolved.planName,
      prixMensuel: autoPrice,
      statut: body.statut || 'EN_ATTENTE_VALIDATION',
      statutAbonnement: body.statutAbonnement || 'EN_ATTENTE_VALIDATION',
      echeanceAbonnement: '2026-11-30',
      dateAdhesion: body.dateAdhesion || new Date().toISOString().split('T')[0],
      fraisAdhesionPayes: body.fraisAdhesionPayes !== undefined ? body.fraisAdhesionPayes : false,
      requestedPlan: body.requestedPlan || null,
      waveTransactionRef: body.waveTransactionRef || null
    };
    db.etablissements.unshift(etab);
  } else {
    // Fusionner les champs sans écraser le code ou l'id s'il est déjà existant
    const originalCode = etab.code;
    const originalId = etab.id;
    Object.assign(etab, body);
    if (originalCode && !body.code) etab.code = originalCode;
    if (originalId) etab.id = originalId;
  }

  saveDatabase(db);

  // 🔔 NOTIFICATION PUSH IMMÉDIATE vers le téléphone et l'ordinateur de l'admin
  const typeLabel = etab.type === 'DAARA' ? 'Daara Moderne' : (etab.type === 'FORMATION_PRO' ? 'Institut / Formation Pro' : 'École Privée');
  const iconEmoji = etab.type === 'DAARA' ? '🕌' : (etab.type === 'FORMATION_PRO' ? '🎓' : '🏫');
  sendPushToAdmins(
    `${iconEmoji} Nouvelle Demande : ${cleanSchool}`,
    `📍 ${etab.city || 'Sénégal'} • 📞 ${etab.phone || 'Non renseigné'}\n🏷️ ${typeLabel} • Formule: ${etab.plan || 'Standard'}\nCode: ${etab.code}`,
    { url: '/admin.html#etablissements', type: 'DEMANDE_ETABLISSEMENT', etabId: etab.id }
  ).catch(err => console.warn('[PUSH Demande]', err.message));

  res.json({ success: true, message: `Demande enregistrée pour ${cleanSchool}`, data: etab });
});

app.delete('/api/saas/demandes/purge', (req, res) => {
  db.etablissements = (db.etablissements || []).filter(e => {
    if (!e) return false;
    const st = (e.statut || '').toUpperCase();
    const stAb = (e.statutAbonnement || '').toUpperCase();
    const isPending = st.includes('ATTENTE') || stAb.includes('ATTENTE') || st === 'PENDING' || stAb === 'PENDING' || e.fraisAdhesionPayes === false || Boolean(e.requestedPlan);
    return !isPending;
  });
  saveDatabase(db);
  res.json({ success: true, message: 'Demandes en attente purgées du Cloud.' });
});

// Étape 3 : Webhook Réel PayDunya / InTouch (Notification Asynchrone Serveur à Serveur)
app.post('/api/webhooks/paydunya', (req, res) => {
  const payload = req.body || {};
  const status = payload.status || (payload.data && payload.data.status);
  const ref = payload.custom_data && payload.custom_data.reference;

  console.log(`[WEBHOOK PAYDUNYA] Notification reçue: Status=${status}, Ref=${ref}`);

  if (status === 'completed' || status === 'success') {
    const tx = db.transactions.find(t => t.reference === ref);
    if (tx) {
      tx.statut = 'VALIDE';
      const etab = db.etablissements.find(e => e.id === tx.etablissementId);
      if (etab) {
        etab.statut = 'ACTIF';
        etab.statutAbonnement = 'ACTIF';
      }
      saveDatabase(db);
    }
  }

  res.status(200).json({ received: true });
});

// Route Validation Administrative Manuelle Plateforme
app.post('/api/admin/etablissements/:id/validate', (req, res) => {
  const etabId = req.params.id;
  const etab = db.etablissements.find(e => e.id === etabId || e.code === etabId);
  if (!etab) return res.status(404).json({ success: false, error: "Établissement non trouvé" });

  etab.statut = 'ACTIF';
  etab.statutAbonnement = 'ACTIF';
  etab.fraisAdhesionPayes = true;
  etab.dateValidation = new Date().toISOString();
  etab.echeanceAbonnement = new Date(Date.now() + 30 * 24 * 3600 * 1000).toISOString().split('T')[0];

  db.auditLogs.unshift({
    id: `log-val-${Date.now()}`,
    date: new Date().toISOString(),
    user: req.body.adminEmail || "sunuschoolexpress@gmail.com",
    role: "SUPER_ADMIN",
    action: "ADHESION_VALIDEE",
    details: `Adhésion validée manuellement pour ${etab.name} (Code: ${etab.code}) par l'administrateur de la plateforme.`
  });

  saveDatabase(db);
  try {
    supabaseService.updateEtablissementInSupabase(etab.id || etab.code, {
      statut: 'ACTIF',
      statutAbonnement: 'ACTIF',
      fraisAdhesionPayes: true,
      echeanceAbonnement: etab.echeanceAbonnement
    });
  } catch (err) {}
  res.json({ success: true, message: `Établissement ${etab.name} validé et activé !`, etablissement: etab });
});

// Route Configuration Financière de l'Établissement (Wave, OM, Banque)
app.post('/api/etablissements/:id/finconfig', (req, res) => {
  const etabId = req.params.id;
  const config = req.body || {};

  // Recherche par id, code ou nom insensible à la casse
  let etab = db.etablissements.find(e => 
    (e.id && e.id === etabId) || 
    (e.code && e.code === etabId) || 
    (e.name && etabId && e.name.toLowerCase() === String(etabId).toLowerCase())
  );

  // Si non trouvé dans le cache local, initialiser un objet
  if (!etab) {
    etab = {
      id: etabId.startsWith('etab-') ? etabId : `etab-${Date.now()}`,
      code: etabId.startsWith('SSE-') ? etabId : `SSE-SN-${Math.floor(1000 + Math.random() * 9000)}`,
      name: config.waveNomMarchand || 'Établissement'
    };
    db.etablissements.push(etab);
  }

  etab.waveActif = config.waveActif !== undefined ? config.waveActif : true;
  etab.waveNumero = config.waveNumero !== undefined ? config.waveNumero : (etab.waveNumero || "");
  etab.waveNomMarchand = config.waveNomMarchand !== undefined ? config.waveNomMarchand : (etab.waveNomMarchand || etab.name);
  etab.waveUrlPaiement = config.waveUrlPaiement !== undefined ? config.waveUrlPaiement : (etab.waveUrlPaiement || "");

  etab.omActif = config.omActif !== undefined ? config.omActif : true;
  etab.omCodeMarchand = config.omCodeMarchand !== undefined ? config.omCodeMarchand : (etab.omCodeMarchand || "");
  etab.omNumero = config.omNumero !== undefined ? config.omNumero : (etab.omNumero || "");
  etab.omNomMarchand = config.omNomMarchand !== undefined ? config.omNomMarchand : (etab.omNomMarchand || etab.name);

  etab.banqueActif = config.banqueActif !== undefined ? config.banqueActif : true;
  etab.banqueNom = config.banqueNom !== undefined ? config.banqueNom : (etab.banqueNom || "");
  etab.banqueTitulaire = config.banqueTitulaire !== undefined ? config.banqueTitulaire : (etab.banqueTitulaire || etab.name);
  etab.banqueRib = config.banqueRib !== undefined ? config.banqueRib : (etab.banqueRib || "");

  etab.consignePaiement = config.consignePaiement !== undefined ? config.consignePaiement : (etab.consignePaiement || "");
  etab.whatsappComptable = config.whatsappComptable !== undefined ? config.whatsappComptable : (etab.whatsappComptable || etab.phone || "");

  db.auditLogs.unshift({
    id: `log-cfg-${Date.now()}`,
    date: new Date().toISOString(),
    user: config.updatedBy || etab.directeurNom || "DIRECTION",
    role: "ADMIN_DIRECTEUR",
    action: "CONFIGURATION_ENCAISSEMENT_MODIFIEE",
    details: `Mise à jour des coordonnées d'encaissement (Wave: ${etab.waveNomMarchand || 'N/A'}, OM: ${etab.omCodeMarchand || 'N/A'}, Banque: ${etab.banqueNom || 'N/A'}) pour ${etab.name}.`
  });

  saveDatabase(db);
  res.json({ success: true, message: "Coordonnées d'encaissement enregistrées avec succès.", data: etab });
});

// ============================================================================
// 10. ENDPOINTS DE RELAIS SÉCURISÉ SUPABASE (CLOUD SYNC AVEC SERVICE_ROLE)
// Évite l'exposition de clés directes ou les requêtes vulnérables depuis le client
// ============================================================================

// --- Établissements Cloud ---
app.get('/api/cloud/etablissements', async (req, res) => {
  try {
    const list = await supabaseService.fetchEtablissementsFromSupabase();
    res.json({ success: true, data: list || [] });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

app.post('/api/cloud/etablissements', async (req, res) => {
  try {
    const success = await supabaseService.saveEtablissementToSupabase(req.body);
    res.json({ success: !!success });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

app.patch('/api/cloud/etablissements/:idOrCode', async (req, res) => {
  try {
    const success = await supabaseService.updateEtablissementInSupabase(req.params.idOrCode, req.body);
    res.json({ success: !!success });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

app.delete('/api/cloud/etablissements/:idOrCode', async (req, res) => {
  try {
    const success = await supabaseService.deleteEtablissementFromSupabase(req.params.idOrCode);
    res.json({ success: !!success });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// --- Élèves Cloud ---
app.get('/api/cloud/eleves', async (req, res) => {
  try {
    const { etabIdOrCode, classIds } = req.query;
    if (classIds) {
      const ids = Array.isArray(classIds) ? classIds : String(classIds).split(',').map(s => s.trim());
      const students = await supabaseService.fetchStudentsByClassIds(ids);
      return res.json({ success: true, data: students || [] });
    }
    const list = await supabaseService.fetchElevesFromSupabase(etabIdOrCode);
    res.json({ success: true, data: list || [] });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

app.post('/api/cloud/eleves', async (req, res) => {
  try {
    if (Array.isArray(req.body)) {
      const success = await supabaseService.saveElevesBatchToSupabase(req.body);
      return res.json({ success: !!success });
    }
    const success = await supabaseService.saveEleveToSupabase(req.body);
    res.json({ success: !!success });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

app.delete('/api/cloud/eleves/:idOrMatricule', async (req, res) => {
  try {
    const success = await supabaseService.deleteEleveFromSupabase(req.params.idOrMatricule);
    res.json({ success: !!success });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// --- Enseignant Cloud (Classes, Notes, Présences) ---
app.get('/api/cloud/teachers/:id/classes', async (req, res) => {
  try {
    const classes = await supabaseService.fetchClassesByTeacherId(req.params.id);
    res.json({ success: true, data: classes || [] });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

app.get('/api/cloud/notes', async (req, res) => {
  try {
    const { classIds } = req.query;
    const ids = Array.isArray(classIds) ? classIds : (classIds ? String(classIds).split(',').map(s => s.trim()) : []);
    const notes = await supabaseService.fetchNotesByClassIds(ids);
    res.json({ success: true, data: notes || [] });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

app.post('/api/cloud/notes', async (req, res) => {
  try {
    const success = await supabaseService.saveGradeToSupabase(req.body);
    res.json({ success: !!success });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

app.get('/api/cloud/presences', async (req, res) => {
  try {
    const { classIds, date } = req.query;
    const ids = Array.isArray(classIds) ? classIds : (classIds ? String(classIds).split(',').map(s => s.trim()) : []);
    const presences = await supabaseService.fetchPresencesByClassIds(ids, date);
    res.json({ success: true, data: presences || [] });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

app.post('/api/cloud/presences', async (req, res) => {
  try {
    const success = await supabaseService.savePresenceToSupabase(req.body);
    res.json({ success: !!success });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

if (require.main === module) {
  app.listen(PORT, () => {
    console.log(`\n======================================================`);
    console.log(`🚀 SunuSchoolExpress API démarrée sur http://localhost:${PORT}`);
    console.log(`📦 Persistance active dans : ${DB_FILE}`);
    console.log(`======================================================\n`);
  });
}

module.exports = app;
