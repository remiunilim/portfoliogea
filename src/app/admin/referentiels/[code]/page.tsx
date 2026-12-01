import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { EnTete } from "@/components/EnTete";
import {
  AjoutCompetence,
  BoutonSupprimerCompetence,
  FormAjoutParcours,
  FormCompetence,
  FormLibelleReferentiel,
  FormParcours,
  FormSupprimerReferentiel,
} from "@/components/referentiels";
import { compterEtudiantsParReferentiel, referentielDe, referentielExiste } from "@/lib/db";
import { couleurCompetence } from "@/lib/affichage";
import { ANNEES, totalPointsGrille, type Competence } from "@/lib/referentiel";
import { estAdmin, utilisateurCourant } from "@/lib/session";

// Paramétrage d'une version du référentiel : tronc commun, parcours et leurs compétences.
export default async function ParametrageReferentiel(props: PageProps<"/admin/referentiels/[code]">) {
  const u = await utilisateurCourant();
  if (!u) redirect("/connexion");
  if (!estAdmin(u)) redirect("/");
  const { code: codeBrut } = await props.params;
  const code = decodeURIComponent(codeBrut);
  if (!referentielExiste(code)) notFound();
  const ref = referentielDe(code);
  const nbEtudiants = (await compterEtudiantsParReferentiel()).get(code) ?? 0;
  const sections = [
    { id: "tronc", titre: "Tronc commun", intitule: "Compétences communes à tous les parcours", competences: ref.tronc },
    ...ref.parcours.map((p) => ({ id: p.code, titre: `Parcours ${p.code}`, intitule: p.intitule, competences: p.competences })),
  ];

  return (
    <>
      <EnTete utilisateur={u} />
      <main className="mx-auto w-full max-w-6xl flex-1 px-4 py-6 sm:px-6">
        <Link href="/admin/referentiels" className="mb-3 inline-block text-sm text-primary hover:underline">
          ← Référentiels et grilles
        </Link>
        <div className="mb-4 flex flex-wrap items-end justify-between gap-3">
          <div>
            <h1 className="text-2xl font-semibold">{ref.libelle}</h1>
            <p className="text-sm text-muted">
              {ref.code} · suivi par {nbEtudiants} étudiant·e{nbEtudiants > 1 ? "s" : ""}
            </p>
          </div>
        </div>

        {nbEtudiants > 0 && (
          <p className="mb-5 rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900">
            Des étudiant·e·s suivent cette version. Leurs dépôts suivent vos modifications : un code de compétence renommé est reporté sur
            leurs dépôts, et les AC cochés sur leurs traces suivent les AC déplacés ou reformulés. Un AC supprimé est décoché ; retirer une
            compétence masque les dépôts faits dessus. Pour un nouveau programme, créez plutôt une nouvelle version.
          </p>
        )}

        <nav className="mb-6 flex flex-wrap gap-2 text-sm" aria-label="Sections du référentiel">
          {sections.map((s) => (
            <a key={s.id} href={`#section-${s.id}`} className="rounded-full border border-line bg-surface px-3 py-1 hover:bg-primary-soft">
              {s.titre} <span className="text-muted">({s.competences.length})</span>
            </a>
          ))}
          <a href="#version" className="rounded-full border border-line bg-surface px-3 py-1 hover:bg-primary-soft">
            Réglages de la version
          </a>
        </nav>

        <div className="space-y-8">
          {sections.map((s) => (
            <section key={s.id} id={`section-${s.id}`} className="scroll-mt-4 space-y-3">
              <div className="border-b border-line pb-2">
                <h2 className="text-lg font-semibold">{s.titre}</h2>
                {s.id === "tronc" ? (
                  <p className="text-sm text-muted">{s.intitule}</p>
                ) : (
                  <div className="mt-2">
                    <FormParcours refCode={ref.code} code={s.id} intitule={s.intitule} supprimable={nbEtudiants === 0} />
                  </div>
                )}
              </div>
              {s.competences.map((c) => (
                <CarteCompetence key={c.code} refCode={ref.code} section={s.id} competence={c} />
              ))}
              {s.competences.length === 0 && <p className="text-sm text-muted">Aucune compétence pour l&apos;instant.</p>}
              <AjoutCompetence refCode={ref.code} section={s.id} />
            </section>
          ))}

          <section className="rounded-xl border border-line bg-surface p-5">
            <h2 className="mb-1 text-base font-semibold">Ajouter un parcours</h2>
            <p className="mb-3 text-sm text-muted">Pour un autre département ou un parcours nouvellement ouvert.</p>
            <FormAjoutParcours refCode={ref.code} />
          </section>

          <section id="version" className="scroll-mt-4 space-y-4 rounded-xl border border-line bg-surface p-5">
            <h2 className="text-base font-semibold">Réglages de la version</h2>
            <FormLibelleReferentiel code={ref.code} libelle={ref.libelle} />
            <FormSupprimerReferentiel code={ref.code} nbEtudiants={nbEtudiants} />
          </section>
        </div>
      </main>
    </>
  );
}

function CarteCompetence({ refCode, section, competence: c }: { refCode: string; section: string; competence: Competence }) {
  const nbAc = ANNEES.reduce((s, a) => s + (c.niveaux[a]?.apprentissagesCritiques.length ?? 0), 0);
  const annees = ANNEES.filter((a) => c.niveaux[a]).map((a) => `BUT${a}`);
  return (
    <details className="group rounded-xl border border-line bg-surface">
      <summary className="flex cursor-pointer list-none flex-wrap items-center gap-3 px-4 py-3">
        <span className={`h-2.5 w-2.5 shrink-0 rounded-full ${couleurCompetence(c.code).pastille}`} />
        <span className="font-semibold">
          {c.code} · {c.nomCourt}
        </span>
        <span className="min-w-0 flex-1 truncate text-sm text-muted">{c.intitule}</span>
        <span className="text-xs text-muted">
          {annees.join(", ")} · {c.composantes.length} composante{c.composantes.length > 1 ? "s" : ""} · {nbAc} AC
        </span>
        <span className={`rounded-full px-2 py-0.5 text-xs ${c.grille?.length ? "bg-emerald-50 text-emerald-800" : "bg-slate-100 text-slate-500"}`}>
          {c.grille?.length ? `grille : ${c.grille.length} critères, ${totalPointsGrille(c.grille)} pts` : "grille de la notation"}
        </span>
        <span className="text-xs text-primary group-open:hidden">Modifier</span>
      </summary>
      <div className="border-t border-line p-4">
        <FormCompetence refCode={refCode} section={section} competence={c} />
        <div className="mt-3 border-t border-line pt-3">
          <BoutonSupprimerCompetence refCode={refCode} section={section} code={c.code} />
        </div>
      </div>
    </details>
  );
}
