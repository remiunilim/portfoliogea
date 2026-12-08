import {
  acsDeTrace,
  ANNEE_PRESENTATION,
  brouillonNonPublie,
  noteEpreuveNonPubliee,
  notationCourante,
  notesDeLAnnee,
  rendezVousNonPublie,
  type NoteEpreuve,
  type EvaluationPair,
  type Argumentaire,
  type Commentaire,
  type EntreeJournal,
  type Evaluation,
  type RendezVous,
  type Trace,
  type Utilisateur,
} from "@/lib/db";
import { estAdmin, peutModifier } from "@/lib/session";
import {
  acDeLAnnee,
  competencesDeLAnnee,
  formatNote,
  GUIDE_ARGUMENTAIRE,
  infosParcours,
  libelleEvaluation,
  MAX_TRACES_PAR_COMPETENCE,
  NOTE_MAX,
  type AnneeBUT,
  type Competence,
  type Referentiel,
} from "@/lib/referentiel";
import {
  epreuveCompetence,
  epreuvesAnnuelles,
  epreuvesDe,
  formatPoids,
  formuleNoteFinale,
  grilleDeCompetence,
  libelleCourt,
  lireSaisie,
  noteProposee,
  numeroRdv,
  totalCriteres,
  type CritereNotation,
  type Epreuve,
} from "@/lib/notation";
import {
  argumentairesOuverts,
  cleDepot,
  couleurCompetence,
  COULEURS_EVALUATION,
  dateCourte,
  dateJour,
  dateRelative,
  depotsPublieSet,
  LIBELLES_JOURNAL,
  nbMots,
  taille,
} from "@/lib/affichage";
import {
  BoutonSupprimerCommentaire,
  EditionTrace,
  FormArgumentaire,
  FormCommentaire,
  FormEvaluation,
  FormEvaluationPair,
  FormNouvelleTrace,
  FormPresentation,
  FormPublierAnnee,
  FormEpreuve,
  MarqueurCommentairesLus,
} from "./formulaires";

export type DonneesPortfolio = {
  etudiant: Utilisateur;
  presentation?: { texte: string; projet_pro: string; maj_le: string; publie_le: string | null };
  argumentaires: Argumentaire[];
  traces: Trace[];
  evaluations: Evaluation[];
  rendezVous: RendezVous[];
  // Notes des épreuves uniques de l'année (ex. classeur écrit), voir src/lib/notation.ts.
  notesEpreuves: NoteEpreuve[];
  depots: { annee: number; competence: string; publie_le: string }[];
  commentaires: Commentaire[];
  journal: (EntreeJournal & { acteur_nom: string; acteur_role: string })[];
  modifsEtudiant: Map<string, string>;
  derniereVisite: string | null;
  // Version du référentiel suivie par l'étudiant·e.
  ref: Referentiel;
  evaluationsPairs: (EvaluationPair & { evaluateur_nom: string })[];
  // Ce que la personne connectée peut voir et faire sur ce portfolio.
  droits: DroitsPortfolio;
  // Dernier jour (AAAA-MM-JJ, inclus) de modification des argumentaires ; null : pas de limite.
  dateLimiteArgumentaires?: string | null;
};

export type DroitsPortfolio = {
  // Quelqu'un d'autre que l'étudiant·e : ne voit que ce qui est publié.
  externe: boolean;
  // Enseignant·e (ou administrateur), référent·e ou non : lecture, journal, historique.
  enseignant: boolean;
  // Référent·e ou administrateur : évalue, note, commente, tient les rendez-vous.
  evaluer: boolean;
  // Étudiant·e évaluateur·rice à qui ce portfolio est confié : évaluation par les pairs, sans les notes.
  pair: boolean;
};

function Carte({ titre, children, className = "" }: { titre?: React.ReactNode; children: React.ReactNode; className?: string }) {
  return (
    <section className={`rounded-xl border border-line bg-surface p-5 ${className}`}>
      {titre && <h2 className="mb-3 text-base font-semibold">{titre}</h2>}
      {children}
    </section>
  );
}

// Niveau qualitatif, suivi de la note sur 20 quand elle existe.
// « compact » : le libellé peut passer à la ligne (cellules étroites du tableau de suivi).
export function BadgeEvaluation({ niveau, note, compact = false }: { niveau: string; note?: number | null; compact?: boolean }) {
  return (
    <span
      className={`inline-block rounded-full border px-2.5 py-0.5 text-xs font-medium ${
        compact ? "max-w-full whitespace-normal text-center leading-tight" : "whitespace-nowrap"
      } ${COULEURS_EVALUATION[niveau] ?? COULEURS_EVALUATION.non_evalue}`}
    >
      {libelleEvaluation(niveau)}
      {niveau !== "non_evalue" && note !== null && note !== undefined && <span className="ml-1 font-semibold">· {formatNote(note)}</span>}
    </span>
  );
}

function StatutPublication({ evaluation }: { evaluation?: Evaluation }) {
  if (!evaluation || evaluation.niveau === "non_evalue") {
    return <p className="mb-3 text-xs text-muted">Non évalué. L&apos;étudiant·e ne voit l&apos;évaluation qu&apos;une fois publiée.</p>;
  }
  if (evaluation.note === null) {
    return (
      <p className="mb-3 rounded-md bg-red-50 px-3 py-2 text-xs text-red-800">
        Note manquante : saisissez la note sur 20 pour pouvoir publier cette évaluation.
      </p>
    );
  }
  if (!evaluation.publiee_le) {
    return <p className="mb-3 rounded-md bg-slate-100 px-3 py-2 text-xs text-slate-700">Brouillon non publié : invisible pour l&apos;étudiant·e.</p>;
  }
  if (brouillonNonPublie(evaluation)) {
    return (
      <p className="mb-3 rounded-md bg-amber-50 px-3 py-2 text-xs text-amber-900">
        Modifications non publiées. L&apos;étudiant·e voit encore : {libelleEvaluation(evaluation.niveau_publie ?? "")}
        {evaluation.note_publiee !== null && ` · ${formatNote(evaluation.note_publiee)}`} (publiée le {dateCourte(evaluation.publiee_le)}).
      </p>
    );
  }
  return (
    <p className="mb-3 rounded-md bg-emerald-50 px-3 py-2 text-xs text-emerald-800">
      Publiée le {dateCourte(evaluation.publiee_le)} : visible par l&apos;étudiant·e.
    </p>
  );
}

// ---------- Commentaires de l'enseignant ----------

const commentairesDe = (donnees: DonneesPortfolio, annee: number, section: string) =>
  donnees.commentaires.filter((c) => c.annee === annee && c.section === section);

// Bulle placée à côté de la zone de texte : rouge pour l'étudiant·e tant qu'un commentaire n'a pas
// été lu, neutre ensuite. Un clic descend jusqu'aux commentaires.
export function BulleCommentaires({ commentaires, pourEtudiant }: { commentaires: Commentaire[]; pourEtudiant: boolean }) {
  if (commentaires.length === 0) return null;
  const nonLus = pourEtudiant && commentaires.some((c) => !c.lu_le);
  const n = commentaires.length;
  return (
    <a
      href="#commentaires"
      title={nonLus ? "Nouveau commentaire de votre référent·e" : `${n} commentaire${n > 1 ? "s" : ""} de l'enseignant·e`}
      className={`no-print inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs font-semibold ${
        nonLus ? "bg-rose-600 text-white" : "bg-slate-100 text-slate-700 hover:bg-slate-200"
      }`}
    >
      <IconeBulle />
      {n}
    </a>
  );
}

export function IconeBulle({ className = "h-3.5 w-3.5" }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2.2} strokeLinecap="round" strokeLinejoin="round" className={className} aria-hidden>
      <path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z" />
    </svg>
  );
}

// Commentaires d'une section (présentation ou compétence d'une année). L'enseignant peut commenter
// une fois la section publiée par l'étudiant·e, sans obligation ; l'étudiant·e les lit ici.
function ZoneCommentaires({
  donnees,
  utilisateur,
  annee,
  section,
  publie,
}: {
  donnees: DonneesPortfolio;
  utilisateur: Utilisateur;
  annee: number;
  section: string;
  publie: boolean;
}) {
  const commentaires = commentairesDe(donnees, annee, section);
  const { externe: enseignant, evaluer, pair } = donnees.droits;
  // Les commentaires de l'enseignant·e s'adressent à l'étudiant·e : pas au pair évaluateur.
  if (pair) return null;
  const peutCommenter = evaluer && publie;
  if (commentaires.length === 0 && !peutCommenter) return null;
  const nonLus = !enseignant && commentaires.some((c) => !c.lu_le);
  return (
    <section
      id="commentaires"
      className={`no-print scroll-mt-4 rounded-xl border p-5 ${nonLus ? "border-rose-200 bg-rose-50" : "border-line bg-surface"}`}
    >
      <h2 className="mb-3 flex items-center gap-2 text-base font-semibold">
        <IconeBulle className={`h-4 w-4 ${nonLus ? "text-rose-600" : "text-muted"}`} />
        Commentaires de l&apos;enseignant·e
      </h2>
      {commentaires.length > 0 && (
        <ul className="mb-4 space-y-3">
          {commentaires.map((c) => (
            <li key={c.id} className="rounded-lg border border-line bg-surface p-3 text-sm">
              <div className="mb-1 flex flex-wrap items-center gap-2 text-xs text-muted">
                <span className="font-medium text-foreground">{c.auteur_nom}</span>
                <span>· {dateRelative(c.cree_le)}</span>
                {!enseignant && !c.lu_le && <span className="rounded bg-rose-600 px-1.5 text-[10px] font-semibold uppercase text-white">Nouveau</span>}
                {enseignant && <span>· {c.lu_le ? `lu par l'étudiant·e ${dateRelative(c.lu_le)}` : "pas encore lu"}</span>}
                {enseignant && (c.auteur_id === utilisateur.id || estAdmin(utilisateur)) && (
                  <span className="ml-auto">
                    <BoutonSupprimerCommentaire id={c.id} />
                  </span>
                )}
              </div>
              <p className="whitespace-pre-wrap leading-relaxed">{c.texte}</p>
            </li>
          ))}
        </ul>
      )}
      {peutCommenter && (
        <>
          <p className="mb-2 text-xs text-muted">Facultatif : l&apos;étudiant·e est prévenu·e de chaque commentaire et le voit à côté de son texte.</p>
          <FormCommentaire etudiantId={donnees.etudiant.id} annee={annee} section={section} />
        </>
      )}
      {nonLus && <MarqueurCommentairesLus etudiantId={donnees.etudiant.id} annee={annee} section={section} />}
    </section>
  );
}

// ---------- Présentation ----------

export function VuePresentation({ donnees, utilisateur }: { donnees: DonneesPortfolio; utilisateur: Utilisateur }) {
  const { etudiant, presentation } = donnees;
  const modifiable = peutModifier(utilisateur, etudiant.id);
  const enseignant = donnees.droits.externe;
  const publiee = !!presentation?.publie_le;
  return (
    <div className="grid gap-6 lg:grid-cols-[1fr_320px]">
      <div className="space-y-6">
      <Carte
        titre={
          <span className="flex items-center gap-2">
            Présentation de l&apos;étudiant·e
            <BulleCommentaires commentaires={commentairesDe(donnees, ANNEE_PRESENTATION, "presentation")} pourEtudiant={!enseignant} />
          </span>
        }
      >
        {modifiable ? (
          <FormPresentation
            etudiantId={etudiant.id}
            texte={presentation?.texte ?? ""}
            projetPro={presentation?.projet_pro ?? ""}
            publiee={publiee}
          />
        ) : enseignant && !publiee ? (
          <p className="text-sm text-muted">Brouillon non publié : l&apos;étudiant·e n&apos;a pas encore partagé sa présentation.</p>
        ) : presentation ? (
          <div className="space-y-4 text-sm leading-relaxed">
            <p className="whitespace-pre-wrap">{presentation.texte || <em className="text-muted">Non renseigné</em>}</p>
            <div>
              <h3 className="mb-1 font-medium">Projet professionnel</h3>
              <p className="whitespace-pre-wrap">{presentation.projet_pro || <em className="text-muted">Non renseigné</em>}</p>
            </div>
          </div>
        ) : (
          <p className="text-sm text-muted">L&apos;étudiant·e n&apos;a pas encore rédigé sa présentation.</p>
        )}
        {presentation && (!enseignant || publiee) && <p className="mt-4 text-xs text-muted">Dernière mise à jour : {dateCourte(presentation.maj_le)}</p>}
      </Carte>
      <ZoneCommentaires donnees={donnees} utilisateur={utilisateur} annee={ANNEE_PRESENTATION} section="presentation" publie={publiee} />
      </div>
      <Carte titre="Le portfolio en bref" className="h-fit text-sm">
        <ul className="space-y-2 text-muted">
          <li>Un onglet par compétence : un <strong className="text-foreground">argumentaire</strong> réflexif et 1 à {MAX_TRACES_PAR_COMPETENCE} <strong className="text-foreground">traces PDF</strong> qui l&apos;appuient.</li>
          <li>Les compétences et niveaux attendus changent selon l&apos;année (BUT1, BUT2, BUT3).</li>
          <li>Les années précédentes restent consultables et peuvent être complétées.</li>
          <li>L&apos;onglet « Portfolio complet » rassemble l&apos;ensemble pour la lecture et l&apos;évaluation.</li>
        </ul>
      </Carte>
    </div>
  );
}

// ---------- Onglet compétence ----------

export function VueCompetence({
  donnees,
  utilisateur,
  annee,
  competence,
}: {
  donnees: DonneesPortfolio;
  utilisateur: Utilisateur;
  annee: AnneeBUT;
  competence: Competence;
}) {
  const { etudiant } = donnees;
  const niveau = competence.niveaux[annee]!;
  const couleur = couleurCompetence(competence.code);
  const modifiable = peutModifier(utilisateur, etudiant.id, annee);
  const { externe: enseignant, evaluer, pair } = donnees.droits;
  const acs = acDeLAnnee(competence, annee);
  const pairEval = donnees.evaluationsPairs.find((e) => e.annee === annee && e.competence === competence.code);
  const cellule = { etudiantId: etudiant.id, annee, competence: competence.code };
  const publie = depotsPublieSet(donnees.depots).has(cleDepot(annee, competence.code));
  const limiteArg = donnees.dateLimiteArgumentaires ?? null;
  const visibleParReferent = modifiable || publie;
  const argumentaire = donnees.argumentaires.find((a) => a.annee === annee && a.competence === competence.code);
  const traces = visibleParReferent ? donnees.traces.filter((t) => t.annee === annee && t.competence === competence.code) : [];
  const evaluation = donnees.evaluations.find((e) => e.annee === annee && e.competence === competence.code);
  const derniereModif = donnees.modifsEtudiant.get(`${annee}-${competence.code}`);
  const modifieApresEval = evaluation && derniereModif && derniereModif > evaluation.maj_le;
  const journal = donnees.journal.filter((j) => j.annee === annee && j.competence === competence.code);
  const epreuveComp = epreuveCompetence(epreuvesDe(notationCourante(), annee));
  const grille = grilleDeCompetence(competence, epreuveComp);

  return (
    <div className="grid gap-6 lg:grid-cols-[1fr_340px]">
      <div className="space-y-6">
        <div className={`rounded-xl border ${couleur.bord} ${couleur.fond} p-5`}>
          <div className={`text-xs font-semibold uppercase tracking-wide ${couleur.texte}`}>
            {competence.code} · {competence.troncCommun ? "Tronc commun" : `Parcours ${infosParcours(donnees.ref, etudiant.parcours).code}`} · BUT{annee}
          </div>
          <h2 className="mt-1 text-xl font-semibold">{competence.intitule}</h2>
          <p className="mt-1 text-sm">
            Niveau {niveau.niveau} — <strong>{niveau.libelle}</strong>
          </p>
        </div>

        <Carte
          titre={
            <span className="flex items-center justify-between">
              <span className="flex items-center gap-2">
                Argumentaire
                <BulleCommentaires commentaires={commentairesDe(donnees, annee, competence.code)} pourEtudiant={!enseignant} />
              </span>
              {argumentaire && visibleParReferent && (
                <span className="text-xs font-normal text-muted">Modifié {dateRelative(argumentaire.maj_le)}</span>
              )}
            </span>
          }
        >
          {modifiable && argumentairesOuverts(limiteArg) ? (
            <>
              <FormArgumentaire {...cellule} texte={argumentaire?.texte ?? ""} publie={publie} />
              {limiteArg && (
                <p className="mt-2 text-xs text-muted">
                  Argumentaire modifiable, même après publication, jusqu&apos;au <strong>{dateJour(limiteArg)}</strong> inclus.
                </p>
              )}
            </>
          ) : modifiable ? (
            <>
              <p className="mb-3 rounded-md bg-amber-50 px-3 py-2 text-xs text-amber-900">
                Date limite dépassée ({dateJour(limiteArg!)}) : l&apos;argumentaire n&apos;est plus modifiable.
              </p>
              {argumentaire?.texte ? (
                <>
                  <p className="whitespace-pre-wrap text-sm leading-relaxed">{argumentaire.texte}</p>
                  <p className="mt-3 text-xs text-muted">{nbMots(argumentaire.texte)} mots</p>
                </>
              ) : (
                <p className="text-sm text-muted">Aucun argumentaire déposé.</p>
              )}
            </>
          ) : !visibleParReferent ? (
            <p className="text-sm text-muted">Brouillon non publié : l&apos;étudiant·e n&apos;a pas encore partagé ce dépôt.</p>
          ) : argumentaire?.texte ? (
            <>
              <p className="whitespace-pre-wrap text-sm leading-relaxed">{argumentaire.texte}</p>
              <p className="mt-3 text-xs text-muted">{nbMots(argumentaire.texte)} mots</p>
            </>
          ) : (
            <p className="text-sm text-muted">Aucun argumentaire déposé.</p>
          )}
        </Carte>

        <ZoneCommentaires donnees={donnees} utilisateur={utilisateur} annee={annee} section={competence.code} publie={publie} />

        <Carte
          titre={
            <span className="flex items-center justify-between">
              Traces
              {visibleParReferent && (
                <span className="text-xs font-normal text-muted">
                  {traces.length} / {MAX_TRACES_PAR_COMPETENCE}
                </span>
              )}
            </span>
          }
        >
          {!visibleParReferent ? (
            <p className="text-sm text-muted">Brouillon non publié : l&apos;étudiant·e n&apos;a pas encore partagé ce dépôt.</p>
          ) : (
            <>
              {traces.length === 0 && <p className="mb-3 text-sm text-muted">Aucune trace déposée.</p>}
              <ul className="space-y-3">
                {traces.map((t) => (
                  <CarteTrace key={t.id} trace={t} modifiable={modifiable} acs={acs} />
                ))}
              </ul>
            </>
          )}
          {modifiable && traces.length < MAX_TRACES_PAR_COMPETENCE && (
            <div className="mt-4">
              <FormNouvelleTrace {...cellule} acs={acs} />
            </div>
          )}
        </Carte>
      </div>

      <aside className="space-y-6">
        {evaluer ? (
          <Carte titre="Évaluation">
            <StatutPublication evaluation={evaluation} />
            {evaluation && modifieApresEval && (
              <p className="mb-3 rounded-md bg-amber-50 px-3 py-2 text-xs text-amber-900">
                L&apos;étudiant·e a modifié ce dépôt après la dernière évaluation ({dateRelative(evaluation.maj_le)}).
              </p>
            )}
            <FormEvaluation
              {...cellule}
              niveau={evaluation?.niveau ?? "non_evalue"}
              note={evaluation?.note ?? null}
              commentaire={evaluation?.commentaire ?? ""}
              criteres={grille.criteres}
              malus={grille.malus}
              saisie={lireSaisie(evaluation?.grille, grille.criteres, grille.malus)}
              epreuve={epreuveComp ? epreuveComp.libelle : null}
            />
          </Carte>
        ) : pair ? (
          <Carte titre="Votre évaluation (pair évaluateur)">
            {publie ? (
              <>
                <p className="mb-3 text-xs text-muted">
                  Sans note : un niveau et un commentaire bienveillant. L&apos;étudiant·e et son référent·e les lisent dès l&apos;enregistrement.
                </p>
                <FormEvaluationPair
                  {...cellule}
                  niveau={pairEval?.niveau ?? "non_evalue"}
                  commentaire={pairEval?.commentaire ?? ""}
                  criteres={grille.criteres}
                  saisie={lireSaisie(pairEval?.grille, grille.criteres, [])}
                />
              </>
            ) : (
              <p className="text-sm text-muted">Ce dépôt n&apos;est pas encore publié : il sera évaluable une fois partagé par l&apos;étudiant·e.</p>
            )}
          </Carte>
        ) : (
          evaluation?.publiee_le &&
          evaluation.niveau_publie && (
            <Carte titre="Retour de l'enseignant·e">
              <BadgeEvaluation niveau={evaluation.niveau_publie} note={evaluation.note_publiee} />
              {evaluation.commentaire_publie && <p className="mt-3 whitespace-pre-wrap text-sm">{evaluation.commentaire_publie}</p>}
              <p className="mt-3 text-xs text-muted">Publiée le {dateCourte(evaluation.publiee_le)}</p>
            </Carte>
          )
        )}

        {pairEval && !pair && <CarteEvaluationPair evaluation={pairEval} criteres={grille.criteres} />}

        <Carte titre="Apprentissages critiques visés" className="text-sm">
          <ul className="space-y-1.5">
            {acs.map((ac) => {
              // Nombre de traces (visibles) qui déclarent couvrir cet AC.
              const n = traces.filter((t) => acsDeTrace(t).includes(ac.code)).length;
              return (
                <li key={ac.code} className="flex gap-2">
                  <span className="shrink-0 font-mono text-xs font-semibold leading-5 text-primary">{ac.code}</span>
                  <span className="flex-1">{ac.libelle}</span>
                  {visibleParReferent && (
                    <span
                      title={`${n} trace${n > 1 ? "s" : ""} couvrant cet apprentissage critique`}
                      className={`h-fit shrink-0 rounded-full px-1.5 text-[11px] font-medium ${n ? "bg-emerald-50 text-emerald-800" : "bg-slate-100 text-slate-500"}`}
                    >
                      {n}
                    </span>
                  )}
                </li>
              );
            })}
          </ul>
          {visibleParReferent && <p className="mt-2 text-[11px] text-muted">À droite : nombre de traces qui couvrent chaque AC.</p>}
          <details className="mt-4">
            <summary className="cursor-pointer text-xs font-medium text-primary">Composantes essentielles et situations professionnelles</summary>
            <ul className="mt-2 list-disc space-y-1 pl-5 text-xs text-muted">
              {competence.composantes.map((c) => (
                <li key={c}>{c}</li>
              ))}
            </ul>
            <ul className="mt-2 list-disc space-y-1 pl-5 text-xs text-muted">
              {competence.situations.map((s) => (
                <li key={s}>{s}</li>
              ))}
            </ul>
          </details>
        </Carte>

        {grille.criteres.length && !evaluer && !pair ? (
          <Carte titre={epreuveComp ? `Grille d'évaluation · ${epreuveComp.libelle}` : "Grille d'évaluation"} className="text-sm">
            <DetailGrille criteres={grille.criteres} />
          </Carte>
        ) : null}

        {!enseignant && (
          <Carte titre="Structurer son argumentaire" className="text-sm">
            <ol className="space-y-2">
              {GUIDE_ARGUMENTAIRE.map((g, i) => (
                <li key={g.etape}>
                  <span className="font-medium">
                    {i + 1}. {g.etape}
                  </span>
                  <span className="block text-muted">{g.question}</span>
                </li>
              ))}
            </ol>
          </Carte>
        )}

        {donnees.droits.enseignant && (
          <Carte titre="Historique de ce dépôt" className="text-sm">
            <Journal entrees={journal} sansCompetence />
          </Carte>
        )}
      </aside>
    </div>
  );
}

function CarteTrace({ trace, modifiable, acs }: { trace: Trace; modifiable: boolean; acs: { code: string; libelle: string }[] }) {
  const coches = acsDeTrace(trace);
  return (
    <li className="rounded-lg border border-line p-3">
      <div className="flex items-start gap-3">
        <span className="grid h-10 w-9 shrink-0 place-items-center rounded bg-red-50 text-[10px] font-bold text-red-700">PDF</span>
        <div className="min-w-0 flex-1">
          <div className="font-medium">{trace.titre}</div>
          {trace.description && <div className="text-sm text-muted">{trace.description}</div>}
          <div className="mt-1.5 flex flex-wrap items-center gap-1">
            {trace.date_realisation && (
              <span className="mr-1 text-xs text-foreground">Réalisée le {dateCourte(trace.date_realisation)}</span>
            )}
            {coches.length ? (
              coches.map((code) => (
                <span
                  key={code}
                  title={acs.find((a) => a.code === code)?.libelle ?? "Apprentissage critique"}
                  className="rounded bg-primary-soft px-1.5 py-0.5 font-mono text-[11px] font-semibold text-primary"
                >
                  {code}
                </span>
              ))
            ) : (
              <span className="text-xs italic text-amber-700">AC non renseignés</span>
            )}
          </div>
          <div className="mt-1 text-xs text-muted">
            {trace.fichier_nom} · {taille(trace.taille)} · déposée le {dateCourte(trace.depose_le)}
            {trace.maj_le !== trace.depose_le && ` · modifiée ${dateRelative(trace.maj_le)}`}
          </div>
        </div>
        <a href={`/fichiers/${trace.id}`} target="_blank" className="shrink-0 rounded-md border border-line px-3 py-1.5 text-sm hover:bg-background">
          Ouvrir
        </a>
      </div>
      <details className="no-print mt-2">
        <summary className="cursor-pointer text-xs text-primary">Aperçu</summary>
        <iframe src={`/fichiers/${trace.id}`} title={trace.titre} className="mt-2 h-[480px] w-full rounded border border-line" />
      </details>
      {modifiable && (
        <div className="mt-2">
          <EditionTrace
            traceId={trace.id}
            titre={trace.titre}
            description={trace.description}
            acs={acs}
            coches={coches}
            dateRealisation={trace.date_realisation ?? ""}
          />
        </div>
      )}
    </li>
  );
}

// Évaluation laissée par l'étudiant·e évaluateur·rice, lue par l'étudiant·e et ses enseignant·e·s.
function CarteEvaluationPair({ evaluation, criteres }: { evaluation: EvaluationPair & { evaluateur_nom: string }; criteres: CritereNotation[] }) {
  const grille = criteres;
  const points = lireSaisie(evaluation.grille, criteres, []).points;
  const proposee = noteProposee({ points, malus: [] }, criteres, []);
  return (
    <Carte titre="Évaluation par un pair" className="text-sm">
      <BadgeEvaluation niveau={evaluation.niveau} />
      <p className="mt-3 whitespace-pre-wrap">{evaluation.commentaire}</p>
      {grille.length && points.some((p) => p !== null) ? (
        <ul className="mt-3 space-y-1 text-xs text-muted">
          {grille.map((c, i) => (
            <li key={c.libelle} className="flex justify-between gap-3">
              <span>{c.libelle}</span>
              <span className="shrink-0 tabular-nums">
                {points[i] === null ? "—" : String(points[i]).replace(".", ",")} / {String(c.points).replace(".", ",")}
              </span>
            </li>
          ))}
          {proposee !== null && (
            <li className="flex justify-between gap-3 border-t border-line pt-1 font-medium text-foreground">
              <span>Total indicatif</span>
              <span className="tabular-nums">
                {formatNote(proposee)} (sur {totalCriteres(grille)} pts)
              </span>
            </li>
          )}
        </ul>
      ) : null}
      <p className="mt-3 text-xs text-muted">
        Par {evaluation.evaluateur_nom} (étudiant·e évaluateur·rice) · {dateRelative(evaluation.maj_le)} · ne compte pas dans la note.
      </p>
    </Carte>
  );
}

// ---------- Rendez-vous de suivi et notes finales ----------

// Critères d'une grille et leurs niveaux, en lecture (étudiant·e, enseignant·e non référent·e).
function DetailGrille({ criteres }: { criteres: CritereNotation[] }) {
  return (
    <>
      <ul className="space-y-2">
        {criteres.map((c) => (
          <li key={c.libelle}>
            <div className="flex justify-between gap-3">
              <span className="font-medium">{c.libelle}</span>
              <span className="shrink-0 tabular-nums text-muted">{String(c.points).replace(".", ",")} pts</span>
            </div>
            {(c.niveaux ?? []).length > 0 && (
              <details className="mt-0.5">
                <summary className="cursor-pointer text-xs text-primary">Niveaux attendus</summary>
                <ul className="mt-1 space-y-1 text-xs text-muted">
                  {c.niveaux!.map((n) => (
                    <li key={n.libelle}>
                      <strong className="text-foreground">
                        {n.libelle} ({n.min === n.max ? n.min : `${n.min} à ${n.max}`})
                      </strong>{" "}
                      : {n.descriptif}
                    </li>
                  ))}
                </ul>
              </details>
            )}
          </li>
        ))}
      </ul>
      {totalCriteres(criteres) !== NOTE_MAX && <p className="mt-2 text-xs text-muted">Total ramené sur {NOTE_MAX}.</p>}
    </>
  );
}

// Synthèse des notes d'une année, épreuve par épreuve selon la notation paramétrée.
// « publie » : uniquement ce que l'étudiant voit ; sinon les brouillons du référent (calcul provisoire).
export function SyntheseNotes({ donnees, annee, publie }: { donnees: DonneesPortfolio; annee: AnneeBUT; publie: boolean }) {
  const { epreuves, noteAnnuelle, noteCompetence, finale } = notesDeLAnnee(donnees, annee, publie);
  const cellule = (n: number | null) => (n === null ? <span className="text-slate-400">—</span> : formatNote(n));
  return (
    <div className="overflow-x-auto rounded-xl border border-line bg-surface">
      <table className="w-full min-w-[640px] text-sm">
        <thead className="text-left text-xs text-muted">
          <tr className="border-b border-line">
            <th className="px-4 py-2.5 font-medium">Compétence</th>
            <th className="px-3 py-2.5 font-medium">Niveau</th>
            {epreuves.map((e) => (
              <th key={e.id} className="px-3 py-2.5 text-center font-medium" title={e.libelle}>
                {e.type === "rdv" ? libelleCourt(epreuves, e) : e.libelle} ({formatPoids(e.poids)})
              </th>
            ))}
            {epreuves.length > 0 && <th className="px-4 py-2.5 text-center font-semibold text-foreground">Note finale</th>}
          </tr>
        </thead>
        <tbody>
          {competencesDeLAnnee(donnees.ref, annee, donnees.etudiant.parcours).map((c) => {
            const ev = donnees.evaluations.find((e) => e.annee === annee && e.competence === c.code);
            const niveau = (publie ? ev?.niveau_publie : ev?.niveau) ?? "non_evalue";
            const note = finale(c.code);
            return (
              <tr key={c.code} className="border-b border-line last:border-0">
                <td className="px-4 py-2.5">
                  <span className="flex items-center gap-2">
                    <span className={`h-2 w-2 shrink-0 rounded-full ${couleurCompetence(c.code).pastille}`} />
                    <span>
                      <strong>{c.code}</strong> {c.nomCourt}
                    </span>
                  </span>
                </td>
                <td className="px-3 py-2.5">
                  <BadgeEvaluation niveau={niveau} />
                </td>
                {epreuves.map((e) => (
                  <td key={e.id} className="px-3 py-2.5 text-center tabular-nums">
                    {cellule(e.type === "competence" ? noteCompetence(c.code) : noteAnnuelle(e.id))}
                  </td>
                ))}
                {epreuves.length > 0 && (
                  <td className="px-4 py-2.5 text-center text-base font-semibold tabular-nums">
                    {note === null ? <span className="text-xs font-normal text-slate-400">en attente</span> : formatNote(note)}
                  </td>
                )}
              </tr>
            );
          })}
        </tbody>
      </table>
      <p className="border-t border-line px-4 py-2.5 text-xs text-muted">
        {epreuves.length ? (
          <>
            Note finale = {formuleNoteFinale(epreuves)}. Elle s&apos;affiche quand toutes les notes sont {publie ? "publiées" : "saisies"}.
            {!publie && " Calcul provisoire sur les brouillons : l'étudiant·e ne voit que les notes publiées."}
          </>
        ) : (
          "Aucune épreuve notée cette année : seul le niveau atteint est évalué."
        )}
      </p>
    </div>
  );
}

function CarteEpreuve({ donnees, annee, epreuves, epreuve }: { donnees: DonneesPortfolio; annee: AnneeBUT; epreuves: Epreuve[]; epreuve: Epreuve }) {
  const { etudiant } = donnees;
  const enseignant = donnees.droits.evaluer;
  const rdv = epreuve.type === "rdv";
  const r = rdv ? donnees.rendezVous.find((x) => x.annee === annee && x.numero === numeroRdv(epreuves, epreuve)) : undefined;
  const n = rdv ? undefined : donnees.notesEpreuves.find((x) => x.annee === annee && x.epreuve === epreuve.id);
  const ligne = r ?? n;
  const nonPublie = rdv ? rendezVousNonPublie(r) : noteEpreuveNonPubliee(n);
  return (
    <Carte
      titre={
        <span className="flex items-center justify-between gap-2">
          {epreuve.libelle}
          <span className="text-xs font-normal text-muted">{formatPoids(epreuve.poids)} de chaque note finale</span>
        </span>
      }
    >
      {(epreuve.periode || epreuve.consignes) && (
        <div className="mb-3 space-y-1 text-xs text-muted">
          {epreuve.periode && <p className="font-medium text-foreground">{epreuve.periode}</p>}
          {epreuve.consignes && <p>{epreuve.consignes}</p>}
        </div>
      )}
      {enseignant ? (
        <>
          {ligne && (
            <p
              className={`mb-3 rounded-md px-3 py-2 text-xs ${
                !ligne.publie_le ? "bg-slate-100 text-slate-700" : nonPublie ? "bg-amber-50 text-amber-900" : "bg-emerald-50 text-emerald-800"
              }`}
            >
              {!ligne.publie_le
                ? "Brouillon non publié : invisible pour l'étudiant·e."
                : nonPublie
                  ? `Modifications non publiées. L'étudiant·e voit encore ${formatNote(ligne.note_publiee)}.`
                  : `Publié le ${dateCourte(ligne.publie_le)} : visible par l'étudiant·e.`}
            </p>
          )}
          <FormEpreuve
            etudiantId={etudiant.id}
            annee={annee}
            epreuve={epreuve.id}
            type={epreuve.type}
            date={r?.date_rdv ?? null}
            note={ligne?.note ?? null}
            commentaire={ligne?.commentaire ?? ""}
            criteres={epreuve.criteres}
            malus={epreuve.malus}
            saisie={lireSaisie(ligne?.grille, epreuve.criteres, epreuve.malus)}
          />
        </>
      ) : ligne?.publie_le && ligne.note_publiee !== null ? (
        <div className="space-y-2 text-sm">
          <p className="text-2xl font-semibold tabular-nums">{formatNote(ligne.note_publiee)}</p>
          {r?.date_rdv && <p className="text-xs text-muted">Rendez-vous du {dateCourte(r.date_rdv)}</p>}
          {ligne.commentaire_publie && <p className="whitespace-pre-wrap">{ligne.commentaire_publie}</p>}
        </div>
      ) : (
        <p className="text-sm text-muted">Pas encore de note publiée.</p>
      )}
      {!enseignant && epreuve.criteres.length > 0 && (
        <details className="mt-3 text-sm">
          <summary className="cursor-pointer text-xs font-medium text-primary">Grille d&apos;évaluation</summary>
          <div className="mt-2">
            <DetailGrille criteres={epreuve.criteres} />
          </div>
        </details>
      )}
    </Carte>
  );
}

export async function VueSuivi({ donnees, annee }: { donnees: DonneesPortfolio; annee: AnneeBUT }) {
  const { etudiant } = donnees;
  const enseignant = donnees.droits.evaluer;
  const epreuves = epreuvesDe(notationCourante(), annee);
  const annuelles = epreuvesAnnuelles(epreuves);
  const parComp = epreuveCompetence(epreuves);
  return (
    <div className="space-y-6">
      {annuelles.length > 0 && (
        <div className="grid gap-6 lg:grid-cols-2">
          {annuelles.map((e) => (
            <CarteEpreuve key={e.id} donnees={donnees} annee={annee} epreuves={epreuves} epreuve={e} />
          ))}
        </div>
      )}
      {parComp && (
        <p className="rounded-lg border border-line bg-surface px-4 py-3 text-sm text-muted">
          <strong className="text-foreground">{parComp.libelle}</strong> ({formatPoids(parComp.poids)}) : noté compétence par compétence, dans l&apos;onglet
          de chaque compétence.{parComp.periode && ` ${parComp.periode}.`}
        </p>
      )}

      <section className="space-y-2">
        <h2 className="text-base font-semibold">Notes finales par compétence · BUT{annee}</h2>
        <SyntheseNotes donnees={donnees} annee={annee} publie={!enseignant} />
        {enseignant && (
          <div className="pt-2">
            <FormPublierAnnee etudiantId={etudiant.id} annee={annee} enAttente={notesEnAttente(donnees, annee)} />
          </div>
        )}
      </section>
    </div>
  );
}

// Brouillons publiables d'une année : évaluations (notées si l'année a une épreuve par compétence),
// rendez-vous et épreuves uniques modifiés.
function notesEnAttente(donnees: DonneesPortfolio, annee: number) {
  const epreuves = epreuvesDe(notationCourante(), annee);
  const noteDemandee = !!epreuveCompetence(epreuves);
  const globales = epreuves.filter((e) => e.type === "globale").map((e) => e.id);
  return (
    donnees.evaluations.filter((e) => e.annee === annee && e.niveau !== "non_evalue" && (!noteDemandee || e.note !== null) && brouillonNonPublie(e)).length +
    donnees.rendezVous.filter((r) => r.annee === annee && rendezVousNonPublie(r)).length +
    donnees.notesEpreuves.filter((n) => n.annee === annee && globales.includes(n.epreuve) && noteEpreuveNonPubliee(n)).length
  );
}

// ---------- Portfolio complet ----------

export async function VueComplete({ donnees, anneeMax }: { donnees: DonneesPortfolio; anneeMax: AnneeBUT }) {
  const { etudiant, presentation } = donnees;
  const annees = ([1, 2, 3] as AnneeBUT[]).filter((a) => a <= anneeMax);
  const { evaluer: enseignant, externe, pair } = donnees.droits;
  const depotsPublies = depotsPublieSet(donnees.depots);
  const presentationVisible = !externe || !!presentation?.publie_le;
  return (
    <div className="space-y-6">
      {!pair && (
      <div className="no-print flex flex-wrap items-center justify-between gap-3 rounded-xl border border-line bg-surface p-4">
        <p className="text-sm text-muted">
          Le PDF réunit la présentation, les argumentaires, les évaluations publiées et toutes les traces, dans l&apos;ordre des compétences.
        </p>
        <div className="flex gap-2">
          <a href={`/export/${etudiant.id}?apercu`} target="_blank" className="rounded-md border border-line px-4 py-2 text-sm hover:bg-background">
            Ouvrir
          </a>
          <a href={`/export/${etudiant.id}`} className="rounded-md bg-primary px-4 py-2 text-sm font-medium text-white hover:opacity-90">
            Télécharger le portfolio (PDF)
          </a>
        </div>
      </div>
      )}

      <Carte>
        <h2 className="text-xl font-semibold">
          {etudiant.prenom} {etudiant.nom}
        </h2>
        <p className="text-sm text-muted">
          BUT{anneeMax} GEA · parcours {infosParcours(donnees.ref, etudiant.parcours).code} · {etudiant.email}
        </p>
        {!presentationVisible ? (
          <p className="mt-4 text-sm text-muted">Brouillon non publié : l&apos;étudiant·e n&apos;a pas encore partagé sa présentation.</p>
        ) : presentation ? (
          <div className="mt-4 grid gap-4 text-sm leading-relaxed sm:grid-cols-2">
            <p className="whitespace-pre-wrap">{presentation.texte}</p>
            <div>
              <h3 className="mb-1 font-medium">Projet professionnel</h3>
              <p className="whitespace-pre-wrap">{presentation.projet_pro}</p>
            </div>
          </div>
        ) : (
          <p className="mt-4 text-sm text-muted">Présentation non renseignée.</p>
        )}
      </Carte>

      {annees.map((annee) => (
        <section key={annee} className="space-y-4">
          <div className="flex flex-wrap items-end justify-between gap-3 border-b border-line pb-2">
            <h2 className="text-lg font-semibold">BUT{annee}</h2>
            {enseignant && (
              <FormPublierAnnee
                etudiantId={etudiant.id}
                annee={annee}
                enAttente={notesEnAttente(donnees, annee)}
              />
            )}
          </div>
          {competencesDeLAnnee(donnees.ref, annee, donnees.etudiant.parcours).map((c) => {
            const visible = !externe || depotsPublies.has(cleDepot(annee, c.code));
            const arg = visible ? donnees.argumentaires.find((a) => a.annee === annee && a.competence === c.code) : undefined;
            const traces = visible ? donnees.traces.filter((t) => t.annee === annee && t.competence === c.code) : [];
            // Le pair évaluateur ne voit pas les évaluations ni les notes des enseignant·e·s.
            const ev = pair ? undefined : donnees.evaluations.find((e) => e.annee === annee && e.competence === c.code);
            const couleur = couleurCompetence(c.code);
            return (
              <article key={c.code} className="break-inside-avoid rounded-xl border border-line bg-surface p-5">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div>
                    <div className={`text-xs font-semibold uppercase ${couleur.texte}`}>
                      {c.code} · Niveau {c.niveaux[annee]!.niveau} — {c.niveaux[annee]!.libelle}
                    </div>
                    <h3 className="font-semibold">{c.intitule}</h3>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    {enseignant && ev && ev.niveau !== "non_evalue" && brouillonNonPublie(ev) && (
                      <span className="rounded-full border border-dashed border-slate-300 px-2.5 py-0.5 text-xs text-muted">
                        Brouillon : {libelleEvaluation(ev.niveau)}
                        {ev.note !== null && ` · ${formatNote(ev.note)}`}
                      </span>
                    )}
                    <BadgeEvaluation niveau={ev?.niveau_publie ?? "non_evalue"} note={ev?.note_publiee} />
                  </div>
                </div>
                {!visible ? (
                  <p className="mt-3 text-sm text-muted">Brouillon non publié : l&apos;étudiant·e n&apos;a pas encore partagé ce dépôt.</p>
                ) : (
                  <>
                    <div className="mt-3 text-sm leading-relaxed">
                      {arg?.texte ? <p className="whitespace-pre-wrap">{arg.texte}</p> : <p className="text-muted">Aucun argumentaire.</p>}
                    </div>
                    <div className="mt-3">
                      <div className="mb-1 text-xs font-medium uppercase text-muted">Traces</div>
                      {traces.length ? (
                        <ul className="space-y-1 text-sm">
                          {traces.map((t) => (
                            <li key={t.id}>
                              <a href={`/fichiers/${t.id}`} target="_blank" className="text-primary hover:underline">
                                {t.titre}
                              </a>
                              {t.description && <span className="text-muted"> — {t.description}</span>}
                              {(acsDeTrace(t).length > 0 || t.date_realisation) && (
                                <span className="text-xs text-muted">
                                  {" "}
                                  · {[t.date_realisation && dateCourte(t.date_realisation), acsDeTrace(t).join(", ")].filter(Boolean).join(" · ")}
                                </span>
                              )}
                            </li>
                          ))}
                        </ul>
                      ) : (
                        <p className="text-sm text-muted">Aucune trace.</p>
                      )}
                    </div>
                  </>
                )}
                {ev?.publiee_le && ev.commentaire_publie && (
                  <div className="mt-3 rounded-md bg-background p-3 text-sm">
                    <span className="font-medium">Commentaire de l&apos;enseignant·e : </span>
                    {ev.commentaire_publie}
                  </div>
                )}
              </article>
            );
          })}
          {!pair && (
            <div className="space-y-2 break-inside-avoid">
              <h3 className="text-sm font-semibold">Notes de l&apos;année et notes finales · BUT{annee}</h3>
              <SyntheseNotes donnees={donnees} annee={annee} publie />
            </div>
          )}
        </section>
      ))}

      {donnees.droits.enseignant && (
        <Carte titre="Journal complet des dépôts et modifications" className="no-print text-sm">
          <Journal entrees={donnees.journal} />
        </Carte>
      )}
    </div>
  );
}

// ---------- Journal ----------

export function Journal({
  entrees,
  sansCompetence = false,
  avecEtudiant = false,
}: {
  entrees: (EntreeJournal & { acteur_nom: string; acteur_role: string; etudiant_nom?: string })[];
  sansCompetence?: boolean;
  avecEtudiant?: boolean;
}) {
  if (entrees.length === 0) return <p className="text-muted">Aucune activité.</p>;
  return (
    <ol className="space-y-2.5">
      {entrees.map((e) => {
        const parEnseignant = e.acteur_role !== "etudiant";
        return (
          <li key={e.id} className="flex gap-2.5">
            <span className={`mt-1.5 h-2 w-2 shrink-0 rounded-full ${parEnseignant ? "bg-primary" : e.competence ? couleurCompetence(e.competence).pastille : "bg-slate-400"}`} />
            <div className="min-w-0">
              <div>
                <span className="font-medium">{avecEtudiant && !parEnseignant ? e.etudiant_nom : e.acteur_nom}</span>{" "}
                {LIBELLES_JOURNAL[e.type] ?? e.type}
                {!sansCompetence && e.competence && (
                  <span className="text-muted">
                    {" "}
                    · {e.competence} BUT{e.annee}
                  </span>
                )}
                {avecEtudiant && parEnseignant && <span className="text-muted"> · {e.etudiant_nom}</span>}
              </div>
              <div className="text-xs text-muted">
                {e.detail && <span>{e.detail} · </span>}
                {dateRelative(e.cree_le)}
              </div>
            </div>
          </li>
        );
      })}
    </ol>
  );
}
