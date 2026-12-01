# Folio GEA : portfolio de compétences du BUT GEA (PAÉ) — version OVH

Plateforme de dépôt, de suivi et d'évaluation des portfolios des étudiants du BUT GEA. Les référentiels des 4 parcours **GEMA, GPRH, GC2F et CG2P** sont configurés (tronc commun C1 à C3, C4-C5 propres à chaque parcours), d'après le PPN BUT GEA 2022. **CG2P reste masqué des listes de choix tant que l'administrateur ne l'a pas activé** (page *Étudiants et affectations*) : aucun établissement ne l'ouvre encore à l'IUT du Limousin. L'interface propose un **thème clair et un thème sombre** (bouton lune / soleil dans l'en-tête). Elle s'inspire d'UniFolio (IUT de Troyes) et de la démarche portfolio présentée lors des cafés pédagogiques.

**Cette branche (`ovh`) est une variante autonome**, pensée pour un hébergement indépendant de la DSI (ex. OVH), à déployer sans attendre le SSO de l'université. Différences avec la branche [`main`](https://github.com/remiunilim/portfoliogea/tree/main) : la connexion se fait par un **lien envoyé par mail** (comme un « magic link »), pas par mot de passe ni SSO, et un·e étudiant·e inconnu·e de l'outil peut **créer son propre profil** (nom, prénom, année, parcours, référent) après vérification de son adresse — voir [Connexion et déploiement](#connexion-et-déploiement) plus bas. Tout le reste (référentiels, évaluation, export PDF/Excel, administration) est identique.

## Lancer en local

Il faut **Node.js 22.5** ou une version plus récente, et une **base MariaDB** accessible (locale ou distante).

1. Copier `.env.example` en `.env.local` et renseigner les identifiants de connexion à MariaDB (`DB_HOST`, `DB_PORT`, `DB_USER`, `DB_PASSWORD`, `DB_NAME`). La base elle-même est créée automatiquement au premier démarrage si elle n'existe pas encore — il suffit que l'utilisateur indiqué ait le droit de la créer (ou qu'elle existe déjà et que l'utilisateur y ait tous les droits). Renseigner aussi `APP_BASE_URL` et les réglages `SMTP_*` : **indispensables ici**, la connexion elle-même passe par un lien envoyé par mail (voir plus bas).
2. Installer les dépendances et lancer le serveur :

```bash
npm install
npm run dev
```

Ouvrir ensuite http://localhost:3000.

Au premier démarrage **en local** (`npm run dev`, mode démonstration), l'application crée les tables puis les remplit avec un jeu de démonstration de 3 enseignants (dont une administratrice) et 12 étudiants répartis en BUT1, BUT2 et BUT3, dont 2 en GPRH (Sarah Benali, Maxime Laurent) et 2 en GC2F (Julie Perrin, Antoine Masson). Les PDF déposés restent stockés localement dans le dossier `data/fichiers/`. Pour repartir de zéro, vider la base (`DROP DATABASE` puis relancer) et supprimer le dossier `data/`.

**Sécurité des connexions** : une fois connecté·e, le navigateur ne garde qu'un jeton de session aléatoire (cookie `folio_session`), jamais l'identifiant du compte ; la base n'en conserve que l'empreinte (table `sessions`, valable 7 jours). Se déconnecter, supprimer ou désactiver le compte le rend aussitôt inutilisable. Le cookie est réservé au HTTPS dès que `APP_BASE_URL` commence par `https://`.

**Mode démonstration** (comptes fictifs, connexion en choisissant un compte sans mot de passe) : actif d'office en local, **jamais en production** sauf `MODE_DEMO=1` dans `.env.local`. Sur un serveur, une base neuve reste donc vide : renseigner `ADMIN_EMAIL` (votre adresse) pour que le premier compte administrateur soit créé au démarrage, puis importer les étudiants et enseignants.

**Autres protections** :
- Limite des tentatives : connexion par mot de passe (10 échecs par compte ou 50 par adresse IP, blocage de 15 minutes) et demandes de lien de connexion (30 par adresse IP en 10 minutes, 200 par heure pour tout le site) ; seuils larges, car une salle de TD entière partage souvent la même adresse IP (`src/lib/limite.ts`).
- En-têtes de sécurité (`next.config.ts`) : le site ne peut pas être affiché dans un cadre d'un autre site, les adresses complètes (qui peuvent contenir un jeton) ne sont jamais transmises à un autre site, et le type des fichiers est imposé.
- Sur le serveur, Next.js n'écoute que `127.0.0.1` (`-H 127.0.0.1` dans `deploy/folio-gea.service`) : on ne peut le joindre qu'à travers Apache et HTTPS. Les minuteurs d'envoi des courriels appellent directement `http://127.0.0.1:3000`, pour que leur secret n'apparaisse pas dans les journaux d'Apache. Apache impose le HTTPS au navigateur (`Strict-Transport-Security`). **Ces fichiers sont copiés dans `/etc` à l'installation : `deploy/mettre-a-jour.sh` ne les met pas à jour, il faut reporter les changements à la main.**

## Fonctionnalités

- **Étudiant** : un onglet *Présentation*, puis un onglet par compétence de l'année. Chaque onglet contient un argumentaire saisi dans l'outil et de 1 à 3 traces PDF de 10 Mo maximum. Les traces peuvent être renommées, remplacées ou supprimées à tout moment, car il n'y a pas de période de dépôt. Les années précédentes (BUT1, BUT2) restent accessibles et peuvent être complétées.
- **Enseignant·e référent·e** : chaque étudiant a un enseignant référent, seul (avec l'administrateur) à l'évaluer, le noter et le commenter. Le tableau de promotion indique l'état des dépôts, les évaluations, les brouillons à publier, les modifications faites depuis la dernière visite et le fil d'activité.
- **Tous les étudiants** : à côté de BUT1 BUT2 BUT3, le bouton *Afficher tous les étudiants* montre à tout enseignant·e l'ensemble des promotions ; il ouvre n'importe quel portfolio en consultation (parties publiées, évaluations publiées, sans formulaire d'évaluation). Le bouton devient alors *Afficher mes étudiants* pour revenir à sa vue personnelle. Pour l'administrateur, le même bouton bascule entre tous les étudiants et ceux dont il est référent.
- **Référentiels paramétrables par PN** (page *Référentiels et grilles*, administrateur) : une version par programme national (PN 2022, PN 2027…), stockée en base (table `referentiels`, JSON). Pour chaque compétence : code, nom court, intitulé, composantes essentielles, situations, niveau et apprentissages critiques par année, grille d'évaluation. Parcours ajoutables (autre département). Chaque étudiant·e garde la version de son entrée en formation (colonne `utilisateurs.referentiel`) : le passage d'année ne la change pas. Le réglage « Version attribuée aux nouveaux comptes » (par année de BUT) décide de celle des comptes créés ensuite. **Arrivée d'un nouveau PN** : *Nouvelle version* (copie de l'actuelle), adapter ce qui change, puis « Nouveaux comptes en BUT1 → nouveau PN » ; les BUT2 et BUT3 gardent l'ancien. L'année suivante, passer aussi BUT2 au nouveau PN. Un cas particulier (redoublement) se règle sur la fiche de l'étudiant. La première version est créée au démarrage depuis `src/lib/pn-2022.ts`. Modifier une version déjà suivie reste possible : un code de compétence renommé est reporté sur les dépôts existants (dépôts, argumentaires, traces, évaluations, commentaires, journal), et les AC cochés sur les traces suivent les AC déplacés ou reformulés (un AC supprimé est décoché). Le transfert entre instances emporte les référentiels (sans écraser une version de même code), le statut d'étudiant·e évaluateur·rice et les évaluations par les pairs.
- **Dépôt d'une trace** : l'étudiant·e coche les apprentissages critiques couverts (au moins un) et indique la date de réalisation (obligatoire, pas dans le futur). Les AC apparaissent sur chaque trace, dans le PDF, et la liste des AC de la compétence indique combien de traces couvrent chacun. Les traces déposées avant cette version affichent « AC non renseignés », et un bandeau invite l'étudiant·e à les compléter, avec un lien vers chaque compétence concernée.
- **Grilles d'évaluation** : chaque épreuve de la notation (voir ci-dessous) a sa grille ; une compétence peut aussi recevoir sa propre grille dans *Référentiels et grilles*, qui remplace alors, pour cette compétence, celle de l'épreuve « par compétence ». L'enseignant·e remplit la grille dans le formulaire : total ramené sur 20, malus cochés déduits, bouton *Reporter dans la note* ; la note reste celle saisie. Les points sont enregistrés avec le brouillon (colonnes `grille` des tables `evaluations`, `rendez_vous` et `notes_epreuves`). L'étudiant·e voit les critères et les niveaux attendus.
- **Étudiant·e évaluateur·rice (évaluation par les pairs)** : sur la fiche d'un·e étudiant·e (ex. BUT3 GPRH), cocher *Étudiant·e évaluateur·rice* ; puis lui confier des portfolios (fiche de l'étudiant évalué, ou en lot depuis *Passage d'année et réaffectations*, colonne *Évaluateur pair*). Il ou elle voit la page *Portfolios à évaluer*, lit les dépôts publiés de ces portfolios et laisse par compétence un niveau, un commentaire et la grille éventuelle, sans note (table `evaluations_pairs`). L'étudiant·e évalué·e et ses enseignant·e·s lisent cette évaluation ; elle ne compte pas dans la note. Le pair ne voit ni les notes, ni les rendez-vous, ni les commentaires des enseignants, et ne peut pas télécharger le PDF.
- **Évaluation en deux temps** : l'enseignant évalue chaque compétence en brouillon, puis la publie, compétence par compétence ou toute une année d'un coup. L'évaluation comprend un niveau qualitatif (Non acquis, En cours d'acquisition, Acquis, Dépassé), une **note sur 20 obligatoire** et un commentaire. L'étudiant ne voit que la version publiée. Si un brouillon modifie une évaluation déjà publiée, l'étudiant continue de voir l'ancienne version jusqu'à la nouvelle publication.
- **Système de notation paramétrable** (page *Notation*, administrateur ; `src/lib/notation.ts`, table `notation`) : pour chaque année de BUT, la liste des épreuves notées sur 20 et leur poids (la somme doit faire 100 %). Trois types d'épreuves : *rendez-vous de suivi* (deux au plus, avec date et compte rendu, table `rendez_vous`), *évaluation unique* (ex. classeur écrit, table `notes_epreuves`) et *évaluation par compétence* (une au plus par année, ex. oral final ou rapport de validation : la note de l'onglet de chaque compétence, table `evaluations`). Chaque épreuve a une période et des consignes affichées, et une grille facultative : critères notés, niveaux décrits avec leurs points (ex. « La normalité : 5 à 9 »), malus (ex. −2 s'il a fallu fixer un autre rendez-vous). Barème par défaut tiré du guide enseignants (annexes A à E) : BUT2 = RDV 1 15 %, RDV 2 20 %, classeur 25 %, oral final 40 % ; BUT3 = RDV 1 20 %, RDV 2 20 %, rapport de validation de compétences 60 % (contexte /5, traces /5, réflexif /10) ; BUT1 = l'ancienne formule 10 % / 20 % / 70 %, sans grille. Une année sans épreuve n'a pas de note : seul le niveau est évalué. Modifier la notation ne touche pas aux notes saisies, seules les notes finales sont recalculées.
- **Notes de l'année et notes finales** (onglet *Suivi et notes*) : une carte par rendez-vous ou évaluation unique (grille, note sur 20 obligatoire, commentaire), en brouillon puis publiée. La note finale de chaque compétence est la moyenne des épreuves de l'année pondérée par leurs poids (un rendez-vous ou une évaluation unique compte avec la même note pour toutes les compétences) ; elle s'affiche quand toutes les notes sont publiées (le référent voit un calcul provisoire sur ses brouillons). Le tableau de suivi, l'export Excel et le PDF ont une colonne par épreuve. L'ERP GEA reçoit la note finale de chaque compétence (`/api/erp/notes`).
- **Apprentissages critiques numérotés** selon la convention des BUT : AC + n° de compétence + n° de niveau + rang (ex. AC11.01, AC42.03).
- **Administrateur** : il voit tous les étudiants, filtre le tableau par référent et gère la page *Étudiants et affectations* :
  - import d'une liste Excel (.xlsx) ou CSV avec les colonnes **Nom, Prénom, Email étudiant, Année, Parcours, Enseignant référent, Email enseignant** (Groupe facultatif). Un modèle est téléchargeable depuis la page. Un aperçu ligne par ligne (créations, mises à jour, erreurs) précède l'import ; les étudiants existants sont reconnus par leur email ou leur nom, les référents par leur email ou leur nom, et les enseignants inconnus peuvent être créés automatiquement ;
  - ajout manuel d'un étudiant ou d'un enseignant (avec ou sans droits d'administrateur) ;
  - affectation des référents, étudiant par étudiant ;
  - fiche de chaque compte : modification (identité, email, année, parcours, groupe, référent, droits), désactivation (sortie de formation, départ : accès fermé, données conservées), suppression définitive (un étudiant avec tout son portfolio ; un enseignant seulement s'il n'a laissé aucune évaluation ni action), avec saisie du nom pour confirmer ;
  - **passage d'année et réaffectations groupés** (page dédiée) : filtre par année, par référent ou par nom, sélection multiple, puis changement d'année (« année suivante » ou année précise), de parcours, de référent ou de groupe ; désactivation groupée en fin de formation. Chaque changement est inscrit dans le journal de l'étudiant.
  - **archivage et suppression groupés** (page dédiée *Archivage et suppression*) : même filtre par année/référent/nom pour viser une cohorte entière (ou un·e seul·e étudiant·e), puis archivage (accès fermé, portfolio conservé) ou suppression définitive de tous les portfolios sélectionnés — cette dernière demande de taper « SUPPRIMER » pour confirmer, après avoir affiché la liste exacte des personnes concernées.
- **Commentaires de l'enseignant** (facultatifs) : sous la présentation et sous l'argumentaire de chaque compétence publiée, le référent (ou l'administrateur) peut laisser un commentaire. L'étudiant est prévenu (notification, et courriel selon sa préférence) et voit une bulle rouge à côté de sa zone de texte et sur l'onglet concerné tant qu'il ne l'a pas lu ; le référent voit si chaque commentaire a été lu et peut retirer les siens. Table `commentaires`, créée automatiquement au démarrage.
- **Notifications** : l'étudiant est prévenu dans l'outil (cloche dans l'en-tête) dès qu'une évaluation est publiée ; le référent, dès qu'un de ses étudiants dépose ou modifie un argumentaire, une trace ou sa présentation (une seule notification par dépôt tant qu'elle n'est pas lue). Chacun choisit sur sa page *Mon compte* (clic sur son nom) de recevoir aussi un courriel : à chaque fois, en récapitulatif quotidien (enseignants) ou jamais. Les courriels de notification sont placés dans une file d'attente et expédiés par SMTP (voir `.env.example`) — **mais l'envoi réel reste coupé pour tout le monde tant que l'administrateur ne l'a pas activé** (page *Étudiants et affectations*, section « Envoi des courriels ») : par défaut, personne n'en reçoit, et la préférence de chacun est verrouillée sur *Mon compte* en attendant. Ce réglage ne concerne pas les courriels de connexion, toujours envoyés immédiatement (voir plus bas).
- **Export PDF** : l'onglet *Portfolio complet* produit un seul PDF qui contient, dans l'ordre :
  - une couverture et un sommaire paginé ;
  - la présentation de l'étudiant ;
  - pour chaque année et chaque compétence, une page avec l'évaluation publiée (niveau, note, note finale), les apprentissages critiques numérotés (ex. AC24.03, AC34.01 — année de BUT puis numéro de compétence, conforme au PPN) et l'argumentaire, suivie des traces PDF intégrées ;
  - pour chaque année, une page « Notes de l'année et notes finales » (une ligne par épreuve de la notation).

  Chaque page de trace porte en pied de page une étiquette qui situe la trace dans le portfolio.
- **Export Excel des notes** : sur la page *Mes étudiants* / *Suivi des portfolios*, chaque enseignant·e exporte les notes (brouillons et publiées) de ses étudiants, une feuille par année de BUT ; l'administrateur exporte tous les étudiants, ou un sous-ensemble filtré par référent ou parcours.
- **Transfert entre instances** (page *Transfert entre instances*, lien depuis *Étudiants et affectations*) : exporte en un seul fichier .zip tous les comptes et portfolios de cette instance (y compris les PDF déposés), pour les importer sur une autre installation de Folio GEA — utile par exemple pour faire basculer les données de la version OVH vers la version DSI une fois celle-ci déployée. Les comptes déjà présents sur la destination (même adresse mail) sont reconnus et jamais écrasés ; seuls les comptes, portfolios et évaluations absents sont ajoutés. ⚠️ Réimporter deux fois le même export duplique les traces (fichiers PDF) : à n'utiliser qu'une seule fois par export, ou en acceptant ce doublon.
- **Journal** : chaque dépôt, modification, évaluation ou publication est tracé (qui, quoi, quand). Pour les fichiers, seule la dernière version est conservée.

## Organisation du code

| Fichier | Rôle |
| --- | --- |
| `src/lib/referentiel.ts` | Compétences, niveaux et apprentissages critiques des 4 parcours (GEMA, GPRH, GC2F, CG2P), pondération des notes (source unique, à mettre à jour avec le nouveau programme national) |
| `src/lib/db.ts` | Schéma MariaDB, requêtes (toutes asynchrones) et jeu de démonstration |
| `src/lib/session.ts` | Session (cookie) et règles d'accès (étudiant, référent, administrateur) |
| `src/lib/lien-connexion.ts`, `src/app/connexion/lien`, `src/app/connexion/creer-profil`, `src/components/connexion.tsx` | Connexion par lien envoyé par mail et auto-inscription étudiant·e (jeton à usage unique, 20 min) |
| `src/lib/export-pdf.ts` | Assemblage du portfolio en un seul PDF (pdf-lib) |
| `src/lib/export-notes.ts`, `src/app/enseignant/export` | Export Excel des notes (ExcelJS) |
| `src/lib/transfert.ts`, `src/app/admin/transfert` | Transfert de toutes les données vers/depuis une autre instance (export/import .zip, JSZip) |
| `src/lib/mail.ts`, `src/lib/courriels.ts` | Envoi SMTP et vidage de la file de courriels (`src/app/api/cron/courriels`, déclenché périodiquement, voir `deploy/`) |
| `src/lib/import-etudiants.ts` | Lecture, contrôle et application de l'import des listes d'étudiants (ExcelJS), modèle Excel |
| `src/app/notifications` | Notifications de l'utilisateur |
| `src/app/actions.ts` | Server Actions : dépôts, évaluations, publication, affectations, journal |
| `src/app/portfolio/[etudiantId]` | Portfolio à onglets (étudiant et enseignant) |
| `src/app/enseignant` | Tableau de suivi (filtré par référent) |
| `src/app/admin/affectations` | Import, ajout de comptes, affectation des référents |
| `src/app/admin/comptes/[id]` | Fiche d'un compte : modification, désactivation, suppression |
| `src/app/admin/passage` | Passage d'année et réaffectations groupés |
| `src/app/admin/archivage` | Archivage ou suppression définitive, par étudiant·e ou par cohorte (filtre par année) |
| `src/app/compte` | Mon compte : préférence de notification par courriel |
| `src/app/fichiers/[id]`, `src/app/export/[etudiantId]` | Accès contrôlé aux traces et à l'export PDF |

| `maquette/folio-gea-maquette.html` | Maquette autonome à partager (un seul fichier, données dans le navigateur) |
| `maquette/source/` | Source de la maquette publiée sur Claude, ses tests (`node maquette/source/test-maquette.cjs`) et le script qui produit la version autonome (`node maquette/source/autonome.cjs maquette/source/folio-gea.html maquette/folio-gea-maquette.html`) |

## Connexion et déploiement

Cette version se déploie **sans dépendre de la DSI** (pas de SSO universitaire à attendre) : elle garde exactement la même infrastructure que la branche principale (Next.js/Node.js derrière Apache, MariaDB, systemd), mais remplace la connexion par un **lien envoyé par mail**, sur le principe d'un « magic link » :

- La personne saisit son adresse mail universitaire sur `/connexion`.
- **Si un compte existe** pour cette adresse (créé par l'administrateur, import Excel, ajout manuel, ou par auto-inscription — voir ci-dessous), elle reçoit un mail avec un lien de connexion **valable 20 minutes et à usage unique**. En cliquant, elle est connectée directement.
- **Si l'adresse est inconnue**, elle reçoit à la place un mail avec un lien de **création de profil**, menant à `/connexion/creer-profil` : Nom, Prénom, Année, Parcours (à partir de BUT2) et enseignant·e référent·e, tous obligatoires. Le compte n'existe qu'à partir de la soumission de ce formulaire — le lien sert uniquement à prouver que la personne possède bien cette adresse, pas à créer le compte lui-même. **Réservé aux étudiant·e·s** : un·e enseignant·e a toujours besoin d'un compte créé par l'administrateur. Le référent choisi reçoit une notification dans l'outil.
- Le message affiché après la demande est **volontairement identique dans tous les cas** (adresse déjà enregistrée ou non), pour ne pas révéler quelles adresses existent, et un deuxième envoi est bloqué pendant une minute si la personne redemande un lien trop vite (anti-spam basique).
- `EMAIL_ETUDIANTS_DOMAINES` (`.env.local`) restreint l'auto-inscription à un ou plusieurs domaines, déjà réglé sur `unilim.fr,etu.unilim.fr` dans `.env.example` (seules des adresses `@unilim.fr` ou `@etu.unilim.fr` pourront créer un profil). Le domaine doit correspondre exactement : un sous-domaine se cite à part. À laisser vide seulement en local/démo. Sans effet sur la connexion d'un compte déjà créé.

**Conséquence importante** : sans adresse mail (ou si l'auto-inscription n'est pas utilisée), une personne ne peut pas se connecter du tout. L'import et l'ajout manuel le rappellent désormais clairement. L'administrateur peut toujours renseigner, corriger une adresse, ou revoir/supprimer un profil créé par auto-inscription, sur la fiche du compte (page *Étudiants et affectations*).

### À préparer avant de déployer

- **Un nom de domaine et un certificat HTTPS** (ex. Let's Encrypt / Certbot) : `deploy/apache-folio-gea.conf` est à adapter avec le nom de domaine réel.
- **`APP_BASE_URL`** (`.env.local`) : l'adresse publique exacte de l'application (ex. `https://folio-gea.exemple.fr`), utilisée pour construire le lien envoyé par mail. Sans certificat ni domaine, la connexion fonctionne quand même mais le lien renverra vers une adresse non chiffrée — à éviter en usage réel. **Si le lien reçu par mail ouvre `localhost`**, c'est que `APP_BASE_URL` a été laissée à sa valeur d'exemple : la corriger dans `.env.local` sur le serveur, puis `sudo systemctl restart folio-gea` (le journal du service, `journalctl -u folio-gea`, le signale aussi). Les liens déjà envoyés restent faux : redemander un lien.
- **Un service d'envoi de mail fiable** (`SMTP_*` dans `.env.local`) : **indispensable dès le premier jour**, puisque c'est le seul moyen de se connecter. Un service d'envoi transactionnel (plutôt que le SMTP d'une messagerie classique) est recommandé : plus fiable, et moins susceptible d'être classé comme spam par les messageries des étudiants et enseignants. Les VPS de certains hébergeurs (OVH compris) bloquent par défaut le port SMTP sortant 25 pour lutter contre le spam : vérifier auprès de l'hébergeur, ou passer par un service tiers qui utilise un autre port (587/465).
- **MariaDB** : identique à la branche principale (`DB_*` dans `.env.local`).

### Sur le serveur Linux (Ubuntu), identique à la branche principale

```bash
sudo apt install nodejs npm apache2 mariadb-server   # ou Node.js 22 via NodeSource si la version d'Ubuntu est plus ancienne
node -v                                              # 22.5 minimum
npm install
npm run build && npm run start                       # ou via le service systemd (deploy/folio-gea.service)
```

Modèles prêts à adapter dans `deploy/` (**vérifiés en conditions réelles** sur un Linux de test — build de production, service `folio-gea` démarré par systemd, relais Apache fonctionnel de bout en bout) :
- `deploy/apache-folio-gea.conf` : site Apache (reverse proxy + HTTPS)
- `deploy/folio-gea.service` : service systemd (lance `next start`) — bien suivre l'ordre des commandes dans ses commentaires : le dossier `data/` doit exister (avec les bons droits) **avant** le premier démarrage, sinon le service échoue (erreur systemd 226/NAMESPACE). Installation recommandée par `git clone` directement sur le serveur (plutôt que copier le dossier), pour pouvoir mettre à jour avec `git pull` ensuite.
- `deploy/mettre-a-jour.sh` : met à jour vers la dernière version poussée sur GitHub (`sudo deploy/mettre-a-jour.sh`, depuis le serveur). Ne touche **jamais** à la base MariaDB ni aux PDF déposés (`data/`) : le code de l'application et les données sont séparés, une mise à jour ne fait que remplacer les fichiers du programme et redémarrer le service. Si une nouvelle fonctionnalité ajoute une colonne ou une table, l'application la crée elle-même au redémarrage, sans rien effacer de ce qui existe déjà.
- `deploy/folio-gea-courriels.service`/`.timer` et `deploy/folio-gea-courriels-quotidien.service`/`.timer` : vidage périodique de la file des courriels de *notification* (sans effet sur la connexion, envoyée immédiatement)

## Mettre à jour une installation existante

Une mise à jour (nouvelle fonctionnalité, correction) ne touche jamais aux étudiants ni à leurs portfolios : seul le code de l'application change, jamais la base MariaDB ni les PDF déposés (`data/`). Pour l'appliquer sur le serveur :

```bash
sudo deploy/mettre-a-jour.sh
```

Ce script récupère la dernière version sur GitHub (`git pull`), réinstalle les dépendances si besoin, recompile et redémarre le service. Par prudence avant une mise à jour importante, une sauvegarde rapide de la base reste une bonne habitude : `mysqldump -u folio_gea -p folio_gea > sauvegarde-$(date +%Y%m%d).sql`.

## Serveur de démonstration (données fictives)

Un second site, `test.folio-gea.fr`, peut tourner sur le même serveur que le site en ligne sans y toucher (dossier `/srv/folio-gea-test`, port 3201, base `folio_gea_test`). Il fonctionne en mode démonstration (`MODE_DEMO=1`) : une vingtaine d'étudiant·e·s fictif·ve·s des trois années et des parcours GEMA, GPRH et GC2F, avec dépôts publiés, brouillons, évaluations et rendez-vous, et une page de connexion où l'on choisit un compte fictif (administrateur, enseignant·e, étudiant·e). Un bandeau rappelle sur chaque page que tout est fictif. Aucun mail n'est envoyé.

- Installation : `deploy/installer-serveur-test.sh` (voir l'en-tête du script), puis `deploy/apache-folio-gea-test.conf` et certbot.
- Remettre les données fictives à neuf (avant une démonstration) : `sudo bash /srv/folio-gea-test/deploy/installer-serveur-test.sh --reinitialiser`.
- Suivre une nouvelle version : `… --mettre-a-jour`.

Le mode démonstration n'est jamais actif sur le site réel (`MODE_DEMO` absent de son `.env.local`) : la page de connexion y reste celle du lien par mail.

## Reporté aux étapes suivantes

- Choix et mise en place du serveur OVH (VPS ou Public Cloud), nom de domaine, certificat HTTPS, sauvegardes de la base MariaDB
- Choix d'un service d'envoi de mail transactionnel fiable
- Nouvelles versions du référentiel, le jour où le nouveau programme national sera publié
- Activer CG2P (page *Étudiants et affectations* → section « Parcours CG2P ») quand l'IUT ouvrira ce parcours
