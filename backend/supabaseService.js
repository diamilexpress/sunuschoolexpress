/**
 * SunuSchoolExpress - Supabase Cloud Database Integration (SÉCURISÉ)
 * Utilise la clé service_role pour bypasser RLS côté serveur de confiance.
 * Le frontend n'accède PLUS directement à Supabase — tout passe par ce backend.
 */

const path = require('path');
const fs = require('fs');
const https = require('https');

// ---------------------------------------------------------------------------
// CONFIGURATION — Chargement sécurisé des clés
// ---------------------------------------------------------------------------
let SUPABASE_URL = process.env.SUPABASE_URL || 'https://hwrnkjzkwzlzzocfnxww.supabase.co';
let SUPABASE_SERVICE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY || '';
const SUPABASE_ANON_KEY = process.env.SUPABASE_KEY || process.env.SUPABASE_ANON_KEY || '';

// Charger depuis .env si nécessaire
try {
  const envFile = path.join(__dirname, '.env');
  if (fs.existsSync(envFile)) {
    const lines = fs.readFileSync(envFile, 'utf8').split('\n');
    lines.forEach(l => {
      const line = l.trim();
      if (line.startsWith('SUPABASE_SERVICE_ROLE_KEY=')) {
        SUPABASE_SERVICE_KEY = line.split('=').slice(1).join('=').trim();
      }
      if (!SUPABASE_URL && line.startsWith('SUPABASE_URL=')) {
        SUPABASE_URL = line.split('=').slice(1).join('=').trim();
      }
    });
  }
} catch(e) {}

// SÉCURITÉ : Vérifier que la clé service_role est disponible
if (!SUPABASE_SERVICE_KEY) {
  console.error('╔══════════════════════════════════════════════════════════════╗');
  console.error('║ ⚠️  SUPABASE_SERVICE_ROLE_KEY manquante !                    ║');
  console.error('║ Ajoutez-la dans backend/.env :                              ║');
  console.error('║ SUPABASE_SERVICE_ROLE_KEY=eyJ...                            ║');
  console.error('║ Trouvez-la dans : Supabase Dashboard → Settings → API       ║');
  console.error('╚══════════════════════════════════════════════════════════════╝');
  // Fallback temporaire vers anon key (sera bloqué par les nouvelles policies RLS)
  SUPABASE_SERVICE_KEY = SUPABASE_ANON_KEY;
}

// ---------------------------------------------------------------------------
// HTTP CLIENT — Requêtes vers Supabase avec service_role
// ---------------------------------------------------------------------------
function supabaseRequest(apiPath, method = 'GET', body = null, extraHeaders = {}) {
  return new Promise((resolve, reject) => {
    try {
      const url = new URL(apiPath, SUPABASE_URL);
      const postData = body ? JSON.stringify(body) : null;

      const headers = {
        'apikey': SUPABASE_SERVICE_KEY,
        'Authorization': `Bearer ${SUPABASE_SERVICE_KEY}`,
        'Content-Type': 'application/json',
        ...extraHeaders
      };

      if (postData) {
        headers['Content-Length'] = Buffer.byteLength(postData);
      }

      const req = https.request({
        hostname: url.hostname,
        port: 443,
        path: url.pathname + url.search,
        method: method,
        headers: headers
      }, res => {
        let data = '';
        res.on('data', chunk => data += chunk);
        res.on('end', () => {
          if (res.statusCode >= 200 && res.statusCode < 300) {
            try {
              resolve(data ? JSON.parse(data) : null);
            } catch (e) {
              resolve(data);
            }
          } else {
            console.warn(`[SUPABASE] Erreur HTTP ${res.statusCode} sur ${method} ${apiPath}:`, data);
            resolve(null);
          }
        });
      });

      req.on('error', err => {
        console.warn(`[SUPABASE] Erreur réseau sur ${method} ${apiPath}:`, err.message);
        resolve(null);
      });

      if (postData) {
        req.write(postData);
      }
      req.end();
    } catch (err) {
      console.warn(`[SUPABASE] Exception sur ${method} ${apiPath}:`, err.message);
      resolve(null);
    }
  });
}

// ---------------------------------------------------------------------------
// CONVERTISSEURS snake_case <-> camelCase
// ---------------------------------------------------------------------------
function toAppEtab(row) {
  if (!row) return null;
  return {
    id: row.id,
    code: row.code,
    secretKey: row.secret_key,
    name: row.name,
    type: row.type || 'ECOLE',
    city: row.city || 'Dakar',
    phone: row.phone,
    email: row.email,
    directeurNom: row.directeur_nom,
    plan: row.plan || 'Starter',
    requestedPlan: row.requested_plan || null,
    statutChangementFormule: row.statut_changement_formule || null,
    prixMensuel: Number(row.prix_mensuel) || 20000,
    effectif: Number(row.effectif) || 0,
    statut: row.statut || 'EN_ATTENTE_VALIDATION',
    statutAbonnement: row.statut_abonnement || 'EN_ATTENTE_VALIDATION',
    fraisAdhesionPayes: Boolean(row.frais_adhesion_payes),
    dateAdhesion: row.date_adhesion,
    echeanceAbonnement: row.echeance_abonnement,
    waveTransactionRef: row.wave_transaction_ref
  };
}

function toSupabaseEtab(etab) {
  if (!etab) return null;
  return {
    id: etab.id || `etab-${Date.now()}`,
    code: etab.code,
    secret_key: etab.secretKey || null,
    name: etab.name,
    type: etab.type || 'ECOLE',
    city: etab.city || 'Dakar',
    phone: etab.phone || null,
    email: etab.email || null,
    directeur_nom: etab.directeurNom || null,
    plan: etab.plan || 'Starter',
    requested_plan: etab.requestedPlan || null,
    statut_changement_formule: etab.statutChangementFormule || null,
    prix_mensuel: Number(etab.prixMensuel) || 20000,
    effectif: Number(etab.effectif) || 0,
    statut: etab.statut || 'EN_ATTENTE_VALIDATION',
    statut_abonnement: etab.statutAbonnement || 'EN_ATTENTE_VALIDATION',
    frais_adhesion_payes: Boolean(etab.fraisAdhesionPayes),
    date_adhesion: etab.dateAdhesion || new Date().toISOString().split('T')[0],
    echeance_abonnement: etab.echeanceAbonnement || null,
    wave_transaction_ref: etab.waveTransactionRef || null,
    updated_at: new Date().toISOString()
  };
}

// ---------------------------------------------------------------------------
// OPÉRATIONS CRUD — ETABLISSEMENTS
// ---------------------------------------------------------------------------
async function fetchEtablissementsFromSupabase() {
  const rows = await supabaseRequest('/rest/v1/etablissements?select=*&order=created_at.asc');
  if (!Array.isArray(rows)) return null;
  return rows.map(toAppEtab);
}

async function saveEtablissementToSupabase(etab) {
  const payload = toSupabaseEtab(etab);
  if (!payload || !payload.id) return false;
  const res = await supabaseRequest(
    '/rest/v1/etablissements',
    'POST',
    payload,
    { 'Prefer': 'resolution=merge-duplicates,return=representation' }
  );
  return !!res;
}

async function updateEtablissementInSupabase(idOrCode, updates) {
  if (!updates || !idOrCode) return false;
  const dbUpdates = {};
  if (updates.name !== undefined) dbUpdates.name = updates.name;
  if (updates.type !== undefined) dbUpdates.type = updates.type;
  if (updates.city !== undefined) dbUpdates.city = updates.city;
  if (updates.phone !== undefined) dbUpdates.phone = updates.phone;
  if (updates.email !== undefined) dbUpdates.email = updates.email;

  const dirNom = updates.directeurNom !== undefined ? updates.directeurNom : updates.directeur_nom;
  if (dirNom !== undefined) dbUpdates.directeur_nom = dirNom;

  const secKey = updates.secretKey !== undefined ? updates.secretKey : updates.secret_key;
  if (secKey !== undefined) dbUpdates.secret_key = secKey;

  if (updates.plan !== undefined) dbUpdates.plan = updates.plan;

  const reqPlan = updates.requestedPlan !== undefined ? updates.requestedPlan : updates.requested_plan;
  if (reqPlan !== undefined) dbUpdates.requested_plan = reqPlan;

  const stChang = updates.statutChangementFormule !== undefined ? updates.statutChangementFormule : updates.statut_changement_formule;
  if (stChang !== undefined) dbUpdates.statut_changement_formule = stChang;

  const pxMens = updates.prixMensuel !== undefined ? updates.prixMensuel : updates.prix_mensuel;
  if (pxMens !== undefined) dbUpdates.prix_mensuel = Number(pxMens) || 0;

  const eff = updates.effectif !== undefined ? updates.effectif : updates.effectif;
  if (eff !== undefined) dbUpdates.effectif = Number(eff) || 0;

  if (updates.statut !== undefined) dbUpdates.statut = updates.statut;

  const stAbo = updates.statutAbonnement !== undefined ? updates.statutAbonnement : updates.statut_abonnement;
  if (stAbo !== undefined) dbUpdates.statut_abonnement = stAbo;

  const frAdh = updates.fraisAdhesionPayes !== undefined ? updates.fraisAdhesionPayes : updates.frais_adhesion_payes;
  if (frAdh !== undefined) dbUpdates.frais_adhesion_payes = Boolean(frAdh);

  const echAbo = updates.echeanceAbonnement !== undefined ? updates.echeanceAbonnement : updates.echeance_abonnement;
  if (echAbo !== undefined) dbUpdates.echeance_abonnement = echAbo;

  const waveRef = updates.waveTransactionRef !== undefined ? updates.waveTransactionRef : updates.wave_transaction_ref;
  if (waveRef !== undefined) dbUpdates.wave_transaction_ref = waveRef;

  dbUpdates.updated_at = new Date().toISOString();

  const res = await supabaseRequest(
    `/rest/v1/etablissements?or=(id.eq.${encodeURIComponent(idOrCode)},code.eq.${encodeURIComponent(idOrCode)})`,
    'PATCH',
    dbUpdates,
    { 'Prefer': 'return=representation' }
  );
  return !!res;
}

async function deleteEtablissementFromSupabase(idOrCode) {
  const res = await supabaseRequest(
    `/rest/v1/etablissements?or=(id.eq.${encodeURIComponent(idOrCode)},code.eq.${encodeURIComponent(idOrCode)})`,
    'DELETE'
  );
  return res !== null;
}

// ---------------------------------------------------------------------------
// OPÉRATIONS CRUD — ELEVES (NOUVEAU — déplacé depuis le frontend)
// ---------------------------------------------------------------------------
async function fetchElevesFromSupabase(etabIdOrCode) {
  let query = '?order=nom.asc';
  if (etabIdOrCode) {
    const clean = String(etabIdOrCode).trim();
    query = `?or=(etablissement_id.eq.${encodeURIComponent(clean)},etablissement_code.eq.${encodeURIComponent(clean)})&order=nom.asc`;
  }
  const rows = await supabaseRequest(`/rest/v1/eleves${query}`);
  if (!Array.isArray(rows)) return null;
  return rows;
}

async function saveEleveToSupabase(el) {
  if (!el || !el.matricule) return false;
  const payload = {
    id: el.id || `el-${Date.now()}`,
    etablissement_id: el.etablissementId || el.etablissement_id || null,
    etablissement_code: el.etablissementCode || el.etablissement_code || null,
    matricule: el.matricule,
    prenom: el.prenom,
    nom: el.nom,
    sexe: el.sexe || 'M',
    type: el.type || 'SCOLAIRE',
    classe_id: el.classeId || el.classe || null,
    statut_pension: el.statutPension || 'A_JOUR'
  };
  const res = await supabaseRequest('/rest/v1/eleves', 'POST', payload, {
    'Prefer': 'resolution=merge-duplicates,return=representation'
  });
  return !!res;
}

async function saveElevesBatchToSupabase(elevesList) {
  if (!Array.isArray(elevesList) || elevesList.length === 0) return true;
  const payload = elevesList.map(el => ({
    id: el.id || `el-${Date.now()}-${Math.random().toString(36).substr(2, 6)}`,
    etablissement_id: el.etablissementId || el.etablissement_id || null,
    etablissement_code: el.etablissementCode || el.etablissement_code || null,
    matricule: el.matricule,
    prenom: el.prenom,
    nom: el.nom,
    sexe: el.sexe || 'M',
    type: el.type || 'SCOLAIRE',
    classe_id: el.classeId || el.classe || null,
    statut_pension: el.statutPension || 'A_JOUR'
  }));
  const res = await supabaseRequest('/rest/v1/eleves', 'POST', payload, {
    'Prefer': 'resolution=merge-duplicates,return=representation'
  });
  return !!res;
}

async function deleteEleveFromSupabase(idOrMatricule) {
  if (!idOrMatricule) return false;
  const res = await supabaseRequest(
    `/rest/v1/eleves?or=(id.eq.${encodeURIComponent(idOrMatricule)},matricule.eq.${encodeURIComponent(idOrMatricule)})`,
    'DELETE'
  );
  return res !== null;
}

async function fetchStudentsByClassIds(classIds) {
  if (!Array.isArray(classIds) || classIds.length === 0) return [];
  const formattedIds = classIds.map(c => encodeURIComponent(c.includes(' ') ? `"${c}"` : c)).join(',');
  const rows = await supabaseRequest(`/rest/v1/eleves?classe_id=in.(${formattedIds})&order=nom.asc`);
  if (!Array.isArray(rows)) return [];
  return rows;
}

// ---------------------------------------------------------------------------
// OPÉRATIONS — ENSEIGNANT (classes, notes, présences)
// ---------------------------------------------------------------------------
async function fetchClassesByTeacherId(teacherId) {
  if (!teacherId) return [];
  const rows = await supabaseRequest(`/rest/v1/classes?teacher_id=eq.${encodeURIComponent(teacherId)}&order=nom.asc`);
  if (!Array.isArray(rows)) return [];
  return rows;
}

async function fetchNotesByClassIds(classIds) {
  if (!Array.isArray(classIds) || classIds.length === 0) return [];
  const formattedIds = classIds.map(c => encodeURIComponent(c.includes(' ') ? `"${c}"` : c)).join(',');
  const rows = await supabaseRequest(`/rest/v1/notes?classe_id=in.(${formattedIds})&order=date_evaluation.desc`);
  if (!Array.isArray(rows)) return [];
  return rows;
}

async function fetchPresencesByClassIds(classIds, dateStr = null) {
  if (!Array.isArray(classIds) || classIds.length === 0) return [];
  const today = dateStr || new Date().toISOString().split('T')[0];
  const formattedIds = classIds.map(c => encodeURIComponent(c.includes(' ') ? `"${c}"` : c)).join(',');
  const rows = await supabaseRequest(`/rest/v1/presences?classe_id=in.(${formattedIds})&date_seance=eq.${today}`);
  if (!Array.isArray(rows)) return [];
  return rows;
}

async function saveGradeToSupabase(gradeData) {
  if (!gradeData || !gradeData.eleveId) return false;
  const payload = {
    id: gradeData.id || `not-${Date.now()}-${Math.random().toString(36).substr(2, 5)}`,
    eleve_id: gradeData.eleveId,
    classe_id: gradeData.classeId,
    teacher_id: gradeData.teacherId || null,
    matiere: gradeData.matiere,
    epreuve: gradeData.epreuve || 'COMPO',
    valeur_note: Number(gradeData.note) || 0,
    coefficient: Number(gradeData.coefficient) || 2,
    appreciation: gradeData.appreciation || null,
    decision: gradeData.decision || null,
    date_evaluation: gradeData.dateEvaluation || new Date().toISOString().split('T')[0]
  };
  const res = await supabaseRequest('/rest/v1/notes', 'POST', payload, {
    'Prefer': 'resolution=merge-duplicates,return=representation'
  });
  return !!res;
}

async function savePresenceToSupabase(presenceData) {
  if (!presenceData || !presenceData.eleveId) return false;
  const payload = {
    id: presenceData.id || `att-${Date.now()}-${Math.random().toString(36).substr(2, 5)}`,
    eleve_id: presenceData.eleveId,
    classe_id: presenceData.classeId,
    teacher_id: presenceData.teacherId || null,
    date_seance: presenceData.dateSeance || new Date().toISOString().split('T')[0],
    matiere: presenceData.matiere,
    statut: presenceData.statut || 'PRESENT',
    justification: presenceData.justification || '',
    parent_phone: presenceData.parentPhone || null,
    parent_name: presenceData.parentName || null
  };
  const res = await supabaseRequest('/rest/v1/presences', 'POST', payload, {
    'Prefer': 'resolution=merge-duplicates,return=representation'
  });
  return !!res;
}

module.exports = {
  // Etablissements (existant)
  fetchEtablissementsFromSupabase,
  saveEtablissementToSupabase,
  updateEtablissementInSupabase,
  deleteEtablissementFromSupabase,
  // Eleves (nouveau)
  fetchElevesFromSupabase,
  saveEleveToSupabase,
  saveElevesBatchToSupabase,
  deleteEleveFromSupabase,
  fetchStudentsByClassIds,
  // Enseignant (nouveau)
  fetchClassesByTeacherId,
  fetchNotesByClassIds,
  fetchPresencesByClassIds,
  saveGradeToSupabase,
  savePresenceToSupabase
};
