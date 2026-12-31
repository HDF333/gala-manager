# EVEN MANAGER — état du projet (multi-événements)

## 2026-12-24 — Lien court de billet /t/<code> + prénom court dans les SMS

- `qrcodes.short_code` (6 caractères) : billet accessible par `https://gala-manager.vercel.app/t/<code>` (route `/t/:code`, RPC `public_ticket` résout code, ticket_code ou short_code).
- Nouvelle variable SMS `{{prenom_court}}` : dernier prénom (ex. « Moyé Israël Elysée » → « Elysée »).
- Modèle `ticket_link` : « Bonjour {{prenom_court}}, Table N°{{table}} - votre billet : {{lien_ticket}} » (~83 caractères, 1 segment GSM).
- Renvoi des 82 destinataires du 24/12 : 82 acceptés (statut « en file »), 0 échec.

## 2026-12-19 — Table prioritaire (table 007 pour les prochaines inscriptions Premium/VIP)

- Nouvelle colonne `tables_placement.priority` : une table marquée reçoit **les prochaines inscriptions en premier** (toutes catégories), tant qu'elle a de la place, avant la logique par famille.
- Dans **Tables**, une étoile ☆/⭐ sur chaque carte permet de marquer/retirer la priorité.
- **Table 007 marquée prioritaire** pour l'événement en cours : vérifié, une inscription Premium Seul et une VIP Couple y sont allées.
- Migration : `20261219_table_prioritaire.sql`.

## 2026-12-19 — SMS automatiques : découpage en segments (cause des confirmations perdues)

- **Cause** : la passerelle Android n'envoie qu'un seul segment ; les SMS automatiques (`sendTypedSms` : confirmation de participation, confirmation d'inscription…) n'étaient pas découpés. Au-delà de 160 caractères (le lien du billet allonge le message), le message n'était pas délivré. L'écran SMS découpait déjà, pas le chemin automatique.
- **Correctif** : `sendTypedSms` découpe désormais le message en segments de 160 caractères (`splitSms`), chacun envoyé avec une référence `-p1`, `-p2`… comme l'écran SMS.
- Renvoi effectué aux deux participants concernés (AYEWA Henri, KANE LAETICIA SEHI) : 4 segments, 0 échec.

## 2026-12-15 — Adaptation à l'écran de l'ordinateur

- Contenu **pleine largeur** (suppression du plafond 1400 px) : les tableaux et cartes utilisent tout l'écran.
- **Taille de base fluide** : `html { font-size: clamp(13.5px, 0.45vw + 8.4px, 17px) }` → 14,5 px sur un portable 1366, 17 px sur 1920/2560.
- **Barre latérale fluide** : `--sidebar-width: clamp(200px, 15vw, 260px)` ; marges de contenu en `clamp()`.
- Vérifié : 1366 → contenu 1194 px ; 1920 → 1710 px ; 2560 → 2360 px (pleine largeur).

## 2026-12-15 — La carte QR suit automatiquement les informations

- Toute modification d'un participant (nom, prénom, table, catégorie, téléphone…) **régénère sa carte QR** : le texte de la carte (nom, table, catégorie) est mis à jour, tandis que le **QR encodé reste identique** (il ne contient que le code billet).
- Automatique après « Modifier » dans Participants, après « Compacter les tables » (toutes les cartes de l'événement sont régénérées) et via **🔄 Actualiser les QR** dans le menu QR Codes.
- `src/lib/qrRefresh.js` : `refreshGuestQrCard(guestId)` et `refreshEventQrCards(eventId)`.

## 2026-12-13 — QR : informations à jour sans changer l'image

- Le QR n'encode plus que le **code billet** (identifiant stable) : l'image ne change donc jamais quand les informations du participant évoluent.
- **🔄 Actualiser les QR** appelle `refresh_qr_event(event)` : recalcule `qrcodes.data` depuis les tables réelles (nom, catégorie, table, événement) **sans toucher à `imageUrl`**. Seules les images manquantes sont générées.
- Le scan lit les données en base : les informations affichées à l'entrée sont toujours réelles, même si l'ancien QR a été imprimé.

## 2026-12-13 — Correction de la catégorie d'un participant

- Dans **Participants → ✏️ Modifier**, champ **Catégorie** (nom + prix + nombre de personnes).
- RPC `change_guest_category(guest, category)` : met à jour la catégorie, le nombre de places (`people_count`), le **billet** (catégorie + total), la **recette** (montant + référence « Inscription N — Catégorie ») et **déplace la table** si la nouvelle catégorie change de famille ou ne tient plus.
- Même famille (Premium Seul ↔ Premium Couple) : la table est conservée si la capacité le permet.

## 2026-11-29 — Tables partagées par famille de catégories

- `category_group(nom)` : « Premium Seul » et « Premium Couple » → `premium`, idem `vip` et `invite`. L'attribution (`assign_table`) remplit d'abord les places libres de **toute la famille** avant d'ouvrir une nouvelle table ; les nouveaux inscrits comblent donc les trous.
- Menu Tables : regroupement par famille, places libres affichées, bouton **🔄 Actualiser** et bouton **🧩 Compacter les tables** (RPC `repack_tables`) qui replace les participants dans l'ordre d'inscription, supprime les tables vides et renumérote 1..N.
- Migration : `20261129_tables_partagees.sql`.

## 2026-11-29 — SMS : sélection fine des destinataires

- Pour chaque type de message, le bouton **👥 Choisir** ouvre la liste à cocher des participants correspondant à l'audience sélectionnée (Tous, Confirmés, En attente, Payés, Impayés, Présents).
- Badge « X / N destinataires » quand une sélection partielle est active ; « Tout cocher / Tout décocher » ; aucune case cochée = envoi à toute la liste.
- L'audience et la sélection sont indépendantes pour chaque type de message ; changer d'audience remet la sélection à zéro.

## 2026-11-29 — SMS : variables exactes et billet téléchargeable

- Les variables `{{table}}`, `{{billet}}`, `{{categorie}}`, `{{lien}}` sont désormais résolues avec les vraies valeurs : n° de table affiché (et non l'identifiant), code billet du participant, catégorie, lien d'inscription.
- Nouvelle variable `{{lien_ticket}}` : lien vers la page publique **/ticket?code=…** où le participant voit son billet et **télécharge le QR** (PNG).
- Nouveau type de message **« Envoi du billet (lien) »** ; la confirmation d'inscription inclut automatiquement le lien du billet.
- RPC `public_ticket(code)` (anon) + page `/ticket` (mobile) ; migration `20261129_public_ticket.sql`.

## 2026-11-29 — Administration : tri complet et numérotation compacte

- Les **trois tableaux** d'Administration (inscriptions, QR codes, billets) ont des en-têtes triables `▲ ▼`.
- Plus d'identifiants techniques affichés : « N° » est une séquence stable, et « Ticket ID » devient **N° inscription** (numéro du participant) ; la table des billets affiche le participant, sa catégorie, sa table et son total.
- Bouton **🔢 Actualiser la numérotation** : RPC `renumber_event(event)` qui compacte `guests.reg_no` de 1 à N après des suppressions. Les prochaines réinitialisations repartent de 1 (les participants sont supprimés).

## 2026-11-29 — Tri par colonne et mode sombre

- **Tri** : en-têtes cliquables avec triangles `▲ ▼` sur Participants, Administration, Sponsors, Recettes, Dépenses et QR Codes. Bascule croissant/décroissant, tri adapté au type (texte via `localeCompare` français, nombres, dates) — `src/lib/sort.jsx` (`useSortable`, `SortableTh`).
- **Mode sombre** : bouton 🌙/☀️ dans l'en-tête, préférence mémorisée (`localStorage`), thème appliqué par `[data-theme="dark"]` sur `<html>` (`src/lib/theme.jsx` + bloc CSS dédié). Les fonds/typographies écrits en style inline sont neutralisés par des sélecteurs d'attribut pour rester lisibles.

## 2026-11-29 — Lisibilité du menu Tables

- « Table n°00X » passe en **navy gras 16,8 px** sur le fond clair (avant : blanc sur fond clair, illisible).
- Compteurs « invités » et « places » en pastilles claires (bleu clair / ambre) avec texte foncé.
- KPI du menu harmonisés (labels + valeurs) et statut des participants traduit en français dans le détail d'une table.

## 2026-11-29 — QR codes : actualisation et génération à l'import

- Bouton **🔄 Actualiser les QR** dans le menu QR Codes : reprend les informations à jour de chaque participant (nom, catégorie, table, n° d'inscription) et régénère l'image + la carte de chaque QR (`update_qr_data`).
- **Import Excel** : le QR de chaque participant est généré immédiatement (image + carte, table forcée comprise) via `update_qr_by_code`. Un échec éventuel est signalé dans le rapport d'import.
- Migrations : `20261129_qr_refresh.sql`, `20261129_qr_by_code.sql`.

## 2026-11-29 — Import Excel : numéros de table forcés

- La colonne de table est reconnue quel que soit son intitulé (« Table », « N° de table », « Numéro de table »…).
- Le numéro saisi dans le fichier est **appliqué de force** : il déplace le participant même si la table appartient à une autre catégorie et même si sa capacité est dépassée (`assign_guest_table(..., p_force => true)`).
- Le rapport d'import signale une éventuelle table non appliquée avec le motif.

## 2026-11-29 — Import des participants par Excel

- Bouton **⬆️ Importer Excel** dans Participants (fichier `.xlsx`/`.xls`) : colonnes reconnues Nom, Prénom, Email, Téléphone, Tribu, Catégorie, Type, N° de table, Notes (accents et majuscules indifférents).
- **📄 Modèle Excel** téléchargeable avec deux lignes d'exemple.
- Chaque ligne passe par `register_guest` : doublons ignorés, rapport final « X ajouté(s), Y doublon(s), Z erreur(s) » avec le détail par ligne ; la table demandée est affectée après création.
- `xlsx` est chargé à la demande (import dynamique) : le bundle principal ne grossit presque pas.

## 2026-11-29 — Numérotation de bout en bout et tables

- **Numéro d'inscription persistant** (`guests.reg_no`, unique par événement) : repris dans Participants, Administration, détail des tables, dernières inscriptions du tableau de bord, **codes billets** (`EVEN-<event>-<horodatage>-<n°>`) et **références de recettes** (« Inscription N — Catégorie »). Après une réinitialisation, il repart à 1 partout.
- **Réinitialisation** : nouvelle case « Tables vides » (cochée par défaut) qui supprime les tables inoccupées — la numérotation des tables repart donc à n°001.
- **Affectation manuelle** : dans Participants → Modifier, champ « N° de table ». Un numéro existant y place le participant, un numéro libre crée la table ; la capacité est vérifiée (RPC `assign_guest_table`).
- Migrations : `20261129_tables_affectation.sql`, `20261129_reg_no.sql`.

## 2026-11-29 — Participants : numérotation, noms, filtres

- **Numérotation par événement** : le N° affiché (Participants et Administration) est une séquence recalculée par événement — après une réinitialisation, le premier inscrit reprend à **1** (l'identifiant technique en base reste inchangé).
- **Nom avant Prénom** dans toutes les listes (Participants, Administration, Contrôle d'accès, Tables, Tableau de bord, QR, Scan) ; le nom est affiché en majuscules.
- **Filtres Participants** : recherche libre + catégorie + statut, avec compteur « X affiché(s) » et bouton de remise à zéro.

## 2026-11-29 — Réinitialisation d'un événement

- Bouton **♻️ Réinitialiser** sur chaque événement (menu Événements) : cases à cocher pour choisir ce qui est effacé (participants/billets/QR, scans, recettes, dépenses, animations, journal SMS).
- L'événement, ses **catégories**, ses **tables** et son **lien d'inscription public** (`/inscription-publique?event=ID`) restent identiques — aucun changement à refaire sur les affiches.
- RPC `reset_event(...)` SECURITY DEFINER réservée à l'administrateur, retourne les compteurs supprimés. Migration : `20261129_reset_event.sql`.

## 2026-11-23 — Utilisateurs et contrôle d'accès par événement

- Menu **Utilisateurs** : liste filtrée sur l'événement actif (les comptes globaux « Tous événements » restent visibles), bascule « Cet événement / Tous », création rattachée par défaut à l'événement actif.
- Menu **Contrôle d'accès** : journal et statistiques filtrés sur l'événement actif (`access_logs` ajouté aux tables filtrées par événement), nom de l'événement affiché.
- La séparation reste garantie en base pour les rôles non administrateurs via les politiques RLS (`event_id = app_event()`).

## 2026-11-23 — Sponsors, budget, dépenses, programme

- **Sponsors** : « dépôt » devient **Engagement** ; le **Reste à verser** est une colonne calculée (engagement − payé), plus de saisie manuelle ; KPI + taux de recouvrement.
- **Menu Budget** : saisie du budget recettes et du budget dépenses, écrits sur `events` — donc synchronisés avec « Budget recettes » (menu Recettes) et « Budget dépenses » (menu Dépenses) ; résultat prévisionnel vs réel.
- **Dépenses** : dépenses saisies = dépenses réelles ; bloc « Évaluation réel vs prévisionnel » (budget, payé, engagé, reste, économie/dépassement).
- **Programme** : page publique `/programme?event=ID` (consultation sans connexion) + carte « Partager le programme » : QR téléchargeable, lien copiable, envoi SMS aux participants confirmés ou à tous.
- **Client anonyme dédié** (`src/lib/supabasePublic.js`) pour les pages publiques : une session expirée dans le navigateur ne masque plus les données (RLS anon).
- Migrations : `20261123_engagement_budget.sql`, `20261123_programme_public.sql`.

## 2026-11-23 — Langue, paiements et recettes

- **Langue FR/EN** : sélecteur dans l'en-tête (mémorisé en localStorage), i18n maison `src/lib/i18n.jsx` (menu, en-tête, actions rapides, connexion, écran Recettes). Traductions des autres pages à compléter progressivement.
- **Paiement reçu à la confirmation** : trigger `guests_payment_sync` — dès qu'un participant passe à `confirmed`, sa ligne `finances` passe à `paid` (création incluse).
- **Recettes** : KPI Montant reçu / en attente / total / budget ; seuls les paiements reçus sont comptabilisés ; ventilation ventes vs manuel ; formulaire verrouillé sur le type « Manuel » (libellé libre), lignes « Vente » non modifiables/supprimables ; filtres Toutes/Ventes/Manuelles.
- Migration : `supabase/migrations/20261123_paiements_recettes.sql`.

## 2026-11-23 — SMS par événement (SMS MANAGER)

- 10 types de message activables par événement : invitation événement, invitation à s'inscrire, confirmation d'inscription, rappel de paiement, confirmation de paiement, confirmation de participation, rappels J-7 et J-1, message du jour J, remerciement.
- Réglages `sms_settings` (enabled + templates jsonb par événement) et journal `sms_log` ; RPC `log_sms` (anon inclus).
- Écran **SMS** : activation par type, modèle avec variables `{{prenom}} {{evenement}} {{date}} {{lieu}} {{table}} {{categorie}} {{montant}} {{billet}} {{lien}}`, aperçu, choix des destinataires (tous / confirmés / en attente / payés / impayés / présents / numéros manuels), envoi séquentiel + journal.
- Proxys serveur : Edge Function Supabase `sms` (clé `SMS_MANAGER_API_KEY` en secret, déployée) et fonction Vercel `/api/sms` en secours.
- Automatique : confirmation d'inscription à l'inscription, confirmation de participation à la validation admin (si le type est actif).
- Permission `gerer_sms` (Administrateur, Gestionnaire).

## 2026-11-23 — Anti-doublons, tables et module d'animation

- **Anti-doublons** : clé unique par événement (téléphone normalisé > email > nom), index unique partiel `guests_dedupe_uidx`, refus explicite dans `register_guest` (« Doublon : … est déjà inscrit(e) »).
- **Tables** : numérotation globale unique par événement (`n°001…`), index `tables_event_number_uidx`, attribution atomique (`pg_advisory_xact_lock`), capacité vérifiée par trigger, un couple consomme 2 places (`people_count` = `categories.seats`).
- **Animation** : tables `animations`, `animation_questions`, `animation_players`, `animation_answers`, `animation_candidates`, `animation_votes`, `animation_entries`, `animation_draws` + RPC `animation_join/state/answer/vote/enter/draw`, page admin `/animations`, page participant `/animation?event=ID` (quiz, vote, tombola, classement live).
- Migration SQL : `supabase/migrations/20261123_anti_doublons_tables_animation.sql` (idempotente).
- Tests : `npm test` 35/35, `node scripts/e2e-animation.mjs` 20/20.

- Renommage GALA MANAGER → EVEN MANAGER (interface + titre).
- Table events + event_id sur categories/guests/tickets/qrcodes/tables_placement.
- RPC create_event : copie 5 catégories standard + crée 100 tables par événement.
- RPC assign_table(p_people, p_event) : attribution par événement.
- Page Événements : créer/modifier/supprimer/activer un événement (admin).
- Sélecteur : l'événement actif est mémorisé (localStorage), défaut = premier événement.
- Lien public : /inscription-publique?event=ID.
- Événements existants : 1 Dîner Gala 2026, 2 Gala Annuel 2027 (démo).
- Tests 35/35, build OK.
## Relancer

Depuis le dossier durable :

```text
npm install
npm test
npm run build
npm run dev -- --host 127.0.0.1 --port 5173 --strictPort
```

Se connecter avec un utilisateur de **Supabase Authentication → Users du projet**, pas automatiquement avec les identifiants du dashboard Supabase. Ne jamais envoyer le mot de passe dans le chat.

## Suite recommandée

Après accès autorisé au projet Supabase : inspecter le schéma et les politiques, établir une migration sans données fictives, puis corriger/tester les opérations d'inscription, de validation et de QR contre ce contrat. Ne pas annoncer la fin de l'audit global avant ces vérifications.
