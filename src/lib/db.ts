import mysql, { type Pool, type PoolConnection } from "mysql2/promise";
import fs from "node:fs";
import path from "node:path";
import { createHash, randomUUID } from "node:crypto";
import { genererPdfDemo } from "./pdf-demo";
import { lienAbsolu } from "./url-publique";
import { PN_2022 } from "./pn-2022";
import { competencesDeLAnnee, estAnneeBUT, PARCOURS_PAR_DEFAUT, type Referentiel } from "./referentiel";
import { epreuvesDe, NOTATION_PAR_DEFAUT, normaliserNotation, noteFinale, numeroRdv, verifierNotation, type Notation } from "./notation";
import type { AnnuaireErp } from "./liaison-erp";

// Stockage : MariaDB (connexion ci-dessous) pour les données, un dossier local pour les PDF déposés.
export const DOSSIER_DONNEES = path.join(process.cwd(), "data");
export const DOSSIER_FICHIERS = path.join(DOSSIER_DONNEES, "fichiers");

export type Role = "etudiant" | "enseignant" | "admin";

export type Utilisateur = {
  id: string;
  nom: string;
  prenom: string;
  email: string;
  role: Role;
  annee_but: number | null;
  groupe: string | null;
  parcours: string | null;
  referent_id: string | null;
  // 0 = compte désactivé (sortie de formation, départ) : données conservées, plus d'accès.
  actif: number;
  // Notifications par courriel : « immediat », « quotidien » (enseignants) ou « aucun ».
  pref_courriel: PreferenceCourriel;
  // Version du référentiel (programme national) suivie par l'étudiant·e, fixée à son entrée.
  referentiel: string | null;
  // 1 = étudiant·e évaluateur·rice (ex. BUT3 GPRH) : évalue les portfolios qui lui sont confiés.
  evaluateur: number;
  // Étudiant·e évaluateur·rice chargé·e d'évaluer ce portfolio (évaluation par les pairs).
  evaluateur_id: string | null;
  // Dernière ouverture de session (ISO, UTC) ; null = jamais connecté·e depuis la mise en place.
  derniere_connexion?: string | null;
};

export type PreferenceCourriel = "immediat" | "quotidien" | "aucun";

export type Argumentaire = {
  etudiant_id: string;
  annee: number;
  competence: string;
  texte: string;
  maj_le: string;
};

export type Trace = {
  id: string;
  etudiant_id: string;
  annee: number;
  competence: string;
  titre: string;
  description: string;
  fichier_nom: string;
  taille: number;
  depose_le: string;
  maj_le: string;
  // Apprentissages critiques couverts (codes AC, JSON) et date de réalisation (AAAA-MM-JJ),
  // demandés au dépôt ; vides pour les traces déposées avant cette fonctionnalité.
  acs: string | null;
  date_realisation: string | null;
};

export function acsDeTrace(t: Pick<Trace, "acs">): string[] {
  try {
    const v = t.acs ? JSON.parse(t.acs) : [];
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : [];
  } catch {
    return [];
  }
}

// Le brouillon (niveau, commentaire) reste privé ; l'étudiant ne voit que la version publiée.
export type Evaluation = {
  etudiant_id: string;
  annee: number;
  competence: string;
  niveau: string;
  commentaire: string;
  enseignant_id: string;
  maj_le: string;
  niveau_publie: string | null;
  commentaire_publie: string | null;
  publiee_le: string | null;
  publiee_par: string | null;
  // Note sur 20, obligatoire avec tout niveau évalué : brouillon et version publiée, comme le niveau.
  note: number | null;
  note_publiee: number | null;
  // Points saisis dans la grille d'évaluation de la compétence (JSON), aide privée de l'enseignant·e.
  grille: string | null;
};

export function brouillonNonPublie(e: Evaluation | undefined): boolean {
  return !!e && (e.niveau_publie !== e.niveau || (e.commentaire_publie ?? "") !== e.commentaire || e.note_publiee !== e.note);
}

export type EntreeJournal = {
  id: number;
  etudiant_id: string;
  acteur_id: string;
  annee: number | null;
  competence: string | null;
  type: string;
  detail: string;
  cree_le: string;
};

// ---------- Connexion MariaDB ----------
// Réglages dans .env.local (voir .env.example) : DB_HOST, DB_PORT, DB_USER, DB_PASSWORD, DB_NAME.

const globalPourDb = globalThis as unknown as { __dbPoolPortfolio?: Promise<Pool> };

async function creerPool(): Promise<Pool> {
  const hote = process.env.DB_HOST || "localhost";
  const port = Number(process.env.DB_PORT || 3306);
  const utilisateur = process.env.DB_USER || "folio_gea";
  const motDePasse = process.env.DB_PASSWORD || "";
  const base = process.env.DB_NAME || "folio_gea";

  // La base peut ne pas exister encore (premier démarrage) : on la crée si besoin, via une
  // connexion à part, avant d'ouvrir le pool applicatif sur cette base.
  const amorce = await mysql.createConnection({ host: hote, port, user: utilisateur, password: motDePasse });
  await amorce.query(`CREATE DATABASE IF NOT EXISTS \`${base}\` CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci`);
  await amorce.end();

  const pool = mysql.createPool({
    host: hote,
    port,
    user: utilisateur,
    password: motDePasse,
    database: base,
    charset: "utf8mb4_unicode_ci",
    decimalNumbers: true, // les notes (DECIMAL) reviennent en nombre JS, pas en chaîne
    waitForConnections: true,
    connectionLimit: 10,
    dateStrings: true,
  });

  await creerSchema(pool);
  // Avant le jeu de démonstration : une base neuve avec ADMIN_EMAIL n'a donc jamais de comptes fictifs.
  await creerAdministrateurInitial(pool);
  const [[{ n }]] = (await pool.query("SELECT COUNT(*) AS n FROM utilisateurs")) as [{ n: number }[], unknown];
  // Jeu de démonstration (comptes fictifs) : seulement sur une base vide ET en mode démonstration,
  // jamais par défaut sur un serveur de production (voir modeDemo).
  if (n === 0 && modeDemo()) await peuplerDemo(pool);
  await completerDemo(pool);
  await completerDemoRendezVous(pool);
  await completerDemoParcours(pool);
  await completerDemoPromotions(pool);
  // Étudiants créés avant l'ajout du parcours : seul le référentiel GEMA est configuré.
  await pool.query("UPDATE utilisateurs SET parcours = 'GEMA' WHERE role = 'etudiant' AND parcours IS NULL");
  await initialiserReferentiels(pool);
  await chargerNotation(pool);
  await completerDemoEvaluation(pool);

  return pool;
}

function obtenirPool(): Promise<Pool> {
  if (!globalPourDb.__dbPoolPortfolio) globalPourDb.__dbPoolPortfolio = creerPool();
  return globalPourDb.__dbPoolPortfolio;
}

async function creerSchema(pool: Pool) {
  // Détecté avant la création des tables : sert à savoir si la table « depots » vient d'apparaître
  // (mise à jour depuis une version antérieure à la fonctionnalité brouillon/publication), pour la
  // migration de données ci-dessous.
  const [[{ n: depotsExistait }]] = (await pool.query(
    "SELECT COUNT(*) AS n FROM information_schema.tables WHERE table_schema = DATABASE() AND table_name = 'depots'",
  )) as [{ n: number }[], unknown];

  const tables = [
    `CREATE TABLE IF NOT EXISTS utilisateurs (
      id VARCHAR(64) PRIMARY KEY,
      nom VARCHAR(255) NOT NULL,
      prenom VARCHAR(255) NOT NULL,
      email VARCHAR(255) NOT NULL UNIQUE,
      role VARCHAR(20) NOT NULL CHECK (role IN ('etudiant','enseignant','admin')),
      annee_but TINYINT,
      groupe VARCHAR(50),
      referent_id VARCHAR(64) REFERENCES utilisateurs(id),
      actif TINYINT NOT NULL DEFAULT 1,
      pref_courriel VARCHAR(20) NOT NULL DEFAULT 'immediat',
      parcours VARCHAR(20)
    ) ENGINE=InnoDB`,
    `CREATE TABLE IF NOT EXISTS presentations (
      etudiant_id VARCHAR(64) PRIMARY KEY REFERENCES utilisateurs(id),
      texte TEXT NOT NULL,
      projet_pro TEXT NOT NULL,
      maj_le VARCHAR(32) NOT NULL,
      publie_le VARCHAR(32)
    ) ENGINE=InnoDB`,
    // Marque qu'un·e étudiant·e a publié (rendu visible au référent) sa présentation ou une
    // compétence donnée : tant qu'il n'y a pas de ligne ici, le dépôt reste un brouillon privé,
    // invisible de l'enseignant·e (tableau de suivi, fiche, export). Une fois publiée, toute
    // modification ultérieure du brouillon reste visible sans qu'il faille republier (l'enseignant·e
    // la repère via l'indicateur « modifié depuis votre dernière visite » déjà existant).
    `CREATE TABLE IF NOT EXISTS depots (
      etudiant_id VARCHAR(64) NOT NULL REFERENCES utilisateurs(id),
      annee TINYINT NOT NULL,
      competence VARCHAR(10) NOT NULL,
      publie_le VARCHAR(32) NOT NULL,
      PRIMARY KEY (etudiant_id, annee, competence)
    ) ENGINE=InnoDB`,
    `CREATE TABLE IF NOT EXISTS argumentaires (
      etudiant_id VARCHAR(64) NOT NULL REFERENCES utilisateurs(id),
      annee TINYINT NOT NULL,
      competence VARCHAR(10) NOT NULL,
      texte TEXT NOT NULL,
      maj_le VARCHAR(32) NOT NULL,
      PRIMARY KEY (etudiant_id, annee, competence)
    ) ENGINE=InnoDB`,
    `CREATE TABLE IF NOT EXISTS traces (
      id VARCHAR(64) PRIMARY KEY,
      etudiant_id VARCHAR(64) NOT NULL REFERENCES utilisateurs(id),
      annee TINYINT NOT NULL,
      competence VARCHAR(10) NOT NULL,
      titre VARCHAR(255) NOT NULL,
      description TEXT NOT NULL,
      fichier_nom VARCHAR(255) NOT NULL,
      taille INT NOT NULL,
      depose_le VARCHAR(32) NOT NULL,
      maj_le VARCHAR(32) NOT NULL
    ) ENGINE=InnoDB`,
    `CREATE TABLE IF NOT EXISTS evaluations (
      etudiant_id VARCHAR(64) NOT NULL REFERENCES utilisateurs(id),
      annee TINYINT NOT NULL,
      competence VARCHAR(10) NOT NULL,
      niveau VARCHAR(20) NOT NULL,
      commentaire TEXT NOT NULL,
      enseignant_id VARCHAR(64) NOT NULL REFERENCES utilisateurs(id),
      maj_le VARCHAR(32) NOT NULL,
      niveau_publie VARCHAR(20),
      commentaire_publie TEXT,
      publiee_le VARCHAR(32),
      publiee_par VARCHAR(64),
      note DECIMAL(4,2),
      note_publiee DECIMAL(4,2),
      PRIMARY KEY (etudiant_id, annee, competence)
    ) ENGINE=InnoDB`,
    `CREATE TABLE IF NOT EXISTS journal (
      id INT PRIMARY KEY AUTO_INCREMENT,
      etudiant_id VARCHAR(64) NOT NULL REFERENCES utilisateurs(id),
      acteur_id VARCHAR(64) NOT NULL REFERENCES utilisateurs(id),
      annee TINYINT,
      competence VARCHAR(10),
      type VARCHAR(40) NOT NULL,
      detail TEXT NOT NULL,
      cree_le VARCHAR(32) NOT NULL,
      INDEX journal_etudiant (etudiant_id, cree_le)
    ) ENGINE=InnoDB`,
    `CREATE TABLE IF NOT EXISTS consultations (
      enseignant_id VARCHAR(64) NOT NULL REFERENCES utilisateurs(id),
      etudiant_id VARCHAR(64) NOT NULL REFERENCES utilisateurs(id),
      vu_le VARCHAR(32) NOT NULL,
      PRIMARY KEY (enseignant_id, etudiant_id)
    ) ENGINE=InnoDB`,
    `CREATE TABLE IF NOT EXISTS notifications (
      id INT PRIMARY KEY AUTO_INCREMENT,
      destinataire_id VARCHAR(64) NOT NULL REFERENCES utilisateurs(id),
      titre VARCHAR(255) NOT NULL,
      detail TEXT NOT NULL,
      lien VARCHAR(255) NOT NULL,
      lue TINYINT NOT NULL DEFAULT 0,
      cree_le VARCHAR(32) NOT NULL,
      INDEX notifications_destinataire (destinataire_id, lue)
    ) ENGINE=InnoDB`,
    // Deux rendez-vous de suivi par étudiant et par année (note sur 20 + compte rendu),
    // avec un brouillon et une version publiée, comme les évaluations.
    `CREATE TABLE IF NOT EXISTS rendez_vous (
      etudiant_id VARCHAR(64) NOT NULL REFERENCES utilisateurs(id),
      annee TINYINT NOT NULL,
      numero TINYINT NOT NULL CHECK (numero IN (1, 2)),
      date_rdv VARCHAR(10),
      note DECIMAL(4,2),
      commentaire TEXT NOT NULL,
      enseignant_id VARCHAR(64) NOT NULL REFERENCES utilisateurs(id),
      maj_le VARCHAR(32) NOT NULL,
      note_publiee DECIMAL(4,2),
      commentaire_publie TEXT,
      publie_le VARCHAR(32),
      PRIMARY KEY (etudiant_id, annee, numero)
    ) ENGINE=InnoDB`,
    // File d'attente des courriels : alimentée selon la préférence de chacun,
    // elle sera vidée par l'envoi SMTP de l'université une fois branché.
    `CREATE TABLE IF NOT EXISTS courriels (
      id INT PRIMARY KEY AUTO_INCREMENT,
      destinataire_id VARCHAR(64) NOT NULL REFERENCES utilisateurs(id),
      adresse VARCHAR(255) NOT NULL,
      sujet VARCHAR(255) NOT NULL,
      corps TEXT NOT NULL,
      mode VARCHAR(20) NOT NULL CHECK (mode IN ('immediat','quotidien')),
      statut VARCHAR(20) NOT NULL DEFAULT 'en_attente',
      cree_le VARCHAR(32) NOT NULL
    ) ENGINE=InnoDB`,
    // Réglages globaux simples (ex. activation du parcours CG2P), modifiables par l'administrateur.
    `CREATE TABLE IF NOT EXISTS parametres (
      cle VARCHAR(50) PRIMARY KEY,
      valeur VARCHAR(255) NOT NULL
    ) ENGINE=InnoDB`,
    // Sessions ouvertes : le navigateur ne garde qu'un jeton aléatoire, dont seule l'empreinte
    // (SHA-256) est stockée ici. Voir src/lib/session.ts.
    `CREATE TABLE IF NOT EXISTS sessions (
      jeton_hash CHAR(64) PRIMARY KEY,
      utilisateur_id VARCHAR(64) NOT NULL,
      cree_le VARCHAR(32) NOT NULL,
      expire_le VARCHAR(32) NOT NULL,
      INDEX (utilisateur_id)
    ) ENGINE=InnoDB`,
    // Commentaires de l'enseignant sur une section publiée du portfolio : la présentation
    // (annee = 0, section = 'presentation') ou une compétence d'une année (section = code C1…C5).
    // lu_le : date à laquelle l'étudiant·e a vu le commentaire (bulle rouge tant qu'il est vide).
    `CREATE TABLE IF NOT EXISTS commentaires (
      id INT PRIMARY KEY AUTO_INCREMENT,
      etudiant_id VARCHAR(64) NOT NULL,
      annee TINYINT NOT NULL,
      section VARCHAR(20) NOT NULL,
      auteur_id VARCHAR(64) NOT NULL,
      texte TEXT NOT NULL,
      cree_le VARCHAR(32) NOT NULL,
      lu_le VARCHAR(32),
      INDEX commentaires_section (etudiant_id, annee, section)
    ) ENGINE=InnoDB`,
    // Connexion (et inscription) par lien envoyé par mail : un jeton à usage unique, valable
    // 20 minutes, par demande. Seul le hachage est stocké (le lien envoyé contient le jeton en
    // clair). Un jeton de connexion porte utilisateur_id (compte déjà existant) ; un jeton
    // d'inscription porte email à la place (pas encore de compte, voir /connexion/creer-profil).
    // Référentiels de compétences, un par programme national (PN 2022, PN 2027…) : tout le contenu
    // (compétences, composantes essentielles, AC par année, grilles d'évaluation) en JSON.
    `CREATE TABLE IF NOT EXISTS referentiels (
      code VARCHAR(20) PRIMARY KEY,
      libelle VARCHAR(255) NOT NULL,
      contenu LONGTEXT NOT NULL,
      maj_le VARCHAR(32) NOT NULL
    ) ENGINE=InnoDB`,
    // Évaluation par les pairs : un·e étudiant·e évaluateur·rice (ex. BUT3 GPRH) évalue une
    // compétence du portfolio qui lui est confié. Sans note : un niveau et un commentaire, plus la
    // grille de la compétence si l'administrateur en a défini une. Visible par l'étudiant·e évalué·e
    // et ses enseignant·e·s, jamais compté dans la note.
    `CREATE TABLE IF NOT EXISTS evaluations_pairs (
      etudiant_id VARCHAR(64) NOT NULL,
      annee TINYINT NOT NULL,
      competence VARCHAR(10) NOT NULL,
      evaluateur_id VARCHAR(64) NOT NULL,
      niveau VARCHAR(20) NOT NULL,
      commentaire TEXT NOT NULL,
      grille TEXT,
      maj_le VARCHAR(32) NOT NULL,
      PRIMARY KEY (etudiant_id, annee, competence)
    ) ENGINE=InnoDB`,
    // Système de notation paramétré par l'administrateur (épreuves, poids, grilles par année de
    // BUT, voir src/lib/notation.ts), en JSON. Une seule ligne (id = 1) ; absente = barème par défaut.
    `CREATE TABLE IF NOT EXISTS notation (
      id TINYINT PRIMARY KEY,
      contenu LONGTEXT NOT NULL,
      maj_le VARCHAR(32) NOT NULL,
      maj_par VARCHAR(64)
    ) ENGINE=InnoDB`,
    // Notes des épreuves « uniques » de l'année (ex. classeur écrit) : une par étudiant·e, année et
    // épreuve (identifiant de l'épreuve dans la notation), avec brouillon et version publiée.
    `CREATE TABLE IF NOT EXISTS notes_epreuves (
      etudiant_id VARCHAR(64) NOT NULL,
      annee TINYINT NOT NULL,
      epreuve VARCHAR(40) NOT NULL,
      note DECIMAL(4,2),
      commentaire TEXT NOT NULL,
      grille TEXT,
      enseignant_id VARCHAR(64) NOT NULL,
      maj_le VARCHAR(32) NOT NULL,
      note_publiee DECIMAL(4,2),
      commentaire_publie TEXT,
      publie_le VARCHAR(32),
      PRIMARY KEY (etudiant_id, annee, epreuve)
    ) ENGINE=InnoDB`,
    `CREATE TABLE IF NOT EXISTS jetons_connexion (
      jeton_hache VARCHAR(64) PRIMARY KEY,
      utilisateur_id VARCHAR(64) REFERENCES utilisateurs(id),
      email VARCHAR(255),
      cree_le VARCHAR(32) NOT NULL,
      expire_le VARCHAR(32) NOT NULL,
      utilise_le VARCHAR(32),
      INDEX jetons_utilisateur (utilisateur_id, cree_le),
      INDEX jetons_email (email, cree_le)
    ) ENGINE=InnoDB`,
  ];
  for (const sql of tables) await pool.query(sql);
  // Colonnes ajoutées après la création initiale de la table (sans effet si déjà présentes :
  // MariaDB ignore silencieusement un ADD COLUMN IF NOT EXISTS déjà satisfait).
  await pool.query("ALTER TABLE courriels ADD COLUMN IF NOT EXISTS envoye_le VARCHAR(32)");
  // jetons_connexion servait d'abord seulement à la connexion (utilisateur_id obligatoire) ; il
  // porte aussi désormais les jetons d'inscription (email, sans utilisateur_id).
  await pool.query("ALTER TABLE jetons_connexion ADD COLUMN IF NOT EXISTS email VARCHAR(255)");
  await pool.query("ALTER TABLE jetons_connexion MODIFY COLUMN utilisateur_id VARCHAR(64) NULL");
  await pool.query("ALTER TABLE jetons_connexion ADD INDEX IF NOT EXISTS jetons_email (email, cree_le)");
  await pool.query("ALTER TABLE presentations ADD COLUMN IF NOT EXISTS publie_le VARCHAR(32)");
  await pool.query("ALTER TABLE utilisateurs ADD COLUMN IF NOT EXISTS referentiel VARCHAR(20)");
  await pool.query("ALTER TABLE utilisateurs ADD COLUMN IF NOT EXISTS evaluateur TINYINT NOT NULL DEFAULT 0");
  await pool.query("ALTER TABLE utilisateurs ADD COLUMN IF NOT EXISTS evaluateur_id VARCHAR(64)");
  // Compte tenu par l'ERP GEA (src/lib/liaison-erp.ts) : mis à jour à chaque synchronisation, désactivé s'il en disparaît.
  await pool.query("ALTER TABLE utilisateurs ADD COLUMN IF NOT EXISTS source_erp TINYINT NOT NULL DEFAULT 0");
  // Date de la dernière connexion (lien par mail, passage depuis l'ERP, inscription, démo), notée à
  // chaque ouverture de session. Au premier passage, reprise des sessions encore ouvertes (7 derniers
  // jours environ) : seul historique disponible avant cette colonne.
  await pool.query("ALTER TABLE utilisateurs ADD COLUMN IF NOT EXISTS derniere_connexion VARCHAR(32)");
  await pool.query(
    "UPDATE utilisateurs u JOIN (SELECT utilisateur_id, MAX(cree_le) AS d FROM sessions GROUP BY utilisateur_id) s ON s.utilisateur_id = u.id SET u.derniere_connexion = s.d WHERE u.derniere_connexion IS NULL",
  );
  await pool.query("ALTER TABLE traces ADD COLUMN IF NOT EXISTS acs TEXT");
  await pool.query("ALTER TABLE traces ADD COLUMN IF NOT EXISTS date_realisation VARCHAR(10)");
  await pool.query("ALTER TABLE evaluations ADD COLUMN IF NOT EXISTS grille TEXT");
  // Grille (points par critère, malus cochés) du rendez-vous, aide privée de l'enseignant·e.
  await pool.query("ALTER TABLE rendez_vous ADD COLUMN IF NOT EXISTS grille TEXT");

  // Mise en place du choix brouillon/publication (voir la table « depots » ci-dessus) : les dépôts
  // et présentations déjà déposés avant cette mise à jour ont forcément déjà été vus par le
  // référent (certains même déjà évalués) — on les marque donc publiés d'emblée, pour ne rien
  // masquer rétroactivement. Seuls les dépôts créés après cette mise à jour suivront le choix
  // brouillon/publier. Ne s'exécute qu'une fois, à l'apparition de la table.
  if (!depotsExistait) {
    const maintenantIso = maintenant();
    await pool.query(
      `INSERT INTO depots (etudiant_id, annee, competence, publie_le)
       SELECT DISTINCT etudiant_id, annee, competence, ? FROM argumentaires WHERE TRIM(texte) <> ''
       ON DUPLICATE KEY UPDATE publie_le = publie_le`,
      [maintenantIso],
    );
    await pool.query(
      `INSERT INTO depots (etudiant_id, annee, competence, publie_le)
       SELECT DISTINCT etudiant_id, annee, competence, ? FROM traces
       ON DUPLICATE KEY UPDATE publie_le = publie_le`,
      [maintenantIso],
    );
    await pool.query("UPDATE presentations SET publie_le = ? WHERE publie_le IS NULL", [maintenantIso]);
  }
}

const maintenant = () => new Date().toISOString();

// Mode démonstration : connexion en choisissant un compte fictif (sans mot de passe) et jeu de
// comptes fictifs sur une base vide. Actif par défaut en développement (npm run dev), jamais en
// production sauf MODE_DEMO=1 explicite dans .env.local (MODE_DEMO=0 le coupe aussi en local).
export function modeDemo(): boolean {
  if (process.env.MODE_DEMO === "1") return true;
  if (process.env.MODE_DEMO === "0") return false;
  return process.env.NODE_ENV !== "production";
}

// Premier administrateur d'une installation neuve (ADMIN_EMAIL dans .env.local) : sans lui,
// personne ne pourrait se connecter, puisque les comptes ne sont créés que par l'administrateur.
// Sans effet dès qu'un administrateur existe ; un compte déjà présent avec cette adresse est
// promu administrateur plutôt que recréé.
async function creerAdministrateurInitial(pool: Pool) {
  const email = process.env.ADMIN_EMAIL?.trim().toLowerCase();
  if (!email) return;
  const [admins] = await pool.query("SELECT 1 FROM utilisateurs WHERE role = 'admin' AND actif = 1");
  if ((admins as unknown[]).length > 0) return;
  const [existants] = await pool.query("SELECT id FROM utilisateurs WHERE LOWER(email) = ?", [email]);
  const existant = (existants as { id: string }[])[0];
  if (existant) {
    await pool.query(
      "UPDATE utilisateurs SET role = 'admin', annee_but = NULL, parcours = NULL, referent_id = NULL, actif = 1 WHERE id = ?",
      [existant.id],
    );
    return;
  }
  await pool.query(
    `INSERT INTO utilisateurs (id, nom, prenom, email, role, pref_courriel)
     VALUES (?, ?, ?, ?, 'admin', 'aucun')`,
    [`ens-${randomUUID().slice(0, 8)}`, process.env.ADMIN_NOM?.trim() || "Administrateur", process.env.ADMIN_PRENOM?.trim() || "Folio GEA", email],
  );
}

// ---------- Sessions ----------

export async function enregistrerSession(jetonHash: string, utilisateurId: string, expireLe: string) {
  const pool = await obtenirPool();
  // Ménage au passage : les sessions expirées ne servent plus à rien.
  await pool.query("DELETE FROM sessions WHERE expire_le < ?", [maintenant()]);
  await pool.query("INSERT INTO sessions (jeton_hash, utilisateur_id, cree_le, expire_le) VALUES (?, ?, ?, ?)", [
    jetonHash,
    utilisateurId,
    maintenant(),
    expireLe,
  ]);
  await pool.query("UPDATE utilisateurs SET derniere_connexion = ? WHERE id = ?", [maintenant(), utilisateurId]);
}

export async function utilisateurDeSession(jetonHash: string): Promise<Utilisateur | undefined> {
  const pool = await obtenirPool();
  const [lignes] = await pool.query(
    `SELECT u.* FROM sessions s JOIN utilisateurs u ON u.id = s.utilisateur_id
     WHERE s.jeton_hash = ? AND s.expire_le > ?`,
    [jetonHash, maintenant()],
  );
  return (lignes as Utilisateur[])[0];
}

export async function supprimerSession(jetonHash: string) {
  const pool = await obtenirPool();
  await pool.query("DELETE FROM sessions WHERE jeton_hash = ?", [jetonHash]);
}

// ---------- Commentaires de l'enseignant ----------

// Section de la présentation : elle n'appartient à aucune année de BUT.
export const ANNEE_PRESENTATION = 0;

export type Commentaire = {
  id: number;
  etudiant_id: string;
  annee: number;
  section: string;
  auteur_id: string;
  auteur_nom: string;
  texte: string;
  cree_le: string;
  lu_le: string | null;
};

export async function getCommentaires(etudiantId: string): Promise<Commentaire[]> {
  const pool = await obtenirPool();
  const [lignes] = await pool.query(
    `SELECT c.*, CONCAT(u.prenom, ' ', u.nom) AS auteur_nom FROM commentaires c
     LEFT JOIN utilisateurs u ON u.id = c.auteur_id
     WHERE c.etudiant_id = ? ORDER BY c.cree_le`,
    [etudiantId],
  );
  return lignes as Commentaire[];
}

export async function getCommentaire(id: number): Promise<Commentaire | undefined> {
  const pool = await obtenirPool();
  const [lignes] = await pool.query("SELECT *, '' AS auteur_nom FROM commentaires WHERE id = ?", [id]);
  return (lignes as Commentaire[])[0];
}

export async function ajouterCommentaire(c: Pick<Commentaire, "etudiant_id" | "annee" | "section" | "auteur_id" | "texte">) {
  const pool = await obtenirPool();
  await pool.query(
    "INSERT INTO commentaires (etudiant_id, annee, section, auteur_id, texte, cree_le) VALUES (?, ?, ?, ?, ?, ?)",
    [c.etudiant_id, c.annee, c.section, c.auteur_id, c.texte, maintenant()],
  );
}

export async function supprimerCommentaire(id: number) {
  const pool = await obtenirPool();
  await pool.query("DELETE FROM commentaires WHERE id = ?", [id]);
}

export async function marquerCommentairesLus(etudiantId: string, annee: number, section: string) {
  const pool = await obtenirPool();
  await pool.query(
    "UPDATE commentaires SET lu_le = ? WHERE etudiant_id = ? AND annee = ? AND section = ? AND lu_le IS NULL",
    [maintenant(), etudiantId, annee, section],
  );
}

export function cheminFichier(traceId: string) {
  return path.join(DOSSIER_FICHIERS, `${traceId}.pdf`);
}

// ---------- Lecture ----------

export async function getUtilisateur(id: string): Promise<Utilisateur | undefined> {
  const pool = await obtenirPool();
  const [lignes] = await pool.query("SELECT * FROM utilisateurs WHERE id = ?", [id]);
  return (lignes as Utilisateur[])[0];
}

export async function getUtilisateurParEmail(email: string): Promise<Utilisateur | undefined> {
  const pool = await obtenirPool();
  const [lignes] = await pool.query("SELECT * FROM utilisateurs WHERE LOWER(email) = LOWER(?)", [email]);
  return (lignes as Utilisateur[])[0];
}

export async function listerUtilisateurs(): Promise<Utilisateur[]> {
  const pool = await obtenirPool();
  const [lignes] = await pool.query("SELECT * FROM utilisateurs WHERE actif = 1 ORDER BY role DESC, annee_but, nom");
  return lignes as Utilisateur[];
}

export async function listerComptesDesactives(): Promise<Utilisateur[]> {
  const pool = await obtenirPool();
  const [lignes] = await pool.query("SELECT * FROM utilisateurs WHERE actif = 0 ORDER BY role DESC, nom, prenom");
  return lignes as Utilisateur[];
}

export async function listerEtudiants(
  filtre: { anneeBut?: number; referentId?: string; inclureDesactives?: boolean } = {},
): Promise<Utilisateur[]> {
  const conditions = ["role = 'etudiant'"];
  if (!filtre.inclureDesactives) conditions.push("actif = 1");
  const params: string[] = [];
  if (filtre.anneeBut) {
    conditions.push("annee_but = ?");
    params.push(String(filtre.anneeBut));
  }
  if (filtre.referentId) {
    conditions.push("referent_id = ?");
    params.push(filtre.referentId);
  }
  const pool = await obtenirPool();
  const [lignes] = await pool.query(
    `SELECT * FROM utilisateurs WHERE ${conditions.join(" AND ")} ORDER BY annee_but, nom, prenom`,
    params,
  );
  return lignes as Utilisateur[];
}

export async function listerEnseignants(): Promise<Utilisateur[]> {
  const pool = await obtenirPool();
  const [lignes] = await pool.query(
    "SELECT * FROM utilisateurs WHERE role IN ('enseignant','admin') AND actif = 1 ORDER BY nom, prenom",
  );
  return lignes as Utilisateur[];
}

export async function definirReferent(etudiantId: string, referentId: string | null) {
  const pool = await obtenirPool();
  await pool.query("UPDATE utilisateurs SET referent_id = ? WHERE id = ? AND role = 'etudiant'", [referentId, etudiantId]);
}

export async function getPresentation(etudiantId: string) {
  const pool = await obtenirPool();
  const [lignes] = await pool.query("SELECT * FROM presentations WHERE etudiant_id = ?", [etudiantId]);
  return (lignes as { etudiant_id: string; texte: string; projet_pro: string; maj_le: string; publie_le: string | null }[])[0];
}

// Compétences (et présentation) qu'un·e étudiant·e a publiées, rendues visibles à son référent.
// Tant qu'une compétence n'y figure pas, son dépôt (argumentaire, traces) reste un brouillon privé.
export async function getDepots(etudiantId: string): Promise<{ annee: number; competence: string; publie_le: string }[]> {
  const pool = await obtenirPool();
  const [lignes] = await pool.query("SELECT annee, competence, publie_le FROM depots WHERE etudiant_id = ?", [etudiantId]);
  return lignes as { annee: number; competence: string; publie_le: string }[];
}

export async function publierDepot(etudiantId: string, annee: number, competence: string) {
  const pool = await obtenirPool();
  await pool.query(
    `INSERT INTO depots (etudiant_id, annee, competence, publie_le) VALUES (?, ?, ?, ?)
     ON DUPLICATE KEY UPDATE publie_le = VALUES(publie_le)`,
    [etudiantId, annee, competence, maintenant()],
  );
}

export async function getArgumentaires(etudiantId: string): Promise<Argumentaire[]> {
  const pool = await obtenirPool();
  const [lignes] = await pool.query("SELECT * FROM argumentaires WHERE etudiant_id = ?", [etudiantId]);
  return lignes as Argumentaire[];
}

export async function getTraces(etudiantId: string): Promise<Trace[]> {
  const pool = await obtenirPool();
  const [lignes] = await pool.query("SELECT * FROM traces WHERE etudiant_id = ? ORDER BY depose_le", [etudiantId]);
  return lignes as Trace[];
}

export async function getTrace(id: string): Promise<Trace | undefined> {
  const pool = await obtenirPool();
  const [lignes] = await pool.query("SELECT * FROM traces WHERE id = ?", [id]);
  return (lignes as Trace[])[0];
}

export async function getEvaluations(etudiantId: string): Promise<Evaluation[]> {
  const pool = await obtenirPool();
  const [lignes] = await pool.query("SELECT * FROM evaluations WHERE etudiant_id = ?", [etudiantId]);
  return lignes as Evaluation[];
}

export async function getJournal(
  opts: { etudiantId?: string; anneeBut?: number; referentId?: string; limite?: number } = {},
) {
  const conditions: string[] = [];
  const params: (string | number)[] = [];
  if (opts.referentId) {
    conditions.push("e.referent_id = ?");
    params.push(opts.referentId);
  }
  if (opts.etudiantId) {
    conditions.push("j.etudiant_id = ?");
    params.push(opts.etudiantId);
  }
  if (opts.anneeBut) {
    conditions.push("e.annee_but = ?");
    params.push(opts.anneeBut);
  }
  const where = conditions.length ? `WHERE ${conditions.join(" AND ")}` : "";
  params.push(opts.limite ?? 50);
  const pool = await obtenirPool();
  const [lignes] = await pool.query(
    `SELECT j.*, CONCAT(e.prenom, ' ', e.nom) AS etudiant_nom, CONCAT(a.prenom, ' ', a.nom) AS acteur_nom, a.role AS acteur_role
     FROM journal j
     JOIN utilisateurs e ON e.id = j.etudiant_id
     JOIN utilisateurs a ON a.id = j.acteur_id
     ${where}
     ORDER BY j.cree_le DESC, j.id DESC LIMIT ?`,
    params,
  );
  return lignes as (EntreeJournal & { etudiant_nom: string; acteur_nom: string; acteur_role: Role })[];
}

export async function getDerniereConsultation(enseignantId: string, etudiantId: string): Promise<string | null> {
  const pool = await obtenirPool();
  const [lignes] = await pool.query("SELECT vu_le FROM consultations WHERE enseignant_id = ? AND etudiant_id = ?", [
    enseignantId,
    etudiantId,
  ]);
  return (lignes as { vu_le: string }[])[0]?.vu_le ?? null;
}

// Dernière modification faite par l'étudiant, par cellule (année × compétence).
export async function getDernieresModifsEtudiant(etudiantId: string): Promise<Map<string, string>> {
  const pool = await obtenirPool();
  const [lignes] = await pool.query(
    `SELECT annee, competence, MAX(cree_le) AS derniere FROM journal
     WHERE etudiant_id = ? AND acteur_id = ? AND competence IS NOT NULL
     GROUP BY annee, competence`,
    [etudiantId, etudiantId],
  );
  return new Map((lignes as { annee: number; competence: string; derniere: string }[]).map((l) => [`${l.annee}-${l.competence}`, l.derniere]));
}

// ---------- Écriture ----------

export async function journaliser(e: Omit<EntreeJournal, "id" | "cree_le">) {
  const pool = await obtenirPool();
  await pool.query(
    "INSERT INTO journal (etudiant_id, acteur_id, annee, competence, type, detail, cree_le) VALUES (?, ?, ?, ?, ?, ?, ?)",
    [e.etudiant_id, e.acteur_id, e.annee, e.competence, e.type, e.detail, maintenant()],
  );
}

export async function enregistrerPresentation(etudiantId: string, texte: string, projetPro: string) {
  const pool = await obtenirPool();
  await pool.query(
    `INSERT INTO presentations (etudiant_id, texte, projet_pro, maj_le) VALUES (?, ?, ?, ?)
     ON DUPLICATE KEY UPDATE texte = VALUES(texte), projet_pro = VALUES(projet_pro), maj_le = VALUES(maj_le)`,
    [etudiantId, texte, projetPro, maintenant()],
  );
}

export async function publierPresentation(etudiantId: string) {
  const pool = await obtenirPool();
  await pool.query("UPDATE presentations SET publie_le = ? WHERE etudiant_id = ?", [maintenant(), etudiantId]);
}

export async function enregistrerArgumentaire(etudiantId: string, annee: number, competence: string, texte: string) {
  const pool = await obtenirPool();
  await pool.query(
    `INSERT INTO argumentaires (etudiant_id, annee, competence, texte, maj_le) VALUES (?, ?, ?, ?, ?)
     ON DUPLICATE KEY UPDATE texte = VALUES(texte), maj_le = VALUES(maj_le)`,
    [etudiantId, annee, competence, texte, maintenant()],
  );
}

export async function ajouterTrace(t: Omit<Trace, "id" | "depose_le" | "maj_le">, contenu: Buffer): Promise<string> {
  const id = randomUUID();
  fs.writeFileSync(cheminFichier(id), contenu);
  const date = maintenant();
  const pool = await obtenirPool();
  await pool.query(
    `INSERT INTO traces (id, etudiant_id, annee, competence, titre, description, fichier_nom, taille, depose_le, maj_le, acs, date_realisation)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [id, t.etudiant_id, t.annee, t.competence, t.titre, t.description, t.fichier_nom, t.taille, date, date, t.acs, t.date_realisation],
  );
  return id;
}

export async function modifierTrace(
  id: string,
  champs: { titre: string; description: string; acs: string; date_realisation: string },
  fichier?: { nom: string; contenu: Buffer },
) {
  const pool = await obtenirPool();
  if (fichier) {
    fs.writeFileSync(cheminFichier(id), fichier.contenu);
    await pool.query("UPDATE traces SET fichier_nom = ?, taille = ? WHERE id = ?", [fichier.nom, fichier.contenu.length, id]);
  }
  await pool.query("UPDATE traces SET titre = ?, description = ?, acs = ?, date_realisation = ?, maj_le = ? WHERE id = ?", [
    champs.titre,
    champs.description,
    champs.acs,
    champs.date_realisation,
    maintenant(),
    id,
  ]);
}

export async function supprimerTrace(id: string) {
  const pool = await obtenirPool();
  await pool.query("DELETE FROM traces WHERE id = ?", [id]);
  fs.rmSync(cheminFichier(id), { force: true });
}

export async function enregistrerEvaluation(
  e: Pick<Evaluation, "etudiant_id" | "annee" | "competence" | "niveau" | "note" | "commentaire" | "enseignant_id" | "grille">,
) {
  const pool = await obtenirPool();
  await pool.query(
    `INSERT INTO evaluations (etudiant_id, annee, competence, niveau, note, commentaire, enseignant_id, maj_le, grille)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON DUPLICATE KEY UPDATE
       niveau = VALUES(niveau), note = VALUES(note), commentaire = VALUES(commentaire),
       enseignant_id = VALUES(enseignant_id), maj_le = VALUES(maj_le), grille = VALUES(grille)`,
    [e.etudiant_id, e.annee, e.competence, e.niveau, e.note, e.commentaire, e.enseignant_id, maintenant(), e.grille],
  );
}

// Évaluations en brouillon qui ne peuvent pas être publiées faute de note.
export async function evaluationsSansNote(etudiantId: string, annee: number): Promise<string[]> {
  if (!evaluationParCompetenceNotee(annee)) return [];
  const pool = await obtenirPool();
  const [lignes] = await pool.query(
    "SELECT competence FROM evaluations WHERE etudiant_id = ? AND annee = ? AND niveau <> 'non_evalue' AND note IS NULL",
    [etudiantId, annee],
  );
  return (lignes as { competence: string }[]).map((r) => r.competence);
}

// Publie le brouillon (niveau, note, commentaire) : l'étudiant le voit désormais.
// Une évaluation sans note n'est pas publiable. Renvoie les évaluations publiées (vide si rien à publier).
export async function publierEvaluations(
  cible: { etudiantId: string; annee: number; competence?: string },
  publieePar: string,
): Promise<{ competence: string; niveau: string; note: number | null }[]> {
  const conditions = ["etudiant_id = ?", "annee = ?"];
  const params: (string | number)[] = [cible.etudiantId, cible.annee];
  if (cible.competence) {
    conditions.push("competence = ?");
    params.push(cible.competence);
  }
  const where = conditions.join(" AND ");
  // Sans épreuve « par compétence » cette année-là (notation), le niveau se publie sans note.
  const sansNote = !evaluationParCompetenceNotee(cible.annee);
  const critereChangement = `niveau <> 'non_evalue' AND ${sansNote ? "TRUE" : "note IS NOT NULL"} AND (NOT (niveau_publie <=> niveau) OR NOT (note_publiee <=> note) OR NOT (commentaire_publie <=> commentaire))`;
  const pool = await obtenirPool();
  const [avant] = await pool.query(
    `SELECT competence, niveau, note FROM evaluations WHERE ${where} AND ${critereChangement}`,
    params,
  );
  const lignes = avant as { competence: string; niveau: string; note: number | null }[];
  if (lignes.length) {
    await pool.query(
      `UPDATE evaluations SET niveau_publie = niveau, note_publiee = note, commentaire_publie = commentaire, publiee_le = ?, publiee_par = ?
       WHERE ${where} AND ${critereChangement}`,
      [maintenant(), publieePar, ...params],
    );
  }
  return lignes;
}

// ---------- Rendez-vous de suivi ----------

export type RendezVous = {
  etudiant_id: string;
  annee: number;
  numero: 1 | 2;
  date_rdv: string | null;
  note: number | null;
  commentaire: string;
  enseignant_id: string;
  maj_le: string;
  note_publiee: number | null;
  commentaire_publie: string | null;
  publie_le: string | null;
  // Grille de l'épreuve (points, malus cochés), en JSON : aide privée de l'enseignant·e.
  grille: string | null;
};

export function rendezVousNonPublie(r: RendezVous | undefined): boolean {
  return !!r && r.note !== null && (r.note_publiee !== r.note || (r.commentaire_publie ?? "") !== r.commentaire);
}

export async function getRendezVous(etudiantId: string): Promise<RendezVous[]> {
  const pool = await obtenirPool();
  const [lignes] = await pool.query("SELECT * FROM rendez_vous WHERE etudiant_id = ? ORDER BY annee, numero", [etudiantId]);
  return lignes as RendezVous[];
}

export async function enregistrerRendezVous(
  r: Pick<RendezVous, "etudiant_id" | "annee" | "numero" | "date_rdv" | "note" | "commentaire" | "enseignant_id" | "grille">,
) {
  const pool = await obtenirPool();
  await pool.query(
    `INSERT INTO rendez_vous (etudiant_id, annee, numero, date_rdv, note, commentaire, enseignant_id, maj_le, grille)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON DUPLICATE KEY UPDATE
       date_rdv = VALUES(date_rdv), note = VALUES(note), commentaire = VALUES(commentaire),
       enseignant_id = VALUES(enseignant_id), maj_le = VALUES(maj_le), grille = VALUES(grille)`,
    [r.etudiant_id, r.annee, r.numero, r.date_rdv, r.note, r.commentaire, r.enseignant_id, maintenant(), r.grille],
  );
}

// ---------- Notation paramétrable et épreuves uniques ----------

const globalPourNotation = globalThis as unknown as { __folioNotation?: Notation };

async function chargerNotation(pool: Pool) {
  const [lignes] = await pool.query("SELECT contenu FROM notation WHERE id = 1");
  const ligne = (lignes as { contenu: string }[])[0];
  let notation = NOTATION_PAR_DEFAUT;
  if (ligne) {
    try {
      const lue = normaliserNotation(JSON.parse(ligne.contenu));
      if (!verifierNotation(lue)) notation = lue;
    } catch {
      // Contenu illisible : on garde le barème par défaut.
    }
  }
  globalPourNotation.__folioNotation = notation;
}

// Notation en vigueur (chargée au démarrage avec la base ; barème par défaut tant qu'elle ne l'est pas).
export function notationCourante(): Notation {
  return globalPourNotation.__folioNotation ?? NOTATION_PAR_DEFAUT;
}

export async function notationParametree(): Promise<{ maj_le: string; maj_par: string | null } | undefined> {
  const pool = await obtenirPool();
  const [lignes] = await pool.query("SELECT maj_le, maj_par FROM notation WHERE id = 1");
  return (lignes as { maj_le: string; maj_par: string | null }[])[0];
}

export async function enregistrerNotation(notation: Notation | null, par: string) {
  const pool = await obtenirPool();
  if (notation === null) {
    await pool.query("DELETE FROM notation WHERE id = 1");
    globalPourNotation.__folioNotation = NOTATION_PAR_DEFAUT;
    return;
  }
  await pool.query(
    `INSERT INTO notation (id, contenu, maj_le, maj_par) VALUES (1, ?, ?, ?)
     ON DUPLICATE KEY UPDATE contenu = VALUES(contenu), maj_le = VALUES(maj_le), maj_par = VALUES(maj_par)`,
    [JSON.stringify(notation), maintenant(), par],
  );
  globalPourNotation.__folioNotation = notation;
}

// L'année a-t-elle une épreuve « par compétence » ? Sinon le niveau de chaque compétence s'évalue sans note.
export function evaluationParCompetenceNotee(annee: number): boolean {
  return epreuvesDe(notationCourante(), annee).some((e) => e.type === "competence");
}

export type NoteEpreuve = {
  etudiant_id: string;
  annee: number;
  epreuve: string;
  note: number | null;
  commentaire: string;
  grille: string | null;
  enseignant_id: string;
  maj_le: string;
  note_publiee: number | null;
  commentaire_publie: string | null;
  publie_le: string | null;
};

export function noteEpreuveNonPubliee(n: NoteEpreuve | undefined): boolean {
  return !!n && n.note !== null && (n.note_publiee !== n.note || (n.commentaire_publie ?? "") !== n.commentaire);
}

export async function getNotesEpreuves(etudiantId: string): Promise<NoteEpreuve[]> {
  const pool = await obtenirPool();
  const [lignes] = await pool.query("SELECT * FROM notes_epreuves WHERE etudiant_id = ? ORDER BY annee, epreuve", [etudiantId]);
  return lignes as NoteEpreuve[];
}

export async function enregistrerNoteEpreuve(n: Pick<NoteEpreuve, "etudiant_id" | "annee" | "epreuve" | "note" | "commentaire" | "grille" | "enseignant_id">) {
  const pool = await obtenirPool();
  await pool.query(
    `INSERT INTO notes_epreuves (etudiant_id, annee, epreuve, note, commentaire, grille, enseignant_id, maj_le)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)
     ON DUPLICATE KEY UPDATE note = VALUES(note), commentaire = VALUES(commentaire), grille = VALUES(grille),
       enseignant_id = VALUES(enseignant_id), maj_le = VALUES(maj_le)`,
    [n.etudiant_id, n.annee, n.epreuve, n.note, n.commentaire, n.grille, n.enseignant_id, maintenant()],
  );
}

// Publie la note et le commentaire des épreuves uniques de l'année (de toutes, ou d'une seule) ;
// seules les épreuves de la notation en vigueur sont publiées. Renvoie celles publiées.
export async function publierNotesEpreuves(cible: { etudiantId: string; annee: number; epreuve?: string }): Promise<{ epreuve: string; note: number }[]> {
  const ids = epreuvesDe(notationCourante(), cible.annee)
    .filter((e) => e.type === "globale" && (!cible.epreuve || e.id === cible.epreuve))
    .map((e) => e.id);
  if (!ids.length) return [];
  const where = "etudiant_id = ? AND annee = ? AND epreuve IN (?)";
  const params = [cible.etudiantId, cible.annee, ids];
  const critereChangement = "note IS NOT NULL AND (NOT (note_publiee <=> note) OR NOT (commentaire_publie <=> commentaire))";
  const pool = await obtenirPool();
  const [avant] = await pool.query(`SELECT epreuve, note FROM notes_epreuves WHERE ${where} AND ${critereChangement}`, params);
  const lignes = avant as { epreuve: string; note: number }[];
  if (lignes.length) {
    await pool.query(`UPDATE notes_epreuves SET note_publiee = note, commentaire_publie = commentaire, publie_le = ? WHERE ${where} AND ${critereChangement}`, [
      maintenant(),
      ...params,
    ]);
  }
  return lignes;
}

// Notes d'un·e étudiant·e pour une année, épreuve par épreuve (« publie » : versions publiées
// seulement, sinon brouillons), et note finale de chaque compétence selon la notation en vigueur.
export function notesDeLAnnee(
  d: { evaluations: Evaluation[]; rendezVous: RendezVous[]; notesEpreuves: NoteEpreuve[] },
  annee: number,
  publie: boolean,
) {
  const epreuves = epreuvesDe(notationCourante(), annee);
  const noteAnnuelle = (id: string): number | null => {
    const e = epreuves.find((x) => x.id === id);
    if (!e) return null;
    if (e.type === "rdv") {
      const r = d.rendezVous.find((x) => x.annee === annee && x.numero === numeroRdv(epreuves, e));
      return (publie ? r?.note_publiee : r?.note) ?? null;
    }
    const n = d.notesEpreuves.find((x) => x.annee === annee && x.epreuve === id);
    return (publie ? n?.note_publiee : n?.note) ?? null;
  };
  const noteCompetence = (code: string): number | null => {
    const ev = d.evaluations.find((x) => x.annee === annee && x.competence === code);
    return (publie ? ev?.note_publiee : ev?.note) ?? null;
  };
  const finale = (code: string) => noteFinale(epreuves, (e) => (e.type === "competence" ? noteCompetence(code) : noteAnnuelle(e.id)));
  return { epreuves, noteAnnuelle, noteCompetence, finale };
}

// Publie la note et le compte rendu du (ou des) rendez-vous ; renvoie ceux publiés.
export async function publierRendezVous(cible: {
  etudiantId: string;
  annee: number;
  numero?: number;
}): Promise<{ numero: number; note: number }[]> {
  const conditions = ["etudiant_id = ?", "annee = ?"];
  const params: (string | number)[] = [cible.etudiantId, cible.annee];
  if (cible.numero) {
    conditions.push("numero = ?");
    params.push(cible.numero);
  }
  const where = conditions.join(" AND ");
  const critereChangement = "note IS NOT NULL AND (NOT (note_publiee <=> note) OR NOT (commentaire_publie <=> commentaire))";
  const pool = await obtenirPool();
  const [avant] = await pool.query(`SELECT numero, note FROM rendez_vous WHERE ${where} AND ${critereChangement}`, params);
  const lignes = avant as { numero: number; note: number }[];
  if (lignes.length) {
    await pool.query(
      `UPDATE rendez_vous SET note_publiee = note, commentaire_publie = commentaire, publie_le = ?
       WHERE ${where} AND ${critereChangement}`,
      [maintenant(), ...params],
    );
  }
  return lignes;
}

// ---------- Notifications ----------

export type Notification = {
  id: number;
  destinataire_id: string;
  titre: string;
  detail: string;
  lien: string;
  lue: number;
  cree_le: string;
};

// Notification dans l'outil, doublée d'un courriel en file d'attente si le destinataire l'a choisi.
export async function notifier(n: Pick<Notification, "destinataire_id" | "titre" | "detail" | "lien">) {
  const pool = await obtenirPool();
  await pool.query("INSERT INTO notifications (destinataire_id, titre, detail, lien, cree_le) VALUES (?, ?, ?, ?, ?)", [
    n.destinataire_id,
    n.titre,
    n.detail,
    n.lien,
    maintenant(),
  ]);
  await mettreEnFileCourriel(n);
}

async function mettreEnFileCourriel(n: Pick<Notification, "destinataire_id" | "titre" | "detail" | "lien">) {
  const d = await getUtilisateur(n.destinataire_id);
  if (!d || !d.actif || d.pref_courriel === "aucun" || d.email.endsWith(".a-renseigner")) return;
  const pool = await obtenirPool();
  await pool.query(
    "INSERT INTO courriels (destinataire_id, adresse, sujet, corps, mode, cree_le) VALUES (?, ?, ?, ?, ?, ?)",
    [d.id, d.email, `[Folio GEA] ${n.titre}`, `${n.detail}\n\nVoir dans Folio GEA : ${lienAbsolu(n.lien)}`, d.pref_courriel, maintenant()],
  );
}

// Notification du référent après un dépôt de l'étudiant. Tant que la précédente n'est pas lue,
// on la met à jour au lieu d'en créer une nouvelle : pas d'avalanche pendant que l'étudiant travaille.
export async function notifierReferent(etudiant: Utilisateur, titre: string, detail: string, lien: string) {
  if (!etudiant.referent_id) return;
  const pool = await obtenirPool();
  const [lignes] = await pool.query("SELECT id, detail FROM notifications WHERE destinataire_id = ? AND lien = ? AND lue = 0", [
    etudiant.referent_id,
    lien,
  ]);
  const enCours = (lignes as { id: number; detail: string }[])[0];
  if (enCours) {
    const nb = Number(enCours.detail.match(/^(\d+) modifications/)?.[1] ?? 1) + 1;
    await pool.query("UPDATE notifications SET titre = ?, detail = ?, cree_le = ? WHERE id = ?", [
      titre,
      `${nb} modifications depuis votre dernière lecture · dernière : ${detail}`,
      maintenant(),
      enCours.id,
    ]);
    return;
  }
  await notifier({ destinataire_id: etudiant.referent_id, titre, detail, lien });
}

export async function compterCourrielsEnAttente(): Promise<{ immediat: number; quotidien: number }> {
  const pool = await obtenirPool();
  const [lignes] = await pool.query("SELECT mode, COUNT(*) AS n FROM courriels WHERE statut = 'en_attente' GROUP BY mode");
  const l = lignes as { mode: "immediat" | "quotidien"; n: number }[];
  return { immediat: l.find((x) => x.mode === "immediat")?.n ?? 0, quotidien: l.find((x) => x.mode === "quotidien")?.n ?? 0 };
}

export type Courriel = {
  id: number;
  destinataire_id: string;
  adresse: string;
  sujet: string;
  corps: string;
  mode: "immediat" | "quotidien";
  statut: "en_attente" | "envoye" | "echec";
  cree_le: string;
  envoye_le: string | null;
};

export async function getCourrielsEnAttente(mode: "immediat" | "quotidien"): Promise<Courriel[]> {
  const pool = await obtenirPool();
  const [lignes] = await pool.query("SELECT * FROM courriels WHERE statut = 'en_attente' AND mode = ? ORDER BY cree_le", [mode]);
  return lignes as Courriel[];
}

export async function marquerCourrielEnvoye(id: number) {
  const pool = await obtenirPool();
  await pool.query("UPDATE courriels SET statut = 'envoye', envoye_le = ? WHERE id = ?", [maintenant(), id]);
}

export async function marquerCourrielEchec(id: number) {
  const pool = await obtenirPool();
  await pool.query("UPDATE courriels SET statut = 'echec' WHERE id = ?", [id]);
}

export async function definirPreferenceCourriel(id: string, pref: PreferenceCourriel) {
  const pool = await obtenirPool();
  await pool.query("UPDATE utilisateurs SET pref_courriel = ? WHERE id = ?", [pref, id]);
}

export async function getNotifications(destinataireId: string, limite = 50): Promise<Notification[]> {
  const pool = await obtenirPool();
  const [lignes] = await pool.query("SELECT * FROM notifications WHERE destinataire_id = ? ORDER BY cree_le DESC, id DESC LIMIT ?", [
    destinataireId,
    limite,
  ]);
  return lignes as Notification[];
}

export async function compterNotificationsNonLues(destinataireId: string): Promise<number> {
  const pool = await obtenirPool();
  const [lignes] = await pool.query("SELECT COUNT(*) AS n FROM notifications WHERE destinataire_id = ? AND lue = 0", [destinataireId]);
  return (lignes as { n: number }[])[0].n;
}

export async function marquerNotificationsLues(destinataireId: string) {
  const pool = await obtenirPool();
  await pool.query("UPDATE notifications SET lue = 1 WHERE destinataire_id = ? AND lue = 0", [destinataireId]);
}

// ---------- Comptes (ajout manuel et import) ----------

export type NouvelUtilisateur = {
  nom: string;
  prenom: string;
  email?: string;
  role: Role;
  annee_but?: number | null;
  groupe?: string | null;
  parcours?: string | null;
  referent_id?: string | null;
  referentiel?: string | null;
};

// Sans adresse fournie, on en génère une provisoire : la vraie viendra de l'annuaire (CAS).
async function emailProvisoire(prenom: string, nom: string, role: Role) {
  const base = `${prenom}.${nom}`
    .toLowerCase()
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[^a-z0-9.]+/g, "-");
  const domaine = role === "etudiant" ? "etu.a-renseigner" : "a-renseigner";
  const pool = await obtenirPool();
  let email = `${base}@${domaine}`;
  for (let i = 2; ; i++) {
    const [lignes] = await pool.query("SELECT 1 FROM utilisateurs WHERE email = ?", [email]);
    if ((lignes as unknown[]).length === 0) break;
    email = `${base}${i}@${domaine}`;
  }
  return email;
}

export async function emailExiste(email: string): Promise<boolean> {
  const pool = await obtenirPool();
  const [lignes] = await pool.query("SELECT 1 FROM utilisateurs WHERE LOWER(email) = LOWER(?)", [email]);
  return (lignes as unknown[]).length > 0;
}

export async function creerUtilisateur(u: NouvelUtilisateur): Promise<string> {
  const id = `${u.role === "etudiant" ? "etu" : "ens"}-${randomUUID().slice(0, 8)}`;
  const pool = await obtenirPool();
  // Un·e nouvel·le étudiant·e suit le référentiel prévu pour son année d'entrée (réglage de la page
  // Référentiels) : en BUT1 le PN le plus récent, en BUT2-BUT3 celui de sa promotion.
  const referentiel =
    u.role === "etudiant"
      ? u.referentiel && referentielExiste(u.referentiel)
        ? u.referentiel
        : (await pnParAnnee())[(u.annee_but ?? 1) as 1 | 2 | 3]
      : null;
  await pool.query(
    `INSERT INTO utilisateurs (id, nom, prenom, email, role, annee_but, groupe, parcours, referent_id, pref_courriel, referentiel)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      id,
      u.nom,
      u.prenom,
      u.email?.trim().toLowerCase() || (await emailProvisoire(u.prenom, u.nom, u.role)),
      u.role,
      u.role === "etudiant" ? (u.annee_but ?? 1) : null,
      u.groupe || null,
      u.role === "etudiant" ? (u.parcours ?? "GEMA") : null,
      u.role === "etudiant" ? (u.referent_id ?? null) : null,
      u.role === "etudiant" ? "immediat" : "aucun",
      referentiel,
    ],
  );
  return id;
}

export async function modifierEmail(id: string, email: string) {
  const pool = await obtenirPool();
  await pool.query("UPDATE utilisateurs SET email = ? WHERE id = ?", [email.trim().toLowerCase(), id]);
}

export async function mettreAJourEtudiant(
  id: string,
  champs: { annee_but: number; parcours: string; referent_id?: string | null },
) {
  const pool = await obtenirPool();
  await pool.query("UPDATE utilisateurs SET annee_but = ?, parcours = ? WHERE id = ? AND role = 'etudiant'", [
    champs.annee_but,
    champs.parcours,
    id,
  ]);
  if (champs.referent_id !== undefined) await definirReferent(id, champs.referent_id);
}

// ---------- Gestion des comptes (administrateur) ----------

export async function modifierCompte(
  id: string,
  champs: {
    nom: string;
    prenom: string;
    email: string;
    role: Role;
    annee_but: number | null;
    groupe: string | null;
    parcours: string | null;
    referent_id: string | null;
    referentiel?: string | null;
    evaluateur?: boolean;
    evaluateur_id?: string | null;
  },
) {
  const etudiant = champs.role === "etudiant";
  const pool = await obtenirPool();
  if (etudiant) {
    await pool.query("UPDATE utilisateurs SET referentiel = COALESCE(?, referentiel), evaluateur = ?, evaluateur_id = ? WHERE id = ?", [
      champs.referentiel ?? null,
      champs.evaluateur ? 1 : 0,
      champs.evaluateur_id && champs.evaluateur_id !== id ? champs.evaluateur_id : null,
      id,
    ]);
  } else {
    await pool.query("UPDATE utilisateurs SET evaluateur = 0, evaluateur_id = NULL WHERE id = ?", [id]);
  }
  // Un compte qui n'est plus évaluateur·rice ne garde aucun portfolio à évaluer.
  if (!etudiant || !champs.evaluateur) await pool.query("UPDATE utilisateurs SET evaluateur_id = NULL WHERE evaluateur_id = ?", [id]);
  await pool.query(
    `UPDATE utilisateurs SET nom = ?, prenom = ?, email = ?, role = ?, annee_but = ?, groupe = ?, parcours = ?, referent_id = ? WHERE id = ?`,
    [
      champs.nom,
      champs.prenom,
      champs.email.trim().toLowerCase(),
      champs.role,
      etudiant ? champs.annee_but : null,
      champs.groupe || null,
      etudiant ? champs.parcours : null,
      etudiant ? champs.referent_id : null,
      id,
    ],
  );
}

// Désactiver un enseignant libère ses étudiants (sans référent) : renvoie leur nombre.
export async function changerActivation(id: string, actif: boolean): Promise<number> {
  const pool = await obtenirPool();
  await pool.query("UPDATE utilisateurs SET actif = ? WHERE id = ?", [actif ? 1 : 0, id]);
  if (actif) return 0;
  const [resultat] = await pool.query("UPDATE utilisateurs SET referent_id = NULL WHERE referent_id = ?", [id]);
  return (resultat as { affectedRows: number }).affectedRows;
}

export async function historiqueCompte(id: string) {
  const pool = await obtenirPool();
  const compte = async (sql: string, params: string[]) => {
    const [lignes] = await pool.query(sql, params);
    return (lignes as { n: number }[])[0].n;
  };
  return {
    argumentaires: await compte("SELECT COUNT(*) AS n FROM argumentaires WHERE etudiant_id = ?", [id]),
    traces: await compte("SELECT COUNT(*) AS n FROM traces WHERE etudiant_id = ?", [id]),
    evaluationsRecues: await compte("SELECT COUNT(*) AS n FROM evaluations WHERE etudiant_id = ?", [id]),
    evaluationsDonnees:
      (await compte("SELECT COUNT(*) AS n FROM evaluations WHERE enseignant_id = ? OR publiee_par = ?", [id, id])) +
      (await compte("SELECT COUNT(*) AS n FROM rendez_vous WHERE enseignant_id = ?", [id])) +
      (await compte("SELECT COUNT(*) AS n FROM notes_epreuves WHERE enseignant_id = ?", [id])),
    actionsJournal: await compte("SELECT COUNT(*) AS n FROM journal WHERE acteur_id = ?", [id]),
    etudiantsSuivis: await compte("SELECT COUNT(*) AS n FROM utilisateurs WHERE referent_id = ?", [id]),
  };
}

// Suppression définitive d'un étudiant et de tout son portfolio (fichiers compris).
export async function supprimerEtudiant(id: string) {
  const pool = await obtenirPool();
  const [lignesTraces] = await pool.query("SELECT id FROM traces WHERE etudiant_id = ?", [id]);
  const traces = lignesTraces as { id: string }[];
  const conn: PoolConnection = await pool.getConnection();
  try {
    await conn.beginTransaction();
    for (const table of ["traces", "argumentaires", "evaluations", "rendez_vous", "notes_epreuves", "presentations", "journal", "consultations"]) {
      await conn.query(`DELETE FROM ${table} WHERE etudiant_id = ?`, [id]);
    }
    await conn.query("DELETE FROM notifications WHERE destinataire_id = ?", [id]);
    // Notifications de son référent qui pointaient vers ce portfolio.
    await conn.query("DELETE FROM notifications WHERE lien LIKE CONCAT('/portfolio/', ?, '%')", [id]);
    await conn.query("DELETE FROM courriels WHERE destinataire_id = ?", [id]);
    await conn.query("DELETE FROM sessions WHERE utilisateur_id = ?", [id]);
    await conn.query("DELETE FROM commentaires WHERE etudiant_id = ?", [id]);
    await conn.query("DELETE FROM evaluations_pairs WHERE etudiant_id = ? OR evaluateur_id = ?", [id, id]);
    await conn.query("UPDATE utilisateurs SET evaluateur_id = NULL WHERE evaluateur_id = ?", [id]);
    await conn.query("DELETE FROM utilisateurs WHERE id = ? AND role = 'etudiant'", [id]);
    await conn.commit();
  } catch (e) {
    await conn.rollback();
    throw e;
  } finally {
    conn.release();
  }
  for (const t of traces) fs.rmSync(cheminFichier(t.id), { force: true });
}

// Un enseignant n'est supprimable que s'il n'a laissé aucune trace (évaluation, action) :
// sinon on le désactive, pour garder l'historique des évaluations.
export async function supprimerEnseignant(id: string): Promise<boolean> {
  const h = await historiqueCompte(id);
  if (h.evaluationsDonnees || h.actionsJournal) return false;
  const pool = await obtenirPool();
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    await conn.query("UPDATE utilisateurs SET referent_id = NULL WHERE referent_id = ?", [id]);
    await conn.query("DELETE FROM consultations WHERE enseignant_id = ?", [id]);
    await conn.query("DELETE FROM notifications WHERE destinataire_id = ?", [id]);
    await conn.query("DELETE FROM courriels WHERE destinataire_id = ?", [id]);
    await conn.query("DELETE FROM sessions WHERE utilisateur_id = ?", [id]);
    await conn.query("DELETE FROM commentaires WHERE auteur_id = ?", [id]);
    await conn.query("DELETE FROM utilisateurs WHERE id = ? AND role <> 'etudiant'", [id]);
    await conn.commit();
  } catch (e) {
    await conn.rollback();
    throw e;
  } finally {
    conn.release();
  }
  return true;
}

// Passage d'année / réaffectation groupés. Un champ absent reste inchangé.
export type ChangementsGroupes = {
  annee?: "suivante" | 1 | 2 | 3;
  parcours?: string;
  referent?: string | null;
  groupe?: string | null;
  evaluateur?: string | null;
};

export async function appliquerChangementsGroupes(ids: string[], c: ChangementsGroupes) {
  const resultat = { modifies: 0, ignores: [] as string[], details: [] as { id: string; avant: number | null; apres: number | null }[] };
  const pool = await obtenirPool();
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    for (const id of ids) {
      const [lignes] = await conn.query("SELECT * FROM utilisateurs WHERE id = ?", [id]);
      const e = (lignes as Utilisateur[])[0];
      if (!e || e.role !== "etudiant") continue;
      let annee = e.annee_but;
      if (c.annee === "suivante") {
        if ((e.annee_but ?? 0) >= 3) {
          resultat.ignores.push(`${e.prenom} ${e.nom} (déjà en BUT3)`);
          continue;
        }
        annee = (e.annee_but ?? 0) + 1;
      } else if (c.annee) annee = c.annee;
      await conn.query("UPDATE utilisateurs SET annee_but = ?, parcours = ?, referent_id = ?, groupe = ?, evaluateur_id = ? WHERE id = ?", [
        annee,
        c.parcours ?? e.parcours,
        c.referent !== undefined ? c.referent : e.referent_id,
        c.groupe !== undefined ? c.groupe : e.groupe,
        // On n'est jamais son propre évaluateur.
        c.evaluateur !== undefined && c.evaluateur !== id ? c.evaluateur : e.evaluateur_id,
        id,
      ]);
      resultat.modifies++;
      resultat.details.push({ id, avant: e.annee_but, apres: annee });
    }
    await conn.commit();
  } catch (e) {
    await conn.rollback();
    throw e;
  } finally {
    conn.release();
  }
  return resultat;
}

export async function marquerConsulte(enseignantId: string, etudiantId: string) {
  const pool = await obtenirPool();
  await pool.query(
    `INSERT INTO consultations (enseignant_id, etudiant_id, vu_le) VALUES (?, ?, ?)
     ON DUPLICATE KEY UPDATE vu_le = VALUES(vu_le)`,
    [enseignantId, etudiantId, maintenant()],
  );
}

// ---------- Réglages ----------

const CLE_PARCOURS_MASQUES = "parcours_masques";

// Parcours masqués des listes de choix (import, ajout, modification de compte), réglés par l'administrateur pour chaque
// parcours des référentiels (page Étudiants et affectations). Au départ : CG2P, absent à Limoges, sauf s'il avait été
// activé avec l'ancien réglage « cg2p_actif ».
export async function parcoursMasques(): Promise<string[]> {
  const pool = await obtenirPool();
  const [lignes] = await pool.query("SELECT cle, valeur FROM parametres WHERE cle IN (?, 'cg2p_actif')", [CLE_PARCOURS_MASQUES]);
  const l = lignes as { cle: string; valeur: string }[];
  const enregistre = l.find((x) => x.cle === CLE_PARCOURS_MASQUES);
  if (enregistre) {
    try {
      const v = JSON.parse(enregistre.valeur);
      if (Array.isArray(v)) return v.filter((x): x is string => typeof x === "string");
    } catch {
      /* illisible : valeur de départ */
    }
  }
  return l.find((x) => x.cle === "cg2p_actif")?.valeur === "1" ? [] : ["CG2P"];
}

export async function definirParcoursMasque(code: string, masque: boolean) {
  const l = new Set(await parcoursMasques());
  if (masque) l.add(code);
  else l.delete(code);
  const pool = await obtenirPool();
  await pool.query(`INSERT INTO parametres (cle, valeur) VALUES (?, ?) ON DUPLICATE KEY UPDATE valeur = VALUES(valeur)`, [CLE_PARCOURS_MASQUES, JSON.stringify([...l].sort())]);
}

const CLE_ENVOI_MAILS_ACTIF = "envoi_mails_actif";

// Coupe-circuit global : tant qu'il n'est pas activé par l'administrateur, aucun courriel n'est
// expédié (ils restent en file d'attente) et la préférence de chacun est verrouillée sur « Mon
// compte ». Désactivé par défaut : personne ne reçoit de courriel tant que l'envoi réel n'a pas
// été validé (SMTP de l'université branché, voir .env.example).
export async function envoiMailsActif(): Promise<boolean> {
  const pool = await obtenirPool();
  const [lignes] = await pool.query("SELECT valeur FROM parametres WHERE cle = ?", [CLE_ENVOI_MAILS_ACTIF]);
  return (lignes as { valeur: string }[])[0]?.valeur === "1";
}

export async function definirEnvoiMailsActif(actif: boolean) {
  const pool = await obtenirPool();
  await pool.query(
    `INSERT INTO parametres (cle, valeur) VALUES (?, ?) ON DUPLICATE KEY UPDATE valeur = VALUES(valeur)`,
    [CLE_ENVOI_MAILS_ACTIF, actif ? "1" : "0"],
  );
}

const CLE_DATE_LIMITE_ARGUMENTAIRES = "date_limite_argumentaires";

// Dernier jour (AAAA-MM-JJ, inclus) où les étudiant·e·s peuvent modifier leurs argumentaires, même
// publiés ; null : pas de date limite. Réglée par l'administrateur (page Étudiants et affectations).
export async function dateLimiteArgumentaires(): Promise<string | null> {
  const pool = await obtenirPool();
  const [lignes] = await pool.query("SELECT valeur FROM parametres WHERE cle = ?", [CLE_DATE_LIMITE_ARGUMENTAIRES]);
  const v = (lignes as { valeur: string }[])[0]?.valeur ?? "";
  return /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : null;
}

export async function definirDateLimiteArgumentaires(jour: string | null) {
  const pool = await obtenirPool();
  if (!jour) {
    await pool.query("DELETE FROM parametres WHERE cle = ?", [CLE_DATE_LIMITE_ARGUMENTAIRES]);
    return;
  }
  await pool.query(`INSERT INTO parametres (cle, valeur) VALUES (?, ?) ON DUPLICATE KEY UPDATE valeur = VALUES(valeur)`, [CLE_DATE_LIMITE_ARGUMENTAIRES, jour]);
}

// ---------- Connexion par lien envoyé par mail ----------
// Le jeton en clair (32 octets aléatoires) part dans le lien du courriel ; seul son hachage SHA-256
// est stocké ici, à usage unique et valable 20 minutes (voir src/lib/lien-connexion.ts).
const DUREE_JETON_MINUTES = 20;

export async function creerJetonConnexion(utilisateurId: string, jetonHache: string): Promise<void> {
  const pool = await obtenirPool();
  // Ménage opportuniste : évite d'accumuler indéfiniment les jetons expirés.
  await pool.query("DELETE FROM jetons_connexion WHERE expire_le < ?", [maintenant()]);
  await pool.query("INSERT INTO jetons_connexion (jeton_hache, utilisateur_id, cree_le, expire_le) VALUES (?, ?, ?, ?)", [
    jetonHache,
    utilisateurId,
    maintenant(),
    new Date(Date.now() + DUREE_JETON_MINUTES * 60000).toISOString(),
  ]);
}

// Un envoi récent (moins d'une minute) pour ce compte : on ne renvoie pas un second lien tout de
// suite, pour limiter les abus (spam de la boîte mail de la personne).
export async function demandeRecente(utilisateurId: string): Promise<boolean> {
  const pool = await obtenirPool();
  const [lignes] = await pool.query(
    "SELECT 1 FROM jetons_connexion WHERE utilisateur_id = ? AND cree_le > ? LIMIT 1",
    [utilisateurId, new Date(Date.now() - 60000).toISOString()],
  );
  return (lignes as unknown[]).length > 0;
}

// Valide le jeton (existe, non expiré, non déjà utilisé) et le marque utilisé : à usage unique.
export async function verifierEtConsommerJeton(jetonHache: string): Promise<Utilisateur | undefined> {
  const pool = await obtenirPool();
  const [lignes] = await pool.query(
    "SELECT * FROM jetons_connexion WHERE jeton_hache = ? AND utilisateur_id IS NOT NULL AND utilise_le IS NULL AND expire_le > ?",
    [jetonHache, maintenant()],
  );
  const jeton = (lignes as { utilisateur_id: string }[])[0];
  if (!jeton) return undefined;
  await pool.query("UPDATE jetons_connexion SET utilise_le = ? WHERE jeton_hache = ?", [maintenant(), jetonHache]);
  return getUtilisateur(jeton.utilisateur_id);
}

// ---------- Inscription (nouveau profil étudiant, créé par lui-même après vérification de son email) ----------

export async function creerJetonInscription(email: string, jetonHache: string): Promise<void> {
  const pool = await obtenirPool();
  await pool.query("DELETE FROM jetons_connexion WHERE expire_le < ?", [maintenant()]);
  await pool.query("INSERT INTO jetons_connexion (jeton_hache, email, cree_le, expire_le) VALUES (?, ?, ?, ?)", [
    jetonHache,
    email,
    maintenant(),
    new Date(Date.now() + DUREE_JETON_MINUTES * 60000).toISOString(),
  ]);
}

export async function demandeInscriptionRecente(email: string): Promise<boolean> {
  const pool = await obtenirPool();
  const [lignes] = await pool.query(
    "SELECT 1 FROM jetons_connexion WHERE email = ? AND utilisateur_id IS NULL AND cree_le > ? LIMIT 1",
    [email, new Date(Date.now() - 60000).toISOString()],
  );
  return (lignes as unknown[]).length > 0;
}

// Ne consomme pas le jeton (la page peut être rechargée pendant la saisie du formulaire) : seule
// la création effective du compte le fait, via consommerJetonInscription.
export async function emailDuJetonInscription(jetonHache: string): Promise<string | undefined> {
  const pool = await obtenirPool();
  const [lignes] = await pool.query(
    "SELECT email FROM jetons_connexion WHERE jeton_hache = ? AND email IS NOT NULL AND utilise_le IS NULL AND expire_le > ?",
    [jetonHache, maintenant()],
  );
  return (lignes as { email: string }[])[0]?.email;
}

export async function consommerJetonInscription(jetonHache: string): Promise<void> {
  const pool = await obtenirPool();
  await pool.query("UPDATE jetons_connexion SET utilise_le = ? WHERE jeton_hache = ?", [maintenant(), jetonHache]);
}

// ---------- Référentiels (programmes nationaux) ----------
// Chaque référentiel est une version complète (PN 2022, PN 2027…). Les pages lisent le référentiel
// d'un·e étudiant·e de façon synchrone, dans un cache mémoire chargé au démarrage et tenu à jour à
// chaque enregistrement (un seul processus Node.js sert le site).

const globalPourReferentiels = globalThis as unknown as { __folioReferentiels?: Map<string, Referentiel> };

function cacheReferentiels(): Map<string, Referentiel> {
  if (!globalPourReferentiels.__folioReferentiels) {
    globalPourReferentiels.__folioReferentiels = new Map([[PN_2022.code, PN_2022]]);
  }
  return globalPourReferentiels.__folioReferentiels;
}

const CLE_PN_ANNEE = (annee: number) => `pn_annee_${annee}`;

async function initialiserReferentiels(pool: Pool) {
  const [lignes] = await pool.query("SELECT code, libelle, contenu FROM referentiels");
  let refs = lignes as { code: string; libelle: string; contenu: string }[];
  if (refs.length === 0) {
    await pool.query("INSERT INTO referentiels (code, libelle, contenu, maj_le) VALUES (?, ?, ?, ?)", [
      PN_2022.code,
      PN_2022.libelle,
      JSON.stringify(PN_2022),
      maintenant(),
    ]);
    refs = [{ code: PN_2022.code, libelle: PN_2022.libelle, contenu: JSON.stringify(PN_2022) }];
  }
  const cache = new Map<string, Referentiel>();
  for (const r of refs) {
    try {
      cache.set(r.code, { ...(JSON.parse(r.contenu) as Referentiel), code: r.code, libelle: r.libelle });
    } catch {
      console.error(`Référentiel ${r.code} illisible en base : ignoré.`);
    }
  }
  if (cache.size === 0) cache.set(PN_2022.code, PN_2022);
  globalPourReferentiels.__folioReferentiels = cache;
  await completerReferentielsManquants(pool);
}

// Étudiant·e·s sans référentiel (créé·e·s avant cette fonctionnalité, ou importé·e·s) : on leur
// attribue la version prévue pour leur année.
async function completerReferentielsManquants(pool: Pool) {
  const pn = await pnParAnneeAvec(pool);
  for (const annee of [1, 2, 3] as const) {
    await pool.query("UPDATE utilisateurs SET referentiel = ? WHERE role = 'etudiant' AND annee_but = ? AND (referentiel IS NULL OR referentiel = '')", [
      pn[annee],
      annee,
    ]);
  }
  await pool.query("UPDATE utilisateurs SET referentiel = ? WHERE role = 'etudiant' AND referentiel IS NULL", [pn[1]]);
}

export function referentielExiste(code: string): boolean {
  return cacheReferentiels().has(code);
}

// Référentiel d'un·e étudiant·e (sa version), ou celui d'un code donné. Retombe sur la version la
// plus ancienne si le code est inconnu (référentiel supprimé, compte sans version).
export function referentielDe(cible: { referentiel?: string | null } | string | null | undefined): Referentiel {
  const code = typeof cible === "string" ? cible : cible?.referentiel;
  const cache = cacheReferentiels();
  return (code && cache.get(code)) || [...cache.values()].sort((a, b) => a.code.localeCompare(b.code))[0] || PN_2022;
}

export function tousLesReferentiels(): Referentiel[] {
  return [...cacheReferentiels().values()].sort((a, b) => a.code.localeCompare(b.code));
}

// Codes de parcours connus, tous référentiels confondus (listes de choix, contrôle des saisies).
export function tousLesCodesParcours(): string[] {
  const codes = tousLesReferentiels().flatMap((r) => r.parcours.map((p) => p.code));
  return [...new Set(codes)];
}

// Parcours proposés dans les listes de choix : les parcours masqués par l'administrateur n'y sont pas, sauf pour un
// compte déjà affecté à ce parcours.
export async function parcoursProposes(parcoursActuel?: string | null): Promise<string[]> {
  const masques = await parcoursMasques();
  return tousLesCodesParcours().filter((p) => !masques.includes(p) || p === parcoursActuel);
}

async function pnParAnneeAvec(pool: Pool): Promise<Record<1 | 2 | 3, string>> {
  const [lignes] = await pool.query("SELECT cle, valeur FROM parametres WHERE cle LIKE 'pn_annee_%'");
  const valeurs = new Map((lignes as { cle: string; valeur: string }[]).map((l) => [l.cle, l.valeur]));
  const parDefaut = referentielDe(null).code;
  const lire = (a: number) => {
    const v = valeurs.get(CLE_PN_ANNEE(a));
    return v && referentielExiste(v) ? v : parDefaut;
  };
  return { 1: lire(1), 2: lire(2), 3: lire(3) };
}

// Version du référentiel attribuée à un compte étudiant créé dans chaque année de BUT.
export async function pnParAnnee(): Promise<Record<1 | 2 | 3, string>> {
  return pnParAnneeAvec(await obtenirPool());
}

export async function definirPnParAnnee(choix: Record<1 | 2 | 3, string>) {
  const pool = await obtenirPool();
  for (const annee of [1, 2, 3] as const) {
    if (!referentielExiste(choix[annee])) continue;
    await pool.query("INSERT INTO parametres (cle, valeur) VALUES (?, ?) ON DUPLICATE KEY UPDATE valeur = VALUES(valeur)", [
      CLE_PN_ANNEE(annee),
      choix[annee],
    ]);
  }
}

export async function compterEtudiantsParReferentiel(): Promise<Map<string, number>> {
  const pool = await obtenirPool();
  const [lignes] = await pool.query("SELECT referentiel, COUNT(*) AS n FROM utilisateurs WHERE role = 'etudiant' GROUP BY referentiel");
  return new Map((lignes as { referentiel: string; n: number }[]).map((l) => [l.referentiel, Number(l.n)]));
}

export async function enregistrerReferentiel(ref: Referentiel) {
  await enregistrerReferentielAvec(await obtenirPool(), ref);
}

// Variante utilisable pendant l'ouverture de la base (jeu de démonstration), sans attendre le pool.
async function enregistrerReferentielAvec(pool: Pool, ref: Referentiel) {
  await pool.query(
    `INSERT INTO referentiels (code, libelle, contenu, maj_le) VALUES (?, ?, ?, ?)
     ON DUPLICATE KEY UPDATE libelle = VALUES(libelle), contenu = VALUES(contenu), maj_le = VALUES(maj_le)`,
    [ref.code, ref.libelle, JSON.stringify(ref), maintenant()],
  );
  cacheReferentiels().set(ref.code, ref);
}

// Répercute la modification d'une compétence sur les dépôts des étudiant·e·s qui suivent cette
// version (et ce parcours, pour une compétence de parcours) : changement de code (dépôts,
// argumentaires, traces, évaluations, commentaires, journal) et nouvelle numérotation des AC cochés
// sur les traces (`acs` : ancien code AC → nouveau code, null = AC retiré). Renvoie le nombre de
// traces dont les AC ont changé.
export async function repercuterModifCompetence(m: {
  referentiel: string;
  parcours: string | null;
  ancienCode: string;
  nouveauCode: string;
  acs: Map<string, string | null>;
}): Promise<number> {
  const pool = await obtenirPool();
  const [lignes] = await pool.query(
    `SELECT id FROM utilisateurs WHERE role = 'etudiant' AND referentiel = ?${m.parcours ? " AND parcours = ?" : ""}`,
    m.parcours ? [m.referentiel, m.parcours] : [m.referentiel],
  );
  const ids = (lignes as { id: string }[]).map((l) => l.id);
  if (ids.length === 0) return 0;
  if (m.ancienCode !== m.nouveauCode) {
    for (const table of ["depots", "argumentaires", "traces", "evaluations", "evaluations_pairs", "journal"]) {
      await pool.query(`UPDATE IGNORE ${table} SET competence = ? WHERE competence = ? AND etudiant_id IN (?)`, [m.nouveauCode, m.ancienCode, ids]);
    }
    await pool.query("UPDATE commentaires SET section = ? WHERE section = ? AND etudiant_id IN (?)", [m.nouveauCode, m.ancienCode, ids]);
  }
  if (![...m.acs].some(([ancien, nouveau]) => ancien !== nouveau)) return 0;
  const [traces] = await pool.query("SELECT id, acs FROM traces WHERE competence = ? AND acs IS NOT NULL AND etudiant_id IN (?)", [m.nouveauCode, ids]);
  let modifiees = 0;
  for (const t of traces as { id: string; acs: string }[]) {
    const avant = [...acsDeTrace(t)].sort();
    const apres = [...new Set(avant.map((c) => (m.acs.has(c) ? m.acs.get(c)! : c)).filter((c): c is string => !!c))].sort();
    if (apres.join() === avant.join()) continue;
    await pool.query("UPDATE traces SET acs = ? WHERE id = ?", [JSON.stringify(apres), t.id]);
    modifiees++;
  }
  return modifiees;
}

// Supprime une version qu'aucun·e étudiant·e ne suit (renvoie false sinon).
export async function supprimerReferentiel(code: string): Promise<boolean> {
  const pool = await obtenirPool();
  const [lignes] = await pool.query("SELECT COUNT(*) AS n FROM utilisateurs WHERE referentiel = ?", [code]);
  if (Number((lignes as { n: number }[])[0].n) > 0 || cacheReferentiels().size <= 1) return false;
  await pool.query("DELETE FROM referentiels WHERE code = ?", [code]);
  await pool.query("DELETE FROM parametres WHERE cle LIKE 'pn_annee_%' AND valeur = ?", [code]);
  cacheReferentiels().delete(code);
  return true;
}

export async function dateMajReferentiels(): Promise<Map<string, string>> {
  const pool = await obtenirPool();
  const [lignes] = await pool.query("SELECT code, maj_le FROM referentiels");
  return new Map((lignes as { code: string; maj_le: string }[]).map((l) => [l.code, l.maj_le]));
}

// ---------- Évaluation par les pairs (étudiant·e évaluateur·rice) ----------

export type EvaluationPair = {
  etudiant_id: string;
  annee: number;
  competence: string;
  evaluateur_id: string;
  niveau: string;
  commentaire: string;
  grille: string | null;
  maj_le: string;
};

export async function getEvaluationsPairs(etudiantId: string): Promise<(EvaluationPair & { evaluateur_nom: string })[]> {
  const pool = await obtenirPool();
  const [lignes] = await pool.query(
    `SELECT p.*, CONCAT(u.prenom, ' ', u.nom) AS evaluateur_nom FROM evaluations_pairs p
     LEFT JOIN utilisateurs u ON u.id = p.evaluateur_id WHERE p.etudiant_id = ?`,
    [etudiantId],
  );
  return lignes as (EvaluationPair & { evaluateur_nom: string })[];
}

export async function enregistrerEvaluationPair(e: Omit<EvaluationPair, "maj_le">) {
  const pool = await obtenirPool();
  await pool.query(
    `INSERT INTO evaluations_pairs (etudiant_id, annee, competence, evaluateur_id, niveau, commentaire, grille, maj_le)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)
     ON DUPLICATE KEY UPDATE evaluateur_id = VALUES(evaluateur_id), niveau = VALUES(niveau), commentaire = VALUES(commentaire),
       grille = VALUES(grille), maj_le = VALUES(maj_le)`,
    [e.etudiant_id, e.annee, e.competence, e.evaluateur_id, e.niveau, e.commentaire, e.grille, maintenant()],
  );
}

// Étudiant·e·s évaluateur·rice·s (proposé·e·s dans les listes d'affectation).
export async function listerEvaluateursPairs(): Promise<Utilisateur[]> {
  const pool = await obtenirPool();
  const [lignes] = await pool.query("SELECT * FROM utilisateurs WHERE role = 'etudiant' AND evaluateur = 1 AND actif = 1 ORDER BY nom, prenom");
  return lignes as Utilisateur[];
}

// Portfolios confiés à un·e étudiant·e évaluateur·rice.
export async function listerPortfoliosAEvaluer(evaluateurId: string): Promise<Utilisateur[]> {
  const pool = await obtenirPool();
  const [lignes] = await pool.query(
    "SELECT * FROM utilisateurs WHERE role = 'etudiant' AND actif = 1 AND evaluateur_id = ? ORDER BY annee_but, nom, prenom",
    [evaluateurId],
  );
  return lignes as Utilisateur[];
}

// Démonstration : une étudiante évaluatrice (BUT3 GPRH) chargée de trois portfolios de BUT1, et des
// AC cochés sur les traces existantes. Une seule fois. (Les grilles viennent désormais de la notation.)
async function completerDemoEvaluation(pool: Pool) {
  if (!modeDemo()) return;
  const [lignes] = await pool.query("SELECT evaluateur FROM utilisateurs WHERE id = 'etu-demo-12'");
  const alice = (lignes as { evaluateur: number }[])[0];
  if (!alice || alice.evaluateur) return;
  const ref = referentielDe(PN_2022.code);

  await pool.query("UPDATE utilisateurs SET evaluateur = 1 WHERE id = 'etu-demo-12'");
  await pool.query("UPDATE utilisateurs SET evaluateur_id = 'etu-demo-12' WHERE id IN ('etu-demo-01', 'etu-demo-02', 'etu-demo-05')");

  // AC cochés et date de réalisation sur les traces de démonstration.
  const [traces] = await pool.query("SELECT t.id, t.annee, t.competence, t.depose_le, u.parcours FROM traces t JOIN utilisateurs u ON u.id = t.etudiant_id WHERE t.acs IS NULL");
  for (const t of traces as { id: string; annee: number; competence: string; depose_le: string; parcours: string | null }[]) {
    const competence = [...ref.tronc, ...(ref.parcours.find((p) => p.code === (t.parcours ?? PARCOURS_PAR_DEFAUT))?.competences ?? [])].find(
      (c) => c.code === t.competence,
    );
    const nbAc = competence?.niveaux[t.annee as 1 | 2 | 3]?.apprentissagesCritiques.length ?? 0;
    const codes = Array.from({ length: Math.min(2, nbAc) }, (_, i) => `AC${t.annee}${t.competence.replace(/\D/g, "")}.${String(i + 1).padStart(2, "0")}`);
    await pool.query("UPDATE traces SET acs = ?, date_realisation = ? WHERE id = ?", [JSON.stringify(codes), t.depose_le.slice(0, 10), t.id]);
  }

  await pool.query(
    `INSERT IGNORE INTO evaluations_pairs (etudiant_id, annee, competence, evaluateur_id, niveau, commentaire, grille, maj_le)
     VALUES ('etu-demo-05', 1, 'C1', 'etu-demo-12', 'acquis', ?, ?, ?)`,
    [
      "Ton argumentaire suit bien les étapes : on comprend la situation et ce que tu en as retenu. Tu pourrais relier plus clairement ta trace aux AC cochés.",
      JSON.stringify([5, 4, 4, 3]),
      maintenant(),
    ],
  );
}

// ---------- Jeu de démonstration ----------

// Serveur de démonstration (MODE_DEMO=1) : promotions plus fournies, pour que le tableau de suivi
// soit parlant (dépôts publiés, à évaluer, brouillons, rendez-vous…). Ajouté une seule fois, en mode
// démonstration seulement, et uniquement sur une base qui contient déjà le jeu de démonstration.
// Publie aussi les dépôts du jeu de base : sur une base neuve, la table « depots » existe avant eux,
// ils resteraient sinon en brouillon, invisibles de l'enseignant·e.
async function completerDemoPromotions(pool: Pool) {
  if (!modeDemo()) return;
  const existe = async (sql: string) => {
    const [lignes] = await pool.query(sql);
    return (lignes as unknown[]).length > 0;
  };
  if (!(await existe("SELECT 1 FROM utilisateurs WHERE id = 'etu-benali'"))) return;
  if (await existe("SELECT 1 FROM utilisateurs WHERE id = 'etu-demo-01'")) return;

  const ilYa = (j: number) => new Date(Date.now() - j * 86400000).toISOString();

  // Dépôts du jeu de base publiés (sauf Lucas Girard, gardé en brouillon pour la démonstration).
  for (const table of ["argumentaires", "traces"]) {
    await pool.query(
      `INSERT IGNORE INTO depots (etudiant_id, annee, competence, publie_le)
       SELECT DISTINCT etudiant_id, annee, competence, ? FROM ${table} WHERE etudiant_id <> 'etu-girard'`,
      [ilYa(1)],
    );
  }
  await pool.query("UPDATE presentations SET publie_le = maj_le WHERE publie_le IS NULL");

  const TEXTES: Record<string, string> = {
    C1: "Lors de la SAÉ de diagnostic, j'ai analysé une entreprise locale : environnement économique, statut juridique, parties prenantes. J'ai appris à croiser des sources (site institutionnel, entretien avec le dirigeant, données INSEE) avant de conclure.",
    C2: "J'ai aidé à préparer une décision d'investissement en comparant trois devis à l'aide d'indicateurs simples (coût total, délai, qualité). Présenter mes calculs au groupe m'a obligé à justifier chaque hypothèse.",
    C3: "En projet tutoré, j'ai tenu le planning et le budget de l'équipe. J'ai mis en place un tableau de suivi partagé qui nous a permis de repérer un retard deux semaines avant la date de rendu.",
    "C4-GEMA": "En stage, j'ai participé au lancement d'une offre de services : étude de marché rapide, fixation du prix et prévisionnel sur un an. J'ai défendu mes choix devant la responsable commerciale.",
    "C5-GEMA": "J'ai animé une réunion d'équipe pour réorganiser l'accueil des clients en magasin, puis suivi la mise en œuvre pendant un mois avec deux indicateurs de satisfaction.",
    "C4-GPRH": "Au service RH de mon entreprise d'accueil, j'ai préparé les éléments variables de paie et contrôlé les bulletins avant validation, en m'appuyant sur la convention collective.",
    "C5-GPRH": "J'ai conçu le parcours d'intégration des nouveaux arrivants (livret d'accueil, entretien d'étape à un mois) et mesuré leur satisfaction à trois mois.",
    "C4-GC2F": "Pendant la SAÉ de révision des comptes, j'ai contrôlé le cycle ventes-clients d'une PME : lettrage, justification des soldes, repérage d'anomalies de séparation des exercices.",
    "C5-GC2F": "J'ai construit le budget de trésorerie sur douze mois de mon entreprise d'accueil et proposé un plan de financement pour un nouvel équipement.",
  };
  const TRACES: Record<string, string> = {
    C1: "Rapport de diagnostic d'organisation",
    C2: "Tableau comparatif d'aide à la décision",
    C3: "Planning et budget du projet tutoré",
    C4: "Dossier professionnel – compétence de parcours",
    C5: "Synthèse de mission en entreprise",
  };

  type Depot = { comp: string; trace?: boolean; publie?: boolean; eval?: [string, number, boolean] };
  type Etu = { id: string; prenom: string; nom: string; annee: number; groupe: string; parcours: string; ref: string; presentation?: boolean; depots: Depot[]; rdv?: number[] };
  const etudiants: Etu[] = [
    { id: "etu-demo-01", prenom: "Camille", nom: "Roche", annee: 1, groupe: "TD1", parcours: "GEMA", ref: "ens-bernard", presentation: true, rdv: [12],
      depots: [{ comp: "C1", trace: true, publie: true, eval: ["acquis", 13, true] }, { comp: "C2", publie: true }] },
    { id: "etu-demo-02", prenom: "Enzo", nom: "Blanc", annee: 1, groupe: "TD2", parcours: "GEMA", ref: "ens-lambert",
      depots: [{ comp: "C1", trace: true, publie: true }, { comp: "C2", trace: true, publie: true }, { comp: "C3", publie: true }] },
    { id: "etu-demo-03", prenom: "Jade", nom: "Mercier", annee: 1, groupe: "TD1", parcours: "GEMA", ref: "ens-bernard",
      depots: [{ comp: "C1", trace: true, publie: false }] },
    { id: "etu-demo-04", prenom: "Louis", nom: "Faure", annee: 1, groupe: "TD2", parcours: "GEMA", ref: "ens-lambert", depots: [] },
    { id: "etu-demo-05", prenom: "Emma", nom: "Chevalier", annee: 1, groupe: "TD1", parcours: "GEMA", ref: "ens-bernard", presentation: true, rdv: [15],
      depots: [
        { comp: "C1", trace: true, publie: true, eval: ["acquis", 15, true] },
        { comp: "C2", trace: true, publie: true, eval: ["en_cours", 11, true] },
        { comp: "C3", trace: true, publie: true, eval: ["acquis", 14, false] },
      ] },
    { id: "etu-demo-06", prenom: "Clara", nom: "Gauthier", annee: 2, groupe: "TD1", parcours: "GEMA", ref: "ens-bernard", presentation: true, rdv: [14],
      depots: [{ comp: "C1", trace: true, publie: true }, { comp: "C4", trace: true, publie: true, eval: ["acquis", 14, true] }] },
    { id: "etu-demo-07", prenom: "Rayan", nom: "Bonnet", annee: 2, groupe: "TD2", parcours: "GC2F", ref: "ens-lambert", rdv: [11],
      depots: [{ comp: "C1", publie: true }, { comp: "C2", trace: true, publie: true }, { comp: "C5", trace: true, publie: true }] },
    { id: "etu-demo-08", prenom: "Zoé", nom: "Marchand", annee: 2, groupe: "TD3", parcours: "GPRH", ref: "ens-bernard",
      depots: [{ comp: "C4", trace: true, publie: true }] },
    { id: "etu-demo-09", prenom: "Tom", nom: "Henry", annee: 2, groupe: "TD1", parcours: "GEMA", ref: "ens-lambert", depots: [] },
    { id: "etu-demo-10", prenom: "Lina", nom: "Rousseau", annee: 3, groupe: "TD2", parcours: "GC2F", ref: "ens-lambert", presentation: true, rdv: [15, 16],
      depots: [
        { comp: "C1", trace: true, publie: true, eval: ["acquis", 15, true] },
        { comp: "C2", trace: true, publie: true, eval: ["depasse", 17, true] },
        { comp: "C3", trace: true, publie: true, eval: ["acquis", 14, true] },
        { comp: "C4", trace: true, publie: true, eval: ["en_cours", 12, false] },
        { comp: "C5", trace: true, publie: true },
      ] },
    { id: "etu-demo-11", prenom: "Noah", nom: "Vincent", annee: 3, groupe: "TD1", parcours: "GEMA", ref: "ens-bernard", rdv: [13],
      depots: [{ comp: "C3", trace: true, publie: true }, { comp: "C4", trace: true, publie: true }] },
    { id: "etu-demo-12", prenom: "Alice", nom: "Fontaine", annee: 3, groupe: "TD2", parcours: "GPRH", ref: "ens-lambert",
      depots: [{ comp: "C5", trace: true, publie: true }, { comp: "C4", publie: false }] },
  ];

  for (const [i, e] of etudiants.entries()) {
    const ident = `${e.prenom}.${e.nom}`.toLowerCase().normalize("NFD").replace(/[^a-z.]/g, "");
    await pool.query(
      `INSERT INTO utilisateurs (id, nom, prenom, email, role, annee_but, groupe, parcours, referent_id, pref_courriel)
       VALUES (?, ?, ?, ?, 'etudiant', ?, ?, ?, ?, 'immediat')`,
      [e.id, e.nom, e.prenom, `${ident}@etu.exemple.fr`, e.annee, e.groupe, e.parcours, e.ref],
    );
    if (e.presentation) {
      await pool.query("INSERT INTO presentations (etudiant_id, texte, projet_pro, maj_le, publie_le) VALUES (?, ?, ?, ?, ?)", [
        e.id,
        `Étudiant·e en BUT${e.annee} GEA${e.annee >= 2 ? ` parcours ${e.parcours}` : ""}, je m'intéresse à la gestion des petites entreprises et au travail en équipe.`,
        e.annee === 1 ? "Poursuivre en BUT2 et choisir un parcours en lien avec la gestion d'entreprise." : "Intégrer une PME de la région après le BUT, puis évoluer vers un poste d'encadrement.",
        ilYa(30 + i),
        ilYa(30 + i),
      ]);
    }
    for (const [k, d] of e.depots.entries()) {
      const jours = 2 + ((i * 3 + k * 5) % 25);
      const texteArg = TEXTES[d.comp] ?? TEXTES[`${d.comp}-${e.parcours}`];
      await pool.query("INSERT INTO argumentaires (etudiant_id, annee, competence, texte, maj_le) VALUES (?, ?, ?, ?, ?)", [e.id, e.annee, d.comp, texteArg, ilYa(jours)]);
      await pool.query(
        "INSERT INTO journal (etudiant_id, acteur_id, annee, competence, type, detail, cree_le) VALUES (?, ?, ?, ?, ?, ?, ?)",
        [e.id, e.id, e.annee, d.comp, "argumentaire_cree", `${texteArg.split(/\s+/).length} mots`, ilYa(jours)],
      );
      if (d.trace) {
        const id = randomUUID();
        const titre = TRACES[d.comp];
        const contenu = genererPdfDemo(titre, [`Trace déposée pour la compétence ${d.comp} (BUT${e.annee})`, `${e.prenom} ${e.nom} (étudiant·e fictif·ve)`, "Document de démonstration généré automatiquement."]);
        fs.writeFileSync(cheminFichier(id), contenu);
        const nomFichier = titre.toLowerCase().normalize("NFD").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") + ".pdf";
        await pool.query(
          `INSERT INTO traces (id, etudiant_id, annee, competence, titre, description, fichier_nom, taille, depose_le, maj_le)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [id, e.id, e.annee, d.comp, titre, "Document de démonstration.", nomFichier, contenu.length, ilYa(jours), ilYa(jours)],
        );
        await pool.query(
          "INSERT INTO journal (etudiant_id, acteur_id, annee, competence, type, detail, cree_le) VALUES (?, ?, ?, ?, ?, ?, ?)",
          [e.id, e.id, e.annee, d.comp, "trace_ajoutee", titre, ilYa(jours)],
        );
      }
      if (d.publie) {
        await pool.query("INSERT INTO depots (etudiant_id, annee, competence, publie_le) VALUES (?, ?, ?, ?)", [e.id, e.annee, d.comp, ilYa(jours)]);
      }
      if (d.eval) {
        const [niveau, note, publiee] = d.eval;
        const commentaire = note >= 14 ? "Argumentaire clair et trace pertinente." : "Démarche engagée ; préciser ce que vous avez appris et l'appuyer sur la trace.";
        const quand = ilYa(Math.max(1, jours - 1));
        await pool.query(
          `INSERT INTO evaluations (etudiant_id, annee, competence, niveau, note, commentaire, enseignant_id, maj_le, niveau_publie, note_publiee, commentaire_publie, publiee_le, publiee_par)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [e.id, e.annee, d.comp, niveau, note, commentaire, e.ref, quand,
            publiee ? niveau : null, publiee ? note : null, publiee ? commentaire : null, publiee ? quand : null, publiee ? e.ref : null],
        );
      }
    }
    for (const [r, note] of (e.rdv ?? []).entries()) {
      const jours = r === 0 ? 40 + i : 5 + i;
      const commentaire = r === 0 ? "Premier point : objectifs de l'année fixés, traces à compléter." : "Bonne progression depuis le premier rendez-vous.";
      await pool.query(
        `INSERT INTO rendez_vous (etudiant_id, annee, numero, date_rdv, note, commentaire, enseignant_id, maj_le, note_publiee, commentaire_publie, publie_le)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [e.id, e.annee, r + 1, ilYa(jours).slice(0, 10), note, commentaire, e.ref, ilYa(jours), note, commentaire, ilYa(jours)],
      );
    }
  }
}

// Rendez-vous de suivi de démonstration (ajoutés une seule fois, base neuve ou existante).
// Étudiants de test des parcours GPRH et GC2F (ajoutés une seule fois, base neuve ou existante).
async function completerDemoParcours(pool: Pool) {
  const existe = async (sql: string) => {
    const [lignes] = await pool.query(sql);
    return (lignes as unknown[]).length > 0;
  };
  if (!(await existe("SELECT 1 FROM utilisateurs WHERE id = 'ens-bernard'"))) return;
  if (!(await existe("SELECT 1 FROM utilisateurs WHERE id = 'ens-lambert'"))) return;
  if (await existe("SELECT 1 FROM utilisateurs WHERE id = 'etu-benali'")) return;
  const ilYa = (j: number) => new Date(Date.now() - j * 86400000).toISOString();
  const insUtil = (id: string, nom: string, prenom: string, email: string, annee: number, groupe: string, parcours: string, referent: string) =>
    pool.query(
      `INSERT INTO utilisateurs (id, nom, prenom, email, role, annee_but, groupe, parcours, referent_id, pref_courriel)
       VALUES (?, ?, ?, ?, 'etudiant', ?, ?, ?, ?, 'immediat')`,
      [id, nom, prenom, email, annee, groupe, parcours, referent],
    );
  const arg = async (etu: string, annee: number, comp: string, texte: string, j: number) => {
    await pool.query("INSERT INTO argumentaires (etudiant_id, annee, competence, texte, maj_le) VALUES (?, ?, ?, ?, ?)", [
      etu,
      annee,
      comp,
      texte,
      ilYa(j),
    ]);
    await pool.query(
      "INSERT INTO journal (etudiant_id, acteur_id, annee, competence, type, detail, cree_le) VALUES (?, ?, ?, ?, ?, ?, ?)",
      [etu, etu, annee, comp, "argumentaire_cree", `${texte.split(/\s+/).length} mots`, ilYa(j)],
    );
  };
  const trace = async (etu: string, annee: number, comp: string, titre: string, description: string, j: number) => {
    const id = randomUUID();
    const contenu = genererPdfDemo(titre, [`Trace déposée pour la compétence ${comp} (BUT${annee})`, description, "Document de démonstration généré automatiquement."]);
    fs.writeFileSync(cheminFichier(id), contenu);
    const nom = titre.toLowerCase().normalize("NFD").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") + ".pdf";
    await pool.query(
      `INSERT INTO traces (id, etudiant_id, annee, competence, titre, description, fichier_nom, taille, depose_le, maj_le)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [id, etu, annee, comp, titre, description, nom, contenu.length, ilYa(j), ilYa(j)],
    );
    await pool.query(
      "INSERT INTO journal (etudiant_id, acteur_id, annee, competence, type, detail, cree_le) VALUES (?, ?, ?, ?, ?, ?, ?)",
      [etu, etu, annee, comp, "trace_ajoutee", titre, ilYa(j)],
    );
  };
  const insEval = (
    etu: string,
    annee: number,
    comp: string,
    niveau: string,
    note: number,
    commentaire: string,
    enseignant: string,
    maj: string,
    niveauPublie: string | null,
    notePubliee: number | null,
    commentairePublie: string | null,
    publieeLe: string | null,
    publieePar: string | null,
  ) =>
    pool.query(
      `INSERT INTO evaluations (etudiant_id, annee, competence, niveau, note, commentaire, enseignant_id, maj_le, niveau_publie, note_publiee, commentaire_publie, publiee_le, publiee_par)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [etu, annee, comp, niveau, note, commentaire, enseignant, maj, niveauPublie, notePubliee, commentairePublie, publieeLe, publieePar],
    );
  const insRdv = (
    etu: string,
    annee: number,
    numero: number,
    date: string,
    note: number,
    commentaire: string,
    enseignant: string,
    maj: string,
    notePubliee: number,
    commentairePublie: string,
    publieLe: string,
  ) =>
    pool.query(
      `INSERT INTO rendez_vous (etudiant_id, annee, numero, date_rdv, note, commentaire, enseignant_id, maj_le, note_publiee, commentaire_publie, publie_le)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [etu, annee, numero, date, note, commentaire, enseignant, maj, notePubliee, commentairePublie, publieLe],
    );

  // Parcours GPRH
  await insUtil("etu-benali", "Benali", "Sarah", "sarah.benali@etu.exemple.fr", 2, "TD3", "GPRH", "ens-bernard");
  await arg("etu-benali", 2, "C4", "Pendant mon stage au service RH d'une clinique, j'ai préparé les éléments variables de paie (heures supplémentaires, primes de nuit) et vérifié les bulletins avant validation. J'ai compris l'importance du contrôle croisé avec les plannings.", 6);
  await trace("etu-benali", 2, "C4", "Contrôle des éléments variables de paie", "Grille de contrôle et exemple de bulletin anonymisé (stage).", 6);
  await insEval("etu-benali", 2, "C4", "en_cours", 12, "Bonne rigueur ; expliciter davantage le cadre juridique mobilisé.", "ens-bernard", ilYa(3), "en_cours", 12, "Bonne rigueur ; expliciter davantage le cadre juridique mobilisé.", ilYa(3), "ens-bernard");
  await insRdv("etu-benali", 2, 1, ilYa(20).slice(0, 10), 13, "Bon démarrage ; penser à déposer des traces en C5.", "ens-bernard", ilYa(20), 13, "Bon démarrage ; penser à déposer des traces en C5.", ilYa(20));
  await insUtil("etu-laurent", "Laurent", "Maxime", "maxime.laurent@etu.exemple.fr", 3, "TD2", "GPRH", "ens-lambert");
  await arg("etu-laurent", 3, "C5", "En alternance, j'ai refondu le processus d'intégration des nouveaux arrivants : livret d'accueil, parcours de formation et questionnaire de satisfaction à trois mois.", 4);
  await trace("etu-laurent", 3, "C5", "Livret d'accueil des nouveaux arrivants", "Version finale diffusée par l'entreprise d'accueil.", 4);

  // Parcours GC2F
  await insUtil("etu-perrin", "Perrin", "Julie", "julie.perrin@etu.exemple.fr", 2, "TD3", "GC2F", "ens-bernard");
  await arg("etu-perrin", 2, "C4", "Lors de la SAÉ « Révision des comptes », j'ai contrôlé le cycle achats-fournisseurs d'une PME : rapprochement des factures, lettrage et justification des soldes. J'ai identifié deux anomalies de cut-off.", 5);
  await trace("etu-perrin", 2, "C4", "Dossier de révision du cycle fournisseurs", "Feuilles de travail et note de synthèse (SAÉ).", 5);
  await insUtil("etu-masson", "Masson", "Antoine", "antoine.masson@etu.exemple.fr", 3, "TD2", "GC2F", "ens-lambert");
  await arg("etu-masson", 3, "C5", "J'ai construit le budget de trésorerie sur douze mois de mon entreprise d'accueil et proposé un plan de financement pour l'achat d'un nouveau véhicule utilitaire.", 2);
  await trace("etu-masson", 3, "C5", "Budget de trésorerie et plan de financement", "Tableur commenté présenté au gérant.", 2);
  await insEval("etu-masson", 3, "C5", "acquis", 15, "Prévisions cohérentes et bien argumentées.", "ens-lambert", ilYa(1), null, null, null, null, null);
}

async function completerDemoRendezVous(pool: Pool) {
  const [lignesCompte] = await pool.query("SELECT COUNT(*) AS n FROM rendez_vous");
  if ((lignesCompte as { n: number }[])[0].n > 0) return;
  const [lignesFournier] = await pool.query("SELECT 1 FROM utilisateurs WHERE id = 'etu-fournier'");
  if ((lignesFournier as unknown[]).length === 0) return;
  const ilYa = (j: number) => new Date(Date.now() - j * 86400000).toISOString();
  const jour = (j: number) => ilYa(j).slice(0, 10);
  const ins = (etu: string, annee: number, numero: number, date: string, note: number, commentaire: string, enseignant: string, maj: string, notePubliee: number | null, commentairePublie: string | null, publieLe: string | null) =>
    pool.query(
      `INSERT INTO rendez_vous (etudiant_id, annee, numero, date_rdv, note, commentaire, enseignant_id, maj_le, note_publiee, commentaire_publie, publie_le)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [etu, annee, numero, date, note, commentaire, enseignant, maj, notePubliee, commentairePublie, publieLe],
    );
  // Manon (BUT3) : 1er rendez-vous publié, 2e en brouillon.
  await ins("etu-fournier", 3, 1, jour(30), 15, "Projet entrepreneurial bien engagé ; consolider les traces de C2.", "ens-lambert", ilYa(30), 15, "Projet entrepreneurial bien engagé ; consolider les traces de C2.", ilYa(30));
  await ins("etu-fournier", 3, 2, jour(2), 14, "Bonne progression, argumentaire C4 à finaliser.", "ens-lambert", ilYa(2), null, null, null);
  // Nathan (BUT2) : 1er rendez-vous publié.
  await ins("etu-garcia", 2, 1, jour(25), 12, "Démarche réflexive à approfondir dans les argumentaires.", "ens-bernard", ilYa(25), 12, "Démarche réflexive à approfondir dans les argumentaires.", ilYa(25));
}

// Référents, troisième enseignante et évaluations publiées : ajoutés aussi aux bases créées par la première version.
async function completerDemo(pool: Pool) {
  const [lignesBernard] = await pool.query("SELECT 1 FROM utilisateurs WHERE id = 'ens-bernard'");
  if ((lignesBernard as unknown[]).length === 0) return;
  const [lignesLambert] = await pool.query("SELECT 1 FROM utilisateurs WHERE id = 'ens-lambert'");
  if ((lignesLambert as unknown[]).length > 0) return;
  await pool.query("INSERT INTO utilisateurs (id, nom, prenom, email, role, pref_courriel) VALUES (?, ?, ?, ?, 'enseignant', 'aucun')", [
    "ens-lambert",
    "Lambert",
    "Sophie",
    "sophie.lambert@exemple.fr",
  ]);
  const referents: Record<string, string> = {
    "etu-dubois": "ens-bernard",
    "etu-moreau": "ens-bernard",
    "etu-garcia": "ens-bernard",
    "etu-roux": "ens-bernard",
    "etu-petit": "ens-bernard",
    "etu-lefevre": "ens-lambert",
    "etu-fournier": "ens-lambert",
    "etu-girard": "ens-lambert",
  };
  for (const [etu, ref] of Object.entries(referents)) {
    await pool.query("UPDATE utilisateurs SET referent_id = ? WHERE id = ? AND referent_id IS NULL", [ref, etu]);
  }
  // Les évaluations du jeu de démonstration sont déjà publiées.
  await pool.query(`UPDATE evaluations SET niveau_publie = niveau, note_publiee = note, commentaire_publie = commentaire,
             publiee_le = maj_le, publiee_par = enseignant_id
             WHERE publiee_le IS NULL AND (
               (etudiant_id = 'etu-fournier' AND annee = 1 AND competence = 'C1') OR
               (etudiant_id = 'etu-garcia' AND annee = 2 AND competence = 'C2'))`);
}

async function peuplerDemo(pool: Pool) {
  const utilisateurs: Omit<Utilisateur, "referent_id" | "parcours" | "actif" | "pref_courriel" | "referentiel" | "evaluateur" | "evaluateur_id">[] = [
    { id: "ens-martin", prenom: "Claire", nom: "Martin", email: "claire.martin@exemple.fr", role: "admin", annee_but: null, groupe: null },
    { id: "ens-bernard", prenom: "Thomas", nom: "Bernard", email: "thomas.bernard@exemple.fr", role: "enseignant", annee_but: null, groupe: null },
    { id: "etu-dubois", prenom: "Léa", nom: "Dubois", email: "lea.dubois@etu.exemple.fr", role: "etudiant", annee_but: 1, groupe: "TD1" },
    { id: "etu-moreau", prenom: "Hugo", nom: "Moreau", email: "hugo.moreau@etu.exemple.fr", role: "etudiant", annee_but: 1, groupe: "TD1" },
    { id: "etu-lefevre", prenom: "Inès", nom: "Lefèvre", email: "ines.lefevre@etu.exemple.fr", role: "etudiant", annee_but: 1, groupe: "TD2" },
    { id: "etu-garcia", prenom: "Nathan", nom: "Garcia", email: "nathan.garcia@etu.exemple.fr", role: "etudiant", annee_but: 2, groupe: "TD1" },
    { id: "etu-roux", prenom: "Chloé", nom: "Roux", email: "chloe.roux@etu.exemple.fr", role: "etudiant", annee_but: 2, groupe: "TD1" },
    { id: "etu-petit", prenom: "Yanis", nom: "Petit", email: "yanis.petit@etu.exemple.fr", role: "etudiant", annee_but: 2, groupe: "TD2" },
    { id: "etu-fournier", prenom: "Manon", nom: "Fournier", email: "manon.fournier@etu.exemple.fr", role: "etudiant", annee_but: 3, groupe: "TD1" },
    { id: "etu-girard", prenom: "Lucas", nom: "Girard", email: "lucas.girard@etu.exemple.fr", role: "etudiant", annee_but: 3, groupe: "TD1" },
  ];
  for (const u of utilisateurs) {
    await pool.query("INSERT INTO utilisateurs (id, nom, prenom, email, role, annee_but, groupe, pref_courriel) VALUES (?, ?, ?, ?, ?, ?, ?, ?)", [
      u.id,
      u.nom,
      u.prenom,
      u.email,
      u.role,
      u.annee_but,
      u.groupe,
      u.role === "etudiant" ? "immediat" : "aucun",
    ]);
  }

  const ilYa = (jours: number, heures = 0) => new Date(Date.now() - jours * 86400000 - heures * 3600000).toISOString();

  const trace = async (etu: string, annee: number, comp: string, titre: string, description: string, jours: number) => {
    const id = randomUUID();
    const contenu = genererPdfDemo(titre, [
      `Trace déposée pour la compétence ${comp} (BUT${annee})`,
      description,
      "Document de démonstration généré automatiquement.",
    ]);
    fs.writeFileSync(cheminFichier(id), contenu);
    const nomFichier = titre.toLowerCase().normalize("NFD").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") + ".pdf";
    await pool.query(
      `INSERT INTO traces (id, etudiant_id, annee, competence, titre, description, fichier_nom, taille, depose_le, maj_le)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [id, etu, annee, comp, titre, description, nomFichier, contenu.length, ilYa(jours), ilYa(jours)],
    );
    await pool.query(
      "INSERT INTO journal (etudiant_id, acteur_id, annee, competence, type, detail, cree_le) VALUES (?, ?, ?, ?, ?, ?, ?)",
      [etu, etu, annee, comp, "trace_ajoutee", titre, ilYa(jours)],
    );
  };

  const arg = async (etu: string, annee: number, comp: string, texte: string, jours: number) => {
    await pool.query("INSERT INTO argumentaires (etudiant_id, annee, competence, texte, maj_le) VALUES (?, ?, ?, ?, ?)", [
      etu,
      annee,
      comp,
      texte,
      ilYa(jours),
    ]);
    await pool.query(
      "INSERT INTO journal (etudiant_id, acteur_id, annee, competence, type, detail, cree_le) VALUES (?, ?, ?, ?, ?, ?, ?)",
      [etu, etu, annee, comp, "argumentaire_cree", `${texte.split(/\s+/).length} mots`, ilYa(jours)],
    );
  };

  // Manon (BUT3) : a commencé son portfolio en BUT1 et l'a complété chaque année.
  await pool.query("INSERT INTO presentations (etudiant_id, texte, projet_pro, maj_le) VALUES (?, ?, ?, ?)", [
    "etu-fournier",
    "Étudiante en BUT GEA parcours GEMA, j'ai effectué mon alternance dans une PME de distribution de matériel agricole. Je m'intéresse particulièrement à la création d'entreprise et au pilotage de projets.",
    "Reprendre ou créer une entreprise dans le secteur agroalimentaire après une licence professionnelle ou un master entrepreneuriat.",
    ilYa(40),
  ]);
  await arg("etu-fournier", 1, "C1", "Lors de la SAÉ « Diagnostic d'une organisation », j'ai analysé une boulangerie artisanale de mon quartier. J'ai identifié ses enjeux économiques (concurrence des grandes surfaces) et juridiques (statut d'EURL). J'ai d'abord eu du mal à distinguer les parties prenantes internes et externes ; la cartographie réalisée en groupe m'a permis de clarifier les relations entre les acteurs du processus d'approvisionnement.", 400);
  await trace("etu-fournier", 1, "C1", "Diagnostic de la boulangerie Martin", "Rapport de SAÉ : cartographie des parties prenantes et analyse PESTEL.", 400);
  await pool.query(
    `INSERT INTO evaluations (etudiant_id, annee, competence, niveau, note, commentaire, enseignant_id, maj_le)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    ["etu-fournier", 1, "C1", "acquis", 14, "Analyse claire et bien documentée. La cartographie des acteurs est pertinente.", "ens-martin", ilYa(380)],
  );
  await arg("etu-fournier", 3, "C4", "Dans le cadre de mon alternance, j'ai participé à l'étude de faisabilité d'une nouvelle gamme de services de maintenance. J'ai testé la viabilité financière du business model en construisant un plan de trésorerie sur trois ans et en simulant deux scénarios de prix. La présentation au directeur financier m'a obligée à argumenter mes hypothèses.", 3);
  await trace("etu-fournier", 3, "C4", "Business plan – offre de maintenance", "Plan de financement et prévisionnel de trésorerie présentés à la direction.", 3);
  await trace("etu-fournier", 3, "C4", "Support de présentation à la direction", "Diaporama de soutenance du projet (10 diapositives).", 2);
  await arg("etu-fournier", 3, "C1", "J'ai proposé une réorganisation du processus de gestion des commandes après avoir mesuré les délais de traitement sur deux mois.", 1);

  // Lucas (BUT3) : arrive en BUT3, portfolio à compléter.
  await arg("etu-girard", 3, "C2", "J'ai construit un tableau de bord sous Excel pour suivre les stocks de l'entreprise d'accueil.", 6);

  // Nathan (BUT2)
  await pool.query("INSERT INTO presentations (etudiant_id, texte, projet_pro, maj_le) VALUES (?, ?, ?, ?)", [
    "etu-garcia",
    "Étudiant en BUT2 GEA, passionné de sport et trésorier du BDE.",
    "Contrôle de gestion dans le secteur du sport.",
    ilYa(20),
  ]);
  await pool.query("INSERT INTO journal (etudiant_id, acteur_id, annee, competence, type, detail, cree_le) VALUES (?, ?, ?, ?, ?, ?, ?)", [
    "etu-garcia",
    "etu-garcia",
    null,
    null,
    "presentation_maj",
    "",
    ilYa(20),
  ]);
  await arg("etu-garcia", 2, "C2", "Au cours de la SAÉ ERP, j'ai paramétré un cycle achats-ventes sur Odoo. J'ai traité les données de ventes pour identifier les produits les moins rentables et j'ai présenté mes conclusions sous forme de graphiques.", 10);
  await trace("etu-garcia", 2, "C2", "Rapport SAÉ ERP Odoo", "Captures du paramétrage et analyse des ventes.", 10);
  await pool.query(
    `INSERT INTO evaluations (etudiant_id, annee, competence, niveau, note, commentaire, enseignant_id, maj_le)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    ["etu-garcia", 2, "C2", "en_cours", 10.5, "Bonne maîtrise de l'outil. L'argumentaire doit davantage expliciter les risques évalués.", "ens-bernard", ilYa(8)],
  );
  await pool.query("INSERT INTO journal (etudiant_id, acteur_id, annee, competence, type, detail, cree_le) VALUES (?, ?, ?, ?, ?, ?, ?)", [
    "etu-garcia",
    "ens-bernard",
    2,
    "C2",
    "evaluation",
    "En cours d'acquisition",
    ilYa(8),
  ]);
  await arg("etu-garcia", 2, "C3", "En tant que trésorier du BDE, j'ai coordonné l'organisation du gala avec quatre associations.", 1);
  await trace("etu-garcia", 2, "C3", "Rétroplanning du gala", "Diagramme de Gantt partagé avec les associations.", 0.2);

  // Chloé (BUT2) : complète aussi son historique de BUT1.
  await arg("etu-roux", 1, "C3", "En BUT1, j'ai animé l'équipe projet du Projet Personnel et Professionnel : répartition des tâches, comptes rendus de réunion.", 5);
  await trace("etu-roux", 1, "C3", "Comptes rendus de réunion PPP", "Trois comptes rendus rédigés et diffusés à l'équipe.", 5);
  await arg("etu-roux", 2, "C4", "J'ai modélisé le business model d'une start-up locale avec le Business Model Canvas.", 2);

  // Léa (BUT1)
  await arg("etu-dubois", 1, "C1", "J'ai étudié le fonctionnement d'une mairie pour comprendre la différence entre une organisation publique et une entreprise privée.", 4);
  await trace("etu-dubois", 1, "C1", "Fiche d'identité de la mairie", "Organigramme et missions des services.", 4);

  // Le jeu de démonstration considère que Thomas Bernard a consulté Nathan il y a 3 jours.
  await pool.query("INSERT INTO consultations (enseignant_id, etudiant_id, vu_le) VALUES (?, ?, ?)", ["ens-bernard", "etu-garcia", ilYa(3)]);
}

// ---------- Transfert de données entre instances (export/import, administrateur) ----------
// Permet de copier tous les comptes et portfolios d'une instance de Folio GEA vers une autre
// (ex. de la version OVH vers la version DSI une fois déployée, ou inversement). Les comptes
// sont reconnus par email : un compte déjà présent sur l'instance de destination n'est jamais
// recréé ni modifié, seulement réutilisé pour relier les données importées (référent, auteur
// d'une évaluation…). Ne contient jamais de mot de passe ni d'identifiant de connexion : ce
// sont des éléments propres à chaque instance, sans sens une fois transférés.

export type DonneesTransfert = {
  version: 1;
  exporte_le: string;
  utilisateurs: Utilisateur[];
  presentations: { etudiant_id: string; texte: string; projet_pro: string; maj_le: string; publie_le: string | null }[];
  depots: { etudiant_id: string; annee: number; competence: string; publie_le: string }[];
  argumentaires: Argumentaire[];
  traces: Trace[];
  evaluations: Evaluation[];
  rendez_vous: RendezVous[];
  journal: Omit<EntreeJournal, "id">[];
  commentaires?: Omit<Commentaire, "id" | "auteur_nom">[];
  // Ajoutés avec les référentiels par PN (absents des exports plus anciens).
  referentiels?: { code: string; libelle: string; contenu: string; maj_le: string }[];
  evaluations_pairs?: EvaluationPair[];
  // Ajoutés avec la notation paramétrable (absents des exports plus anciens).
  notes_epreuves?: NoteEpreuve[];
  notation?: string | null;
};

export async function exporterToutesLesDonnees(): Promise<DonneesTransfert> {
  const pool = await obtenirPool();
  const requete = async <T>(sql: string) => (await pool.query(sql))[0] as T[];
  return {
    version: 1,
    exporte_le: maintenant(),
    utilisateurs: await requete<Utilisateur>(
      "SELECT id, nom, prenom, email, role, annee_but, groupe, parcours, referent_id, actif, pref_courriel, referentiel, evaluateur, evaluateur_id FROM utilisateurs",
    ),
    presentations: await requete("SELECT etudiant_id, texte, projet_pro, maj_le, publie_le FROM presentations"),
    depots: await requete("SELECT etudiant_id, annee, competence, publie_le FROM depots"),
    argumentaires: await requete<Argumentaire>("SELECT etudiant_id, annee, competence, texte, maj_le FROM argumentaires"),
    traces: await requete<Trace>(
      "SELECT id, etudiant_id, annee, competence, titre, description, fichier_nom, taille, depose_le, maj_le, acs, date_realisation FROM traces",
    ),
    evaluations: await requete<Evaluation>(
      "SELECT etudiant_id, annee, competence, niveau, commentaire, enseignant_id, maj_le, niveau_publie, commentaire_publie, publiee_le, publiee_par, note, note_publiee FROM evaluations",
    ),
    rendez_vous: await requete<RendezVous>(
      "SELECT etudiant_id, annee, numero, date_rdv, note, commentaire, enseignant_id, maj_le, note_publiee, commentaire_publie, publie_le, grille FROM rendez_vous",
    ),
    notes_epreuves: await requete<NoteEpreuve>(
      "SELECT etudiant_id, annee, epreuve, note, commentaire, grille, enseignant_id, maj_le, note_publiee, commentaire_publie, publie_le FROM notes_epreuves",
    ),
    notation: (await requete<{ contenu: string }>("SELECT contenu FROM notation WHERE id = 1"))[0]?.contenu ?? null,
    journal: await requete("SELECT etudiant_id, acteur_id, annee, competence, type, detail, cree_le FROM journal"),
    commentaires: await requete("SELECT etudiant_id, annee, section, auteur_id, texte, cree_le, lu_le FROM commentaires"),
    referentiels: await requete("SELECT code, libelle, contenu, maj_le FROM referentiels"),
    evaluations_pairs: await requete<EvaluationPair>(
      "SELECT etudiant_id, annee, competence, evaluateur_id, niveau, commentaire, grille, maj_le FROM evaluations_pairs",
    ),
  };
}

export type RapportImport = {
  comptesCrees: number;
  comptesReconnus: number;
  tracesCopiees: number;
  tracesManquantes: string[];
};

// Les fichiers des traces (contenu des PDF, par identifiant d'origine) sont fournis à part par
// l'appelant (lus depuis l'archive .zip) : voir src/lib/transfert.ts.
export async function importerToutesLesDonnees(
  donnees: DonneesTransfert,
  fichiersTraces: Map<string, Buffer>,
): Promise<RapportImport> {
  const pool = await obtenirPool();
  const rapport: RapportImport = { comptesCrees: 0, comptesReconnus: 0, tracesCopiees: 0, tracesManquantes: [] };
  const remap = new Map<string, string>();
  const nouvellesTraces: { id: string; contenu: Buffer }[] = [];

  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();

    // 0) Référentiels : une version absente de la destination est ajoutée ; une version déjà
    // présente (même code) n'est jamais écrasée.
    for (const r of donnees.referentiels ?? []) {
      await conn.query("INSERT IGNORE INTO referentiels (code, libelle, contenu, maj_le) VALUES (?, ?, ?, ?)", [r.code, r.libelle, r.contenu, r.maj_le]);
    }
    // Notation : reprise seulement si l'instance de destination n'a pas encore la sienne.
    if (donnees.notation) {
      await conn.query("INSERT IGNORE INTO notation (id, contenu, maj_le, maj_par) VALUES (1, ?, ?, NULL)", [donnees.notation, maintenant()]);
    }

    // 1) Résolution de tous les comptes avant toute écriture, pour que les référents (y compris
    // mutuels, ou cités avant d'apparaître dans la liste) soient toujours déjà connus ensuite.
    for (const u of donnees.utilisateurs) {
      const [lignes] = await conn.query("SELECT id FROM utilisateurs WHERE LOWER(email) = LOWER(?)", [u.email]);
      const existant = (lignes as { id: string }[])[0];
      remap.set(u.id, existant ? existant.id : `${u.role === "etudiant" ? "etu" : "ens"}-${randomUUID().slice(0, 8)}`);
    }

    // 2) Création des comptes non reconnus. Un compte déjà présent n'est jamais modifié.
    for (const u of donnees.utilisateurs) {
      const nouvelId = remap.get(u.id)!;
      const [lignes] = await conn.query("SELECT 1 FROM utilisateurs WHERE id = ?", [nouvelId]);
      if ((lignes as unknown[]).length) {
        rapport.comptesReconnus++;
        continue;
      }
      await conn.query(
        `INSERT INTO utilisateurs (id, nom, prenom, email, role, annee_but, groupe, parcours, referent_id, actif, pref_courriel, referentiel)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          nouvelId,
          u.nom,
          u.prenom,
          u.email,
          u.role,
          u.annee_but,
          u.groupe,
          u.parcours,
          u.referent_id ? (remap.get(u.referent_id) ?? null) : null,
          u.actif,
          u.pref_courriel,
          u.role === "etudiant" && u.referentiel && (referentielExiste(u.referentiel) || (donnees.referentiels ?? []).some((r) => r.code === u.referentiel)) ? u.referentiel : null,
        ],
      );
      rapport.comptesCrees++;
    }

    // 3) Contenu des portfolios, rattaché aux identifiants de destination.
    for (const p of donnees.presentations) {
      const id = remap.get(p.etudiant_id);
      if (!id) continue;
      await conn.query(
        `INSERT INTO presentations (etudiant_id, texte, projet_pro, maj_le, publie_le) VALUES (?, ?, ?, ?, ?)
         ON DUPLICATE KEY UPDATE texte = VALUES(texte), projet_pro = VALUES(projet_pro), maj_le = VALUES(maj_le), publie_le = VALUES(publie_le)`,
        [id, p.texte, p.projet_pro, p.maj_le, p.publie_le],
      );
    }

    for (const d of donnees.depots ?? []) {
      const id = remap.get(d.etudiant_id);
      if (!id) continue;
      await conn.query(
        `INSERT INTO depots (etudiant_id, annee, competence, publie_le) VALUES (?, ?, ?, ?)
         ON DUPLICATE KEY UPDATE publie_le = VALUES(publie_le)`,
        [id, d.annee, d.competence, d.publie_le],
      );
    }

    for (const a of donnees.argumentaires) {
      const id = remap.get(a.etudiant_id);
      if (!id) continue;
      await conn.query(
        `INSERT INTO argumentaires (etudiant_id, annee, competence, texte, maj_le) VALUES (?, ?, ?, ?, ?)
         ON DUPLICATE KEY UPDATE texte = VALUES(texte), maj_le = VALUES(maj_le)`,
        [id, a.annee, a.competence, a.texte, a.maj_le],
      );
    }

    for (const e of donnees.evaluations) {
      const etudiantId = remap.get(e.etudiant_id);
      if (!etudiantId) continue;
      const enseignantId = remap.get(e.enseignant_id) ?? e.enseignant_id;
      const publieePar = e.publiee_par ? (remap.get(e.publiee_par) ?? e.publiee_par) : null;
      await conn.query(
        `INSERT INTO evaluations (etudiant_id, annee, competence, niveau, commentaire, enseignant_id, maj_le, niveau_publie, commentaire_publie, publiee_le, publiee_par, note, note_publiee)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON DUPLICATE KEY UPDATE niveau = VALUES(niveau), commentaire = VALUES(commentaire), enseignant_id = VALUES(enseignant_id),
           maj_le = VALUES(maj_le), niveau_publie = VALUES(niveau_publie), commentaire_publie = VALUES(commentaire_publie),
           publiee_le = VALUES(publiee_le), publiee_par = VALUES(publiee_par), note = VALUES(note), note_publiee = VALUES(note_publiee)`,
        [
          etudiantId,
          e.annee,
          e.competence,
          e.niveau,
          e.commentaire,
          enseignantId,
          e.maj_le,
          e.niveau_publie,
          e.commentaire_publie,
          e.publiee_le,
          publieePar,
          e.note,
          e.note_publiee,
        ],
      );
    }

    for (const r of donnees.rendez_vous) {
      const etudiantId = remap.get(r.etudiant_id);
      if (!etudiantId) continue;
      const enseignantId = remap.get(r.enseignant_id) ?? r.enseignant_id;
      await conn.query(
        `INSERT INTO rendez_vous (etudiant_id, annee, numero, date_rdv, note, commentaire, enseignant_id, maj_le, note_publiee, commentaire_publie, publie_le, grille)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON DUPLICATE KEY UPDATE date_rdv = VALUES(date_rdv), note = VALUES(note), commentaire = VALUES(commentaire),
           enseignant_id = VALUES(enseignant_id), maj_le = VALUES(maj_le), note_publiee = VALUES(note_publiee),
           commentaire_publie = VALUES(commentaire_publie), publie_le = VALUES(publie_le), grille = VALUES(grille)`,
        [etudiantId, r.annee, r.numero, r.date_rdv, r.note, r.commentaire, enseignantId, r.maj_le, r.note_publiee, r.commentaire_publie, r.publie_le, r.grille ?? null],
      );
    }

    for (const n of donnees.notes_epreuves ?? []) {
      const etudiantId = remap.get(n.etudiant_id);
      if (!etudiantId) continue;
      const enseignantId = remap.get(n.enseignant_id) ?? n.enseignant_id;
      await conn.query(
        `INSERT INTO notes_epreuves (etudiant_id, annee, epreuve, note, commentaire, grille, enseignant_id, maj_le, note_publiee, commentaire_publie, publie_le)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON DUPLICATE KEY UPDATE note = VALUES(note), commentaire = VALUES(commentaire), grille = VALUES(grille), enseignant_id = VALUES(enseignant_id),
           maj_le = VALUES(maj_le), note_publiee = VALUES(note_publiee), commentaire_publie = VALUES(commentaire_publie), publie_le = VALUES(publie_le)`,
        [etudiantId, n.annee, n.epreuve, n.note, n.commentaire, n.grille, enseignantId, n.maj_le, n.note_publiee, n.commentaire_publie, n.publie_le],
      );
    }

    // Étudiant·e·s évaluateur·rice·s et portfolios qui leur sont confiés (comptes créés par cet import).
    for (const u of donnees.utilisateurs) {
      if (u.role !== "etudiant" || (!u.evaluateur && !u.evaluateur_id)) continue;
      const evaluateurId = u.evaluateur_id ? (remap.get(u.evaluateur_id) ?? null) : null;
      await conn.query("UPDATE utilisateurs SET evaluateur = GREATEST(evaluateur, ?), evaluateur_id = COALESCE(evaluateur_id, ?) WHERE id = ?", [
        u.evaluateur ? 1 : 0,
        evaluateurId,
        remap.get(u.id),
      ]);
    }

    for (const p of donnees.evaluations_pairs ?? []) {
      const etudiantId = remap.get(p.etudiant_id);
      const evaluateurId = remap.get(p.evaluateur_id);
      if (!etudiantId || !evaluateurId) continue;
      await conn.query(
        `INSERT INTO evaluations_pairs (etudiant_id, annee, competence, evaluateur_id, niveau, commentaire, grille, maj_le)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)
         ON DUPLICATE KEY UPDATE evaluateur_id = VALUES(evaluateur_id), niveau = VALUES(niveau), commentaire = VALUES(commentaire),
           grille = VALUES(grille), maj_le = VALUES(maj_le)`,
        [etudiantId, p.annee, p.competence, evaluateurId, p.niveau, p.commentaire, p.grille, p.maj_le],
      );
    }

    for (const c of donnees.commentaires ?? []) {
      const etudiantId = remap.get(c.etudiant_id);
      if (!etudiantId) continue;
      const auteurId = remap.get(c.auteur_id) ?? c.auteur_id;
      // Un même commentaire importé deux fois n'est pas dupliqué.
      const [deja] = await conn.query(
        "SELECT 1 FROM commentaires WHERE etudiant_id = ? AND annee = ? AND section = ? AND auteur_id = ? AND cree_le = ?",
        [etudiantId, c.annee, c.section, auteurId, c.cree_le],
      );
      if ((deja as unknown[]).length) continue;
      await conn.query(
        "INSERT INTO commentaires (etudiant_id, annee, section, auteur_id, texte, cree_le, lu_le) VALUES (?, ?, ?, ?, ?, ?, ?)",
        [etudiantId, c.annee, c.section, auteurId, c.texte, c.cree_le, c.lu_le],
      );
    }

    for (const t of donnees.traces) {
      const etudiantId = remap.get(t.etudiant_id);
      const contenu = fichiersTraces.get(t.id);
      if (!etudiantId || !contenu) {
        if (etudiantId) rapport.tracesManquantes.push(t.titre);
        continue;
      }
      const nouvelId = randomUUID();
      await conn.query(
        `INSERT INTO traces (id, etudiant_id, annee, competence, titre, description, fichier_nom, taille, depose_le, maj_le, acs, date_realisation)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [nouvelId, etudiantId, t.annee, t.competence, t.titre, t.description, t.fichier_nom, t.taille, t.depose_le, t.maj_le, t.acs ?? null, t.date_realisation ?? null],
      );
      nouvellesTraces.push({ id: nouvelId, contenu });
      rapport.tracesCopiees++;
    }

    for (const j of donnees.journal) {
      const etudiantId = remap.get(j.etudiant_id);
      if (!etudiantId) continue;
      const acteurId = remap.get(j.acteur_id) ?? j.acteur_id;
      await conn.query(
        "INSERT INTO journal (etudiant_id, acteur_id, annee, competence, type, detail, cree_le) VALUES (?, ?, ?, ?, ?, ?, ?)",
        [etudiantId, acteurId, j.annee, j.competence, j.type, j.detail, j.cree_le],
      );
    }

    await conn.commit();
  } catch (e) {
    await conn.rollback();
    throw e;
  } finally {
    conn.release();
  }

  // Fichiers écrits une fois la transaction validée (pas de fichier orphelin si elle échoue).
  for (const t of nouvellesTraces) fs.writeFileSync(cheminFichier(t.id), t.contenu);
  // Référentiels ajoutés : rechargés dans le cache. Comptes importés d'une instance plus ancienne
  // (sans référentiel) : version de leur année.
  await initialiserReferentiels(pool);
  await chargerNotation(pool);

  return rapport;
}

// ---------- Liaison avec l'ERP GEA (src/lib/liaison-erp.ts) ----------

// Annuaire envoyé par l'ERP : crée ou met à jour les comptes (retrouvés par adresse mail), désactive les comptes venus de
// l'ERP qui n'y sont plus (données conservées). Le rôle d'un compte existant n'est jamais changé (un administrateur le
// reste ; une adresse déjà prise par un compte d'un autre rôle est ignorée). Sans référent dans l'ERP, l'étudiant·e garde
// celui de Folio ; sans parcours (BUT1, tronc commun), le sien.
// Démonstration : un·e étudiant·e de l'ERP absent·e de Folio reprend d'abord le compte d'un·e étudiant·e fictif·ve de
// même année (et même parcours après le BUT1) : ses traces, notes et évaluations passent ainsi à un·e étudiant·e de l'ERP.
export async function appliquerAnnuaireErp(a: AnnuaireErp): Promise<{ crees: number; modifies: number; desactives: number; repris: number }> {
  const pool = await obtenirPool();
  const bilan = { crees: 0, modifies: 0, desactives: 0, repris: 0 };
  const [lignes] = await pool.query("SELECT id, LOWER(email) AS email, role, actif, nom, prenom, annee_but, groupe, parcours, referent_id, referentiel, source_erp FROM utilisateurs");
  const comptes = lignes as (Pick<Utilisateur, "id" | "email" | "role" | "actif" | "nom" | "prenom" | "annee_but" | "groupe" | "parcours" | "referent_id" | "referentiel"> & { source_erp: number })[];
  const parEmail = new Map(comptes.map((c) => [c.email, c]));
  const vus = new Set<string>();
  const pn = await pnParAnneeAvec(pool);

  // 1. Enseignants.
  for (const e of a.enseignants) {
    const c = parEmail.get(e.email);
    if (c) {
      if (c.role === "etudiant") continue;
      vus.add(c.id);
      if (c.nom !== e.nom || c.prenom !== e.prenom || !c.actif || !c.source_erp) {
        await pool.query("UPDATE utilisateurs SET nom = ?, prenom = ?, actif = 1, source_erp = 1 WHERE id = ?", [e.nom, e.prenom, c.id]);
        bilan.modifies++;
      }
    } else {
      const id = `ens-${randomUUID().slice(0, 8)}`;
      await pool.query("INSERT INTO utilisateurs (id, nom, prenom, email, role, pref_courriel, source_erp) VALUES (?, ?, ?, ?, 'enseignant', 'aucun', 1)", [id, e.nom, e.prenom, e.email]);
      parEmail.set(e.email, { id, email: e.email, role: "enseignant", actif: 1, nom: e.nom, prenom: e.prenom, annee_but: null, groupe: null, parcours: null, referent_id: null, referentiel: null, source_erp: 1 });
      vus.add(id);
      bilan.crees++;
    }
  }

  // 2. Étudiant·e·s.
  const fictifs = modeDemo() ? comptes.filter((c) => c.role === "etudiant" && !c.source_erp && /exemple\.fr$/.test(c.email)) : [];
  for (const e of a.etudiants) {
    let c = parEmail.get(e.email);
    if (c && c.role !== "etudiant") continue;
    if (!c) {
      const i = fictifs.findIndex((f) => f.annee_but === e.annee && (e.annee === 1 || !e.parcours || f.parcours === e.parcours));
      if (i >= 0) {
        c = fictifs.splice(i, 1)[0];
        parEmail.delete(c.email);
        parEmail.set(e.email, c);
        bilan.repris++;
      }
    }
    const referent = e.referent ? parEmail.get(e.referent) : undefined;
    const referentId = referent && referent.role !== "etudiant" ? referent.id : (c?.referent_id ?? null);
    const parcours = e.parcours || c?.parcours || PARCOURS_PAR_DEFAUT;
    const referentiel = referentielExiste(e.referentiel) ? e.referentiel : (c?.referentiel ?? pn[e.annee as 1 | 2 | 3]);
    if (c) {
      vus.add(c.id);
      const change =
        c.email !== e.email || c.nom !== e.nom || c.prenom !== e.prenom || c.annee_but !== e.annee || c.groupe !== e.groupe || c.parcours !== parcours ||
        c.referent_id !== referentId || c.referentiel !== referentiel || !c.actif || !c.source_erp;
      if (change) {
        await pool.query(
          "UPDATE utilisateurs SET email = ?, nom = ?, prenom = ?, annee_but = ?, groupe = ?, parcours = ?, referent_id = ?, referentiel = ?, actif = 1, source_erp = 1 WHERE id = ?",
          [e.email, e.nom, e.prenom, e.annee, e.groupe, parcours, referentId, referentiel, c.id],
        );
        bilan.modifies++;
      }
    } else {
      const id = `etu-${randomUUID().slice(0, 8)}`;
      await pool.query(
        `INSERT INTO utilisateurs (id, nom, prenom, email, role, annee_but, groupe, parcours, referent_id, pref_courriel, referentiel, source_erp)
         VALUES (?, ?, ?, ?, 'etudiant', ?, ?, ?, ?, 'immediat', ?, 1)`,
        [id, e.nom, e.prenom, e.email, e.annee, e.groupe, parcours, referentId, referentiel],
      );
      vus.add(id);
      bilan.crees++;
    }
  }

  // 3. Comptes venus de l'ERP qui n'y sont plus : désactivés (un enseignant désactivé n'est plus référent).
  for (const c of comptes)
    if (c.source_erp && c.actif && !vus.has(c.id)) {
      await pool.query("UPDATE utilisateurs SET actif = 0 WHERE id = ?", [c.id]);
      if (c.role !== "etudiant") await pool.query("UPDATE utilisateurs SET referent_id = NULL WHERE referent_id = ?", [c.id]);
      bilan.desactives++;
    }
  return bilan;
}

// Notes publiées du portfolio (une par étudiant·e, année et compétence), pour l'ERP.
// Note finale de chaque compétence (moyenne pondérée des épreuves de l'année selon la notation en
// vigueur, sur les notes publiées), seulement quand toutes les épreuves de l'année sont publiées.
export async function notesPortfolioPubliees(): Promise<{ email: string; annee: number; competence: string; note: number }[]> {
  const pool = await obtenirPool();
  const requete = async <T>(sql: string) => (await pool.query(sql))[0] as T[];
  const etudiants = await requete<Utilisateur>("SELECT * FROM utilisateurs WHERE role = 'etudiant' ORDER BY email");
  const parEtudiant = <T extends { etudiant_id: string }>(liste: T[]) => {
    const m = new Map<string, T[]>();
    for (const x of liste) m.set(x.etudiant_id, [...(m.get(x.etudiant_id) ?? []), x]);
    return m;
  };
  const evaluations = parEtudiant(await requete<Evaluation>("SELECT * FROM evaluations WHERE publiee_le IS NOT NULL"));
  const rendezVous = parEtudiant(await requete<RendezVous>("SELECT * FROM rendez_vous WHERE publie_le IS NOT NULL"));
  const notesEpreuves = parEtudiant(await requete<NoteEpreuve>("SELECT * FROM notes_epreuves WHERE publie_le IS NOT NULL"));
  const sortie: { email: string; annee: number; competence: string; note: number }[] = [];
  for (const u of etudiants) {
    const d = { evaluations: evaluations.get(u.id) ?? [], rendezVous: rendezVous.get(u.id) ?? [], notesEpreuves: notesEpreuves.get(u.id) ?? [] };
    const annees = new Set([...d.evaluations, ...d.rendezVous, ...d.notesEpreuves].map((x) => x.annee));
    for (const annee of [...annees].sort()) {
      if (!estAnneeBUT(annee)) continue;
      const { finale } = notesDeLAnnee(d, annee, true);
      for (const c of competencesDeLAnnee(referentielDe(u), annee, u.parcours)) {
        const note = finale(c.code);
        if (note !== null) sortie.push({ email: u.email.toLowerCase(), annee, competence: c.code, note });
      }
    }
  }
  return sortie;
}

// Jeton de passage depuis l'ERP : à usage unique (son numéro est retenu dans jetons_connexion, déjà marqué utilisé).
export async function consommerJetonErp(numero: string): Promise<boolean> {
  const pool = await obtenirPool();
  const hache = createHash("sha256").update(`erp:${numero}`).digest("hex");
  const quand = maintenant();
  const [r] = await pool.query("INSERT IGNORE INTO jetons_connexion (jeton_hache, email, cree_le, expire_le, utilise_le) VALUES (?, '', ?, ?, ?)", [hache, quand, quand, quand]);
  return (r as { affectedRows: number }).affectedRows === 1;
}

// Compte d'arrivée depuis l'ERP : celui de l'adresse (actif), sinon en démonstration le premier administrateur actif.
export async function compteArriveeErp(email: string, admin: boolean): Promise<Utilisateur | undefined> {
  const u = email ? await getUtilisateurParEmail(email) : undefined;
  if (u?.actif) return u;
  if (!admin || !modeDemo()) return undefined;
  const pool = await obtenirPool();
  const [lignes] = await pool.query("SELECT * FROM utilisateurs WHERE role = 'admin' AND actif = 1 ORDER BY id LIMIT 1");
  return (lignes as Utilisateur[])[0];
}
