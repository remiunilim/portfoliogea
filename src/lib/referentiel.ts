// Référentiel de compétences : types et fonctions de lecture. Les référentiels eux-mêmes (un par
// programme national : PN 2022, PN 2027…) sont stockés en base et modifiables par l'administrateur
// (page Référentiels) ; la première version est créée à partir de pn-2022.ts. Chaque étudiant·e est
// rattaché·e à une version (colonne utilisateurs.referentiel) qu'il ou elle garde toute sa formation :
// à l'arrivée d'un nouveau PN, les BUT2 et BUT3 conservent le leur, les nouveaux BUT1 prennent le nouveau.
//
// Ce fichier ne dépend d'aucun module serveur : il est aussi chargé par les composants du navigateur.

export type AnneeBUT = 1 | 2 | 3;
export const ANNEES: AnneeBUT[] = [1, 2, 3];

export type NiveauCompetence = {
  niveau: number;
  libelle: string;
  apprentissagesCritiques: string[];
};

// Critère d'une grille d'évaluation : l'enseignant·e attribue de 0 à `points` points.
export type CritereGrille = { libelle: string; points: number };

export type Competence = {
  code: string;
  nomCourt: string;
  intitule: string;
  troncCommun: boolean;
  composantes: string[];
  situations: string[];
  // Niveau de développement attendu pour chaque année de BUT (absent = non travaillée).
  niveaux: Partial<Record<AnneeBUT, NiveauCompetence>>;
  // Grille d'évaluation facultative, définie par l'administrateur, qui aide à fixer la note.
  grille?: CritereGrille[];
};

export type ParcoursReferentiel = { code: string; intitule: string; competences: Competence[] };

export type Referentiel = {
  code: string; // ex. « PN2022 »
  libelle: string; // ex. « PN 2022 · BUT GEA »
  tronc: Competence[];
  parcours: ParcoursReferentiel[];
};

export const PARCOURS_PAR_DEFAUT = "GEMA";

const PARCOURS_VIDE: ParcoursReferentiel = { code: "—", intitule: "Aucun parcours configuré", competences: [] };

// Un parcours inconnu de ce référentiel retombe sur GEMA (ou sur le premier parcours configuré).
export function infosParcours(ref: Referentiel, parcours: string | null | undefined): ParcoursReferentiel {
  return (
    ref.parcours.find((p) => p.code === parcours) ??
    ref.parcours.find((p) => p.code === PARCOURS_PAR_DEFAUT) ??
    ref.parcours[0] ??
    PARCOURS_VIDE
  );
}

export function parcoursEstConfigure(ref: Referentiel, parcours: string | null | undefined): boolean {
  return ref.parcours.some((p) => p.code === parcours);
}

export function competencesDuParcours(ref: Referentiel, parcours: string | null | undefined): Competence[] {
  return [...ref.tronc, ...infosParcours(ref, parcours).competences];
}

// Compétences travaillées une année donnée (en GEA : 3 en BUT1, 5 en BUT2 et BUT3).
export function competencesDeLAnnee(ref: Referentiel, annee: AnneeBUT, parcours: string | null | undefined): Competence[] {
  return competencesDuParcours(ref, parcours).filter((c) => c.niveaux[annee]);
}

export function competenceParCode(ref: Referentiel, code: string, parcours: string | null | undefined): Competence | undefined {
  return competencesDuParcours(ref, parcours).find((c) => c.code === code);
}

// Noms courts d'un code de compétence, tous parcours confondus (en-têtes du tableau de suivi).
export function nomsCourtsParCode(ref: Referentiel, code: string): string[] {
  const noms = [...ref.tronc, ...ref.parcours.flatMap((p) => p.competences)].filter((c) => c.code === code).map((c) => c.nomCourt);
  return [...new Set(noms)];
}

export function estAnneeBUT(n: number): n is AnneeBUT {
  return n === 1 || n === 2 || n === 3;
}

// Numéro d'un apprentissage critique, selon la convention nationale des BUT :
// AC + n° d'année de BUT + n° de compétence + « . » + rang sur deux chiffres (ex. AC11.01, AC24.03).
// Le premier chiffre est bien l'année de BUT (1, 2 ou 3), pas le niveau propre à la compétence :
// pour une compétence de parcours (C4, C5, absente en BUT1), le niveau 1 se situe en BUT2 (→ AC24.xx)
// et le niveau 2 en BUT3 (→ AC34.xx), vérifié sur le référentiel national (PPN BUT GEA 2022).
export function codeAC(competence: Competence, annee: AnneeBUT, rang: number): string {
  return `AC${annee}${competence.code.replace(/\D/g, "")}.${String(rang + 1).padStart(2, "0")}`;
}

// Apprentissages critiques d'une compétence pour une année, avec leur code (cases à cocher des traces).
export function acDeLAnnee(competence: Competence, annee: AnneeBUT): { code: string; libelle: string }[] {
  return (competence.niveaux[annee]?.apprentissagesCritiques ?? []).map((libelle, i) => ({ code: codeAC(competence, annee, i), libelle }));
}

// ---------- Grilles d'évaluation ----------

export function totalPointsGrille(grille: CritereGrille[] | undefined): number {
  return (grille ?? []).reduce((s, c) => s + c.points, 0);
}

// Échelle d'évaluation du PAÉ (niveau + note facultative + commentaire, par compétence et par année).
export const NIVEAUX_EVALUATION = [
  { code: "non_evalue", libelle: "Non évalué" },
  { code: "insuffisant", libelle: "Non acquis" },
  { code: "en_cours", libelle: "En cours d'acquisition" },
  { code: "acquis", libelle: "Acquis" },
  { code: "depasse", libelle: "Dépassé" },
] as const;

export type CodeEvaluation = (typeof NIVEAUX_EVALUATION)[number]["code"];

export function libelleEvaluation(code: string): string {
  return NIVEAUX_EVALUATION.find((n) => n.code === code)?.libelle ?? "Non évalué";
}

// Note sur 20, facultative (décimales acceptées, enregistrée au centième).
export const NOTE_MAX = 20;

export function formatNote(note: number | null | undefined): string {
  if (note === null || note === undefined) return "";
  return `${String(note).replace(".", ",")}/${NOTE_MAX}`;
}

// Épreuves, poids et note finale : voir notation.ts (paramétrables par l'administrateur).

// « 12,5 », « 12.5 », « 12,5/20 » → 12.5 ; vide → null ; hors bornes → undefined (erreur).
export function lireNote(saisie: string): number | null | undefined {
  const t = saisie.trim().replace(/\/\s*20$/, "").replace(",", ".");
  if (!t) return null;
  const n = Number(t);
  if (!Number.isFinite(n) || n < 0 || n > NOTE_MAX) return undefined;
  return Math.round(n * 100) / 100;
}

// Repères pour structurer l'argumentaire réflexif (cycle de Kolb, cf. cafés pédagogiques).
export const GUIDE_ARGUMENTAIRE = [
  { etape: "Expérience", question: "Qu'ai-je fait ? Dans quelle situation, avec quels enjeux ?" },
  { etape: "Observation réflexive", question: "Qu'ai-je observé ? Qu'est-ce qui m'a surpris, questionné ou posé difficulté ?" },
  { etape: "Conceptualisation", question: "Qu'ai-je appris ? Quels liens avec les apprentissages critiques visés ?" },
  { etape: "Transfert", question: "Comment réutiliser cet apprentissage ailleurs ? Que devrais-je adapter ?" },
];

export const MAX_TRACES_PAR_COMPETENCE = 3;
export const TAILLE_MAX_PDF = 10 * 1024 * 1024;
