"use server";

import { redirect } from "next/navigation";
import { refresh } from "next/cache";
import {
  ajouterTrace,
  appliquerChangementsGroupes,
  changerActivation,
  creerUtilisateur,
  definirParcoursMasque,
  definirEnvoiMailsActif,
  dateLimiteArgumentaires,
  definirDateLimiteArgumentaires,
  definirPreferenceCourriel,
  definirReferent,
  emailExiste,
  evaluationsSansNote,
  enregistrerRendezVous,
  publierRendezVous,
  enregistrerNoteEpreuve,
  enregistrerNotation,
  evaluationParCompetenceNotee,
  notationCourante,
  publierNotesEpreuves,
  historiqueCompte,
  modifierCompte,
  notifierReferent,
  supprimerEnseignant,
  supprimerEtudiant,
  type ChangementsGroupes,
  type PreferenceCourriel,
  type Utilisateur,
  enregistrerArgumentaire,
  enregistrerEvaluation,
  enregistrerPresentation,
  getArgumentaires,
  getDepots,
  getPresentation,
  ajouterCommentaire,
  ANNEE_PRESENTATION,
  getCommentaire,
  marquerCommentairesLus,
  supprimerCommentaire,
  getTrace,
  getTraces,
  getUtilisateur,
  journaliser,
  marquerConsulte,
  marquerNotificationsLues,
  modeDemo,
  modifierTrace,
  notifier,
  publierDepot,
  publierEvaluations,
  publierPresentation,
  supprimerTrace,
  referentielDe,
  referentielExiste,
  tousLesCodesParcours,
  enregistrerEvaluationPair,
} from "@/lib/db";
import {
  ecrireSaisie,
  epreuveCompetence,
  epreuvesDe,
  grilleDeCompetence,
  normaliserNotation,
  numeroRdv,
  verifierNotation,
  type CritereNotation,
  type Malus,
} from "@/lib/notation";
import { argumentairesOuverts, dateJour } from "@/lib/affichage";
import { analyserImport, appliquerImport, lireFichier, type LigneApercu } from "@/lib/import-etudiants";
import { consommerJetonInscription, emailDuJetonInscription, envoyerLienConnexion } from "@/lib/lien-connexion";
import { appliquerImportZip } from "@/lib/transfert";
import { adresseClient, compterTentative, tentativesEpuisees } from "@/lib/limite";
import { estAdmin, estEnseignant, estEvaluateurPair, fermerSession, ouvrirSession, peutModifier, suitEtudiant, utilisateurCourant } from "@/lib/session";
import {
  acDeLAnnee,
  competenceParCode,
  type AnneeBUT,
  type Competence,
  estAnneeBUT,
  formatNote,
  libelleEvaluation,
  lireNote,
  NOTE_MAX,
  MAX_TRACES_PAR_COMPETENCE,
  NIVEAUX_EVALUATION,
  TAILLE_MAX_PDF,
} from "@/lib/referentiel";

export type EtatFormulaire = { ok: boolean; message: string } | null;

const texte = (f: FormData, cle: string) => String(f.get(cle) ?? "").trim();
const nbMots = (t: string) => (t ? t.split(/\s+/).length : 0);

// ---------- Connexion par lien envoyé par mail ----------

export async function seDeconnecter() {
  await fermerSession();
  redirect("/connexion");
}

// ---------- Connexion de démonstration (serveur de démonstration, comptes fictifs) ----------

// Choix d'un compte fictif, sans lien par mail : seulement en mode démonstration (MODE_DEMO=1 sur
// un serveur, jamais en production). La page /connexion ne propose ce choix qu'en mode
// démonstration, mais une Server Action reste appelable directement, d'où ce contrôle côté serveur.
export async function seConnecterDemo(formData: FormData) {
  if (!modeDemo()) return;
  const u = await getUtilisateur(texte(formData, "utilisateur"));
  if (!u || !u.actif) return;
  await ouvrirSession(u.id);
  redirect(u.role === "etudiant" ? `/portfolio/${u.id}` : "/enseignant");
}

// Démarre une connexion : envoie un lien de connexion (compte existant) ou, pour une adresse
// inconnue, un lien de création de profil étudiant (voir creerProfilEtudiantAction). Message de
// confirmation volontairement identique dans tous les cas, pour ne pas révéler quelles adresses
// sont déjà enregistrées (voir src/lib/lien-connexion.ts).
export async function demarrerConnexionEmailAction(_: EtatFormulaire, formData: FormData): Promise<EtatFormulaire> {
  const email = texte(formData, "email");
  if (!email) return { ok: false, message: "Adresse mail obligatoire." };

  // Contre les robots qui feraient envoyer des courriels en masse (spam, quota du service d'envoi
  // épuisé) : 30 demandes par 10 minutes depuis une même adresse IP (une salle de TD entière peut
  // la partager), et 200 par heure pour tout le site. Une même adresse mail reste en plus limitée
  // à un envoi par minute (voir src/lib/lien-connexion.ts).
  const cleIp = `lien-ip:${await adresseClient()}`;
  if (tentativesEpuisees(cleIp, 30) || tentativesEpuisees("lien-global", 200)) {
    return { ok: false, message: "Trop de demandes pour le moment. Réessayez dans quelques minutes." };
  }
  compterTentative(cleIp, 10 * 60 * 1000);
  compterTentative("lien-global", 60 * 60 * 1000);
  await envoyerLienConnexion(email);
  return {
    ok: true,
    message:
      "Un courriel vient de vous être envoyé : un lien de connexion si vous avez déjà un profil, sinon un lien pour en créer un (étudiant·e uniquement). Pensez à vérifier aussi les courriels indésirables. " +
      "Si rien n'arrive d'ici quelques minutes : vérifiez l'adresse saisie, ou contactez votre enseignant·e référent·e ou l'administrateur.",
  };
}

// Crée un profil étudiant après vérification de l'adresse mail (jeton reçu par le lien d'inscription,
// voir src/lib/lien-connexion.ts) : le compte n'existe qu'à partir de cette étape, jamais avant.
export async function creerProfilEtudiantAction(_: EtatFormulaire, formData: FormData): Promise<EtatFormulaire> {
  const jeton = texte(formData, "jeton");
  const email = await emailDuJetonInscription(jeton);
  if (!email) {
    return {
      ok: false,
      message: "Ce lien n'est plus valable (déjà utilisé, ou expiré après 20 minutes). Redemandez un lien depuis la page de connexion.",
    };
  }

  const nom = texte(formData, "nom");
  const prenom = texte(formData, "prenom");
  const annee = Number(texte(formData, "annee"));
  const parcours = texte(formData, "parcours");
  const referentId = texte(formData, "referent");

  if (!nom || !prenom) return { ok: false, message: "Nom et prénom obligatoires." };
  if (!estAnneeBUT(annee)) return { ok: false, message: "Année invalide." };
  if ((annee === 2 || annee === 3) && !parcours) return { ok: false, message: "Choisissez votre parcours." };
  if (!referentId) return { ok: false, message: "Choisissez votre enseignant·e référent·e." };
  const referent = await getUtilisateur(referentId);
  if (!referent || !estEnseignant(referent) || !referent.actif) {
    return { ok: false, message: "Enseignant·e référent·e introuvable." };
  }

  const id = await creerUtilisateur({
    nom,
    prenom,
    email,
    role: "etudiant",
    annee_but: annee,
    parcours: annee === 1 ? undefined : parcours,
    referent_id: referentId,
  });
  await consommerJetonInscription(jeton);
  await notifier({
    destinataire_id: referentId,
    titre: "Nouvel·le étudiant·e",
    detail: `${prenom} ${nom} (BUT${annee}) a créé son profil et vous a choisi·e comme référent·e.`,
    lien: `/portfolio/${id}`,
  });
  await ouvrirSession(id);
  redirect(`/portfolio/${id}`);
}

// ---------- Contrôles communs ----------

async function contexteDepot(formData: FormData) {
  const u = await utilisateurCourant();
  const etudiantId = texte(formData, "etudiant");
  const annee = Number(formData.get("annee"));
  const code = texte(formData, "competence");
  const etudiant = await getUtilisateur(etudiantId);
  const competence = etudiant ? competenceParCode(referentielDe(etudiant), code, etudiant.parcours) : undefined;
  if (!estAnneeBUT(annee) || !competence?.niveaux[annee]) {
    return { erreur: "Compétence ou année inconnue." } as const;
  }
  if (!peutModifier(u, etudiantId, annee)) {
    return { erreur: "Vous ne pouvez pas modifier ce portfolio." } as const;
  }
  return { u: u!, etudiantId, annee, competence: code, comp: competence } as const;
}

// Apprentissages critiques cochés (au moins un, parmi ceux de la compétence pour l'année) et date
// de réalisation (obligatoire, pas dans le futur) : demandés à chaque dépôt de trace.
function lireAcEtDate(formData: FormData, competence: Competence, annee: AnneeBUT): { acs: string; date: string } | string {
  const permis = new Set(acDeLAnnee(competence, annee).map((a) => a.code));
  const acs = [...new Set(formData.getAll("acs").map(String))].filter((c) => permis.has(c));
  if (acs.length === 0) return "Cochez au moins un apprentissage critique couvert par la trace.";
  const date = texte(formData, "date_realisation");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || Number.isNaN(Date.parse(date))) return "Indiquez la date de réalisation de la trace.";
  if (date > new Date().toISOString().slice(0, 10)) return "La date de réalisation ne peut pas être dans le futur.";
  return { acs: JSON.stringify(acs), date };
}

// Les traces ne publient pas elles-mêmes un dépôt (seul l'argumentaire porte le bouton « publier ») :
// tant que la compétence n'a pas été publiée, leur ajout/modification reste un brouillon privé, non
// notifié au référent.
async function depotPublie(etudiantId: string, annee: number, competence: string): Promise<boolean> {
  return (await getDepots(etudiantId)).some((d) => d.annee === annee && d.competence === competence);
}

async function lirePdf(fichier: FormDataEntryValue | null): Promise<{ nom: string; contenu: Buffer } | string> {
  if (!(fichier instanceof File) || fichier.size === 0) return "Choisissez un fichier PDF.";
  if (fichier.size > TAILLE_MAX_PDF) return "Le fichier dépasse 10 Mo.";
  const contenu = Buffer.from(await fichier.arrayBuffer());
  if (contenu.subarray(0, 5).toString("latin1") !== "%PDF-") return "Le fichier doit être un PDF.";
  return { nom: fichier.name, contenu };
}

// Prévient le référent d'un dépôt ou d'une modification (notifications regroupées tant qu'elles ne sont pas lues).
async function prevenirReferent(etudiant: Utilisateur, annee: number | null, competence: string | null, quoi: string) {
  const c = competence ? competenceParCode(referentielDe(etudiant), competence, etudiant.parcours) : undefined;
  const nom = `${etudiant.prenom} ${etudiant.nom}`;
  await notifierReferent(
    etudiant,
    c ? `${nom} · ${c.code} ${c.nomCourt} (BUT${annee}) mis à jour` : `${nom} a mis à jour sa présentation`,
    quoi,
    c ? `/portfolio/${etudiant.id}?annee=${annee}&onglet=${c.code}` : `/portfolio/${etudiant.id}?onglet=presentation`,
  );
}

// ---------- Étudiant ----------

export async function sauverPresentation(_: EtatFormulaire, formData: FormData): Promise<EtatFormulaire> {
  const u = await utilisateurCourant();
  const etudiantId = texte(formData, "etudiant");
  if (!peutModifier(u, etudiantId)) return { ok: false, message: "Vous ne pouvez pas modifier ce portfolio." };
  const presentation = texte(formData, "texte");
  const projetPro = texte(formData, "projet_pro");
  const avant = await getPresentation(etudiantId);
  const dejaPublie = !!avant?.publie_le;
  const modifie = !avant || avant.texte !== presentation || avant.projet_pro !== projetPro;
  const publier = formData.get("publier") === "1" && !dejaPublie;
  if (!modifie && !publier) return { ok: true, message: "Aucune modification." };
  if (modifie) {
    await enregistrerPresentation(etudiantId, presentation, projetPro);
    await journaliser({ etudiant_id: etudiantId, acteur_id: u!.id, annee: null, competence: null, type: "presentation_maj", detail: "" });
  }
  if (publier) {
    await publierPresentation(etudiantId);
    await journaliser({ etudiant_id: etudiantId, acteur_id: u!.id, annee: null, competence: null, type: "presentation_publiee", detail: "" });
  }
  if (publier || (dejaPublie && modifie)) {
    await prevenirReferent(u!, null, null, "présentation et projet professionnel");
  }
  refresh();
  return {
    ok: true,
    message: publier
      ? "Présentation publiée : votre référent peut la consulter."
      : dejaPublie
        ? "Présentation enregistrée."
        : "Brouillon enregistré, non visible par votre référent.",
  };
}

export async function sauverArgumentaire(_: EtatFormulaire, formData: FormData): Promise<EtatFormulaire> {
  const ctx = await contexteDepot(formData);
  if ("erreur" in ctx) return { ok: false, message: ctx.erreur! };
  const limite = await dateLimiteArgumentaires();
  if (!argumentairesOuverts(limite)) {
    return { ok: false, message: `Les argumentaires ne sont plus modifiables : la date limite (${dateJour(limite!)}) est dépassée.` };
  }
  const nouveau = texte(formData, "texte");
  const avant = (await getArgumentaires(ctx.etudiantId)).find(
    (a) => a.annee === ctx.annee && a.competence === ctx.competence,
  );
  const dejaPublie = await depotPublie(ctx.etudiantId, ctx.annee, ctx.competence);
  const modifie = (avant?.texte ?? "") !== nouveau;
  const publier = formData.get("publier") === "1" && !dejaPublie;
  if (!modifie && !publier) return { ok: true, message: "Aucune modification." };
  if (modifie) {
    await enregistrerArgumentaire(ctx.etudiantId, ctx.annee, ctx.competence, nouveau);
    const ecart = nbMots(nouveau) - nbMots(avant?.texte ?? "");
    await journaliser({
      etudiant_id: ctx.etudiantId,
      acteur_id: ctx.u.id,
      annee: ctx.annee,
      competence: ctx.competence,
      type: avant ? "argumentaire_maj" : "argumentaire_cree",
      detail: `${nbMots(nouveau)} mots${avant ? ` (${ecart >= 0 ? "+" : ""}${ecart})` : ""}`,
    });
  }
  if (publier) {
    await publierDepot(ctx.etudiantId, ctx.annee, ctx.competence);
    await journaliser({ etudiant_id: ctx.etudiantId, acteur_id: ctx.u.id, annee: ctx.annee, competence: ctx.competence, type: "depot_publie", detail: "" });
  }
  if (publier || (dejaPublie && modifie)) {
    await prevenirReferent(ctx.u, ctx.annee, ctx.competence, `argumentaire ${avant ? "modifié" : "rédigé"} (${nbMots(nouveau)} mots)`);
  }
  refresh();
  return {
    ok: true,
    message: publier
      ? "Dépôt publié : votre référent peut le consulter."
      : dejaPublie
        ? "Argumentaire enregistré."
        : "Brouillon enregistré, non visible par votre référent.",
  };
}

export async function deposerTrace(_: EtatFormulaire, formData: FormData): Promise<EtatFormulaire> {
  const ctx = await contexteDepot(formData);
  if ("erreur" in ctx) return { ok: false, message: ctx.erreur! };
  const titre = texte(formData, "titre");
  if (!titre) return { ok: false, message: "Donnez un titre à la trace." };
  const existantes = (await getTraces(ctx.etudiantId)).filter(
    (t) => t.annee === ctx.annee && t.competence === ctx.competence,
  );
  if (existantes.length >= MAX_TRACES_PAR_COMPETENCE) {
    return { ok: false, message: `${MAX_TRACES_PAR_COMPETENCE} traces maximum par compétence.` };
  }
  const acDate = lireAcEtDate(formData, ctx.comp, ctx.annee);
  if (typeof acDate === "string") return { ok: false, message: acDate };
  const pdf = await lirePdf(formData.get("fichier"));
  if (typeof pdf === "string") return { ok: false, message: pdf };
  await ajouterTrace(
    {
      etudiant_id: ctx.etudiantId,
      annee: ctx.annee,
      competence: ctx.competence,
      titre,
      description: texte(formData, "description"),
      fichier_nom: pdf.nom,
      taille: pdf.contenu.length,
      acs: acDate.acs,
      date_realisation: acDate.date,
    },
    pdf.contenu,
  );
  await journaliser({ etudiant_id: ctx.etudiantId, acteur_id: ctx.u.id, annee: ctx.annee, competence: ctx.competence, type: "trace_ajoutee", detail: titre });
  if (await depotPublie(ctx.etudiantId, ctx.annee, ctx.competence)) {
    await prevenirReferent(ctx.u, ctx.annee, ctx.competence, `trace déposée : ${titre}`);
  }
  refresh();
  return { ok: true, message: "Trace déposée." };
}

export async function modifierTraceAction(_: EtatFormulaire, formData: FormData): Promise<EtatFormulaire> {
  const trace = await getTrace(texte(formData, "trace"));
  if (!trace) return { ok: false, message: "Trace introuvable." };
  const u = await utilisateurCourant();
  if (!peutModifier(u, trace.etudiant_id, trace.annee)) return { ok: false, message: "Modification non autorisée." };
  const competence = competenceParCode(referentielDe(u), trace.competence, u!.parcours);
  if (!competence || !estAnneeBUT(trace.annee)) return { ok: false, message: "Compétence inconnue." };
  const acDate = lireAcEtDate(formData, competence, trace.annee);
  if (typeof acDate === "string") return { ok: false, message: acDate };
  const titre = texte(formData, "titre") || trace.titre;
  const fichier = formData.get("fichier");
  let pdf: { nom: string; contenu: Buffer } | undefined;
  if (fichier instanceof File && fichier.size > 0) {
    const lu = await lirePdf(fichier);
    if (typeof lu === "string") return { ok: false, message: lu };
    pdf = lu;
  }
  await modifierTrace(trace.id, { titre, description: texte(formData, "description"), acs: acDate.acs, date_realisation: acDate.date }, pdf);
  await journaliser({
    etudiant_id: trace.etudiant_id,
    acteur_id: u!.id,
    annee: trace.annee,
    competence: trace.competence,
    type: pdf ? "trace_remplacee" : "trace_modifiee",
    detail: pdf ? `${titre} — nouveau fichier : ${pdf.nom}` : titre,
  });
  if (await depotPublie(trace.etudiant_id, trace.annee, trace.competence)) {
    await prevenirReferent(u!, trace.annee, trace.competence, pdf ? `fichier de trace remplacé : ${titre}` : `trace modifiée : ${titre}`);
  }
  refresh();
  return { ok: true, message: pdf ? "Fichier remplacé." : "Trace modifiée." };
}

export async function supprimerTraceAction(formData: FormData) {
  const trace = await getTrace(texte(formData, "trace"));
  if (!trace) return;
  const u = await utilisateurCourant();
  if (!peutModifier(u, trace.etudiant_id, trace.annee)) return;
  await supprimerTrace(trace.id);
  await journaliser({ etudiant_id: trace.etudiant_id, acteur_id: u!.id, annee: trace.annee, competence: trace.competence, type: "trace_supprimee", detail: trace.titre });
  if (await depotPublie(trace.etudiant_id, trace.annee, trace.competence)) {
    await prevenirReferent(u!, trace.annee, trace.competence, `trace supprimée : ${trace.titre}`);
  }
  refresh();
}

// ---------- Enseignant ----------

export async function marquerPortfolioConsulte(etudiantId: string) {
  const u = await utilisateurCourant();
  if (!(await suitEtudiant(u, etudiantId))) return;
  await marquerConsulte(u!.id, etudiantId);
}

// Enregistre le brouillon ; avec le bouton « Enregistrer et publier », le rend aussi visible par l'étudiant.
export async function evaluer(_: EtatFormulaire, formData: FormData): Promise<EtatFormulaire> {
  const u = await utilisateurCourant();
  const etudiantId = texte(formData, "etudiant");
  if (!(await suitEtudiant(u, etudiantId))) return { ok: false, message: "Vous n'êtes pas le référent de cet étudiant." };
  const annee = Number(formData.get("annee"));
  const competence = texte(formData, "competence");
  const niveau = texte(formData, "niveau");
  const etudiant = await getUtilisateur(etudiantId);
  const c = etudiant ? competenceParCode(referentielDe(etudiant), competence, etudiant.parcours) : undefined;
  if (!estAnneeBUT(annee) || !c?.niveaux[annee]) {
    return { ok: false, message: "Évaluation invalide." };
  }
  if (!NIVEAUX_EVALUATION.some((n) => n.code === niveau)) return { ok: false, message: "Niveau inconnu." };
  const publier = formData.get("publier") === "1";
  if (publier && niveau === "non_evalue") return { ok: false, message: "Choisissez un niveau avant de publier." };
  // La note sur 20 accompagne obligatoirement le niveau qualitatif, si la notation de l'année
  // comporte une épreuve « par compétence » ; sinon le niveau s'évalue sans note.
  const noteDemandee = evaluationParCompetenceNotee(annee);
  const note = noteDemandee ? lireNote(texte(formData, "note")) : null;
  if (note === undefined) return { ok: false, message: `La note doit être comprise entre 0 et ${NOTE_MAX}.` };
  if (noteDemandee && niveau !== "non_evalue" && note === null) return { ok: false, message: `Saisissez la note sur ${NOTE_MAX} : elle accompagne obligatoirement le niveau.` };
  const noteRetenue = niveau === "non_evalue" ? null : note;
  const grille = grilleDeCompetence(c, epreuveCompetence(epreuvesDe(notationCourante(), annee)));
  const resume = `${libelleEvaluation(niveau)}${noteRetenue !== null ? ` · ${formatNote(noteRetenue)}` : ""}`;
  await enregistrerEvaluation({
    etudiant_id: etudiantId,
    annee,
    competence,
    niveau,
    note: noteRetenue,
    commentaire: texte(formData, "commentaire"),
    enseignant_id: u!.id,
    grille: lirePointsSaisis(formData, grille.criteres, grille.malus),
  });
  await journaliser({ etudiant_id: etudiantId, acteur_id: u!.id, annee, competence, type: "evaluation", detail: `${resume} (brouillon)` });
  if (publier && (await publierEvaluations({ etudiantId, annee, competence }, u!.id)).length) {
    await journaliser({ etudiant_id: etudiantId, acteur_id: u!.id, annee, competence, type: "evaluation_publiee", detail: resume });
    await notifier({
      destinataire_id: etudiantId,
      titre: `Évaluation publiée : ${c.code} ${c.nomCourt} (BUT${annee})`,
      detail: `${resume} · par ${u!.prenom} ${u!.nom}`,
      lien: `/portfolio/${etudiantId}?annee=${annee}&onglet=${competence}`,
    });
  }
  refresh();
  return {
    ok: true,
    message: publier ? "Évaluation publiée : l'étudiant·e peut la consulter." : "Brouillon enregistré, non visible par l'étudiant·e.",
  };
}

// Points de la grille d'évaluation (un champ « grille_i » par critère, borné à ses points) et malus
// cochés (« malus_i »), en JSON.
function lirePointsSaisis(formData: FormData, criteres: CritereNotation[], malus: Malus[] = []): string | null {
  if (!criteres.length && !malus.length) return null;
  const points = criteres.map((critere, i) => {
    const saisie = texte(formData, `grille_${i}`).replace(",", ".");
    const n = Number(saisie);
    return saisie && Number.isFinite(n) ? Math.min(Math.max(n, 0), critere.points) : null;
  });
  return ecrireSaisie({ points, malus: malus.map((_, i) => formData.get(`malus_${i}`) === "1") });
}

// Évaluation par les pairs : l'étudiant·e évaluateur·rice donne un niveau et un commentaire (et
// remplit la grille s'il y en a une) sur une compétence publiée du portfolio qui lui est confié.
export async function evaluerPairAction(_: EtatFormulaire, formData: FormData): Promise<EtatFormulaire> {
  const u = await utilisateurCourant();
  const etudiantId = texte(formData, "etudiant");
  if (!(await estEvaluateurPair(u, etudiantId))) return { ok: false, message: "Ce portfolio ne vous est pas confié." };
  const etudiant = (await getUtilisateur(etudiantId))!;
  const annee = Number(formData.get("annee"));
  const code = texte(formData, "competence");
  const c = competenceParCode(referentielDe(etudiant), code, etudiant.parcours);
  if (!estAnneeBUT(annee) || !c?.niveaux[annee]) return { ok: false, message: "Compétence ou année inconnue." };
  if (!(await depotPublie(etudiantId, annee, code))) return { ok: false, message: "Ce dépôt n'est pas encore publié." };
  const niveau = texte(formData, "niveau");
  if (!NIVEAUX_EVALUATION.some((n) => n.code === niveau) || niveau === "non_evalue") return { ok: false, message: "Choisissez un niveau." };
  const commentaire = texte(formData, "commentaire");
  if (!commentaire) return { ok: false, message: "Ajoutez un commentaire pour expliquer votre évaluation." };
  // Les pairs remplissent la grille sans malus (le malus de présence ne les concerne pas).
  const grillePair = grilleDeCompetence(c, epreuveCompetence(epreuvesDe(notationCourante(), annee)));
  await enregistrerEvaluationPair({ etudiant_id: etudiantId, annee, competence: code, evaluateur_id: u!.id, niveau, commentaire, grille: lirePointsSaisis(formData, grillePair.criteres) });
  await notifier({
    destinataire_id: etudiantId,
    titre: `Évaluation par un pair : ${c.code} ${c.nomCourt} (BUT${annee})`,
    detail: `${u!.prenom} ${u!.nom} a évalué votre dépôt : ${libelleEvaluation(niveau)}.`,
    lien: `/portfolio/${etudiantId}?annee=${annee}&onglet=${c.code}`,
  });
  refresh();
  return { ok: true, message: "Évaluation enregistrée : l'étudiant·e et son référent peuvent la lire." };
}

// Épreuve notée une fois dans l'année (rendez-vous de suivi ou évaluation unique comme le classeur
// écrit) : note sur 20 obligatoire, grille éventuelle, commentaire (et date pour un rendez-vous) ;
// brouillon ou publication.
export async function enregistrerEpreuveAction(_: EtatFormulaire, formData: FormData): Promise<EtatFormulaire> {
  const u = await utilisateurCourant();
  const etudiantId = texte(formData, "etudiant");
  if (!(await suitEtudiant(u, etudiantId))) return { ok: false, message: "Vous n'êtes pas le référent de cet étudiant." };
  const annee = Number(formData.get("annee"));
  const epreuves = estAnneeBUT(annee) ? epreuvesDe(notationCourante(), annee) : [];
  const epreuve = epreuves.find((e) => e.id === texte(formData, "epreuve") && e.type !== "competence");
  if (!epreuve) return { ok: false, message: "Épreuve inconnue : la notation a peut-être changé, rechargez la page." };
  const note = lireNote(texte(formData, "note"));
  if (note === undefined) return { ok: false, message: `La note doit être comprise entre 0 et ${NOTE_MAX}.` };
  if (note === null) return { ok: false, message: `Saisissez la note sur ${NOTE_MAX}.` };
  const grille = lirePointsSaisis(formData, epreuve.criteres, epreuve.malus);
  const commentaire = texte(formData, "commentaire");
  const publier = formData.get("publier") === "1";
  let publiee = false;
  if (epreuve.type === "rdv") {
    const numero = numeroRdv(epreuves, epreuve);
    const date = texte(formData, "date");
    if (date && !/^\d{4}-\d{2}-\d{2}$/.test(date)) return { ok: false, message: "Date invalide." };
    await enregistrerRendezVous({ etudiant_id: etudiantId, annee, numero: numero as 1 | 2, date_rdv: date || null, note, commentaire, enseignant_id: u!.id, grille });
    publiee = publier && (await publierRendezVous({ etudiantId, annee, numero })).length > 0;
  } else {
    await enregistrerNoteEpreuve({ etudiant_id: etudiantId, annee, epreuve: epreuve.id, note, commentaire, grille, enseignant_id: u!.id });
    publiee = publier && (await publierNotesEpreuves({ etudiantId, annee, epreuve: epreuve.id })).length > 0;
  }
  const type = epreuve.type === "rdv" ? "rendez_vous" : "epreuve";
  await journaliser({ etudiant_id: etudiantId, acteur_id: u!.id, annee, competence: null, type, detail: `${epreuve.libelle} · ${formatNote(note)} (brouillon)` });
  if (publiee) {
    await journaliser({ etudiant_id: etudiantId, acteur_id: u!.id, annee, competence: null, type: `${type}_publie`, detail: `${epreuve.libelle} · ${formatNote(note)}` });
    await notifier({
      destinataire_id: etudiantId,
      titre: `${epreuve.libelle} : note publiée (BUT${annee})`,
      detail: `${formatNote(note)} · par ${u!.prenom} ${u!.nom}`,
      lien: `/portfolio/${etudiantId}?annee=${annee}&onglet=suivi`,
    });
  }
  refresh();
  return { ok: true, message: publier ? "Note publiée : l'étudiant·e peut la consulter." : "Brouillon enregistré, non visible par l'étudiant·e." };
}

// Publie d'un coup tous les brouillons d'une année pour un étudiant.
export async function publierAnnee(_: EtatFormulaire, formData: FormData): Promise<EtatFormulaire> {
  const u = await utilisateurCourant();
  const etudiantId = texte(formData, "etudiant");
  const annee = Number(formData.get("annee"));
  if (!(await suitEtudiant(u, etudiantId)) || !estAnneeBUT(annee)) return { ok: false, message: "Publication non autorisée." };
  const sansNote = await evaluationsSansNote(etudiantId, annee);
  const publiees = await publierEvaluations({ etudiantId, annee }, u!.id);
  const rdvPublies = await publierRendezVous({ etudiantId, annee });
  const epreuvesPubliees = await publierNotesEpreuves({ etudiantId, annee });
  const n = publiees.length + rdvPublies.length + epreuvesPubliees.length;
  const epreuves = epreuvesDe(notationCourante(), annee);
  const libelleRdv = (numero: number) => epreuves.filter((e) => e.type === "rdv")[numero - 1]?.libelle ?? `Rendez-vous ${numero}`;
  const alerte = sansNote.length ? ` Non publiée(s) faute de note : ${sansNote.join(", ")}.` : "";
  if (n === 0) return { ok: !sansNote.length, message: `Aucun brouillon publié.${alerte}` };
  const elements = [
    ...publiees.map((p) => `${p.competence} : ${libelleEvaluation(p.niveau)}${p.note !== null ? ` (${formatNote(p.note)})` : ""}`),
    ...rdvPublies.map((r) => `${libelleRdv(r.numero)} : ${formatNote(r.note)}`),
    ...epreuvesPubliees.map((x) => `${epreuves.find((e) => e.id === x.epreuve)?.libelle ?? x.epreuve} : ${formatNote(x.note)}`),
  ];
  await journaliser({ etudiant_id: etudiantId, acteur_id: u!.id, annee, competence: null, type: "evaluation_publiee", detail: `${elements.join(" · ")} (BUT${annee})` });
  const etudiantPublie = publiees.length ? await getUtilisateur(etudiantId) : undefined;
  await notifier({
    destinataire_id: etudiantId,
    titre:
      n > 1
        ? `${n} notes publiées (BUT${annee})`
        : publiees.length
          ? `Évaluation publiée : ${publiees[0].competence} ${etudiantPublie ? (competenceParCode(referentielDe(etudiantPublie), publiees[0].competence, etudiantPublie.parcours)?.nomCourt ?? "") : ""} (BUT${annee})`
          : `${rdvPublies.length ? libelleRdv(rdvPublies[0].numero) : (epreuves.find((e) => e.id === epreuvesPubliees[0].epreuve)?.libelle ?? "Épreuve")} : note publiée (BUT${annee})`,
    detail: `${elements.join(" · ")} · par ${u!.prenom} ${u!.nom}`,
    lien: n > 1 || !publiees.length ? `/portfolio/${etudiantId}?annee=${annee}&onglet=suivi` : `/portfolio/${etudiantId}?annee=${annee}&onglet=${publiees[0].competence}`,
  });
  refresh();
  return { ok: true, message: `${n} note${n > 1 ? "s publiées" : " publiée"}.${alerte}` };
}

// ---------- Notifications ----------

// ---------- Commentaires de l'enseignant ----------
// Facultatifs : le référent (ou l'administrateur) commente une section que l'étudiant·e a publiée
// — sa présentation, ou une compétence d'une année. L'étudiant·e est prévenu·e (cloche, et
// courriel selon sa préférence) et voit une bulle rouge tant qu'il ne les a pas lus.

const LONGUEUR_MAX_COMMENTAIRE = 2000;

export async function commenterAction(_: EtatFormulaire, formData: FormData): Promise<EtatFormulaire> {
  const u = await utilisateurCourant();
  const etudiantId = texte(formData, "etudiant");
  if (!(await suitEtudiant(u, etudiantId))) return { ok: false, message: "Vous n'êtes pas le référent de cet étudiant." };
  const etudiant = (await getUtilisateur(etudiantId))!;
  const section = texte(formData, "section");
  const contenu = texte(formData, "texte");
  if (!contenu) return { ok: false, message: "Le commentaire est vide." };
  if (contenu.length > LONGUEUR_MAX_COMMENTAIRE) {
    return { ok: false, message: `Le commentaire dépasse ${LONGUEUR_MAX_COMMENTAIRE} caractères.` };
  }

  let annee: number;
  let libelle: string;
  let lien: string;
  if (section === "presentation") {
    if (!(await getPresentation(etudiantId))?.publie_le) return { ok: false, message: "La présentation n'est pas encore publiée." };
    annee = ANNEE_PRESENTATION;
    libelle = "votre présentation";
    lien = `/portfolio/${etudiantId}?onglet=presentation`;
  } else {
    annee = Number(formData.get("annee"));
    const c = competenceParCode(referentielDe(etudiant), section, etudiant.parcours);
    if (!estAnneeBUT(annee) || !c?.niveaux[annee]) return { ok: false, message: "Compétence ou année inconnue." };
    if (!(await depotPublie(etudiantId, annee, section))) return { ok: false, message: "Ce dépôt n'est pas encore publié." };
    libelle = `${c.code} ${c.nomCourt} (BUT${annee})`;
    lien = `/portfolio/${etudiantId}?annee=${annee}&onglet=${c.code}`;
  }

  await ajouterCommentaire({ etudiant_id: etudiantId, annee, section, auteur_id: u!.id, texte: contenu });
  await journaliser({
    etudiant_id: etudiantId,
    acteur_id: u!.id,
    annee: section === "presentation" ? null : annee,
    competence: section === "presentation" ? null : section,
    type: "commentaire",
    detail: contenu.length > 120 ? contenu.slice(0, 117) + "…" : contenu,
  });
  await notifier({
    destinataire_id: etudiantId,
    titre: `Nouveau commentaire sur ${libelle}`,
    detail: `${u!.prenom} ${u!.nom} a commenté ${libelle}.`,
    lien,
  });
  refresh();
  return { ok: true, message: "Commentaire envoyé : l'étudiant·e est prévenu·e." };
}

// Seul l'auteur (ou l'administrateur) retire un commentaire.
export async function supprimerCommentaireAction(formData: FormData) {
  const u = await utilisateurCourant();
  const commentaire = await getCommentaire(Number(formData.get("id")));
  if (!u || !commentaire) return;
  if (commentaire.auteur_id !== u.id && !estAdmin(u)) return;
  await supprimerCommentaire(commentaire.id);
  refresh();
}

// Appelée par la page de l'étudiant·e après affichage : la bulle reste rouge pendant cette
// visite, puis redevient neutre. Pas de refresh() ici, justement pour ne pas l'effacer aussitôt.
export async function lireCommentaires(etudiantId: string, annee: number, section: string) {
  const u = await utilisateurCourant();
  if (!u || u.id !== etudiantId) return;
  await marquerCommentairesLus(etudiantId, annee, section);
}

export async function lireNotifications() {
  const u = await utilisateurCourant();
  if (u) await marquerNotificationsLues(u.id);
}

// ---------- Administrateur ----------

export async function affecterReferent(formData: FormData) {
  const u = await utilisateurCourant();
  if (!estAdmin(u)) return;
  const etudiant = await getUtilisateur(texte(formData, "etudiant"));
  const referentId = texte(formData, "referent");
  if (!etudiant || etudiant.role !== "etudiant") return;
  if (referentId && !estEnseignant((await getUtilisateur(referentId)) ?? null)) return;
  await definirReferent(etudiant.id, referentId || null);
  refresh();
}

export async function definirParcoursActifAction(formData: FormData) {
  const u = await utilisateurCourant();
  if (!estAdmin(u)) return;
  const code = String(formData.get("parcours") ?? "");
  if (!tousLesCodesParcours().includes(code)) return;
  await definirParcoursMasque(code, formData.get("actif") !== "1");
  refresh();
}

export async function definirEnvoiMailsActifAction(formData: FormData) {
  const u = await utilisateurCourant();
  if (!estAdmin(u)) return;
  await definirEnvoiMailsActif(formData.get("actif") === "1");
  refresh();
}

export async function definirDateLimiteArgumentairesAction(formData: FormData) {
  const u = await utilisateurCourant();
  if (!estAdmin(u)) return;
  const jour = String(formData.get("date") ?? "");
  const valide = /^\d{4}-\d{2}-\d{2}$/.test(jour) && !Number.isNaN(Date.parse(jour));
  await definirDateLimiteArgumentaires(formData.get("retirer") === "1" || !valide ? null : jour);
  refresh();
}

// ---------- Transfert de données vers/depuis une autre instance (voir /admin/transfert) ----------

export async function importerDonneesAction(_: EtatFormulaire, formData: FormData): Promise<EtatFormulaire> {
  if (!estAdmin(await utilisateurCourant())) return { ok: false, message: "Réservé à l'administrateur." };
  if (texte(formData, "confirmation").toUpperCase() !== "IMPORTER") {
    return { ok: false, message: "Pour confirmer, saisissez IMPORTER." };
  }
  const fichier = formData.get("fichier");
  if (!(fichier instanceof File) || fichier.size === 0) {
    return { ok: false, message: "Choisissez un fichier .zip exporté depuis une autre instance de Folio GEA." };
  }
  try {
    const rapport = await appliquerImportZip(Buffer.from(await fichier.arrayBuffer()));
    refresh();
    const avertissement = rapport.tracesManquantes.length
      ? ` ${rapport.tracesManquantes.length} trace(s) sans fichier PDF retrouvé dans l'archive.`
      : "";
    return {
      ok: true,
      message: `Import terminé : ${rapport.comptesCrees} compte(s) créé(s), ${rapport.comptesReconnus} déjà présent(s) (reconnu par email, non modifié), ${rapport.tracesCopiees} trace(s) copiée(s).${avertissement}`,
    };
  } catch (e) {
    return { ok: false, message: `Échec de l'import : ${e instanceof Error ? e.message : "erreur inconnue"}.` };
  }
}

export async function ajouterEtudiant(_: EtatFormulaire, formData: FormData): Promise<EtatFormulaire> {
  if (!estAdmin(await utilisateurCourant())) return { ok: false, message: "Réservé à l'administrateur." };
  const nom = texte(formData, "nom");
  const prenom = texte(formData, "prenom");
  const email = texte(formData, "email");
  const annee = Number(formData.get("annee"));
  const parcours = texte(formData, "parcours") || "GEMA";
  const referentId = texte(formData, "referent");
  if (!nom || !prenom) return { ok: false, message: "Le nom et le prénom sont obligatoires." };
  if (!estAnneeBUT(annee)) return { ok: false, message: "Choisissez l'année de BUT." };
  if (!tousLesCodesParcours().includes(parcours)) return { ok: false, message: "Parcours inconnu." };
  if (email && (await emailExiste(email))) return { ok: false, message: `L'adresse ${email} est déjà utilisée.` };
  if (referentId && !estEnseignant((await getUtilisateur(referentId)) ?? null)) return { ok: false, message: "Référent inconnu." };
  await creerUtilisateur({ nom, prenom, email, role: "etudiant", annee_but: annee, groupe: texte(formData, "groupe"), parcours, referent_id: referentId || null });
  refresh();
  return { ok: true, message: `${prenom} ${nom} ajouté·e en BUT${annee}.` };
}

export async function ajouterEnseignant(_: EtatFormulaire, formData: FormData): Promise<EtatFormulaire> {
  if (!estAdmin(await utilisateurCourant())) return { ok: false, message: "Réservé à l'administrateur." };
  const nom = texte(formData, "nom");
  const prenom = texte(formData, "prenom");
  const email = texte(formData, "email");
  const role = formData.get("admin") === "1" ? "admin" : "enseignant";
  if (!nom || !prenom) return { ok: false, message: "Le nom et le prénom sont obligatoires." };
  if (email && (await emailExiste(email))) return { ok: false, message: `L'adresse ${email} est déjà utilisée.` };
  await creerUtilisateur({ nom, prenom, email, role });
  refresh();
  return { ok: true, message: `${prenom} ${nom} ajouté·e${role === "admin" ? " comme administrateur" : ""}.` };
}

export type EtatImport = {
  ok: boolean;
  message: string;
  apercu?: LigneApercu[];
  bilan?: Awaited<ReturnType<typeof appliquerImport>>;
} | null;

// Premier envoi : aperçu sans rien modifier. Second envoi (« importer ») : application des lignes valides.
export async function importerEtudiants(_: EtatImport, formData: FormData): Promise<EtatImport> {
  if (!estAdmin(await utilisateurCourant())) return { ok: false, message: "Réservé à l'administrateur." };
  const fichier = formData.get("fichier");
  if (!(fichier instanceof File) || fichier.size === 0) return { ok: false, message: "Choisissez un fichier Excel (.xlsx) ou CSV." };
  if (fichier.size > 5 * 1024 * 1024) return { ok: false, message: "Le fichier dépasse 5 Mo." };
  const lu = await lireFichier(fichier.name, Buffer.from(await fichier.arrayBuffer()));
  if ("erreur" in lu) return { ok: false, message: lu.erreur };
  const apercu = await analyserImport(lu.lignes, formData.get("creer_enseignants") === "1");
  if (formData.get("etape") !== "importer") {
    return { ok: true, message: "Vérifiez l'aperçu, puis confirmez l'import.", apercu };
  }
  const bilan = await appliquerImport(apercu);
  refresh();
  return { ok: true, message: "Import terminé.", bilan };
}

// ---------- Préférences de l'utilisateur ----------

export async function enregistrerPreferences(_: EtatFormulaire, formData: FormData): Promise<EtatFormulaire> {
  const u = await utilisateurCourant();
  if (!u) return { ok: false, message: "Session expirée." };
  const pref = texte(formData, "pref_courriel") as PreferenceCourriel;
  // Le récapitulatif quotidien n'a de sens que pour les enseignants (activité de plusieurs étudiants).
  const permises: PreferenceCourriel[] = estEnseignant(u) ? ["immediat", "quotidien", "aucun"] : ["immediat", "aucun"];
  if (!permises.includes(pref)) return { ok: false, message: "Choix invalide." };
  await definirPreferenceCourriel(u.id, pref);
  refresh();
  return {
    ok: true,
    message: pref === "aucun" ? "Vous ne recevrez plus de courriel (les notifications restent visibles dans l'outil)." : "Préférence enregistrée.",
  };
}

// ---------- Administration des comptes ----------

async function exigerAdmin() {
  const u = await utilisateurCourant();
  return estAdmin(u) ? u! : null;
}

export async function modifierCompteAction(_: EtatFormulaire, formData: FormData): Promise<EtatFormulaire> {
  const admin = await exigerAdmin();
  if (!admin) return { ok: false, message: "Réservé à l'administrateur." };
  const compte = await getUtilisateur(texte(formData, "id"));
  if (!compte) return { ok: false, message: "Compte introuvable." };
  const nom = texte(formData, "nom");
  const prenom = texte(formData, "prenom");
  const email = texte(formData, "email").toLowerCase();
  if (!nom || !prenom) return { ok: false, message: "Le nom et le prénom sont obligatoires." };
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return { ok: false, message: "Adresse mail invalide." };
  if (email !== compte.email && (await emailExiste(email))) return { ok: false, message: `L'adresse ${email} est déjà utilisée.` };

  if (compte.role === "etudiant") {
    const annee = Number(formData.get("annee"));
    const parcours = texte(formData, "parcours");
    const referentId = texte(formData, "referent") || null;
    const referentiel = texte(formData, "referentiel");
    const estEvaluateur = formData.get("evaluateur") === "1";
    const evaluateurId = texte(formData, "evaluateur_id") || null;
    if (!estAnneeBUT(annee)) return { ok: false, message: "Année invalide." };
    if (!tousLesCodesParcours().includes(parcours)) return { ok: false, message: "Parcours inconnu." };
    if (referentiel && !referentielExiste(referentiel)) return { ok: false, message: "Référentiel inconnu." };
    const referent = referentId ? await getUtilisateur(referentId) : null;
    if (referentId && !estEnseignant(referent ?? null)) return { ok: false, message: "Référent inconnu." };
    const evaluateur = evaluateurId ? await getUtilisateur(evaluateurId) : null;
    if (evaluateurId && (!evaluateur?.evaluateur || evaluateur.id === compte.id)) return { ok: false, message: "Étudiant·e évaluateur·rice inconnu·e." };
    await modifierCompte(compte.id, {
      nom,
      prenom,
      email,
      role: "etudiant",
      annee_but: annee,
      groupe: texte(formData, "groupe") || null,
      parcours,
      referent_id: referentId,
      referentiel: referentiel || null,
      evaluateur: estEvaluateur,
      evaluateur_id: evaluateurId,
    });
    const changements = [
      compte.annee_but !== annee && `BUT${compte.annee_but} → BUT${annee}`,
      compte.parcours !== parcours && `parcours → ${parcours}`,
      referentiel && compte.referentiel !== referentiel && `référentiel → ${referentielDe(referentiel).libelle}`,
      !!compte.evaluateur !== estEvaluateur && (estEvaluateur ? "devient étudiant·e évaluateur·rice" : "n'est plus évaluateur·rice"),
      compte.evaluateur_id !== evaluateurId && `évaluateur·rice pair → ${evaluateur ? `${evaluateur.prenom} ${evaluateur.nom}` : "aucun"}`,
      compte.referent_id !== referentId && `référent → ${referentId ? `${referent!.prenom} ${referent!.nom}` : "aucun"}`,
    ].filter(Boolean);
    if (changements.length) {
      await journaliser({ etudiant_id: compte.id, acteur_id: admin.id, annee: null, competence: null, type: "compte_modifie", detail: changements.join(" · ") });
    }
  } else {
    const role = formData.get("admin") === "1" ? "admin" : "enseignant";
    // Garde-fou : on ne se retire pas soi-même les droits d'administrateur.
    if (compte.id === admin.id && role !== "admin") return { ok: false, message: "Vous ne pouvez pas retirer vos propres droits d'administrateur." };
    await modifierCompte(compte.id, { nom, prenom, email, role, annee_but: null, groupe: null, parcours: null, referent_id: null });
  }
  refresh();
  return { ok: true, message: "Compte enregistré." };
}

export async function changerActivationAction(_: EtatFormulaire, formData: FormData): Promise<EtatFormulaire> {
  const admin = await exigerAdmin();
  if (!admin) return { ok: false, message: "Réservé à l'administrateur." };
  const compte = await getUtilisateur(texte(formData, "id"));
  if (!compte) return { ok: false, message: "Compte introuvable." };
  const activer = formData.get("activer") === "1";
  if (!activer && compte.id === admin.id) return { ok: false, message: "Vous ne pouvez pas désactiver votre propre compte." };
  const liberes = await changerActivation(compte.id, activer);
  if (compte.role === "etudiant") {
    await journaliser({ etudiant_id: compte.id, acteur_id: admin.id, annee: null, competence: null, type: "compte_modifie", detail: activer ? "compte réactivé" : "compte désactivé" });
  }
  refresh();
  return {
    ok: true,
    message: activer
      ? "Compte réactivé."
      : `Compte désactivé : il n'a plus accès à l'outil, ses données sont conservées.${liberes ? ` ${liberes} étudiant(s) se retrouvent sans référent.` : ""}`,
  };
}

export async function supprimerCompteAction(_: EtatFormulaire, formData: FormData): Promise<EtatFormulaire> {
  const admin = await exigerAdmin();
  if (!admin) return { ok: false, message: "Réservé à l'administrateur." };
  const compte = await getUtilisateur(texte(formData, "id"));
  if (!compte) return { ok: false, message: "Compte introuvable." };
  if (compte.id === admin.id) return { ok: false, message: "Vous ne pouvez pas supprimer votre propre compte." };
  // Confirmation explicite : la suppression d'un étudiant efface tout son portfolio.
  if (texte(formData, "confirmation").toLowerCase() !== compte.nom.toLowerCase()) {
    return { ok: false, message: `Pour confirmer, saisissez le nom « ${compte.nom} ».` };
  }
  if (compte.role === "etudiant") {
    await supprimerEtudiant(compte.id);
  } else if (!(await supprimerEnseignant(compte.id))) {
    const h = await historiqueCompte(compte.id);
    return {
      ok: false,
      message: `Suppression impossible : ce compte a ${h.evaluationsDonnees} évaluation(s) et ${h.actionsJournal} action(s) dans l'historique. Désactivez-le plutôt pour conserver la traçabilité.`,
    };
  }
  redirect("/admin/affectations");
}

// Passage d'année et réaffectations groupés, sur une sélection d'étudiants.
export type EtatPassage = { ok: boolean; message: string; ignores?: string[] } | null;

export async function passageGroupe(_: EtatPassage, formData: FormData): Promise<EtatPassage> {
  const admin = await exigerAdmin();
  if (!admin) return { ok: false, message: "Réservé à l'administrateur." };
  const ids = formData.getAll("etudiants").map(String);
  if (ids.length === 0) return { ok: false, message: "Sélectionnez au moins un étudiant." };

  if (formData.get("operation") === "desactiver") {
    for (const id of ids) {
      await changerActivation(id, false);
      await journaliser({ etudiant_id: id, acteur_id: admin.id, annee: null, competence: null, type: "compte_modifie", detail: "sortie de formation : compte désactivé" });
    }
    refresh();
    return { ok: true, message: `${ids.length} compte(s) désactivé(s) : données conservées, accès fermé.` };
  }

  const c: ChangementsGroupes = {};
  const annee = texte(formData, "annee");
  if (annee === "suivante") c.annee = "suivante";
  else if (["1", "2", "3"].includes(annee)) c.annee = Number(annee) as 1 | 2 | 3;
  const parcours = texte(formData, "parcours");
  if (parcours) {
    if (!tousLesCodesParcours().includes(parcours)) return { ok: false, message: "Parcours inconnu." };
    c.parcours = parcours;
  }
  const evaluateur = texte(formData, "evaluateur");
  if (evaluateur === "__aucun") c.evaluateur = null;
  else if (evaluateur) {
    if (!(await getUtilisateur(evaluateur))?.evaluateur) return { ok: false, message: "Étudiant·e évaluateur·rice inconnu·e." };
    c.evaluateur = evaluateur;
  }
  const referent = texte(formData, "referent");
  if (referent === "__aucun") c.referent = null;
  else if (referent) {
    if (!estEnseignant((await getUtilisateur(referent)) ?? null)) return { ok: false, message: "Référent inconnu." };
    c.referent = referent;
  }
  if (formData.get("changer_groupe") === "1") c.groupe = texte(formData, "groupe") || null;
  if (Object.keys(c).length === 0) return { ok: false, message: "Choisissez au moins une modification à appliquer." };

  const r = await appliquerChangementsGroupes(ids, c);
  const nomReferentChoisi = c.referent ? await getUtilisateur(c.referent) : null;
  const evaluateurChoisi = c.evaluateur ? await getUtilisateur(c.evaluateur) : null;
  for (const d of r.details) {
    const morceaux = [
      d.avant !== d.apres && `BUT${d.avant} → BUT${d.apres}`,
      c.parcours && `parcours ${c.parcours}`,
      c.referent !== undefined && `référent ${c.referent ? `${nomReferentChoisi!.prenom} ${nomReferentChoisi!.nom}` : "retiré"}`,
      c.groupe !== undefined && `groupe ${c.groupe ?? "retiré"}`,
      c.evaluateur !== undefined && `évaluateur·rice pair ${evaluateurChoisi ? `${evaluateurChoisi.prenom} ${evaluateurChoisi.nom}` : "retiré"}`,
    ].filter(Boolean);
    if (morceaux.length) {
      await journaliser({ etudiant_id: d.id, acteur_id: admin.id, annee: null, competence: null, type: d.avant !== d.apres ? "passage_annee" : "compte_modifie", detail: morceaux.join(" · ") });
    }
  }
  refresh();
  return {
    ok: true,
    message: `${r.modifies} étudiant(s) mis à jour.${r.ignores.length ? ` ${r.ignores.length} ignoré(s).` : ""}`,
    ignores: r.ignores,
  };
}

// ---------- Archivage et suppression groupés ----------

export type EtatArchivage = { ok: boolean; message: string } | null;

const PHRASE_CONFIRMATION_SUPPRESSION = "SUPPRIMER";

export async function archivageGroupe(_: EtatArchivage, formData: FormData): Promise<EtatArchivage> {
  const admin = await exigerAdmin();
  if (!admin) return { ok: false, message: "Réservé à l'administrateur." };
  const ids = formData.getAll("etudiants").map(String);
  if (ids.length === 0) return { ok: false, message: "Sélectionnez au moins un·e étudiant·e." };
  const operation = formData.get("operation");

  if (operation === "archiver") {
    for (const id of ids) {
      await changerActivation(id, false);
      await journaliser({ etudiant_id: id, acteur_id: admin.id, annee: null, competence: null, type: "compte_modifie", detail: "archivé (sortie de formation ou de cohorte)" });
    }
    refresh();
    return { ok: true, message: `${ids.length} étudiant(s) archivé(s) : accès fermé, portfolios conservés.` };
  }

  if (operation === "supprimer") {
    if (texte(formData, "confirmation").toUpperCase() !== PHRASE_CONFIRMATION_SUPPRESSION) {
      return { ok: false, message: `Pour confirmer, tapez « ${PHRASE_CONFIRMATION_SUPPRESSION} » exactement.` };
    }
    let supprimes = 0;
    for (const id of ids) {
      const e = await getUtilisateur(id);
      if (!e || e.role !== "etudiant" || e.id === admin.id) continue;
      await supprimerEtudiant(id);
      supprimes++;
    }
    refresh();
    return { ok: true, message: `${supprimes} étudiant(s) supprimé(s) définitivement, portfolios compris.` };
  }

  return { ok: false, message: "Opération inconnue." };
}


// ---------- Notation (administrateur) ----------

// Enregistre la notation (épreuves, poids, grilles par année de BUT) envoyée en JSON par la page
// /admin/notation, ou rétablit le barème par défaut. Les notes déjà saisies sont conservées : la
// note finale est recalculée avec les nouveaux poids.
export async function enregistrerNotationAction(_: EtatFormulaire, formData: FormData): Promise<EtatFormulaire> {
  const u = await utilisateurCourant();
  if (!estAdmin(u)) return { ok: false, message: "Réservé à l'administrateur." };
  if (formData.get("reinitialiser") === "1") {
    await enregistrerNotation(null, u!.id);
    refresh();
    return { ok: true, message: "Barème par défaut rétabli." };
  }
  let brut: unknown;
  try {
    brut = JSON.parse(String(formData.get("notation") ?? ""));
  } catch {
    return { ok: false, message: "Réglages illisibles : rechargez la page et recommencez." };
  }
  const notation = normaliserNotation(brut);
  const erreur = verifierNotation(notation);
  if (erreur) return { ok: false, message: erreur };
  await enregistrerNotation(notation, u!.id);
  refresh();
  return { ok: true, message: "Notation enregistrée : les notes finales sont recalculées avec ces réglages." };
}
