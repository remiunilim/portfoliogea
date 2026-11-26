"use server";

import { redirect } from "next/navigation";
import { refresh } from "next/cache";
import {
  compterEtudiantsParReferentiel,
  definirPnParAnnee,
  enregistrerReferentiel,
  referentielDe,
  referentielExiste,
  repercuterModifCompetence,
  supprimerReferentiel,
} from "@/lib/db";
import { acDeLAnnee, ANNEES, type Competence, type CritereGrille, type Referentiel } from "@/lib/referentiel";
import { estAdmin, utilisateurCourant } from "@/lib/session";
import type { EtatFormulaire } from "./actions";

// Paramétrage des référentiels par l'administrateur (page /admin/referentiels) : versions de
// programme national, compétences, composantes essentielles, AC par année et grilles d'évaluation.

const texte = (f: FormData, cle: string) => String(f.get(cle) ?? "").trim();
const lignes = (f: FormData, cle: string) =>
  String(f.get(cle) ?? "")
    .split(/\r?\n/)
    .map((l) => l.replace(/^\s*[-•*]\s*/, "").trim())
    .filter(Boolean);
const CODE_VALIDE = /^[A-Za-z0-9_-]{1,20}$/;

// Correspondance des AC entre l'ancienne et la nouvelle version d'une compétence, année par année :
// un AC garde son texte → il suit sa nouvelle place ; un AC reformulé (même nombre d'AC, texte
// introuvable ailleurs) garde sa place ; sinon il est considéré comme retiré.
function correspondanceAc(ancienne: Competence, nouvelle: Competence): Map<string, string | null> {
  const m = new Map<string, string | null>();
  for (const a of ANNEES) {
    const avant = acDeLAnnee(ancienne, a);
    const apres = acDeLAnnee(nouvelle, a);
    avant.forEach((ac, i) => {
      const j = apres.findIndex((x) => x.libelle === ac.libelle);
      if (j >= 0) m.set(ac.code, apres[j].code);
      else if (apres.length === avant.length && apres[i] && !avant.some((x) => x.libelle === apres[i].libelle)) m.set(ac.code, apres[i].code);
      else m.set(ac.code, null);
    });
  }
  return m;
}

async function exigerAdmin() {
  return estAdmin(await utilisateurCourant());
}

function refModifiable(code: string): Referentiel | null {
  return referentielExiste(code) ? structuredClone(referentielDe(code)) : null;
}

// Liste des compétences d'une section : « tronc » (tronc commun) ou le code d'un parcours.
function sectionDe(ref: Referentiel, section: string): Competence[] | null {
  if (section === "tronc") return ref.tronc;
  return ref.parcours.find((p) => p.code === section)?.competences ?? null;
}

// « Critère ; points » par ligne (points entiers ou décimaux, 1 par défaut).
function lireGrille(f: FormData): CritereGrille[] | string {
  const grille: CritereGrille[] = [];
  for (const l of lignes(f, "grille")) {
    const m = l.match(/^(.*?)[;|]\s*([\d.,]+)\s*(pts?|points?)?$/i);
    const libelle = (m ? m[1] : l).trim();
    const points = m ? Number(m[2].replace(",", ".")) : 1;
    if (!libelle) continue;
    if (!Number.isFinite(points) || points <= 0 || points > 100) return `Points invalides pour le critère « ${libelle} ».`;
    grille.push({ libelle, points });
  }
  return grille;
}

export async function enregistrerCompetenceAction(_: EtatFormulaire, f: FormData): Promise<EtatFormulaire> {
  if (!(await exigerAdmin())) return { ok: false, message: "Réservé à l'administrateur." };
  const ref = refModifiable(texte(f, "ref"));
  if (!ref) return { ok: false, message: "Référentiel introuvable." };
  const section = texte(f, "section");
  const liste = sectionDe(ref, section);
  if (!liste) return { ok: false, message: "Section introuvable." };
  const ancienCode = texte(f, "ancien_code");
  const code = texte(f, "code").toUpperCase();
  if (!/^[A-Z0-9]{1,10}$/.test(code)) return { ok: false, message: "Code de compétence invalide (ex. C1, 10 caractères au plus, sans espace)." };
  const nomCourt = texte(f, "nom_court");
  const intitule = texte(f, "intitule");
  if (!nomCourt || !intitule) return { ok: false, message: "Le nom court et l'intitulé sont obligatoires." };

  // Un code doit rester unique pour chaque étudiant·e : pas de doublon entre le tronc commun et un
  // parcours, ni dans une même section.
  const autres =
    section === "tronc"
      ? [...ref.tronc.filter((c) => c.code !== ancienCode), ...ref.parcours.flatMap((p) => p.competences)]
      : [...ref.tronc, ...liste.filter((c) => c.code !== ancienCode)];
  if (autres.some((c) => c.code === code)) return { ok: false, message: `Le code ${code} est déjà utilisé dans ce référentiel pour ces étudiant·e·s.` };

  const niveaux: Competence["niveaux"] = {};
  for (const a of ANNEES) {
    if (f.get(`travaille_${a}`) !== "1") continue;
    const acs = lignes(f, `ac_${a}`);
    const niveau = Number(texte(f, `niveau_${a}`)) || 1;
    niveaux[a] = { niveau, libelle: texte(f, `libelle_${a}`) || `Niveau ${niveau}`, apprentissagesCritiques: acs };
  }
  if (Object.keys(niveaux).length === 0) return { ok: false, message: "Cochez au moins une année où la compétence est travaillée." };
  const grille = lireGrille(f);
  if (typeof grille === "string") return { ok: false, message: grille };

  const competence: Competence = {
    code,
    nomCourt,
    intitule,
    troncCommun: section === "tronc",
    composantes: lignes(f, "composantes"),
    situations: lignes(f, "situations"),
    niveaux,
    ...(grille.length ? { grille } : {}),
  };
  const index = liste.findIndex((c) => c.code === ancienCode);
  const ancienne = ancienCode && index >= 0 ? liste[index] : undefined;
  if (ancienne) liste[index] = competence;
  else liste.push(competence);
  liste.sort((a, b) => a.code.localeCompare(b.code, "fr", { numeric: true }));
  await enregistrerReferentiel(ref);
  // Les dépôts déjà faits suivent la modification (code de la compétence, numéros des AC cochés).
  let tracesMaj = 0;
  if (ancienne) {
    tracesMaj = await repercuterModifCompetence({
      referentiel: ref.code,
      parcours: section === "tronc" ? null : section,
      ancienCode,
      nouveauCode: code,
      acs: correspondanceAc(ancienne, competence),
    });
  }
  refresh();
  const suivi = [
    ancienne && ancienCode !== code ? `dépôts existants renommés en ${code}` : "",
    tracesMaj ? `AC cochés mis à jour sur ${tracesMaj} trace${tracesMaj > 1 ? "s" : ""}` : "",
  ].filter(Boolean);
  return {
    ok: true,
    message: ancienne ? `Compétence enregistrée${suivi.length ? ` (${suivi.join(", ")})` : ""}.` : `Compétence ${code} ajoutée.`,
  };
}

export async function supprimerCompetenceAction(f: FormData) {
  if (!(await exigerAdmin())) return;
  const ref = refModifiable(texte(f, "ref"));
  if (!ref) return;
  const liste = sectionDe(ref, texte(f, "section"));
  if (!liste) return;
  const i = liste.findIndex((c) => c.code === texte(f, "code"));
  if (i < 0) return;
  liste.splice(i, 1);
  await enregistrerReferentiel(ref);
  refresh();
}

export async function ajouterParcoursAction(_: EtatFormulaire, f: FormData): Promise<EtatFormulaire> {
  if (!(await exigerAdmin())) return { ok: false, message: "Réservé à l'administrateur." };
  const ref = refModifiable(texte(f, "ref"));
  if (!ref) return { ok: false, message: "Référentiel introuvable." };
  const code = texte(f, "code").toUpperCase();
  const intitule = texte(f, "intitule");
  if (!/^[A-Z0-9]{2,12}$/.test(code)) return { ok: false, message: "Code de parcours invalide (2 à 12 lettres ou chiffres, ex. GPRH)." };
  if (!intitule) return { ok: false, message: "L'intitulé du parcours est obligatoire." };
  if (ref.parcours.some((p) => p.code === code)) return { ok: false, message: `Le parcours ${code} existe déjà.` };
  ref.parcours.push({ code, intitule, competences: [] });
  await enregistrerReferentiel(ref);
  refresh();
  return { ok: true, message: `Parcours ${code} ajouté : ajoutez-lui ses compétences.` };
}

export async function renommerParcoursAction(_: EtatFormulaire, f: FormData): Promise<EtatFormulaire> {
  if (!(await exigerAdmin())) return { ok: false, message: "Réservé à l'administrateur." };
  const ref = refModifiable(texte(f, "ref"));
  const parcours = ref?.parcours.find((p) => p.code === texte(f, "code"));
  if (!ref || !parcours) return { ok: false, message: "Parcours introuvable." };
  const intitule = texte(f, "intitule");
  if (!intitule) return { ok: false, message: "L'intitulé est obligatoire." };
  parcours.intitule = intitule;
  await enregistrerReferentiel(ref);
  refresh();
  return { ok: true, message: "Intitulé enregistré." };
}

export async function supprimerParcoursAction(f: FormData) {
  if (!(await exigerAdmin())) return;
  const ref = refModifiable(texte(f, "ref"));
  if (!ref) return;
  ref.parcours = ref.parcours.filter((p) => p.code !== texte(f, "code"));
  await enregistrerReferentiel(ref);
  refresh();
}

export async function renommerReferentielAction(_: EtatFormulaire, f: FormData): Promise<EtatFormulaire> {
  if (!(await exigerAdmin())) return { ok: false, message: "Réservé à l'administrateur." };
  const ref = refModifiable(texte(f, "ref"));
  if (!ref) return { ok: false, message: "Référentiel introuvable." };
  const libelle = texte(f, "libelle");
  if (!libelle) return { ok: false, message: "Le nom est obligatoire." };
  ref.libelle = libelle;
  await enregistrerReferentiel(ref);
  refresh();
  return { ok: true, message: "Nom enregistré." };
}

// Nouvelle version : copie d'une version existante, à adapter ensuite (le cas du nouveau PN).
export async function creerReferentielAction(_: EtatFormulaire, f: FormData): Promise<EtatFormulaire> {
  if (!(await exigerAdmin())) return { ok: false, message: "Réservé à l'administrateur." };
  const source = refModifiable(texte(f, "source"));
  if (!source) return { ok: false, message: "Choisissez la version à copier." };
  const code = texte(f, "code").toUpperCase();
  const libelle = texte(f, "libelle");
  if (!CODE_VALIDE.test(code)) return { ok: false, message: "Code invalide (ex. PN2027, sans espace)." };
  if (referentielExiste(code)) return { ok: false, message: `La version ${code} existe déjà.` };
  if (!libelle) return { ok: false, message: "Donnez un nom à la nouvelle version (ex. PN 2027 · BUT GEA)." };
  await enregistrerReferentiel({ ...source, code, libelle });
  redirect(`/admin/referentiels/${encodeURIComponent(code)}`);
}

export async function supprimerReferentielAction(_: EtatFormulaire, f: FormData): Promise<EtatFormulaire> {
  if (!(await exigerAdmin())) return { ok: false, message: "Réservé à l'administrateur." };
  const code = texte(f, "ref");
  const n = (await compterEtudiantsParReferentiel()).get(code) ?? 0;
  if (n > 0) return { ok: false, message: `Suppression impossible : ${n} étudiant·e(s) suivent cette version.` };
  if (!(await supprimerReferentiel(code))) return { ok: false, message: "Suppression impossible (dernière version restante ?)." };
  redirect("/admin/referentiels");
}

export async function definirPnParAnneeAction(_: EtatFormulaire, f: FormData): Promise<EtatFormulaire> {
  if (!(await exigerAdmin())) return { ok: false, message: "Réservé à l'administrateur." };
  const choix = { 1: texte(f, "pn_1"), 2: texte(f, "pn_2"), 3: texte(f, "pn_3") };
  if (![choix[1], choix[2], choix[3]].every(referentielExiste)) return { ok: false, message: "Version inconnue." };
  await definirPnParAnnee(choix);
  refresh();
  return { ok: true, message: "Réglage enregistré : il s'applique aux comptes créés désormais (import, ajout, inscription)." };
}
