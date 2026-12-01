// Système de notation du portfolio, paramétrable par l'administrateur (page /admin/notation).
//
// Pour chaque année de BUT, une liste d'« épreuves », chacune notée sur 20 avec un poids (en %) :
//   - « rdv »        : rendez-vous de suivi (date, compte rendu), une note par étudiant·e et par année ;
//   - « globale »    : évaluation unique de l'année (ex. classeur écrit), une note par étudiant·e ;
//   - « competence » : évaluation compétence par compétence (ex. oral final, rapport de validation),
//                      une note par compétence — au plus une épreuve de ce type par année.
// Note finale de chaque compétence = somme des (poids × note) ; une épreuve « rdv » ou « globale »
// compte avec la même note pour toutes les compétences de l'année.
//
// Chaque épreuve peut avoir une grille : des critères notés (points max), décrits par niveaux
// (ex. « La normalité : 5 à 9 »), et des malus (ex. −2 s'il a fallu fixer un autre rendez-vous).
// La grille propose une note sur 20 (total des critères ramené sur 20, moins les malus cochés) que
// l'enseignant·e reporte ou ajuste. Le barème par défaut reprend le guide enseignants (annexes A à E).
//
// Ce fichier ne dépend d'aucun module serveur : il est aussi chargé par les composants du navigateur.

import { ANNEES, NOTE_MAX, type AnneeBUT, type Competence } from "./referentiel";

export type NiveauCritere = { libelle: string; min: number; max: number; descriptif: string };
export type CritereNotation = { libelle: string; points: number; niveaux?: NiveauCritere[] };
export type Malus = { libelle: string; points: number };
export type TypeEpreuve = "rdv" | "globale" | "competence";

export type Epreuve = {
  // Identifiant stable (sert de clé aux notes des épreuves « globale »).
  id: string;
  type: TypeEpreuve;
  libelle: string;
  poids: number; // en %, entier ou décimal
  periode: string; // ex. « Entre le 10/11 et le 15/01 » (indicatif)
  consignes: string;
  criteres: CritereNotation[];
  malus: Malus[];
};

export type Notation = Record<AnneeBUT, Epreuve[]>;

export const TYPES_EPREUVE: { code: TypeEpreuve; libelle: string; aide: string }[] = [
  { code: "rdv", libelle: "Rendez-vous de suivi", aide: "une note par année, avec date et compte rendu" },
  { code: "globale", libelle: "Évaluation unique", aide: "une note par année (ex. classeur écrit)" },
  { code: "competence", libelle: "Évaluation par compétence", aide: "une note par compétence (ex. oral, rapport)" },
];

export const MAX_EPREUVES = 8;
// La table rendez_vous n'accepte que les numéros 1 et 2.
export const MAX_RDV = 2;

// ---------- Lecture ----------

export function epreuvesDe(notation: Notation, annee: number): Epreuve[] {
  return notation[annee as AnneeBUT] ?? [];
}

export function epreuvesRdv(epreuves: Epreuve[]): Epreuve[] {
  return epreuves.filter((e) => e.type === "rdv");
}

// Numéro du rendez-vous (1, 2…) dans la table rendez_vous : son rang parmi les rendez-vous de l'année.
export function numeroRdv(epreuves: Epreuve[], epreuve: Epreuve): number {
  return epreuvesRdv(epreuves).findIndex((e) => e.id === epreuve.id) + 1;
}

export function epreuveCompetence(epreuves: Epreuve[]): Epreuve | undefined {
  return epreuves.find((e) => e.type === "competence");
}

// Épreuves notées une fois pour l'année (rendez-vous et évaluations uniques), dans l'ordre.
export function epreuvesAnnuelles(epreuves: Epreuve[]): Epreuve[] {
  return epreuves.filter((e) => e.type !== "competence");
}

export function libelleCourt(epreuves: Epreuve[], e: Epreuve): string {
  if (e.type === "rdv") return `RDV ${numeroRdv(epreuves, e)}`;
  return e.libelle.length > 18 ? `${e.libelle.slice(0, 16)}…` : e.libelle;
}

export function formatPoids(poids: number): string {
  return `${String(Math.round(poids * 100) / 100).replace(".", ",")} %`;
}

// Grille utilisée pour évaluer une compétence : celle définie sur la compétence dans le référentiel
// (page Référentiels et grilles) si elle existe, sinon celle de l'épreuve « par compétence ».
export function grilleDeCompetence(competence: Competence, epreuve: Epreuve | undefined): { criteres: CritereNotation[]; malus: Malus[] } {
  if (competence.grille?.length) return { criteres: competence.grille, malus: [] };
  return { criteres: epreuve?.criteres ?? [], malus: epreuve?.malus ?? [] };
}

// ---------- Grille : saisie et note proposée ----------

export type SaisieGrille = { points: (number | null)[]; malus: boolean[] };

export function totalCriteres(criteres: CritereNotation[] | undefined): number {
  return (criteres ?? []).reduce((s, c) => s + c.points, 0);
}

// Points saisis par critère et malus cochés, stockés en JSON : un tableau de points (format
// historique, sans malus) ou { p: [...], m: [...] }.
export function lireSaisie(json: string | null | undefined, criteres: CritereNotation[] | undefined, malus: Malus[] | undefined): SaisieGrille {
  let v: unknown = null;
  try {
    v = json ? JSON.parse(json) : null;
  } catch {
    v = null;
  }
  const p: unknown[] = Array.isArray(v) ? v : v && typeof v === "object" && Array.isArray((v as { p?: unknown }).p) ? (v as { p: unknown[] }).p : [];
  const m: unknown[] = v && typeof v === "object" && !Array.isArray(v) && Array.isArray((v as { m?: unknown }).m) ? (v as { m: unknown[] }).m : [];
  return {
    points: (criteres ?? []).map((_, i) => (typeof p[i] === "number" && Number.isFinite(p[i]) ? (p[i] as number) : null)),
    malus: (malus ?? []).map((_, i) => m[i] === 1 || m[i] === true),
  };
}

export function ecrireSaisie(saisie: SaisieGrille): string | null {
  const vide = saisie.points.every((p) => p === null) && !saisie.malus.some(Boolean);
  if (vide) return null;
  if (!saisie.malus.length) return JSON.stringify(saisie.points);
  return JSON.stringify({ p: saisie.points, m: saisie.malus.map((x) => (x ? 1 : 0)) });
}

// Note sur 20 proposée par la grille : total des critères ramené sur 20, moins les malus cochés
// (bornée entre 0 et 20). Null tant qu'un critère n'est pas renseigné.
export function noteProposee(saisie: SaisieGrille, criteres: CritereNotation[], malus: Malus[]): number | null {
  const total = totalCriteres(criteres);
  if (!criteres.length || total <= 0 || saisie.points.some((p) => p === null)) return null;
  const somme = saisie.points.reduce<number>((s, p) => s + (p ?? 0), 0);
  const retrait = malus.reduce((s, m, i) => s + (saisie.malus[i] ? m.points : 0), 0);
  const note = (somme / total) * NOTE_MAX - retrait;
  return Math.round(Math.min(Math.max(note, 0), NOTE_MAX) * 100) / 100;
}

// ---------- Note finale ----------

// Note finale d'une compétence : moyenne des épreuves de l'année pondérée par leurs poids.
// « noteDe » donne la note de chaque épreuve pour cette compétence. Null tant qu'une note manque
// (ou si l'année n'a aucune épreuve).
export function noteFinale(epreuves: Epreuve[], noteDe: (e: Epreuve) => number | null | undefined): number | null {
  const comptees = epreuves.filter((e) => e.poids > 0);
  if (!comptees.length) return null;
  let total = 0;
  let poids = 0;
  for (const e of comptees) {
    const n = noteDe(e);
    if (n === null || n === undefined) return null;
    total += e.poids * n;
    poids += e.poids;
  }
  return Math.round((total / poids) * 100) / 100;
}

export function formuleNoteFinale(epreuves: Epreuve[]): string {
  return epreuves
    .filter((e) => e.poids > 0)
    .map((e) => `${formatPoids(e.poids)} × ${e.type === "rdv" ? libelleCourt(epreuves, e) : e.libelle.toLowerCase()}`)
    .join(" + ");
}

// ---------- Contrôle et normalisation ----------

const nombre = (v: unknown, defaut = 0) => (typeof v === "number" && Number.isFinite(v) ? v : typeof v === "string" && v.trim() && Number.isFinite(Number(v.replace(",", "."))) ? Number(v.replace(",", ".")) : defaut);
const chaine = (v: unknown) => (typeof v === "string" ? v.trim() : "");
const arrondi = (n: number) => Math.round(n * 100) / 100;

// Remet en forme une notation lue en base ou envoyée par le formulaire (champs manquants, types).
export function normaliserNotation(brut: unknown): Notation {
  const src = (brut && typeof brut === "object" ? brut : {}) as Record<string, unknown>;
  const sortie = {} as Notation;
  for (const a of ANNEES) {
    const liste = Array.isArray(src[a]) ? (src[a] as unknown[]) : [];
    sortie[a] = liste.map((x, i) => {
      const e = (x && typeof x === "object" ? x : {}) as Record<string, unknown>;
      const type: TypeEpreuve = e.type === "rdv" || e.type === "competence" ? e.type : "globale";
      return {
        id: chaine(e.id).replace(/[^A-Za-z0-9_-]/g, "").slice(0, 40) || `e${a}-${i + 1}`,
        type,
        libelle: chaine(e.libelle).slice(0, 120),
        poids: arrondi(nombre(e.poids)),
        periode: chaine(e.periode).slice(0, 200),
        consignes: chaine(e.consignes).slice(0, 3000),
        criteres: (Array.isArray(e.criteres) ? e.criteres : []).map((c) => {
          const cc = (c && typeof c === "object" ? c : {}) as Record<string, unknown>;
          return {
            libelle: chaine(cc.libelle).slice(0, 200),
            points: arrondi(nombre(cc.points)),
            niveaux: (Array.isArray(cc.niveaux) ? cc.niveaux : []).map((n) => {
              const nn = (n && typeof n === "object" ? n : {}) as Record<string, unknown>;
              return { libelle: chaine(nn.libelle).slice(0, 120), min: arrondi(nombre(nn.min)), max: arrondi(nombre(nn.max)), descriptif: chaine(nn.descriptif).slice(0, 2000) };
            }),
          };
        }),
        malus: (Array.isArray(e.malus) ? e.malus : []).map((m) => {
          const mm = (m && typeof m === "object" ? m : {}) as Record<string, unknown>;
          return { libelle: chaine(mm.libelle).slice(0, 200), points: arrondi(nombre(mm.points)) };
        }),
      };
    });
  }
  return sortie;
}

// Message d'erreur (en français) si la notation n'est pas utilisable, null sinon.
export function verifierNotation(n: Notation): string | null {
  for (const a of ANNEES) {
    const liste = n[a];
    const ou = `BUT${a}`;
    if (liste.length > MAX_EPREUVES) return `${ou} : ${MAX_EPREUVES} épreuves au maximum.`;
    if (epreuvesRdv(liste).length > MAX_RDV) return `${ou} : ${MAX_RDV} rendez-vous de suivi au maximum.`;
    if (liste.filter((e) => e.type === "competence").length > 1) return `${ou} : une seule évaluation « par compétence » possible.`;
    if (new Set(liste.map((e) => e.id)).size !== liste.length) return `${ou} : deux épreuves ont le même identifiant.`;
    for (const e of liste) {
      if (!e.libelle) return `${ou} : chaque épreuve doit avoir un intitulé.`;
      if (e.poids < 0 || e.poids > 100) return `${ou} · ${e.libelle} : le poids doit être compris entre 0 et 100 %.`;
      for (const c of e.criteres) {
        if (!c.libelle) return `${ou} · ${e.libelle} : chaque critère doit avoir un intitulé.`;
        if (c.points <= 0) return `${ou} · ${e.libelle} · ${c.libelle} : les points doivent être supérieurs à 0.`;
        for (const niv of c.niveaux ?? []) {
          if (!niv.libelle) return `${ou} · ${e.libelle} · ${c.libelle} : chaque niveau doit avoir un intitulé.`;
          if (niv.min < 0 || niv.max > c.points || niv.min > niv.max)
            return `${ou} · ${e.libelle} · ${c.libelle} · ${niv.libelle} : les points du niveau doivent aller de 0 à ${c.points} (minimum ≤ maximum).`;
        }
      }
      for (const m of e.malus) {
        if (!m.libelle) return `${ou} · ${e.libelle} : chaque malus doit avoir un intitulé.`;
        if (m.points <= 0 || m.points > NOTE_MAX) return `${ou} · ${e.libelle} · ${m.libelle} : le malus doit être compris entre 0 et ${NOTE_MAX} points.`;
      }
    }
    const somme = arrondi(liste.reduce((s, e) => s + e.poids, 0));
    if (liste.length && somme !== 100) return `${ou} : la somme des poids fait ${formatPoids(somme)} au lieu de 100 %.`;
  }
  return null;
}

// ---------- Barème par défaut (guide enseignants, annexes A à E) ----------

const PERIODE_RDV1 = "Entre le 10/11 et le 15/01";
const PERIODE_RDV2 = "Entre le 10/03 et le 08/04";
const CONSIGNES_RDV =
  "L'étudiant·e vient avec cinq traces, une par compétence, et les présente selon le plan : contexte, apport personnel, travail réflexif.";
const MALUS_PRESENCE: Malus = { libelle: "Absent·e au rendez-vous fixé : il a fallu fixer un autre rendez-vous", points: 2 };

const DESCRIPTIFS_TRACES = [
  "Aucune trace présentée, ou travail vraiment bâclé (par exemple, deux traces présentées qui sont deux cours et pas mises dans la bonne compétence).",
  "Travail fait à la dernière minute ou incomplet. Traces choisies par facilité et/ou AC ne correspondant pas vraiment à la trace (exemple : la décision du statut juridique en compétence 2).",
  "Un travail qui correspondait aux attentes : les traces présentées étaient pertinentes et explicitées selon le plan imposé.",
  "Travail correspondant aux attentes + apport qualitatif nécessitant que cela soit remarqué et récompensé.",
];
const DESCRIPTIFS_REFLEXIF = [
  "Aucun recul sur les traces.",
  "Ébauche d'apport personnel ou professionnel (l'enseignant·e apporte une aide à l'étudiant·e lors du rendez-vous 1).",
  "Réflexions pertinentes et en accord avec la démarche portfolio.",
  "Travail de recherche déjà engagé : l'étudiant·e s'est déjà posé des questions pertinentes sur le sujet, et/ou a déjà décelé ses erreurs, et/ou a déjà mesuré l'importance professionnelle de la trace (avec, pourquoi pas, une mise en action en entreprise pour les alternant·e·s, ou une comparaison entreprise/IUT).",
];
const NIVEAUX_RDV = ["Pas de travail ou quasiment pas", "Aurait dû faire mieux", "La normalité", "Exceptionnel"];

function niveaux(libelles: string[], bornes: [number, number][], descriptifs: string[]): NiveauCritere[] {
  return libelles.map((libelle, i) => ({ libelle, min: bornes[i][0], max: bornes[i][1], descriptif: descriptifs[i] }));
}

// Annexe A — rendez-vous 1 : traces /10, réflexif /10, malus de présence.
function rdv1(poids: number): Epreuve {
  return {
    id: "rdv1",
    type: "rdv",
    libelle: "Rendez-vous 1",
    poids,
    periode: PERIODE_RDV1,
    consignes: CONSIGNES_RDV,
    criteres: [
      { libelle: "Qualité et pertinence des traces", points: 10, niveaux: niveaux(NIVEAUX_RDV, [[0, 2], [2, 5], [5, 9], [9, 10]], DESCRIPTIFS_TRACES) },
      { libelle: "Aspect réflexif", points: 10, niveaux: niveaux(NIVEAUX_RDV, [[0, 2], [2, 5], [5, 9], [9, 10]], DESCRIPTIFS_REFLEXIF) },
    ],
    malus: [MALUS_PRESENCE],
  };
}

// Annexe B — rendez-vous 2 : progression /6, traces /6, réflexif /8, malus de présence.
function rdv2(poids: number): Epreuve {
  return {
    id: "rdv2",
    type: "rdv",
    libelle: "Rendez-vous 2",
    poids,
    periode: PERIODE_RDV2,
    consignes:
      `${CONSIGNES_RDV} On évalue en plus la progression depuis le premier rendez-vous, et on vérifie que les nouvelles traces ont bien été ajoutées au classeur (notamment la trace de stage) : leur absence est fortement sanctionnée.`,
    criteres: [
      {
        libelle: "Progression depuis le rendez-vous 1",
        points: 6,
        niveaux: niveaux(
          ["Non", "Un peu", "Satisfaisant", "Plus que prévu"],
          [[0, 0], [2, 2], [4, 4], [6, 6]],
          [
            "Les conseils du premier rendez-vous n'ont pas été suivis ; ni la qualité ni la quantité du travail n'ont progressé.",
            "Quelques conseils suivis, progression limitée.",
            "Les conseils ont été suivis ; la qualité et la quantité du travail ont progressé.",
            "Progression au-delà des attentes, ou travail déjà excellent au rendez-vous 1 et qui le reste.",
          ],
        ),
      },
      { libelle: "Traces", points: 6, niveaux: niveaux(NIVEAUX_RDV, [[0, 0], [1, 2], [3, 5], [6, 6]], DESCRIPTIFS_TRACES) },
      { libelle: "Aspect réflexif", points: 8, niveaux: niveaux(NIVEAUX_RDV, [[0, 0], [1, 3], [4, 6], [7, 8]], DESCRIPTIFS_REFLEXIF) },
    ],
    malus: [MALUS_PRESENCE],
  };
}

// Annexe C — classeur (écrit), BUT2.
const CLASSEUR: Epreuve = {
  id: "classeur",
  type: "globale",
  libelle: "Classeur (écrit)",
  poids: 25,
  periode: "Dépôt numérique le jour du dépôt du mémoire, avant le premier passage à l'oral",
  consignes: "Évalué par les deux jurys avant les soutenances. Critères : quantité, qualité, réflexion.",
  criteres: [
    {
      libelle: "Quantité, qualité, réflexion",
      points: 20,
      niveaux: niveaux(
        ["Insuffisant", "En dessous des attentes", "Correct", "Satisfaisant", "Excellent"],
        [[0, 4], [5, 9], [10, 13], [14, 17], [18, 20]],
        [
          "Pas de portfolio, ou portfolio très incomplet ou négligé (par exemple, il manque des traces pour au moins deux compétences).",
          "Portfolio qui fait le minimum syndical (9) ou moins : tous les AC ne sont pas couverts, et/ou démarche réflexive peu ambitieuse (beaucoup de traces issues des cours et non des stages ou alternances, peu d'apport personnel, simple descriptif des activités et lien avec l'AC). L'étudiant·e qui ne présente que le contexte et l'activité, sans démarche réflexive réelle, se situe ici.",
          "Portfolio conforme aux attentes sans plus : tous les AC sont couverts, avec des traces bien choisies dans toutes les compétences, sans insister sur la démarche réflexive. Schéma classique : contexte, activité, ce que ça m'a apporté, et c'est tout.",
          "Portfolio totalement conforme aux attentes, avec un engagement réflexif soutenu et évident sur plusieurs traces. Plusieurs aspects réflexifs : ce que ça m'a apporté, ce que je devrais corriger, en quoi ça m'a servi en stage ou en alternance (ou à quel moment je l'ai vu en cours), recherches effectuées sur le sujet.",
          "Tout est parfait. L'étudiant·e a fait preuve d'une progression inattendue (ou a atteint un niveau inattendu) et d'une curiosité remarquable.",
        ],
      ),
    },
  ],
  malus: [],
};

// Annexe E — oral final, BUT2 : une note sur 20 par compétence.
const ORAL: Epreuve = {
  id: "oral",
  type: "competence",
  libelle: "Oral final",
  poids: 40,
  periode: "Soutenance devant jury",
  consignes:
    "L'étudiant·e présente ses cinq traces : contexte, apport personnel, travail réflexif et justification du choix par les AC du PN. Le diaporama n'est qu'un support illustratif. Évalué par les deux jurys, compétence par compétence.",
  criteres: [
    {
      libelle: "Contexte, trace choisie, bilan réflexif",
      points: 20,
      niveaux: niveaux(
        ["Novice (très insuffisant)", "Intermédiaire (insuffisant)", "Maîtrise (satisfaisant)", "Expertise (très satisfaisant)"],
        [[0, 5], [6, 9], [10, 15], [16, 20]],
        [
          "Le contexte est limité ; la trace est trop simple et/ou non pertinente et/ou mal expliquée ; le bilan est pauvre voire inexistant, l'étudiant·e n'a pas compris la valeur de l'exercice ou est incapable de l'expliquer clairement.",
          "Le contexte est évoqué de façon imprécise et/ou trop développé ; la trace choisie est simple, pertinente mais expliquée trop sommairement ; le bilan montre l'ébauche d'une posture réflexive, le travail d'analyse est inabouti.",
          "Le contexte est présenté de façon claire ; la trace choisie est pertinente et bien expliquée ; le bilan fait état d'une posture réflexive, l'étudiant·e se pose des questions intéressantes et propose une analyse de son travail.",
          "Le contexte est présenté de façon synthétique et précise ; la trace choisie est ambitieuse, présentée de façon détaillée et précise ; le bilan démontre une posture réflexive fine et profonde (enjeux, risques, limites, liens avec l'expérience professionnelle…).",
        ],
      ),
    },
  ],
  malus: [],
};

// Annexe D — rapport de validation de compétences, BUT3 : contexte /5, traces /5, réflexif /10.
const NIVEAUX_D = ["Ne répond pas du tout aux attentes", "Aurait dû être mieux", "La normalité", "Exceptionnel"];
const RAPPORT: Epreuve = {
  id: "rapport",
  type: "competence",
  libelle: "Rapport de validation de compétences",
  poids: 60,
  periode: "Rendu début juin",
  consignes: "Une note différente par compétence, en appui sur la grille.",
  criteres: [
    {
      libelle: "Contextes",
      points: 5,
      niveaux: niveaux(NIVEAUX_D, [[0, 1], [2, 2], [3, 4], [5, 5]], [
        "Les contextes étaient limités et/ou très incomplets.",
        "Les contextes étaient imprécis et/ou incomplets.",
        "Les contextes étaient clairs et correspondaient aux attentes.",
        "Les contextes étaient très satisfaisants et composés de tous les éléments indispensables.",
      ]),
    },
    {
      libelle: "Traces",
      points: 5,
      niveaux: niveaux(NIVEAUX_D, [[0, 1], [2, 2], [3, 4], [5, 5]], [
        "Les traces ne correspondent pas à la compétence et/ou à l'AC évoqué.",
        "Les traces choisies sont simples, voire sommaires, correspondent mais l'étudiant·e aurait dû proposer mieux.",
        "Les traces sont bien choisies, correspondent à la compétence et à la démonstration de l'étudiant·e.",
        "Les traces choisies sont toutes ambitieuses et auraient une plus-value présentées lors d'un entretien ou devant un jury.",
      ]),
    },
    {
      libelle: "Aspects réflexifs",
      points: 10,
      niveaux: niveaux(NIVEAUX_D, [[0, 2], [2, 5], [5, 9], [9, 10]], [
        "L'aspect réflexif est trop limité, voire inexistant. L'étudiant·e n'a pas saisi l'enjeu de l'exercice.",
        "Les aspects réflexifs sont sommaires, « fait parce qu'il fallait le faire », 1 à 2 arguments qui ne sont pas convaincants.",
        "Les aspects réflexifs correspondent aux attentes : l'étudiant·e a su expliquer et démontrer sa montée en compétences à travers les différentes activités proposées.",
        "Les aspects réflexifs sont plus que satisfaisants : posture réflexive fine et profonde (enjeux, risques, limites, liens avec l'expérience professionnelle…).",
      ]),
    },
  ],
  malus: [],
};

// BUT1 : la formule appliquée jusqu'ici (10 % / 20 % / 70 %), sans grille, à ajuster par l'administrateur.
const EVALUATION_COMPETENCE: Epreuve = {
  id: "competence",
  type: "competence",
  libelle: "Évaluation de la compétence",
  poids: 70,
  periode: "",
  consignes: "",
  criteres: [],
  malus: [],
};

export const NOTATION_PAR_DEFAUT: Notation = {
  1: [
    { ...rdv1(10), libelle: "1er rendez-vous de suivi", periode: "", consignes: "", criteres: [], malus: [] },
    { ...rdv2(20), libelle: "2e rendez-vous de suivi", periode: "", consignes: "", criteres: [], malus: [] },
    EVALUATION_COMPETENCE,
  ],
  2: [rdv1(15), rdv2(20), CLASSEUR, ORAL],
  3: [rdv1(20), rdv2(20), RAPPORT],
};
