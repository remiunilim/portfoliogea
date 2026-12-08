import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { EnTete } from "@/components/EnTete";
import { MarqueurConsultation } from "@/components/formulaires";
import { IconeBulle, VueCompetence, VueComplete, VuePresentation, VueSuivi, type DonneesPortfolio } from "@/components/portfolio";
import {
  ANNEE_PRESENTATION,
  getArgumentaires,
  getCommentaires,
  getDepots,
  dateLimiteArgumentaires,
  getRendezVous,
  getNotesEpreuves,
  getDerniereConsultation,
  getDernieresModifsEtudiant,
  getEvaluations,
  getJournal,
  getPresentation,
  getTraces,
  getUtilisateur,
  getEvaluationsPairs,
  acsDeTrace,
  referentielDe,
} from "@/lib/db";
import { estEnseignant, estEvaluateurPair, peutConsulter, peutModifier, suitEtudiant, utilisateurCourant } from "@/lib/session";
import { ANNEES, competencesDeLAnnee, estAnneeBUT, infosParcours, parcoursEstConfigure, type AnneeBUT } from "@/lib/referentiel";
import { cleDepot, couleurCompetence, depotsPublieSet, journalVisible } from "@/lib/affichage";

export default async function PagePortfolio(props: PageProps<"/portfolio/[etudiantId]">) {
  const { etudiantId } = await props.params;
  const recherche = await props.searchParams;
  const u = await utilisateurCourant();
  if (!u) redirect("/connexion");
  const etudiant = await getUtilisateur(etudiantId);
  if (!etudiant || etudiant.role !== "etudiant") notFound();
  if (!(await peutConsulter(u, etudiantId))) redirect("/");

  const referent = etudiant.referent_id ? await getUtilisateur(etudiant.referent_id) : undefined;
  const anneeMax = (etudiant.annee_but ?? 1) as AnneeBUT;
  const anneeDemandee = Number(recherche.annee);
  const annee: AnneeBUT = estAnneeBUT(anneeDemandee) && anneeDemandee <= anneeMax ? anneeDemandee : anneeMax;
  const ongletDemande = typeof recherche.onglet === "string" ? recherche.onglet : "presentation";
  const ref = referentielDe(etudiant);
  const competences = competencesDeLAnnee(ref, annee, etudiant.parcours);
  const parcours = infosParcours(ref, etudiant.parcours);

  const enseignant = estEnseignant(u);
  const droits = {
    externe: u.id !== etudiantId,
    enseignant,
    evaluer: await suitEtudiant(u, etudiantId),
    pair: await estEvaluateurPair(u, etudiantId),
  };
  // Le pair évaluateur n'a pas accès aux notes ni aux rendez-vous de suivi.
  const onglet = droits.pair && ongletDemande === "suivi" ? "presentation" : ongletDemande;
  const competenceActive = competences.find((c) => c.code === onglet);
  const derniereVisite = enseignant ? await getDerniereConsultation(u.id, etudiantId) : null;
  const presentation = await getPresentation(etudiantId);
  const depots = await getDepots(etudiantId);
  const depotsPublies = depotsPublieSet(depots);
  const donnees: DonneesPortfolio = {
    etudiant,
    presentation,
    argumentaires: await getArgumentaires(etudiantId),
    traces: await getTraces(etudiantId),
    evaluations: await getEvaluations(etudiantId),
    rendezVous: await getRendezVous(etudiantId),
    notesEpreuves: await getNotesEpreuves(etudiantId),
    depots,
    commentaires: await getCommentaires(etudiantId),
    journal: enseignant
      ? journalVisible(await getJournal({ etudiantId, limite: 200 }), depotsPublies, !!presentation?.publie_le)
      : [],
    modifsEtudiant: await getDernieresModifsEtudiant(etudiantId),
    derniereVisite,
    ref,
    evaluationsPairs: await getEvaluationsPairs(etudiantId),
    droits,
    dateLimiteArgumentaires: await dateLimiteArgumentaires(),
  };

  // Tant que le dépôt n'est pas publié par l'étudiant·e, le référent ne doit rien en voir : les
  // indicateurs (pastille d'onglet, badge « Nouveau ») reflètent l'état publié, pas le brouillon réel.
  const etatCellule = (a: number, code: string) => {
    if (droits.externe && !depotsPublies.has(cleDepot(a, code))) return "vide";
    const arg = donnees.argumentaires.find((x) => x.annee === a && x.competence === code)?.texte.trim();
    const nb = donnees.traces.filter((t) => t.annee === a && t.competence === code).length;
    return arg && nb ? "complet" : arg || nb ? "partiel" : "vide";
  };
  const estNouveau = (a: number, code: string) => {
    if (!droits.evaluer || !depotsPublies.has(cleDepot(a, code))) return false;
    const modif = donnees.modifsEtudiant.get(`${a}-${code}`);
    return !!modif && (!derniereVisite || modif > derniereVisite);
  };
  // Sections où l'étudiant·e a un commentaire non lu : une bulle rouge sur l'onglet correspondant.
  // Traces déposées avant l'obligation des AC et de la date : l'étudiant·e est invité·e à les compléter.
  const tracesACompleter = donnees.traces.filter((t) => acsDeTrace(t).length === 0 || !t.date_realisation);
  const commentaireNonLu = (a: number, section: string) =>
    !droits.externe && donnees.commentaires.some((c) => c.annee === a && c.section === section && !c.lu_le);
  const lien = (params: { annee?: number; onglet?: string }) =>
    `/portfolio/${etudiantId}?annee=${params.annee ?? annee}&onglet=${params.onglet ?? onglet}`;

  return (
    <>
      <EnTete utilisateur={u} />
      {droits.evaluer && <MarqueurConsultation etudiantId={etudiantId} />}
      <main className="mx-auto w-full max-w-7xl flex-1 px-4 py-6 sm:px-6">
        {enseignant && (
          <Link
            href={`/enseignant?promo=${anneeMax}${droits.evaluer ? "" : "&tous=1"}`}
            className="no-print mb-3 inline-block text-sm text-primary hover:underline"
          >
            ← Tableau de la promotion BUT{anneeMax}
          </Link>
        )}
        {droits.pair && (
          <Link href="/evaluation-pairs" className="no-print mb-3 inline-block text-sm text-primary hover:underline">
            ← Portfolios à évaluer
          </Link>
        )}
        {enseignant && !droits.evaluer && (
          <p className="no-print mb-3 rounded-lg border border-line bg-surface px-4 py-2 text-sm text-muted">
            Consultation : vous n&apos;êtes pas le ou la référent·e de cet·te étudiant·e. Vous voyez ce qu&apos;il ou elle a publié, sans pouvoir évaluer.
          </p>
        )}

        <div className="no-print mb-5 flex flex-wrap items-end justify-between gap-4">
          <div>
            <h1 className="text-2xl font-semibold">
              {u.id === etudiantId ? "Mon portfolio" : `Portfolio de ${etudiant.prenom} ${etudiant.nom}`}
            </h1>
            <p className="text-sm text-muted">
              {[
                `BUT${anneeMax} GEA`,
                parcoursEstConfigure(ref, etudiant.parcours)
                  ? `parcours ${parcours.code} (${parcours.intitule})`
                  : `parcours ${etudiant.parcours} (référentiel non configuré : ${parcours.code} affiché)`,
                etudiant.groupe,
                `référent·e : ${referent ? `${referent.prenom} ${referent.nom}` : "non affecté"}`,
                droits.pair ? null : ref.libelle,
              ]
                .filter(Boolean)
                .join(" · ")}
            </p>
          </div>
          <div className="flex items-center gap-1 rounded-lg border border-line bg-surface p-1" aria-label="Année de BUT">
            {ANNEES.map((a) => {
              const accessible = a <= anneeMax;
              const actif = a === annee;
              return accessible ? (
                <Link
                  key={a}
                  href={lien({ annee: a, onglet: ["presentation", "complet", "suivi"].includes(onglet) ? onglet : "presentation" })}
                  className={`rounded-md px-3 py-1.5 text-sm font-medium ${actif ? "bg-primary text-white" : "hover:bg-primary-soft"}`}
                >
                  BUT{a}
                  {a < anneeMax && <span className={`ml-1 text-xs ${actif ? "text-white/80" : "text-muted"}`}>(historique)</span>}
                </Link>
              ) : (
                <span key={a} className="cursor-not-allowed rounded-md px-3 py-1.5 text-sm text-slate-400" title="Année pas encore commencée">
                  BUT{a}
                </span>
              );
            })}
          </div>
        </div>

        {!droits.externe && tracesACompleter.length > 0 && (
          <div className="no-print mb-4 rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900">
            <strong>
              {tracesACompleter.length} trace{tracesACompleter.length > 1 ? "s" : ""} à compléter
            </strong>{" "}
            : indiquez les apprentissages critiques couverts et la date de réalisation (bouton « Modifier / remplacer » sous la trace).{" "}
            {[...new Set(tracesACompleter.map((t) => `${t.annee}-${t.competence}`))].map((cle, i) => {
              const [a, code] = cle.split("-");
              return (
                <span key={cle}>
                  {i > 0 && " · "}
                  <Link href={lien({ annee: Number(a), onglet: code })} className="font-medium underline">
                    {code} BUT{a}
                  </Link>
                </span>
              );
            })}
          </div>
        )}

        {peutModifier(u, etudiantId) && annee < anneeMax && competenceActive && (
          <div className="no-print mb-4 rounded-lg border border-sky-200 bg-sky-50 px-4 py-2 text-sm text-sky-900">
            Vous complétez l&apos;historique de votre BUT{annee}. Ces dépôts restent rattachés au niveau de compétence de BUT{annee}.
          </div>
        )}

        {/* Les onglets passent à la ligne plutôt que de défiler : pas de barre de défilement. */}
        <nav className="no-print mb-6 flex flex-wrap gap-x-1 border-b border-line" aria-label="Onglets du portfolio">
          <Onglet href={lien({ onglet: "presentation" })} actif={onglet === "presentation"}>
            Présentation
            {commentaireNonLu(ANNEE_PRESENTATION, "presentation") && <PastilleCommentaire />}
          </Onglet>
          {competences.map((c) => {
            const etat = etatCellule(annee, c.code);
            return (
              <Onglet key={c.code} href={lien({ onglet: c.code })} actif={onglet === c.code}>
                <span className={`h-2 w-2 rounded-full ${couleurCompetence(c.code).pastille}`} />
                {c.code} · {c.nomCourt}
                <span
                  title={etat === "complet" ? "Argumentaire et trace déposés" : etat === "partiel" ? "Dépôt incomplet" : "Rien déposé"}
                  className={`text-xs ${etat === "complet" ? "text-emerald-600" : etat === "partiel" ? "text-amber-600" : "text-slate-300"}`}
                >
                  {etat === "complet" ? "●" : etat === "partiel" ? "◐" : "○"}
                </span>
                {commentaireNonLu(annee, c.code) && <PastilleCommentaire />}
                {estNouveau(annee, c.code) && (
                  <span className="rounded bg-rose-600 px-1.5 text-[10px] font-semibold uppercase text-white">Nouveau</span>
                )}
              </Onglet>
            );
          })}
          {!droits.pair && (
            <Onglet href={lien({ onglet: "suivi" })} actif={onglet === "suivi"}>
              Suivi et notes
            </Onglet>
          )}
          <Onglet href={lien({ onglet: "complet" })} actif={onglet === "complet"}>
            Portfolio complet
          </Onglet>
        </nav>

        {competenceActive ? (
          <VueCompetence
            key={`${annee}-${competenceActive.code}`}
            donnees={donnees}
            utilisateur={u}
            annee={annee}
            competence={competenceActive}
          />
        ) : onglet === "complet" ? (
          <VueComplete donnees={donnees} anneeMax={anneeMax} />
        ) : onglet === "suivi" ? (
          <VueSuivi donnees={donnees} annee={annee} />
        ) : (
          <VuePresentation donnees={donnees} utilisateur={u} />
        )}
      </main>
    </>
  );
}

function Onglet({ href, actif, children }: { href: string; actif: boolean; children: React.ReactNode }) {
  return (
    <Link
      href={href}
      aria-current={actif ? "page" : undefined}
      className={`-mb-px flex shrink-0 items-center gap-1.5 border-b-2 px-2.5 py-2.5 text-[13px] font-medium ${
        actif ? "border-primary text-primary" : "border-transparent text-muted hover:text-foreground"
      }`}
    >
      {children}
    </Link>
  );
}

function PastilleCommentaire() {
  return (
    <span title="Nouveau commentaire de votre référent·e" className="inline-flex items-center rounded-full bg-rose-600 p-1 text-white">
      <IconeBulle className="h-2.5 w-2.5" />
    </span>
  );
}
