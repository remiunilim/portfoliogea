"use client";

import { useState } from "react";
import { useActionConservee } from "./useActionConservee";
import {
  ajouterParcoursAction,
  creerReferentielAction,
  definirPnParAnneeAction,
  enregistrerCompetenceAction,
  renommerParcoursAction,
  renommerReferentielAction,
  supprimerCompetenceAction,
  supprimerParcoursAction,
  supprimerReferentielAction,
} from "@/app/actions-referentiels";
import type { EtatFormulaire } from "@/app/actions";
import { ANNEES, type Competence } from "@/lib/referentiel";

// Formulaires de la page Référentiels (administrateur).

const champ =
  "w-full rounded-md border border-line bg-surface px-3 py-2 text-sm outline-none focus:border-primary focus:ring-2 focus:ring-primary/20";
const bouton = "rounded-md bg-primary px-4 py-2 text-sm font-medium text-white hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-60";
const boutonSecondaire = "rounded-md border border-line bg-surface px-3 py-1.5 text-sm hover:bg-background disabled:opacity-60";

function Retour({ etat }: { etat: EtatFormulaire }) {
  if (!etat) return null;
  return (
    <span role="status" className={`text-sm ${etat.ok ? "text-emerald-700" : "text-red-700"}`}>
      {etat.message}
    </span>
  );
}

type OptionRef = { code: string; libelle: string };

export function FormPnParAnnee({ referentiels, valeurs }: { referentiels: OptionRef[]; valeurs: Record<1 | 2 | 3, string> }) {
  const [etat, action, enCours] = useActionConservee(definirPnParAnneeAction, null);
  return (
    <form onSubmit={action} className="space-y-3">
      <div className="grid gap-3 sm:grid-cols-3">
        {ANNEES.map((a) => (
          <label key={a} className="block text-sm">
            <span className="mb-1 block font-medium">Nouveaux comptes en BUT{a}</span>
            <select name={`pn_${a}`} defaultValue={valeurs[a]} className={champ}>
              {referentiels.map((r) => (
                <option key={r.code} value={r.code}>
                  {r.libelle}
                </option>
              ))}
            </select>
          </label>
        ))}
      </div>
      <div className="flex flex-wrap items-center gap-3">
        <button className={bouton} disabled={enCours}>
          {enCours ? "Enregistrement…" : "Enregistrer"}
        </button>
        <Retour etat={etat} />
      </div>
    </form>
  );
}

export function FormNouveauReferentiel({ referentiels }: { referentiels: OptionRef[] }) {
  const [etat, action, enCours] = useActionConservee(creerReferentielAction, null);
  return (
    <form onSubmit={action} className="grid gap-3 sm:grid-cols-[1fr_140px_1fr_auto] sm:items-end">
      <label className="block text-sm">
        <span className="mb-1 block font-medium">Copier la version</span>
        <select name="source" defaultValue={referentiels.at(-1)?.code} className={champ}>
          {referentiels.map((r) => (
            <option key={r.code} value={r.code}>
              {r.libelle}
            </option>
          ))}
        </select>
      </label>
      <label className="block text-sm">
        <span className="mb-1 block font-medium">Code</span>
        <input name="code" required placeholder="PN2027" className={champ} />
      </label>
      <label className="block text-sm">
        <span className="mb-1 block font-medium">Nom</span>
        <input name="libelle" required placeholder="PN 2027 · BUT GEA" className={champ} />
      </label>
      <button className={bouton} disabled={enCours}>
        {enCours ? "Création…" : "Créer"}
      </button>
      <div className="sm:col-span-4">
        <Retour etat={etat} />
      </div>
    </form>
  );
}

export function FormLibelleReferentiel({ code, libelle }: { code: string; libelle: string }) {
  const [etat, action, enCours] = useActionConservee(renommerReferentielAction, null);
  return (
    <form onSubmit={action} className="flex flex-wrap items-end gap-2">
      <input type="hidden" name="ref" value={code} />
      <label className="block min-w-[260px] flex-1 text-sm">
        <span className="mb-1 block font-medium">Nom de la version</span>
        <input name="libelle" required defaultValue={libelle} className={champ} />
      </label>
      <button className={boutonSecondaire} disabled={enCours}>
        Renommer
      </button>
      <Retour etat={etat} />
    </form>
  );
}

export function FormSupprimerReferentiel({ code, nbEtudiants }: { code: string; nbEtudiants: number }) {
  const [etat, action, enCours] = useActionConservee(supprimerReferentielAction, null);
  return (
    <form
      onSubmit={(e) => {
        if (!confirm(`Supprimer définitivement la version ${code} ?`)) e.preventDefault();
        else action(e);
      }}
      className="flex flex-wrap items-center gap-3"
    >
      <input type="hidden" name="ref" value={code} />
      <button className="rounded-md border border-red-200 px-3 py-1.5 text-sm text-red-700 hover:bg-red-50 disabled:opacity-50" disabled={enCours || nbEtudiants > 0}>
        Supprimer cette version
      </button>
      {nbEtudiants > 0 && <span className="text-xs text-muted">Impossible tant que des étudiant·e·s la suivent.</span>}
      <Retour etat={etat} />
    </form>
  );
}

export function FormParcours({ refCode, code, intitule, supprimable }: { refCode: string; code: string; intitule: string; supprimable: boolean }) {
  const [etat, action, enCours] = useActionConservee(renommerParcoursAction, null);
  return (
    <div className="flex flex-wrap items-end gap-2">
      <form onSubmit={action} className="flex flex-1 flex-wrap items-end gap-2">
        <input type="hidden" name="ref" value={refCode} />
        <input type="hidden" name="code" value={code} />
        <label className="block min-w-[260px] flex-1 text-sm">
          <span className="mb-1 block font-medium">Intitulé du parcours {code}</span>
          <input name="intitule" required defaultValue={intitule} className={champ} />
        </label>
        <button className={boutonSecondaire} disabled={enCours}>
          Enregistrer
        </button>
        <Retour etat={etat} />
      </form>
      {supprimable && (
        <form
          action={supprimerParcoursAction}
          onSubmit={(e) => {
            if (!confirm(`Retirer le parcours ${code} et toutes ses compétences de cette version ?`)) e.preventDefault();
          }}
        >
          <input type="hidden" name="ref" value={refCode} />
          <input type="hidden" name="code" value={code} />
          <button className="rounded-md px-2 py-1.5 text-xs text-red-700 hover:underline">Retirer le parcours</button>
        </form>
      )}
    </div>
  );
}

export function FormAjoutParcours({ refCode }: { refCode: string }) {
  const [etat, action, enCours] = useActionConservee(ajouterParcoursAction, null, { viderSiSucces: true });
  return (
    <form onSubmit={action} className="grid gap-3 sm:grid-cols-[140px_1fr_auto] sm:items-end">
      <input type="hidden" name="ref" value={refCode} />
      <label className="block text-sm">
        <span className="mb-1 block font-medium">Code</span>
        <input name="code" required placeholder="ex. GPRH" className={champ} />
      </label>
      <label className="block text-sm">
        <span className="mb-1 block font-medium">Intitulé</span>
        <input name="intitule" required placeholder="Gestion et pilotage des ressources humaines" className={champ} />
      </label>
      <button className={boutonSecondaire} disabled={enCours}>
        Ajouter le parcours
      </button>
      <div className="sm:col-span-3">
        <Retour etat={etat} />
      </div>
    </form>
  );
}

// Une compétence : intitulés, composantes essentielles, AC par année et grille d'évaluation.
// Les listes se saisissent une ligne par élément.
export function FormCompetence({
  refCode,
  section,
  competence,
  surBouton,
}: {
  refCode: string;
  section: string;
  competence?: Competence;
  surBouton?: () => void;
}) {
  const [etat, action, enCours] = useActionConservee(
    async (precedent: EtatFormulaire, donnees: FormData) => {
      const r = await enregistrerCompetenceAction(precedent, donnees);
      if (r?.ok && !competence) surBouton?.();
      return r;
    },
    null,
  );
  const [annees, setAnnees] = useState<Record<number, boolean>>(
    Object.fromEntries(ANNEES.map((a) => [a, competence ? !!competence.niveaux[a] : section === "tronc" || a > 1])),
  );
  return (
    <form onSubmit={action} className="space-y-4">
      <input type="hidden" name="ref" value={refCode} />
      <input type="hidden" name="section" value={section} />
      <input type="hidden" name="ancien_code" value={competence?.code ?? ""} />
      <div className="grid gap-3 sm:grid-cols-[110px_180px_1fr]">
        <label className="block text-sm">
          <span className="mb-1 block font-medium">Code</span>
          <input name="code" required defaultValue={competence?.code ?? ""} placeholder="C1" className={champ} />
        </label>
        <label className="block text-sm">
          <span className="mb-1 block font-medium">Nom court</span>
          <input name="nom_court" required defaultValue={competence?.nomCourt ?? ""} placeholder="Analyser" className={champ} />
        </label>
        <label className="block text-sm">
          <span className="mb-1 block font-medium">Intitulé de la compétence</span>
          <input name="intitule" required defaultValue={competence?.intitule ?? ""} className={champ} />
        </label>
      </div>
      <div className="grid gap-3 lg:grid-cols-2">
        <label className="block text-sm">
          <span className="mb-1 block font-medium">Composantes essentielles (une par ligne)</span>
          <textarea name="composantes" rows={5} defaultValue={competence?.composantes.join("\n") ?? ""} className={champ} />
        </label>
        <label className="block text-sm">
          <span className="mb-1 block font-medium">Situations professionnelles (une par ligne, facultatif)</span>
          <textarea name="situations" rows={5} defaultValue={competence?.situations.join("\n") ?? ""} className={champ} />
        </label>
      </div>
      <div className="grid gap-3 lg:grid-cols-3">
        {ANNEES.map((a) => {
          const n = competence?.niveaux[a];
          return (
            <fieldset key={a} className={`rounded-lg border p-3 ${annees[a] ? "border-line" : "border-dashed border-line opacity-70"}`}>
              <legend className="px-1">
                <label className="flex items-center gap-2 text-sm font-medium">
                  <input
                    type="checkbox"
                    name={`travaille_${a}`}
                    value="1"
                    checked={annees[a]}
                    onChange={(e) => setAnnees((s) => ({ ...s, [a]: e.target.checked }))}
                    className="accent-[var(--primary)]"
                  />
                  Travaillée en BUT{a}
                </label>
              </legend>
              {annees[a] && (
                <div className="space-y-2">
                  <div className="grid grid-cols-[70px_1fr] gap-2">
                    <label className="block text-xs">
                      <span className="mb-1 block text-muted">Niveau</span>
                      <input name={`niveau_${a}`} type="number" min={1} max={9} defaultValue={n?.niveau ?? (section === "tronc" ? a : a - 1)} className={champ} />
                    </label>
                    <label className="block text-xs">
                      <span className="mb-1 block text-muted">Libellé du niveau</span>
                      <input name={`libelle_${a}`} defaultValue={n?.libelle ?? ""} className={champ} />
                    </label>
                  </div>
                  <label className="block text-xs">
                    <span className="mb-1 block text-muted">Apprentissages critiques (un par ligne, numérotés AC{a}x.01, .02… dans l&apos;ordre)</span>
                    <textarea name={`ac_${a}`} rows={6} defaultValue={n?.apprentissagesCritiques.join("\n") ?? ""} className={champ} />
                  </label>
                </div>
              )}
            </fieldset>
          );
        })}
      </div>
      <label className="block text-sm">
        <span className="mb-1 block font-medium">Grille propre à cette compétence (facultative) : un critère par ligne, « critère ; points »</span>
        <textarea
          name="grille"
          rows={4}
          defaultValue={competence?.grille?.map((c) => `${c.libelle} ; ${String(c.points).replace(".", ",")}`).join("\n") ?? ""}
          placeholder={"Argumentaire structuré ; 6\nTraces pertinentes et en lien avec les AC ; 6\nRecul réflexif et transfert ; 5\nExpression écrite ; 3"}
          className={champ}
        />
        <span className="mt-1 block text-xs text-muted">
          Laissez vide pour utiliser la grille de l&apos;épreuve « par compétence » définie dans la page Notation (ex. oral final, rapport). Si elle est remplie, elle la remplace pour cette compétence. Le total est ramené sur 20 et peut être reporté dans la note ; elle sert aussi au pair évaluateur.
        </span>
      </label>
      <div className="flex flex-wrap items-center gap-3">
        <button className={bouton} disabled={enCours}>
          {enCours ? "Enregistrement…" : competence ? "Enregistrer la compétence" : "Ajouter la compétence"}
        </button>
        {surBouton && !competence && (
          <button type="button" onClick={surBouton} className={boutonSecondaire}>
            Annuler
          </button>
        )}
        <Retour etat={etat} />
      </div>
    </form>
  );
}

export function AjoutCompetence({ refCode, section }: { refCode: string; section: string }) {
  const [ouvert, setOuvert] = useState(false);
  if (!ouvert) {
    return (
      <button type="button" onClick={() => setOuvert(true)} className={boutonSecondaire}>
        + Ajouter une compétence
      </button>
    );
  }
  return (
    <div className="rounded-lg border border-dashed border-primary/40 bg-primary-soft/30 p-4">
      <FormCompetence refCode={refCode} section={section} surBouton={() => setOuvert(false)} />
    </div>
  );
}

export function BoutonSupprimerCompetence({ refCode, section, code }: { refCode: string; section: string; code: string }) {
  return (
    <form
      action={supprimerCompetenceAction}
      onSubmit={(e) => {
        if (!confirm(`Retirer la compétence ${code} de cette version ? Les dépôts déjà faits sur cette compétence ne seront plus affichés.`)) e.preventDefault();
      }}
    >
      <input type="hidden" name="ref" value={refCode} />
      <input type="hidden" name="section" value={section} />
      <input type="hidden" name="code" value={code} />
      <button className="text-xs text-red-700 hover:underline">Retirer la compétence</button>
    </form>
  );
}
