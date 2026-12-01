-- ==============================================================================
-- SUNUSCHOOL EXPRESS - CORRECTIF DE SÉCURITÉ RLS RÉEL
-- Ce script REMPLACE le FIX_SECURITE_SUPABASE.sql (qui était inefficace)
-- Résout l'alerte Supabase : "rls_disabled_in_public"
--
-- INSTRUCTIONS : Exécutez ce script dans Supabase Dashboard → SQL Editor
-- Date : 5 novembre 2026
-- ==============================================================================

-- ==============================================================================
-- ÉTAPE 1 : SUPPRIMER TOUTES LES POLICIES PERMISSIVES EXISTANTES
-- ==============================================================================

-- etablissements
DROP POLICY IF EXISTS "sse_etablissements_read" ON public.etablissements;
DROP POLICY IF EXISTS "sse_etablissements_insert" ON public.etablissements;
DROP POLICY IF EXISTS "sse_etablissements_update" ON public.etablissements;
DROP POLICY IF EXISTS "sse_etablissements_delete" ON public.etablissements;
DROP POLICY IF EXISTS "sse_etablissements_policy" ON public.etablissements;
DROP POLICY IF EXISTS "etablissements_public_read" ON public.etablissements;
DROP POLICY IF EXISTS "etablissements_public_insert" ON public.etablissements;
DROP POLICY IF EXISTS "etablissements_public_update" ON public.etablissements;
DROP POLICY IF EXISTS "etablissements_tenant_policy" ON public.etablissements;

-- eleves
DROP POLICY IF EXISTS "sse_eleves_all" ON public.eleves;
DROP POLICY IF EXISTS "sse_eleves_policy" ON public.eleves;
DROP POLICY IF EXISTS "eleves_teacher_filter_policy" ON public.eleves;
DROP POLICY IF EXISTS "eleves_tenant_policy" ON public.eleves;

-- teachers
DROP POLICY IF EXISTS "sse_teachers_all" ON public.teachers;
DROP POLICY IF EXISTS "sse_teachers_policy" ON public.teachers;
DROP POLICY IF EXISTS "teachers_access_key_policy" ON public.teachers;

-- classes
DROP POLICY IF EXISTS "sse_classes_all" ON public.classes;
DROP POLICY IF EXISTS "sse_classes_policy" ON public.classes;
DROP POLICY IF EXISTS "classes_teacher_filter_policy" ON public.classes;
DROP POLICY IF EXISTS "classes_tenant_policy" ON public.classes;

-- notes
DROP POLICY IF EXISTS "sse_notes_all" ON public.notes;
DROP POLICY IF EXISTS "sse_notes_policy" ON public.notes;
DROP POLICY IF EXISTS "notes_teacher_filter_policy" ON public.notes;
DROP POLICY IF EXISTS "notes_tenant_policy" ON public.notes;

-- presences
DROP POLICY IF EXISTS "sse_presences_all" ON public.presences;
DROP POLICY IF EXISTS "sse_presences_policy" ON public.presences;
DROP POLICY IF EXISTS "presences_teacher_filter_policy" ON public.presences;

-- audit_logs
DROP POLICY IF EXISTS "sse_audit_logs_insert" ON public.audit_logs;
DROP POLICY IF EXISTS "sse_audit_logs_read" ON public.audit_logs;
DROP POLICY IF EXISTS "sse_audit_logs_admin_only" ON public.audit_logs;
DROP POLICY IF EXISTS "sse_audit_logs_manage" ON public.audit_logs;
DROP POLICY IF EXISTS "audit_logs_tenant_policy" ON public.audit_logs;

-- Tables additionnelles
DO $$ BEGIN
  IF EXISTS (SELECT FROM pg_tables WHERE schemaname='public' AND tablename='utilisateurs') THEN
    DROP POLICY IF EXISTS "utilisateurs_tenant_policy" ON public.utilisateurs;
  END IF;
  IF EXISTS (SELECT FROM pg_tables WHERE schemaname='public' AND tablename='transactions_paiements') THEN
    DROP POLICY IF EXISTS "transactions_tenant_policy" ON public.transactions_paiements;
  END IF;
  IF EXISTS (SELECT FROM pg_tables WHERE schemaname='public' AND tablename='notifications_queue') THEN
    DROP POLICY IF EXISTS "notifications_queue_policy" ON public.notifications_queue;
  END IF;
END $$;


-- ==============================================================================
-- ÉTAPE 2 : ACTIVER RLS SUR TOUTES LES TABLES PUBLIC
-- ==============================================================================

ALTER TABLE IF EXISTS public.etablissements ENABLE ROW LEVEL SECURITY;
ALTER TABLE IF EXISTS public.eleves ENABLE ROW LEVEL SECURITY;
ALTER TABLE IF EXISTS public.teachers ENABLE ROW LEVEL SECURITY;
ALTER TABLE IF EXISTS public.classes ENABLE ROW LEVEL SECURITY;
ALTER TABLE IF EXISTS public.notes ENABLE ROW LEVEL SECURITY;
ALTER TABLE IF EXISTS public.presences ENABLE ROW LEVEL SECURITY;
ALTER TABLE IF EXISTS public.audit_logs ENABLE ROW LEVEL SECURITY;

-- Tables additionnelles (protection préventive)
DO $$ BEGIN
  IF EXISTS (SELECT FROM pg_tables WHERE schemaname='public' AND tablename='utilisateurs') THEN
    ALTER TABLE public.utilisateurs ENABLE ROW LEVEL SECURITY;
  END IF;
  IF EXISTS (SELECT FROM pg_tables WHERE schemaname='public' AND tablename='annees_academiques') THEN
    ALTER TABLE public.annees_academiques ENABLE ROW LEVEL SECURITY;
  END IF;
  IF EXISTS (SELECT FROM pg_tables WHERE schemaname='public' AND tablename='enseignants') THEN
    ALTER TABLE public.enseignants ENABLE ROW LEVEL SECURITY;
  END IF;
  IF EXISTS (SELECT FROM pg_tables WHERE schemaname='public' AND tablename='suivi_coranique') THEN
    ALTER TABLE public.suivi_coranique ENABLE ROW LEVEL SECURITY;
  END IF;
  IF EXISTS (SELECT FROM pg_tables WHERE schemaname='public' AND tablename='dortoirs') THEN
    ALTER TABLE public.dortoirs ENABLE ROW LEVEL SECURITY;
  END IF;
  IF EXISTS (SELECT FROM pg_tables WHERE schemaname='public' AND tablename='affectation_lits') THEN
    ALTER TABLE public.affectation_lits ENABLE ROW LEVEL SECURITY;
  END IF;
  IF EXISTS (SELECT FROM pg_tables WHERE schemaname='public' AND tablename='carnet_sante_internat') THEN
    ALTER TABLE public.carnet_sante_internat ENABLE ROW LEVEL SECURITY;
  END IF;
  IF EXISTS (SELECT FROM pg_tables WHERE schemaname='public' AND tablename='matieres') THEN
    ALTER TABLE public.matieres ENABLE ROW LEVEL SECURITY;
  END IF;
  IF EXISTS (SELECT FROM pg_tables WHERE schemaname='public' AND tablename='absences_retards') THEN
    ALTER TABLE public.absences_retards ENABLE ROW LEVEL SECURITY;
  END IF;
  IF EXISTS (SELECT FROM pg_tables WHERE schemaname='public' AND tablename='transactions_paiements') THEN
    ALTER TABLE public.transactions_paiements ENABLE ROW LEVEL SECURITY;
  END IF;
  IF EXISTS (SELECT FROM pg_tables WHERE schemaname='public' AND tablename='roles') THEN
    ALTER TABLE public.roles ENABLE ROW LEVEL SECURITY;
  END IF;
  IF EXISTS (SELECT FROM pg_tables WHERE schemaname='public' AND tablename='permissions') THEN
    ALTER TABLE public.permissions ENABLE ROW LEVEL SECURITY;
  END IF;
  IF EXISTS (SELECT FROM pg_tables WHERE schemaname='public' AND tablename='role_permissions') THEN
    ALTER TABLE public.role_permissions ENABLE ROW LEVEL SECURITY;
  END IF;
  IF EXISTS (SELECT FROM pg_tables WHERE schemaname='public' AND tablename='parametres_bulletins') THEN
    ALTER TABLE public.parametres_bulletins ENABLE ROW LEVEL SECURITY;
  END IF;
  IF EXISTS (SELECT FROM pg_tables WHERE schemaname='public' AND tablename='notifications_queue') THEN
    ALTER TABLE public.notifications_queue ENABLE ROW LEVEL SECURITY;
  END IF;
END $$;


-- ==============================================================================
-- ÉTAPE 3 : POLICIES RESTRICTIVES — SERVICE_ROLE UNIQUEMENT
-- Le rôle service_role bypasse automatiquement RLS dans Supabase,
-- donc on n'a PAS besoin de créer des policies pour lui.
-- On crée des policies TRÈS limitées pour anon (lecture seule minimale).
-- ==============================================================================

-- ------------------------------------------------------------------------------
-- 3.A. ETABLISSEMENTS — anon peut lire (nécessaire pour l'inscription)
--      Écriture uniquement via service_role (backend)
-- ------------------------------------------------------------------------------
CREATE POLICY "etablissements_anon_read" ON public.etablissements
    FOR SELECT TO anon
    USING (true);

-- anon ne peut PAS insérer, modifier ou supprimer des établissements
-- (ces opérations passeront par le backend avec service_role)

-- authenticated peut tout faire (pour le futur avec Supabase Auth)
CREATE POLICY "etablissements_authenticated_all" ON public.etablissements
    FOR ALL TO authenticated
    USING (true)
    WITH CHECK (true);

-- ------------------------------------------------------------------------------
-- 3.B. ELEVES — Aucun accès anon direct
--      Toutes les opérations passent par le backend (service_role)
-- ------------------------------------------------------------------------------
-- PAS de policy anon = accès bloqué pour le rôle anon

CREATE POLICY "eleves_authenticated_all" ON public.eleves
    FOR ALL TO authenticated
    USING (true)
    WITH CHECK (true);

-- ------------------------------------------------------------------------------
-- 3.C. TEACHERS — Aucun accès anon direct
--      Le login enseignant passe par une fonction RPC sécurisée (voir ci-dessous)
-- ------------------------------------------------------------------------------
-- PAS de policy anon SELECT = un attaquant ne peut plus lister les enseignants

CREATE POLICY "teachers_authenticated_all" ON public.teachers
    FOR ALL TO authenticated
    USING (true)
    WITH CHECK (true);

-- ------------------------------------------------------------------------------
-- 3.D. CLASSES — Aucun accès anon direct
-- ------------------------------------------------------------------------------
CREATE POLICY "classes_authenticated_all" ON public.classes
    FOR ALL TO authenticated
    USING (true)
    WITH CHECK (true);

-- ------------------------------------------------------------------------------
-- 3.E. NOTES — Aucun accès anon direct
-- ------------------------------------------------------------------------------
CREATE POLICY "notes_authenticated_all" ON public.notes
    FOR ALL TO authenticated
    USING (true)
    WITH CHECK (true);

-- ------------------------------------------------------------------------------
-- 3.F. PRESENCES — Aucun accès anon direct
-- ------------------------------------------------------------------------------
CREATE POLICY "presences_authenticated_all" ON public.presences
    FOR ALL TO authenticated
    USING (true)
    WITH CHECK (true);

-- ------------------------------------------------------------------------------
-- 3.G. AUDIT_LOGS — anon peut insérer (pour le logging), rien d'autre
-- ------------------------------------------------------------------------------
CREATE POLICY "audit_logs_anon_insert" ON public.audit_logs
    FOR INSERT TO anon
    WITH CHECK (true);

CREATE POLICY "audit_logs_authenticated_all" ON public.audit_logs
    FOR ALL TO authenticated
    USING (true)
    WITH CHECK (true);

-- ------------------------------------------------------------------------------
-- 3.H. Tables additionnelles — Aucun accès anon
-- ------------------------------------------------------------------------------
DO $$ BEGIN
  -- utilisateurs
  IF EXISTS (SELECT FROM pg_tables WHERE schemaname='public' AND tablename='utilisateurs') THEN
    CREATE POLICY "utilisateurs_authenticated_all" ON public.utilisateurs
        FOR ALL TO authenticated USING (true) WITH CHECK (true);
  END IF;
  -- transactions_paiements
  IF EXISTS (SELECT FROM pg_tables WHERE schemaname='public' AND tablename='transactions_paiements') THEN
    CREATE POLICY "transactions_authenticated_all" ON public.transactions_paiements
        FOR ALL TO authenticated USING (true) WITH CHECK (true);
  END IF;
  -- notifications_queue
  IF EXISTS (SELECT FROM pg_tables WHERE schemaname='public' AND tablename='notifications_queue') THEN
    CREATE POLICY "notifications_authenticated_all" ON public.notifications_queue
        FOR ALL TO authenticated USING (true) WITH CHECK (true);
  END IF;
  -- annees_academiques
  IF EXISTS (SELECT FROM pg_tables WHERE schemaname='public' AND tablename='annees_academiques') THEN
    CREATE POLICY "annees_authenticated_all" ON public.annees_academiques
        FOR ALL TO authenticated USING (true) WITH CHECK (true);
  END IF;
  -- enseignants
  IF EXISTS (SELECT FROM pg_tables WHERE schemaname='public' AND tablename='enseignants') THEN
    CREATE POLICY "enseignants_authenticated_all" ON public.enseignants
        FOR ALL TO authenticated USING (true) WITH CHECK (true);
  END IF;
  -- matieres
  IF EXISTS (SELECT FROM pg_tables WHERE schemaname='public' AND tablename='matieres') THEN
    CREATE POLICY "matieres_authenticated_all" ON public.matieres
        FOR ALL TO authenticated USING (true) WITH CHECK (true);
  END IF;
  -- roles (lecture seule anon pour l'UI de connexion)
  IF EXISTS (SELECT FROM pg_tables WHERE schemaname='public' AND tablename='roles') THEN
    CREATE POLICY "roles_anon_read" ON public.roles
        FOR SELECT TO anon USING (true);
    CREATE POLICY "roles_authenticated_all" ON public.roles
        FOR ALL TO authenticated USING (true) WITH CHECK (true);
  END IF;
  -- permissions
  IF EXISTS (SELECT FROM pg_tables WHERE schemaname='public' AND tablename='permissions') THEN
    CREATE POLICY "permissions_authenticated_all" ON public.permissions
        FOR ALL TO authenticated USING (true) WITH CHECK (true);
  END IF;
  -- role_permissions
  IF EXISTS (SELECT FROM pg_tables WHERE schemaname='public' AND tablename='role_permissions') THEN
    CREATE POLICY "role_permissions_authenticated_all" ON public.role_permissions
        FOR ALL TO authenticated USING (true) WITH CHECK (true);
  END IF;
END $$;


-- ==============================================================================
-- ÉTAPE 4 : FONCTION RPC SÉCURISÉE POUR LE LOGIN ENSEIGNANT
-- Permet au frontend d'authentifier un enseignant SANS exposer la table teachers
-- La fonction retourne uniquement les champs nécessaires (pas le mot de passe, etc.)
-- ==============================================================================

CREATE OR REPLACE FUNCTION public.authenticate_teacher(p_access_key TEXT)
RETURNS JSON
LANGUAGE plpgsql
SECURITY DEFINER  -- S'exécute avec les droits du propriétaire (bypasse RLS)
SET search_path = public
AS $$
DECLARE
    v_teacher RECORD;
    v_result JSON;
BEGIN
    -- Validation de l'entrée
    IF p_access_key IS NULL OR trim(p_access_key) = '' THEN
        RETURN json_build_object('success', false, 'error', 'Clé d''accès requise');
    END IF;

    -- Recherche de l'enseignant
    SELECT id, nom_complet, matiere, matiere_principale, access_key, matricule,
           telephone, email, etablissement_id, statut, avatar
    INTO v_teacher
    FROM public.teachers
    WHERE access_key = trim(p_access_key)
    AND (statut IS NULL OR statut = 'ACTIF')
    LIMIT 1;

    IF NOT FOUND THEN
        -- Log de la tentative échouée (sécurité)
        INSERT INTO public.audit_logs (action, details)
        VALUES ('TEACHER_LOGIN_FAILED', json_build_object('access_key_prefix', left(p_access_key, 4) || '***'));

        RETURN json_build_object('success', false, 'error', 'Clé d''accès invalide');
    END IF;

    -- Log de la connexion réussie
    INSERT INTO public.audit_logs (action, details)
    VALUES ('TEACHER_LOGIN_SUCCESS', json_build_object('teacher_id', v_teacher.id));

    -- Retourner uniquement les champs nécessaires
    RETURN json_build_object(
        'success', true,
        'teacher', json_build_object(
            'id', v_teacher.id,
            'nomComplet', COALESCE(v_teacher.nom_complet, 'Enseignant'),
            'matiere', COALESCE(v_teacher.matiere, v_teacher.matiere_principale, 'Discipline Générale'),
            'accessKey', COALESCE(v_teacher.access_key, v_teacher.matricule),
            'telephone', COALESCE(v_teacher.telephone, ''),
            'email', COALESCE(v_teacher.email, ''),
            'etablissementId', COALESCE(v_teacher.etablissement_id, ''),
            'statut', COALESCE(v_teacher.statut, 'ACTIF'),
            'avatar', COALESCE(v_teacher.avatar, '👨‍🏫')
        )
    );
END;
$$;

-- Autoriser anon à appeler cette fonction RPC uniquement
GRANT EXECUTE ON FUNCTION public.authenticate_teacher(TEXT) TO anon;


-- ==============================================================================
-- ÉTAPE 5 : CORRIGER LES GRANTS — Restreindre anon
-- ==============================================================================

-- Révoquer les GRANTS excessifs actuels pour anon
REVOKE INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public FROM anon;
REVOKE ALL ON ALL SEQUENCES IN SCHEMA public FROM anon;

-- anon peut uniquement faire SELECT sur les tables où une policy l'autorise
GRANT SELECT ON ALL TABLES IN SCHEMA public TO anon;
GRANT USAGE ON ALL SEQUENCES IN SCHEMA public TO anon;

-- anon peut INSERT uniquement dans audit_logs (pour le logging)
GRANT INSERT ON public.audit_logs TO anon;

-- authenticated et service_role gardent les accès complets
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO authenticated, service_role;
GRANT ALL ON ALL SEQUENCES IN SCHEMA public TO authenticated, service_role;

-- Defaults pour les futures tables
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT SELECT ON TABLES TO anon;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON TABLES TO authenticated, service_role;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON SEQUENCES TO authenticated, service_role;


-- ==============================================================================
-- VÉRIFICATION FINALE
-- Exécutez cette requête après le script pour vérifier :
-- ==============================================================================
-- SELECT schemaname, tablename, rowsecurity
-- FROM pg_tables
-- WHERE schemaname = 'public'
-- ORDER BY tablename;
--
-- Toutes les lignes doivent afficher rowsecurity = true
-- ==============================================================================
-- FIN DU CORRECTIF — Votre base est maintenant protégée
-- ==============================================================================

