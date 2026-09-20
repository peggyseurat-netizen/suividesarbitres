# Charge Arbitre — installer l'application en ligne

Guide pas à pas, sans aucune ligne de code à écrire. Compte **30 minutes** pour les parties 1 et 2 (obligatoires) et **20 minutes** de plus pour Polar (partie 3, optionnelle, à faire quand tu veux).

Ce dont tu as besoin : un ordinateur, ton adresse e-mail, ce dossier décompressé. Tout est gratuit.

**Contenu du dossier**

| Fichier | À quoi il sert |
|---|---|
| `index.html` | l'application |
| `config.js` | les 2 clés de connexion à ta base de données (à remplir en partie 1) |
| `schema.sql` | crée la base de données (partie 1) |
| `schema-polar.sql` | ajoute la synchronisation Polar (partie 3) |
| `supabase/functions/…` | 2 petits programmes serveur pour Polar (partie 3) |
| `excel_vers_app.py` | optionnel : convertit une ancienne fiche Excel |

---

## Partie 1 — Créer la base de données (Supabase) · 15 min

La base de données stocke les comptes et les fiches. Elle est hébergée par Supabase (gratuit).

1. Va sur **https://supabase.com** → **Start your project** → crée un compte avec ton e-mail.
2. Clique **New project** et remplis :
   - **Name** : `charge-arbitre`
   - **Database password** : invente un mot de passe et note-le (tu n'en auras plus besoin ensuite)
   - **Region** : `West EU (Paris)`
   - → **Create new project**. Attends que la page indique que le projet est prêt (1 à 2 min).
3. **Avant d'aller plus loin** : ouvre `schema.sql` avec un éditeur de texte (Bloc-notes sur Windows, TextEdit sur Mac). À la **ligne 12**, vérifie que l'adresse e-mail est **celle que tu utiliseras pour créer ton compte coach**. Change-la si besoin, enregistre.
4. Dans Supabase, menu de gauche → **SQL Editor** → **New query**. Copie **tout** le contenu de `schema.sql`, colle-le dans la grande zone, clique **Run** (en bas à droite). Le message *Success. No rows returned* confirme que c'est bon.
5. Menu de gauche → **Authentication** → **Sign In / Providers** → **Email** → décoche **Confirm email** → **Save**. (Ainsi les arbitres se connectent tout de suite après leur inscription, sans validation par e-mail.)
6. Menu de gauche → **Project Settings** (icône roue crantée, tout en bas) → **API** (ou **Data API**). Tu vois deux informations à copier :
   - **Project URL** — ressemble à `https://abcdefghijkl.supabase.co`
   - **anon public** (dans « Project API keys ») — une longue clé commençant par `eyJ`

   Ouvre `config.js` avec ton éditeur de texte et colle-les entre les guillemets :
   ```
   window.APP_CONFIG = {
     supabaseUrl: "https://abcdefghijkl.supabase.co",
     supabaseAnonKey: "eyJhbGciOi..."
   };
   ```
   Enregistre. (Cette clé est faite pour être visible ; ce sont les règles de la base qui protègent les données.)

---

## Partie 2 — Mettre l'application en ligne (Netlify) · 10 min

1. Va sur **https://app.netlify.com/drop** (crée un compte gratuit si demandé — avec ton e-mail ou GitHub).
2. **Glisse-dépose le dossier** (celui qui contient `index.html` et `config.js`) dans la zone prévue. Après quelques secondes, Netlify affiche une adresse du type `https://quelque-chose-123456.netlify.app`.
3. Conseillé : dans Netlify, **Site configuration** → **Change site name** → tape `charge-arbitre` (ou un autre nom libre). L'adresse devient `https://charge-arbitre.netlify.app`. **C'est l'adresse de l'application** : note-la.
4. Retour dans Supabase → **Authentication** → **URL Configuration** → **Site URL** : colle l'adresse de l'application → **Save**. (Nécessaire pour la fonction « mot de passe oublié ».)

**C'est en ligne.** Pour installer une nouvelle version plus tard : Netlify → ton site → **Deploys** → glisse-dépose à nouveau le dossier. Les données ne bougent pas.

---

## Accéder aux deux interfaces

### Interface coach (toi)
1. Ouvre l'adresse de l'application.
2. Clique **Créer un compte**, avec **l'e-mail indiqué ligne 12 de `schema.sql`** (prénom, nom, catégorie, mot de passe de 8 caractères minimum).
3. Tu arrives directement sur **l'Espace coach** (onglet supplémentaire, visible uniquement pour toi) :
   - une carte par arbitre (charge de la semaine, alertes, pastilles d'évaluation, réponses non lues) ;
   - la charge annuelle de tous les arbitres, semaine par semaine ;
   - le tableau comparatif de la semaine.
4. Clique sur un arbitre → sa fiche complète (lecture seule). Tu peux y remplir **l'évaluation suivi athlétique** de chaque semaine (4 critères : couleur vert / jaune / orange / rouge + commentaire, plus un commentaire général) et écrire des **commentaires** à l'arbitre. Bouton **Retour à l'espace coach** dans la bannière jaune.

Ajouter un second coach plus tard : Supabase → SQL Editor → `update public.profiles set role = 'coach' where email = 'adresse@exemple.fr';` → Run.

### Interface arbitre
1. Envoie l'adresse de l'application à l'arbitre (ça fonctionne sur téléphone comme sur ordinateur).
2. Il clique **Créer un compte** : prénom, nom, catégorie, e-mail, mot de passe.
3. Il remplit sa semaine : clic sur un créneau → thème, durée, intensité (RPE) → la charge se calcule. Données Polar (km, zone 5, Vmax…), remarques, tests VMA dans *Profil & tests*.
4. Il voit l'évaluation et les commentaires du coach (badge « nouveau ») et peut répondre. Il **ne peut pas modifier** l'évaluation.

Astuce : sur téléphone, « Ajouter à l'écran d'accueil » depuis le navigateur donne une icône comme une vraie application.

---

## Partie 3 — Montres Polar (optionnel) · 20 min

Une fois activée, chaque séance enregistrée avec la montre arrive automatiquement dans la semaine de l'arbitre, marquée **« à qualifier »** ; il indique le thème et son RPE. Les champs km, zone 5, Vmax, distances > 19 km/h et VMA→19 km/h sont pré-remplis.

### 3-A. Déclarer l'application chez Polar
1. Va sur **https://admin.polaraccesslink.com** → connecte-toi avec un compte Polar Flow (crée-en un gratuitement si besoin).
2. **Create a new client** :
   - **Client name** : `Charge Arbitre`
   - **Redirect URL** : `https://TON-PROJET.supabase.co/functions/v1/polar-auth/callback`
     → remplace `TON-PROJET` par le début de ta *Project URL* (partie 1, étape 6 ; ex. `abcdefghijkl`).
3. Note le **Client ID** et le **Client Secret** affichés.

### 3-B. Tables Polar
Supabase → **SQL Editor** → **New query** → colle tout `schema-polar.sql` → **Run**.

### 3-C. Les deux programmes serveur
Supabase → menu **Edge Functions** :
1. **Deploy a new function** → **Via Editor**. Nom : `polar-auth`. Efface le code d'exemple, colle le contenu de `supabase/functions/polar-auth/index.ts` → **Deploy**.
2. Recommence avec le nom `polar-sync` et le fichier `supabase/functions/polar-sync/index.ts`.
3. Pour **chacune** des deux fonctions : clique dessus → **Details** (ou *Settings*) → **désactive « Verify JWT »** (Polar appelle ces programmes sans identification ; le contrôle est fait dans le code).
4. **Edge Functions** → **Secrets** → **Add new secret**, trois fois :

   | Name | Value |
   |---|---|
   | `POLAR_CLIENT_ID` | le Client ID (3-A) |
   | `POLAR_CLIENT_SECRET` | le Client Secret (3-A) |
   | `APP_URL` | l'adresse de l'application (partie 2), ex. `https://charge-arbitre.netlify.app` — **sans** `/` à la fin |

### 3-D. Activer l'envoi automatique (une seule fois)
Dans l'application, avec ton compte coach → **Espace coach** → **Notifications Polar** → OK. Le message « Notifications Polar activées » confirme.

### 3-E. Côté arbitre
*Profil & tests* → **Connecter ma montre Polar** → page Polar → **Accepter** → retour dans l'application. Ses 30 derniers jours arrivent immédiatement, puis chaque nouvelle séance automatiquement après la synchronisation de sa montre. Le bouton **Synchroniser Polar** (onglet Semaine) force une récupération.

Remarques : une séance Polar supprimée dans l'application n'est pas réimportée ; les distances > 19 km/h et VMA→19 km/h nécessitent une séance enregistrée avec GPS ; la VMA utilisée est celle du profil (*Ta VMA*).

---

## Reprendre les anciennes fiches Excel (optionnel)

Sur un ordinateur avec Python 3 (`pip install openpyxl`) : `python3 excel_vers_app.py fiche.xlsx` crée un fichier `.json`. L'arbitre l'importe via **Données → Importer une fiche** (ou toi depuis sa fiche).

## Sauvegardes

Supabase garde des sauvegardes quotidiennes (7 jours en gratuit). Chaque utilisateur peut aussi exporter sa fiche (JSON / CSV) dans l'onglet **Données**.

## En cas de problème

| Ce que tu vois | Que vérifier |
|---|---|
| « Profil introuvable » à la connexion | partie 1, étape 4 (`schema.sql` pas exécuté ou en erreur) |
| Impossible de se connecter juste après l'inscription | partie 1, étape 5 (*Confirm email* décoché) |
| Ton compte n'a pas l'onglet Espace coach | l'e-mail de la ligne 12 de `schema.sql` n'est pas celui du compte ; utilise la requête « second coach » ci-dessus |
| Bandeau « Synchronisation impossible » | `config.js` mal rempli, ou pas de connexion internet |
| Polar : « Secrets manquants » | 3-C, étape 4 |
| Polar : retour avec « Connexion impossible » | Redirect URL (3-A) et « Verify JWT » désactivé (3-C, étape 3) |
| Polar : rien n'arrive automatiquement | refais 3-D ; regarde *Edge Functions → polar-sync → Logs* |

Numéro de version de l'application : en bas de page et dans l'onglet **Données**.
