#!/usr/bin/env node
// Contrôle, EN LECTURE SEULE, des étudiant·e·s et de leur tuteur·rice : base de l'ERP GEA (SQLite) comparée à la base
// de Folio GEA (MariaDB). Rien n'est modifié, ni dans l'ERP ni dans Folio.
//
// À lancer sur le serveur (les deux sites sont sur le même VPS) :
//   sudo node /srv/folio-gea-test/deploy/comparer-annuaire-erp.cjs
// Par défaut : ERP en ligne (/srv/erp-gea/data/erp-gea.db) et Folio en ligne (/srv/folio-gea/.env.local).
// Autres bases : comparer-annuaire-erp.cjs <base ERP .db> <.env.local de Folio>
//
// Affiche un bilan et les anomalies ; le détail complet (une ligne par étudiant·e) est écrit dans
// /root/comparaison-erp-folio.csv (lisible par root seul).

const fs = require("node:fs");
const path = require("node:path");
const { DatabaseSync } = require("node:sqlite");

const BASE_ERP = process.argv[2] || "/srv/erp-gea/data/erp-gea.db";
const ENV_FOLIO = process.argv[3] || "/srv/folio-gea/.env.local";
const SORTIE = process.env.SORTIE_CSV || "/root/comparaison-erp-folio.csv";
const MAX_LIGNES = 60;

const minuscule = (x) => String(x ?? "").trim().toLowerCase();
const courrielValide = (x) => /^[^\s@]+@[^\s@]+$/.test(minuscule(x));

function lireEnv(fichier) {
  const env = {};
  for (const ligne of fs.readFileSync(fichier, "utf8").split(/\r?\n/)) {
    const m = ligne.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
    if (m) env[m[1]] = m[2].replace(/^["']|["']$/g, "");
  }
  return env;
}

function liste(titre, lignes) {
  console.log(`\n${titre} : ${lignes.length}`);
  for (const l of lignes.slice(0, MAX_LIGNES)) console.log(`  - ${l}`);
  if (lignes.length > MAX_LIGNES) console.log(`  … et ${lignes.length - MAX_LIGNES} autres (voir ${SORTIE})`);
}

async function main() {
  if (!fs.existsSync(BASE_ERP)) throw new Error(`Base de l'ERP introuvable : ${BASE_ERP}`);
  if (!fs.existsSync(ENV_FOLIO)) throw new Error(`Réglages de Folio introuvables : ${ENV_FOLIO}`);

  // ---- ERP (lecture seule) ----
  const erp = new DatabaseSync(BASE_ERP, { readOnly: true });
  // Adresse d'un enseignant : celle de sa fiche, sinon l'identifiant de son compte ERP (même règle que la liaison).
  const enseignantsErp = erp
    .prepare(
      `SELECT t.id, t.nom, t.prenom, t.actif,
              CASE WHEN t.email LIKE '%_@_%' THEN t.email ELSE
                (SELECT c.identifiant FROM comptes c WHERE c.enseignant_id = t.id AND c.actif = 1 AND c.identifiant LIKE '%_@_%' ORDER BY c.id LIMIT 1) END AS email
       FROM enseignants t`,
    )
    .all();
  const ensParId = new Map(enseignantsErp.map((e) => [e.id, e]));
  const etudiantsErp = erp
    .prepare(
      `SELECT e.nom, e.prenom, e.email, e.annee, e.parcours, e.tuteur_id,
              CASE WHEN g.type = 'TP' AND p.id IS NOT NULL THEN p.nom ELSE g.nom END AS groupe
       FROM etudiants e LEFT JOIN groupes g ON g.id = e.groupe_id LEFT JOIN groupes p ON p.id = g.parent_id
       WHERE e.actif = 1 AND e.annee BETWEEN 1 AND 3 ORDER BY e.annee, e.nom, e.prenom`,
    )
    .all();
  erp.close();

  // ---- Folio (lecture seule) ----
  const mysql = require(path.join(__dirname, "..", "node_modules", "mysql2", "promise"));
  const env = lireEnv(ENV_FOLIO);
  const conn = await mysql.createConnection({
    host: env.DB_HOST || "localhost",
    port: Number(env.DB_PORT || 3306),
    user: env.DB_USER || "folio_gea",
    password: env.DB_PASSWORD || "",
    database: env.DB_NAME || "folio_gea",
  });
  const [comptes] = await conn.query("SELECT id, nom, prenom, LOWER(email) AS email, role, actif, annee_but, referent_id FROM utilisateurs");
  await conn.end();
  const folioParEmail = new Map(comptes.map((c) => [c.email, c]));
  const folioParId = new Map(comptes.map((c) => [c.id, c]));

  // ---- Comparaison ----
  const nomEtu = (e) => `BUT${e.annee} ${e.groupe ?? "?"} · ${e.nom} ${e.prenom}`;
  const nomEns = (e) => (e ? `${e.prenom} ${e.nom}` : "—");
  const sansCourriel = [];
  const sansTuteur = [];
  const tuteurSansCourriel = new Map();
  const tuteurInactif = [];
  const sansCompteFolio = [];
  const referentDifferent = [];
  const compteDesactive = [];
  const parTuteur = new Map();
  const csv = [["annee", "groupe", "parcours", "nom", "prenom", "courriel", "tuteur_erp", "courriel_tuteur_erp", "compte_folio", "referent_folio", "statut"]];
  const vusFolio = new Set();

  for (const e of etudiantsErp) {
    const email = minuscule(e.email);
    const tuteur = e.tuteur_id ? ensParId.get(e.tuteur_id) : undefined;
    const emailTuteur = tuteur && courrielValide(tuteur.email) ? minuscule(tuteur.email) : "";
    const cle = tuteur ? nomEns(tuteur) : "(sans tuteur)";
    parTuteur.set(cle, (parTuteur.get(cle) ?? 0) + 1);

    if (!courrielValide(email)) sansCourriel.push(nomEtu(e));
    if (!tuteur) sansTuteur.push(nomEtu(e));
    else if (!emailTuteur) tuteurSansCourriel.set(nomEns(tuteur), (tuteurSansCourriel.get(nomEns(tuteur)) ?? 0) + 1);
    else if (!tuteur.actif) tuteurInactif.push(`${nomEtu(e)} → ${nomEns(tuteur)} (désactivé dans l'ERP)`);

    const compte = email ? folioParEmail.get(email) : undefined;
    if (compte) vusFolio.add(compte.id);
    const referent = compte?.referent_id ? folioParId.get(compte.referent_id) : undefined;
    let statut = "ok";
    if (!compte) {
      statut = "pas de compte Folio";
      if (courrielValide(email)) sansCompteFolio.push(`${nomEtu(e)} <${email}>`);
    } else if (compte.role !== "etudiant") {
      statut = `compte Folio de rôle ${compte.role}`;
    } else {
      if (!compte.actif) {
        statut = "compte Folio désactivé";
        compteDesactive.push(nomEtu(e));
      }
      if (emailTuteur && referent?.email !== emailTuteur) {
        statut = "référent différent";
        referentDifferent.push(`${nomEtu(e)} : ERP ${nomEns(tuteur)} / Folio ${referent ? `${referent.prenom} ${referent.nom}` : "aucun"}`);
      }
    }
    csv.push([e.annee, e.groupe ?? "", e.parcours ?? "", e.nom, e.prenom, email, tuteur ? nomEns(tuteur) : "", emailTuteur, compte ? "oui" : "non", referent ? `${referent.prenom} ${referent.nom}` : "", statut]);
  }

  // Tuteurs de l'ERP sans compte enseignant dans Folio (ils ne pourraient pas se connecter).
  const tuteursErp = [...new Set(etudiantsErp.map((e) => e.tuteur_id).filter(Boolean))].map((id) => ensParId.get(id)).filter(Boolean);
  const tuteursSansCompte = tuteursErp
    .filter((t) => courrielValide(t.email))
    .filter((t) => {
      const c = folioParEmail.get(minuscule(t.email));
      return !c || c.role === "etudiant" || !c.actif;
    })
    .map((t) => `${nomEns(t)} <${minuscule(t.email)}>`);
  // Comptes étudiants actifs de Folio absents de l'ERP.
  const folioHorsErp = comptes
    .filter((c) => c.role === "etudiant" && c.actif && !vusFolio.has(c.id))
    .map((c) => `BUT${c.annee_but ?? "?"} · ${c.nom} ${c.prenom} <${c.email}>`);

  fs.writeFileSync(SORTIE, csv.map((l) => l.map((v) => `"${String(v).replace(/"/g, '""')}"`).join(";")).join("\n") + "\n", { mode: 0o600 });

  // ---- Bilan ----
  const parAnnee = [1, 2, 3].map((a) => `BUT${a} : ${etudiantsErp.filter((e) => e.annee === a).length}`).join(" · ");
  console.log(`ERP (${BASE_ERP}) : ${etudiantsErp.length} étudiant·e·s actif·ve·s (${parAnnee})`);
  console.log(
    `Folio (${env.DB_NAME || "folio_gea"}) : ${comptes.filter((c) => c.role === "etudiant" && c.actif).length} étudiant·e·s actif·ve·s, ` +
      `${comptes.filter((c) => c.role !== "etudiant" && c.actif).length} enseignant·e·s ou administrateur·rice·s actif·ve·s`,
  );
  console.log("\nÉtudiant·e·s par tuteur·rice (ERP) :");
  for (const [t, n] of [...parTuteur].sort((a, b) => b[1] - a[1])) console.log(`  ${String(n).padStart(3)}  ${t}`);

  liste("Étudiant·e·s sans courriel dans l'ERP", sansCourriel);
  liste("Étudiant·e·s sans tuteur·rice dans l'ERP", sansTuteur);
  liste(
    "Tuteur·rice·s sans adresse dans l'ERP (ni sur la fiche enseignant, ni comme identifiant de compte) : leurs étudiant·e·s n'ont pas de référent",
    [...tuteurSansCourriel].map(([t, n]) => `${t} (${n} étudiant·e${n > 1 ? "·s" : ""})`),
  );
  liste("Tuteur·rice désactivé·e dans l'ERP", tuteurInactif);
  liste("Tuteur·rice·s sans compte enseignant actif dans Folio", tuteursSansCompte);
  liste("Étudiant·e·s de l'ERP sans compte Folio", sansCompteFolio);
  liste("Comptes Folio désactivés pour des étudiant·e·s présent·e·s dans l'ERP", compteDesactive);
  liste("Référent·e Folio différent·e du tuteur·rice ERP", referentDifferent);
  liste("Comptes étudiants actifs de Folio absents de l'ERP", folioHorsErp);
  console.log(`\nDétail complet : ${SORTIE}`);
}

main().catch((e) => {
  console.error(`Erreur : ${e.message}`);
  process.exit(1);
});
