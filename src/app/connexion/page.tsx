import { connection } from "next/server";
import { cookies } from "next/headers";
import { BoutonTheme } from "@/components/BoutonTheme";
import { FormConnexionEmail } from "@/components/connexion";
import { seConnecterDemo } from "@/app/actions";
import { listerUtilisateurs, modeDemo } from "@/lib/db";
import { COOKIE_THEME, lireTheme } from "@/lib/theme";

const MESSAGES_ERREUR: Record<string, string> = {
  lien_invalide: "Ce lien de connexion n'est plus valable (déjà utilisé, ou expiré après 20 minutes). Demandez-en un nouveau ci-dessous.",
};

const LIBELLE_PARCOURS = (p: string | null) => (p ? ` · ${p}` : "");

// Connexion par lien envoyé par mail (sans mot de passe ni SSO universitaire) : on saisit son
// adresse mail, on reçoit un lien à usage unique valable 20 minutes (voir src/lib/lien-connexion.ts
// et /connexion/lien). En mode démonstration (serveur de démonstration, comptes fictifs), on choisit
// directement un compte : les adresses fictives ne reçoivent aucun mail.
export default async function Connexion(props: PageProps<"/connexion">) {
  await connection();
  const { erreur } = await props.searchParams;
  const theme = lireTheme((await cookies()).get(COOKIE_THEME)?.value);
  const demo = modeDemo();

  const entete = (
    <div className="mb-8 flex items-center gap-3">
      <span className="grid h-11 w-11 place-items-center rounded-lg bg-primary text-lg font-bold text-white">F</span>
      <div>
        <h1 className="text-2xl font-semibold">Folio GEA</h1>
        <p className="text-sm text-muted">Portfolio de compétences du BUT GEA</p>
      </div>
      <div className="ml-auto">
        <BoutonTheme initial={theme} />
      </div>
    </div>
  );

  if (demo) {
    const utilisateurs = await listerUtilisateurs();
    // L'administrateur en premier : c'est par lui qu'on commence une démonstration.
    const enseignants = utilisateurs.filter((u) => u.role !== "etudiant").sort((a, b) => Number(b.role === "admin") - Number(a.role === "admin"));
    const etudiants = utilisateurs.filter((u) => u.role === "etudiant");
    return (
      <main className="mx-auto w-full max-w-3xl px-4 py-12 sm:px-6">
        {entete}
        <p className="mb-8 rounded-lg border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900">
          <strong>Version de démonstration.</strong> Choisissez un compte fictif pour découvrir Folio GEA du point de vue
          d&apos;un·e enseignant·e, de l&apos;administrateur ou d&apos;un·e étudiant·e. Sur le site réel, on se connecte
          avec un lien envoyé sur son adresse mail universitaire.
        </p>
        <form action={seConnecterDemo} className="space-y-8">
          <Groupe
            titre="Enseignant·e·s"
            comptes={enseignants.map((u) => ({ id: u.id, nom: `${u.prenom} ${u.nom}`, detail: u.role === "admin" ? "Administrateur" : "Enseignant·e référent·e" }))}
          />
          <Groupe
            titre="Étudiant·e·s"
            comptes={etudiants.map((u) => ({
              id: u.id,
              nom: `${u.prenom} ${u.nom}`,
              detail: `BUT${u.annee_but ?? "?"}${LIBELLE_PARCOURS(u.annee_but && u.annee_but >= 2 ? u.parcours : null)}${u.evaluateur ? " · étudiant·e évaluateur·rice" : ""}`,
            }))}
          />
        </form>
      </main>
    );
  }

  return (
    <main className="mx-auto w-full max-w-md px-4 py-24 sm:px-6">
      {entete}
      {typeof erreur === "string" && MESSAGES_ERREUR[erreur] && (
        <p className="mb-6 rounded-lg border border-red-200 bg-red-50 p-4 text-sm text-red-900">{MESSAGES_ERREUR[erreur]}</p>
      )}
      <p className="mb-6 text-sm text-muted">
        Saisissez votre adresse mail universitaire : si votre compte existe dans Folio GEA, vous recevrez un lien de
        connexion valable 20 minutes.
      </p>
      <FormConnexionEmail />
    </main>
  );
}

function Groupe({ titre, comptes }: { titre: string; comptes: { id: string; nom: string; detail: string }[] }) {
  return (
    <section>
      <h2 className="mb-3 text-sm font-semibold uppercase tracking-wide text-muted">{titre}</h2>
      <div className="grid gap-2 sm:grid-cols-2">
        {comptes.map((c) => (
          <button
            key={c.id}
            name="utilisateur"
            value={c.id}
            className="flex items-center justify-between gap-3 rounded-lg border border-line bg-surface px-4 py-3 text-left hover:border-primary hover:bg-primary-soft"
          >
            <span className="font-medium">{c.nom}</span>
            <span className="text-xs text-muted">{c.detail}</span>
          </button>
        ))}
      </div>
    </section>
  );
}
