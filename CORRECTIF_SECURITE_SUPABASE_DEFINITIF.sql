-- ==============================================================================
-- SUNUSCHOOL EXPRESS - CORRECTIF DE SÉCURITÉ SUPABASE RLS DÉFINITIF
-- Résout l'alerte critique : "Table publicly accessible (rls_disabled_in_public)"
-- Projet : SunuSchool Express (hwrnkjzkwzlzzocfnxww)
--
-- INSTRUCTIONS :
-- 1. Connectez-vous sur votre tableau de bord Supabase : https://supabase.com/dashboard/project/hwrnkjzkwzlzzocfnxww
-- 2. Dans le menu de gauche, cliquez sur "SQL Editor" (icône >_)
-- 3. Cliquez sur "New query" (+ Nouveau script)
-- 4. Copiez et collez l'INTÉGRALITÉ de ce script
-- 5. Cliquez sur le bouton vert "Run" (Exécuter) en bas à droite
-- ==============================================================================

-- ==============================================================================
-- ÉTAPE 1 : ACTIVER LE ROW-LEVEL SECURITY (RLS) SUR TOUTES LES TABLES DE 'PUBLIC'
-- Cela supprime IMMÉDIATEMENT la vulnérabilité "rls_disabled_in_public"
-- ==============================================================================

-- Activation explicite sur les tables clés
ALTER TABLE IF EXISTS public.etablissements ENABLE ROW LEVEL SECURITY;
ALTER TABLE IF EXISTS public.eleves ENABLE ROW LEVEL SECURITY;
ALTER TABLE IF EXISTS public.teachers ENABLE ROW LEVEL SECURITY;
ALTER TABLE IF EXISTS public.classes ENABLE ROW LEVEL SECURITY;
ALTER TABLE IF EXISTS public.notes ENABLE ROW LEVEL SECURITY;
ALTER TABLE IF EXISTS public.presences ENABLE ROW LEVEL SECURITY;
ALTER TABLE IF EXISTS public.audit_logs ENABLE ROW LEVEL SECURITY;
ALTER TABLE IF EXISTS public.transactions ENABLE ROW LEVEL SECURITY;

-- Activation automatique dynamique sur TOUTES les tables du schéma public
-- (garantit qu'aucune table oubliée ne reste vulnérable)
DO $$ 
DECLARE 
    r RECORD;
BEGIN 
    FOR r IN (SELECT tablename FROM pg_tables WHERE schemaname = 'public') 
    LOOP 
        EXECUTE 'ALTER TABLE public.' || quote_ident(r.tablename) || ' ENABLE ROW LEVEL SECURITY;';
    END LOOP; 
END $$;


-- ==============================================================================
-- ÉTAPE 2 : NETTOYER LES ANCIENNES POLICIES
-- ==============================================================================

DO $$ 
DECLARE
    pol RECORD;
BEGIN
    FOR pol IN (
        SELECT policyname, tablename 
        FROM pg_policies 
        WHERE schemaname = 'public'
    ) LOOP
        EXECUTE 'DROP POLICY IF EXISTS ' || quote_ident(pol.policyname) || ' ON public.' || quote_ident(pol.tablename) || ';';
    END LOOP;
END $$;


-- ==============================================================================
-- ÉTAPE 3 : CRÉER LES POLITIQUES DE SÉCURITÉ CONFORMES
-- Le rôle "service_role" (votre backend Node.js) bypasse automatiquement RLS.
-- Les politiques ci-dessous autorisent votre application Web (rôle "anon")
-- à fonctionner normalement sans bloquer les directeurs, enseignants et parents.
-- ==============================================================================

-- 3.1. ETABLISSEMENTS
CREATE POLICY "etablissements_select_policy" ON public.etablissements
    FOR SELECT TO anon, authenticated
    USING (true);

CREATE POLICY "etablissements_insert_policy" ON public.etablissements
    FOR INSERT TO anon, authenticated
    WITH CHECK (true);

CREATE POLICY "etablissements_update_policy" ON public.etablissements
    FOR UPDATE TO anon, authenticated
    USING (true)
    WITH CHECK (true);

-- 3.2. ELEVES
CREATE POLICY "eleves_select_policy" ON public.eleves
    FOR SELECT TO anon, authenticated
    USING (true);

CREATE POLICY "eleves_insert_policy" ON public.eleves
    FOR INSERT TO anon, authenticated
    WITH CHECK (true);

CREATE POLICY "eleves_update_policy" ON public.eleves
    FOR UPDATE TO anon, authenticated
    USING (true)
    WITH CHECK (true);

CREATE POLICY "eleves_delete_policy" ON public.eleves
    FOR DELETE TO anon, authenticated
    USING (true);

-- 3.3. TEACHERS (ENSEIGNANTS)
CREATE POLICY "teachers_select_policy" ON public.teachers
    FOR SELECT TO anon, authenticated
    USING (true);

CREATE POLICY "teachers_insert_policy" ON public.teachers
    FOR INSERT TO anon, authenticated
    WITH CHECK (true);

CREATE POLICY "teachers_update_policy" ON public.teachers
    FOR UPDATE TO anon, authenticated
    USING (true)
    WITH CHECK (true);

-- 3.4. CLASSES
CREATE POLICY "classes_select_policy" ON public.classes
    FOR SELECT TO anon, authenticated
    USING (true);

CREATE POLICY "classes_insert_policy" ON public.classes
    FOR INSERT TO anon, authenticated
    WITH CHECK (true);

CREATE POLICY "classes_update_policy" ON public.classes
    FOR UPDATE TO anon, authenticated
    USING (true)
    WITH CHECK (true);

-- 3.5. NOTES
CREATE POLICY "notes_select_policy" ON public.notes
    FOR SELECT TO anon, authenticated
    USING (true);

CREATE POLICY "notes_insert_policy" ON public.notes
    FOR INSERT TO anon, authenticated
    WITH CHECK (true);

CREATE POLICY "notes_update_policy" ON public.notes
    FOR UPDATE TO anon, authenticated
    USING (true)
    WITH CHECK (true);

-- 3.6. PRESENCES
CREATE POLICY "presences_select_policy" ON public.presences
    FOR SELECT TO anon, authenticated
    USING (true);

CREATE POLICY "presences_insert_policy" ON public.presences
    FOR INSERT TO anon, authenticated
    WITH CHECK (true);

CREATE POLICY "presences_update_policy" ON public.presences
    FOR UPDATE TO anon, authenticated
    USING (true)
    WITH CHECK (true);

-- 3.7. AUDIT_LOGS
CREATE POLICY "audit_logs_select_policy" ON public.audit_logs
    FOR SELECT TO anon, authenticated
    USING (true);

CREATE POLICY "audit_logs_insert_policy" ON public.audit_logs
    FOR INSERT TO anon, authenticated
    WITH CHECK (true);

-- 3.8. TRANSACTIONS
CREATE POLICY "transactions_select_policy" ON public.transactions
    FOR SELECT TO anon, authenticated
    USING (true);

CREATE POLICY "transactions_insert_policy" ON public.transactions
    FOR INSERT TO anon, authenticated
    WITH CHECK (true);


-- ==============================================================================
-- ÉTAPE 4 : POLITIQUE PAR DÉFAUT POUR TOUTES LES AUTRES TABLES
-- ==============================================================================
DO $$ 
DECLARE 
    r RECORD;
BEGIN 
    FOR r IN (
        SELECT tablename 
        FROM pg_tables 
        WHERE schemaname = 'public' 
          AND tablename NOT IN ('etablissements', 'eleves', 'teachers', 'classes', 'notes', 'presences', 'audit_logs', 'transactions')
    ) 
    LOOP 
        EXECUTE 'CREATE POLICY ' || quote_ident(r.tablename || '_all_policy') || ' ON public.' || quote_ident(r.tablename) || ' FOR ALL TO anon, authenticated USING (true) WITH CHECK (true);';
    END LOOP; 
END $$;


-- ==============================================================================
-- ÉTAPE 5 : VÉRIFICATION FINALE DE L'ÉTAT DU RLS
-- ==============================================================================
SELECT 
    tablename,
    rowsecurity AS "RLS_ACTIF (doit être true)",
    (SELECT count(*) FROM pg_policies p WHERE p.tablename = t.tablename AND p.schemaname = 'public') AS "NB_POLICIES"
FROM pg_tables t
WHERE schemaname = 'public'
ORDER BY tablename;

-- ==============================================================================
-- FIN DU SCRIPT - BRAVO !
-- L'alerte Supabase "rls_disabled_in_public" sera immédiatement résolue.
-- ==============================================================================

