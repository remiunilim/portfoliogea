import Link from "next/link";
import { redirect } from "next/navigation";
import { EnTete } from "@/components/EnTete";
import { FormNouveauReferentiel, FormPnParAnnee } from "@/components/referentiels";
import { compterEtudiantsParReferentiel, dateMajReferentiels, pnParAnnee, tousLesReferentiels } from "@/lib/db";
import { dateCourte } from "@/lib/affichage";
import { estAdmin, utilisateurCourant } from "@/lib/session";

// Référentiels de compétences (administrateur) : une version par programme national (PN), avec ses
// compétences, composantes essentielles, AC et grilles d'évaluation ; et la version attribuée aux
// nouveaux comptes de chaque année de BUT.
export default async function Referentiels() {
  const u = await utilisateurCourant();
  if (!u) redirect("/connexion");
  if (!estAdmin(u)) redirect("/");
  const referentiels = tousLesReferentiels();
  const effectifs = await compterEtudiantsParReferentiel();
  const majs = await dateMajReferentiels();
  const pn = await pnParAnnee();
  const options = referentiels.map((r) => ({ code: r.code, libelle: r.libelle }));

  return (
    <>
      <EnTete utilisateur={u} />
      <main className="mx-auto w-full max-w-5xl flex-1 px-4 py-6 sm:px-6">
        <h1 className="text-2xl font-semibold">Référentiels et grilles d&apos;évaluation</h1>
        <p className="mb-6 max-w-3xl text-sm text-muted">
          Chaque version correspond à un programme national (PN) : intitulés des compétences, composantes essentielles, apprentissages
          critiques par année et grilles d&apos;évaluation. Chaque étudiant·e garde la version de son entrée en formation jusqu&apos;au BUT3 :
          à l&apos;arrivée d&apos;un nouveau PN, les BUT2 et BUT3 conservent l&apos;ancien, seuls les nouveaux BUT1 prennent le nouveau.
        </p>

        <section className="mb-6 overflow-hidden rounded-xl border border-line bg-surface">
          <h2 className="border-b border-line px-5 py-3 text-base font-semibold">Versions</h2>
          <ul className="divide-y divide-line">
            {referentiels.map((r) => {
              const nbCompetences = r.tronc.length + r.parcours.reduce((s, p) => s + p.competences.length, 0);
              const nbGrilles = [...r.tronc, ...r.parcours.flatMap((p) => p.competences)].filter((c) => c.grille?.length).length;
              const annees = ([1, 2, 3] as const).filter((a) => pn[a] === r.code);
              return (
                <li key={r.code} className="flex flex-wrap items-center gap-3 px-5 py-3 text-sm">
                  <div className="min-w-0 flex-1">
                    <Link href={`/admin/referentiels/${encodeURIComponent(r.code)}`} className="font-medium hover:text-primary hover:underline">
                      {r.libelle}
                    </Link>
                    <div className="text-xs text-muted">
                      {r.code} · {r.parcours.length} parcours · {nbCompetences} compétences · {nbGrilles} grille{nbGrilles > 1 ? "s" : ""} d&apos;évaluation
                      {majs.get(r.code) && ` · modifié le ${dateCourte(majs.get(r.code)!)}`}
                    </div>
                  </div>
                  <span className="rounded-full bg-background px-2.5 py-0.5 text-xs">
                    {effectifs.get(r.code) ?? 0} étudiant·e{(effectifs.get(r.code) ?? 0) > 1 ? "s" : ""}
                  </span>
                  {annees.length > 0 && (
                    <span className="rounded-full bg-primary-soft px-2.5 py-0.5 text-xs text-primary">
                      nouveaux comptes : {annees.map((a) => `BUT${a}`).join(", ")}
                    </span>
                  )}
                  <Link href={`/admin/referentiels/${encodeURIComponent(r.code)}`} className="rounded-md border border-line px-3 py-1.5 hover:bg-primary-soft">
                    Paramétrer
                  </Link>
                </li>
              );
            })}
          </ul>
        </section>

        <section className="mb-6 rounded-xl border border-line bg-surface p-5">
          <h2 className="mb-1 text-base font-semibold">Version attribuée aux nouveaux comptes</h2>
          <p className="mb-4 text-sm text-muted">
            S&apos;applique aux étudiant·e·s créé·e·s désormais (import, ajout, inscription), selon leur année. Les comptes existants ne changent
            pas : le passage d&apos;année conserve la version de chacun·e. Exemple à la rentrée du nouveau PN : BUT1 → nouveau PN, BUT2 et BUT3 →
            ancien PN ; l&apos;année suivante, BUT2 passe aussi au nouveau PN.
          </p>
          <FormPnParAnnee referentiels={options} valeurs={pn} />
        </section>

        <section className="rounded-xl border border-line bg-surface p-5">
          <h2 className="mb-1 text-base font-semibold">Nouvelle version (nouveau PN)</h2>
          <p className="mb-4 text-sm text-muted">
            Partez d&apos;une copie de la version actuelle, puis modifiez ce qui change. La version copiée reste intacte pour les étudiant·e·s qui la
            suivent.
          </p>
          <FormNouveauReferentiel referentiels={options} />
        </section>
      </main>
    </>
  );
}
