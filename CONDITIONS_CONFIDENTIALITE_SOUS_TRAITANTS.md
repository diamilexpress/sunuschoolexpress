# DOSSIER TECHNIQUE : CONDITIONS DE CONFIDENTIALITÉ & CONFORMITÉ DES SOUS-TRAITANTS
## Réponse aux Points 6.1 et 6.3 de la Commission de Protection des Données Personnelles (CDP)
*Conforme aux exigences des articles 70 et 71 de la Loi n° 2008-12 du 25 janvier 2008*

---

### NOTE SYNTHÉTIQUE POUR L'INSTRUCTION CDP

Ce document regroupe les informations techniques, juridiques et contractuelles relatives aux sous-traitants intervenant dans l'architecture de la plateforme SaaS **SunuSchool Express** ([www.sunuschoolexpress.com](https://www.sunuschoolexpress.com)).

---

## 1. PASSERELLE DE PAIEMENT MOBILE MONEY : BICTORYS SAS — POINT 6.1

### Identification du sous-traitant de paiement
- **Raison sociale officielle :** BICTORYS SAS (société de technologie financière éditrice de solutions de paiement électronique, incluant Moneriz)
- **Siège social :** Immeuble Rivonia, Dakar, République du Sénégal
- **Statut légal :** Établissement de paiement / agrégateur agréé et déclaré au Sénégal
- **Activité :** Passerelle de paiement sécurisée en ligne interconnectée avec les opérateurs de monnaie électronique Wave Sénégal et Orange Money (Sonatel).

### Conformité CDP & Cadre Contractuel
1. **Autorisation CDP de BICTORYS SAS :**  
   BICTORYS SAS a fait l'objet d'une déclaration officielle et détient les autorisations requises délivrées par la Commission de Protection des Données Personnelles (CDP) du Sénégal pour le traitement des données financières liées aux transactions de paiement électronique.
2. **Contrat de Partenariat & Convention de Confidentialité :**  
   SunuSchool Express est liée à BICTORYS SAS par un contrat de services et de partenariat technique intégrant des clauses strictes de secret professionnel, de non-divulgation et d'interdiction de réutilisation des données à d'autres fins que le dénouement de la transaction.
3. **Principe de cloisonnement des données bancaires :**  
   Les numéros de téléphone des comptes Mobile Money, les codes secrets (PIN) et les confirmations d'autorisation sont saisis directement dans l'environnement hautement sécurisé de Bictorys / Wave / Orange Money. **SunuSchool Express n'a à aucun moment accès aux codes secrets, ni aux soldes des comptes des utilisateurs.**

---

## 2. HÉBERGEUR DE BASE DE DONNÉES CLOUD : SUPABASE, INC. — POINT 6.3

### Présentation de la solution
- **Société éditrice :** Supabase Inc.
- **Siège :** 970 Toa Payoh North #07-04, Singapour 318992 / Delaware, USA.
- **Infrastructure sous-jacente :** Amazon Web Services (AWS) EMEA.
- **Localisation physique des données scolaires :** **Union Européenne — Région AWS Paris (`eu-west-3`), France.**

### Conformité & Certifications Internationales
- **ISO/IEC 27001:2013 / 27001:2022 :** Certification officielle de Système de Management de la Sécurité de l'Information.
- **SOC 2 Type II :** Audit annuel d'évaluation de la sécurité, de la disponibilité, de la confidentialité et de l'intégrité du traitement des données.
- **Règlement Général sur la Protection des Données (RGPD) :** Respect des standards européens, équivalents et supérieurs aux exigences de la Loi sénégalaise 2008-12.

### Garanties de Sécurité Techniques Implémentées
1. **Chiffrement au repos :** Toutes les tables sont chiffrées selon le standard militaire **AES-256**.
2. **Chiffrement en transit :** Tous les échanges entre les serveurs et la base utilisent des certificats **SSL/TLS 1.3**.
3. **Cloisonnement Row Level Security (RLS) :** Chaque ligne de données possède un identifiant `etablissement_id` verrouillé par une règle de sécurité au niveau du moteur PostgreSQL, interdisant formellement à un établissement d'accéder aux données d'un autre.
4. **Data Processing Addendum (DPA) :** Supabase met à disposition un accord de traitement de données conforme au standard UE (disponible à l'adresse officielle : `https://supabase.com/legal/dpa`).

---

## 3. HÉBERGEUR DU SERVEUR D'APPLICATION (API BACKEND) : RENDER SERVICES, INC. — POINT 6.3

### Présentation de la solution
- **Société éditrice :** Render Services, Inc.
- **Siège :** 525 Brannan St, Suite 300, San Francisco, CA 94107, USA.
- **Rôle dans SunuSchool Express :** Exécution du moteur API Node.js/Express assurant le routage sécurisé des requêtes, la génération des bulletins PDF et les logs d'audit.

### Garanties de Sécurité & Engagements Contractuels
- **Certifié SOC 2 Type II :** Sécurité de l'infrastructure certifiée par audit indépendant.
- **Isolation des conteneurs :** Chaque service applicatif tourne dans un bac à sable conteneurisé hermétique sans accès partagé.
- **Chiffrement systématique :** Redirection forcée de tout le trafic HTTP vers HTTPS avec certificat TLS 256-bit.
- **Politique de sous-traitance et DPA :** Les engagements de protection des données et la liste des sous-traitants sont consultables sur `https://render.com/privacy` et `https://render.com/security`.

---

## 4. RÉSEAU DE DISTRIBUTION FRONTEND & CDN : NETLIFY, INC. — POINT 6.3

### Présentation de la solution
- **Société éditrice :** Netlify, Inc.
- **Siège :** 512 2nd Street, Suite 200, San Francisco, CA 94107, USA.
- **Rôle dans SunuSchool Express :** Hébergement et mise à disposition rapide de la vitrine et des interfaces web statiques (`index.html`, `dashboard.html`).

### Garanties de Sécurité & Engagements Contractuels
- **Certifié SOC 2 Type II & ISO 27001.**
- **Protection Anti-DDoS intégrée :** Filtrage mondial des attaques par déni de service.
- **Data Processing Agreement (DPA) :** Netlify s'engage formellement au respect des données hébergées via son accord type `https://www.netlify.com/legal/dpa/`.

---

## 5. DÉCISION CONCERNANT LE FORMULAIRE DE CANDIDATURE (RÉGIME DE L'AUTORISATION)

Eu égard à la liaison API automatisée reliant SunuSchool Express à la passerelle Moneriz pour les opérations de règlement de scolarité, SunuSchool Express adopte sans réserve la recommandation de la CDP :
> **Le dossier déposé est instruit sous le régime de la DEMANDE D'AUTORISATION PRÉALABLE (Loi 2008-12, Section II, Articles 20 à 25).**

Le formulaire de Demande d'Autorisation officielle dûment complété par voie informatique est annexé au mémoire principal.

---
*Fait à Tivaouane, le 28 Novembre 2026.*  
**M. Moustapha Diamil DIOUF**  
*Fondateur & Directeur Général — SunuSchool Express*
