import Link from "next/link";
import { redirect } from "next/navigation";
import { EnTete } from "@/components/EnTete";
import { BadgeEvaluation } from "@/components/portfolio";
import { getDepots, getEvaluationsPairs, listerPortfoliosAEvaluer, referentielDe } from "@/lib/db";
import { cleDepot, couleurCompetence, depotsPublieSet } from "@/lib/affichage";
import { competencesDeLAnnee, estAnneeBUT } from "@/lib/referentiel";
import { utilisateurCourant } from "@/lib/session";

// Accueil de l'étudiant·e évaluateur·rice (ex. BUT3 GPRH) : les portfolios qui lui sont confiés,
// compétence par compétence (publiée ou non, déjà évaluée ou non).
export default async function EvaluationPairs() {
  const u = await utilisateurCourant();
  if (!u) redirect("/connexion");
  if (u.role !== "etudiant" || !u.evaluateur) redirect("/");
  const etudiants = await listerPortfoliosAEvaluer(u.id);
  const lignes = await Promise.all(
    etudiants.map(async (e) => {
      const annee = estAnneeBUT(e.annee_but ?? 1) ? ((e.annee_but ?? 1) as 1 | 2 | 3) : 1;
      const publies = depotsPublieSet(await getDepots(e.id));
      const evals = await getEvaluationsPairs(e.id);
      const competences = competencesDeLAnnee(referentielDe(e), annee, e.parcours).map((c) => ({
        c,
        publie: publies.has(cleDepot(annee, c.code)),
        evaluation: evals.find((x) => x.annee === annee && x.competence === c.code),
      }));
      return { e, annee, competences };
    }),
  );
  const aFaire = lignes.flatMap((l) => l.competences).filter((x) => x.publie && !x.evaluation).length;

  return (
    <>
      <EnTete utilisateur={u} />
      <main className="mx-auto w-full max-w-5xl flex-1 px-4 py-6 sm:px-6">
        <h1 className="text-2xl font-semibold">Portfolios à évaluer</h1>
        <p className="mb-5 max-w-3xl text-sm text-muted">
          En tant qu&apos;étudiant·e évaluateur·rice, vous lisez les dépôts publiés des portfolios qui vous sont confiés et donnez, pour chaque
          compétence, un niveau et un commentaire (sans note). L&apos;étudiant·e et son référent·e les lisent ; vous ne voyez pas leurs notes.
        </p>
        <div className="mb-5 grid grid-cols-2 gap-3 sm:grid-cols-3">
          <div className="rounded-xl border border-line bg-surface p-4">
            <div className="text-2xl font-semibold">{etudiants.length}</div>
            <div className="text-xs text-muted">portfolio{etudiants.length > 1 ? "s" : ""} confié{etudiants.length > 1 ? "s" : ""}</div>
          </div>
          <div className={`rounded-xl border p-4 ${aFaire ? "border-amber-200 bg-amber-50" : "border-line bg-surface"}`}>
            <div className={`text-2xl font-semibold ${aFaire ? "text-amber-800" : ""}`}>{aFaire}</div>
            <div className="text-xs text-muted">dépôt{aFaire > 1 ? "s" : ""} publié{aFaire > 1 ? "s" : ""} à évaluer</div>
          </div>
        </div>

        {lignes.length === 0 ? (
          <p className="rounded-xl border border-line bg-surface p-6 text-sm text-muted">Aucun portfolio ne vous est confié pour l&apos;instant.</p>
        ) : (
          <ul className="space-y-3">
            {lignes.map(({ e, annee, competences }) => (
              <li key={e.id} className="rounded-xl border border-line bg-surface p-4">
                <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <Link href={`/portfolio/${e.id}?annee=${annee}&onglet=presentation`} className="font-medium hover:text-primary hover:underline">
                      {e.prenom} {e.nom}
                    </Link>
                    <span className="ml-2 text-xs text-muted">
                      BUT{annee}
                      {e.groupe && ` · ${e.groupe}`}
                    </span>
                  </div>
                  <Link href={`/portfolio/${e.id}?annee=${annee}&onglet=complet`} className="text-sm text-primary hover:underline">
                    Lire le portfolio complet →
                  </Link>
                </div>
                <div className="flex flex-wrap gap-2">
                  {competences.map(({ c, publie, evaluation }) => (
                    <Link
                      key={c.code}
                      href={`/portfolio/${e.id}?annee=${annee}&onglet=${c.code}`}
                      className={`flex min-w-[150px] flex-col gap-1 rounded-lg border px-3 py-2 text-sm hover:ring-2 hover:ring-primary/30 ${
                        publie ? "border-line" : "border-dashed border-slate-200"
                      }`}
                    >
                      <span className="flex items-center gap-1.5 font-medium">
                        <span className={`h-2 w-2 rounded-full ${couleurCompetence(c.code).pastille}`} />
                        {c.code} · {c.nomCourt}
                      </span>
                      {evaluation ? (
                        <BadgeEvaluation niveau={evaluation.niveau} compact />
                      ) : publie ? (
                        <span className="text-xs font-medium text-amber-700">À évaluer</span>
                      ) : (
                        <span className="text-xs text-muted">Pas encore publié</span>
                      )}
                    </Link>
                  ))}
                </div>
              </li>
            ))}
          </ul>
        )}
      </main>
    </>
  );
}
