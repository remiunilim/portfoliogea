import { redirect } from "next/navigation";
import { EnTete } from "@/components/EnTete";
import { EditeurNotation } from "@/components/notation";
import { getUtilisateur, notationCourante, notationParametree } from "@/lib/db";
import { dateCourte } from "@/lib/affichage";
import { estAdmin, utilisateurCourant } from "@/lib/session";

// Système de notation (administrateur) : épreuves de chaque année de BUT, poids, grilles
// (critères, niveaux, malus). Voir src/lib/notation.ts.
export default async function Notation() {
  const u = await utilisateurCourant();
  if (!u) redirect("/connexion");
  if (!estAdmin(u)) redirect("/");
  const reglage = await notationParametree();
  const auteur = reglage?.maj_par ? await getUtilisateur(reglage.maj_par) : undefined;

  return (
    <>
      <EnTete utilisateur={u} />
      <main className="mx-auto w-full max-w-6xl flex-1 px-4 py-6 sm:px-6">
        <h1 className="text-2xl font-semibold">Système de notation</h1>
        <p className="mb-2 max-w-3xl text-sm text-muted">
          Pour chaque année de BUT : les épreuves notées sur 20, leur poids dans la note finale de chaque compétence, et la grille qui aide
          l&apos;enseignant·e à fixer la note (critères, niveaux décrits, malus). Un rendez-vous ou une évaluation unique compte avec la même note
          pour toutes les compétences ; une évaluation par compétence donne une note propre à chacune.
        </p>
        <p className="mb-6 max-w-3xl text-xs text-muted">
          {reglage
            ? `Réglages enregistrés le ${dateCourte(reglage.maj_le)}${auteur ? ` par ${auteur.prenom} ${auteur.nom}` : ""}.`
            : "Barème par défaut en vigueur (guide enseignants : annexes A à E ; en BUT1, l'ancienne formule 10 % / 20 % / 70 %)."}{" "}
          Les notes déjà saisies sont conservées quand vous modifiez les réglages : seules les notes finales sont recalculées.
        </p>
        <EditeurNotation initiale={notationCourante()} parDefaut={!reglage} />
      </main>
    </>
  );
}
