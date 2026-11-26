import Link from "next/link";
import { redirect } from "next/navigation";
import { EnTete } from "@/components/EnTete";
import { FormPassage } from "@/components/admin";
import { listerEnseignants, listerEtudiants, listerEvaluateursPairs, parcoursProposes, referentielDe } from "@/lib/db";
import { estAdmin, utilisateurCourant } from "@/lib/session";

// Passage d'année et réaffectations sur une sélection d'étudiants (ex. BUT1 → BUT2 avec choix du parcours).
export default async function Passage() {
  const u = await utilisateurCourant();
  if (!u) redirect("/connexion");
  if (!estAdmin(u)) redirect("/");
  const parcoursDisponibles = await parcoursProposes();
  const evaluateurs = await listerEvaluateursPairs();
  const nomEval = new Map(evaluateurs.map((e) => [e.id, `${e.prenom} ${e.nom}`]));
  const enseignants = await listerEnseignants();
  const nomEns = new Map(enseignants.map((e) => [e.id, `${e.prenom} ${e.nom}`]));
  const etudiants = (await listerEtudiants()).map((e) => ({
    id: e.id,
    nom: `${e.nom} ${e.prenom}`,
    annee: e.annee_but ?? 1,
    parcours: e.parcours ?? "GEMA",
    groupe: e.groupe ?? "",
    referent: e.referent_id ? (nomEns.get(e.referent_id) ?? "") : "",
    referentId: e.referent_id ?? "",
    evaluateur: e.evaluateur_id ? (nomEval.get(e.evaluateur_id) ?? "") : "",
    pn: referentielDe(e).code,
  }));

  return (
    <>
      <EnTete utilisateur={u} />
      <main className="mx-auto w-full max-w-7xl flex-1 px-4 py-6 sm:px-6">
        <Link href="/admin/affectations" className="mb-3 inline-block text-sm text-primary hover:underline">
          ← Étudiants et affectations
        </Link>
        <h1 className="text-2xl font-semibold">Passage d&apos;année et réaffectations</h1>
        <p className="mb-6 max-w-3xl text-sm text-muted">
          Filtrez, cochez les étudiants concernés, puis choisissez ce qui change : année, parcours (par exemple à l&apos;entrée en BUT2),
          référent, groupe ou étudiant·e évaluateur·rice (évaluation par les pairs). Ce qui reste sur « Inchangé » n&apos;est pas modifié. Les portfolios des années précédentes sont conservés
          et restent consultables.
        </p>
        <FormPassage
          etudiants={etudiants}
          enseignants={enseignants.map((e) => ({ id: e.id, nom: `${e.prenom} ${e.nom}` }))}
          parcours={parcoursDisponibles}
          evaluateurs={evaluateurs.map((e) => ({ id: e.id, nom: `${e.prenom} ${e.nom} (BUT${e.annee_but} ${e.parcours ?? ""})` }))}
        />
      </main>
    </>
  );
}
