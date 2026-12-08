"use client";

import { useState } from "react";
import { useActionConservee } from "./useActionConservee";
import { enregistrerNotationAction, type EtatFormulaire } from "@/app/actions";
import { ANNEES, type AnneeBUT } from "@/lib/referentiel";
import {
  formatPoids,
  MAX_EPREUVES,
  MAX_RDV,
  NOTATION_PAR_DEFAUT,
  totalCriteres,
  TYPES_EPREUVE,
  verifierNotation,
  type CritereNotation,
  type Epreuve,
  type Notation,
  type TypeEpreuve,
} from "@/lib/notation";

// Éditeur de la notation (page /admin/notation) : pour chaque année de BUT, les épreuves, leurs
// poids, leur grille (critères, niveaux, malus). Tout est envoyé d'un bloc en JSON à l'enregistrement.

const base = "rounded-md border border-line bg-surface px-2.5 py-1.5 text-sm outline-none focus:border-primary focus:ring-2 focus:ring-primary/20";
const champ = `${base} w-full`;
const champNombre = `${base} w-16 text-right`;
const champNombreCourt = `${base} w-12 px-1.5 text-right`;
const bouton = "rounded-md bg-primary px-4 py-2 text-sm font-medium text-white hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-60";
const boutonSecondaire = "rounded-md border border-line bg-surface px-3 py-1.5 text-sm hover:bg-background disabled:opacity-50";
const lienAction = "text-xs text-primary hover:underline disabled:text-slate-400 disabled:no-underline";
const lienRetrait = "text-xs text-red-700 hover:underline";

function Retour({ etat }: { etat: EtatFormulaire }) {
  if (!etat) return null;
  return (
    <span role="status" className={`text-sm ${etat.ok ? "text-emerald-700" : "text-red-700"}`}>
      {etat.message}
    </span>
  );
}

const nombre = (v: string) => {
  const n = Number(v.replace(",", "."));
  return Number.isFinite(n) ? n : 0;
};

// Champ numérique tolérant la virgule, qui garde la saisie en cours (« 2, ») tant qu'il a le focus.
function ChampNombre({ valeur, onChange, label, className = champNombre }: { valeur: number; onChange: (n: number) => void; label: string; className?: string }) {
  const [texte, setTexte] = useState<string | null>(null);
  return (
    <input
      inputMode="decimal"
      aria-label={label}
      value={texte ?? String(valeur).replace(".", ",")}
      onFocus={() => setTexte(String(valeur).replace(".", ","))}
      onChange={(e) => {
        setTexte(e.target.value);
        onChange(nombre(e.target.value));
      }}
      onBlur={() => setTexte(null)}
      className={className}
    />
  );
}

function deplacer<T>(liste: T[], i: number, sens: -1 | 1): T[] {
  const j = i + sens;
  if (j < 0 || j >= liste.length) return liste;
  const copie = [...liste];
  [copie[i], copie[j]] = [copie[j], copie[i]];
  return copie;
}

export function EditeurNotation({ initiale, parDefaut }: { initiale: Notation; parDefaut: boolean }) {
  const [notation, setNotation] = useState<Notation>(initiale);
  const [annee, setAnnee] = useState<AnneeBUT>(2);
  const [etat, action, enCours] = useActionConservee(enregistrerNotationAction, null);
  const epreuves = notation[annee];
  const somme = Math.round(epreuves.reduce((s, e) => s + e.poids, 0) * 100) / 100;
  const erreur = verifierNotation(notation);

  const majAnnee = (f: (l: Epreuve[]) => Epreuve[]) => setNotation((n) => ({ ...n, [annee]: f(n[annee]) }));
  const majEpreuve = (i: number, f: (e: Epreuve) => Epreuve) => majAnnee((l) => l.map((e, j) => (j === i ? f(e) : e)));
  const ajouter = (type: TypeEpreuve) =>
    majAnnee((l) => [
      ...l,
      {
        id: `e${Date.now().toString(36)}`,
        type,
        libelle: type === "rdv" ? `Rendez-vous ${l.filter((e) => e.type === "rdv").length + 1}` : type === "competence" ? "Évaluation par compétence" : "Nouvelle épreuve",
        poids: 0,
        periode: "",
        consignes: "",
        criteres: [],
        malus: [],
      },
    ]);
  const nbRdv = epreuves.filter((e) => e.type === "rdv").length;
  const aCompetence = epreuves.some((e) => e.type === "competence");

  return (
    <form onSubmit={action} className="space-y-5">
      <input type="hidden" name="notation" value={JSON.stringify(notation)} />

      <div className="flex flex-wrap items-center gap-2">
        {ANNEES.map((a) => {
          const s = Math.round(notation[a].reduce((t, e) => t + e.poids, 0) * 100) / 100;
          const ok = !notation[a].length || s === 100;
          return (
            <button
              key={a}
              type="button"
              onClick={() => setAnnee(a)}
              className={`rounded-full border px-4 py-1.5 text-sm ${a === annee ? "border-primary bg-primary text-white" : "border-line bg-surface hover:bg-primary-soft"}`}
            >
              BUT{a}
              <span className={`ml-2 text-xs ${a === annee ? "text-white/80" : ok ? "text-muted" : "text-red-700"}`}>
                {notation[a].length} épreuve{notation[a].length > 1 ? "s" : ""}
                {!ok && " · ≠ 100 %"}
              </span>
            </button>
          );
        })}
      </div>

      <div className={`rounded-lg px-4 py-2.5 text-sm ${!epreuves.length ? "bg-slate-100 text-slate-700" : somme === 100 ? "bg-emerald-50 text-emerald-800" : "bg-amber-50 text-amber-900"}`}>
        {!epreuves.length
          ? `Aucune épreuve en BUT${annee} : pas de note cette année, seul le niveau de chaque compétence est évalué.`
          : `Somme des poids en BUT${annee} : ${formatPoids(somme)}${somme === 100 ? "" : " (elle doit faire 100 %)"}.`}
      </div>

      {epreuves.map((e, i) => (
        <CarteEpreuve
          key={e.id}
          epreuve={e}
          rang={i}
          dernier={i === epreuves.length - 1}
          numeroRdv={e.type === "rdv" ? epreuves.slice(0, i + 1).filter((x) => x.type === "rdv").length : 0}
          typeDesactive={(t) => (t === "rdv" && e.type !== "rdv" && nbRdv >= MAX_RDV) || (t === "competence" && e.type !== "competence" && aCompetence)}
          onChange={(f) => majEpreuve(i, f)}
          onDeplacer={(sens) => majAnnee((l) => deplacer(l, i, sens))}
          onRetirer={() => majAnnee((l) => l.filter((_, j) => j !== i))}
        />
      ))}

      <div className="flex flex-wrap items-center gap-2 rounded-xl border border-dashed border-line p-4 text-sm">
        <span className="mr-1 text-muted">Ajouter :</span>
        <button type="button" className={boutonSecondaire} disabled={nbRdv >= MAX_RDV || epreuves.length >= MAX_EPREUVES} onClick={() => ajouter("rdv")}>
          + Rendez-vous de suivi
        </button>
        <button type="button" className={boutonSecondaire} disabled={epreuves.length >= MAX_EPREUVES} onClick={() => ajouter("globale")}>
          + Évaluation unique
        </button>
        <button type="button" className={boutonSecondaire} disabled={aCompetence || epreuves.length >= MAX_EPREUVES} onClick={() => ajouter("competence")}>
          + Évaluation par compétence
        </button>
      </div>

      <div className="sticky bottom-0 z-10 -mx-4 flex flex-wrap items-center gap-3 border-t border-line bg-background/95 px-4 py-3 backdrop-blur sm:-mx-6 sm:px-6">
        <button className={bouton} disabled={enCours || !!erreur}>
          {enCours ? "Enregistrement…" : "Enregistrer la notation"}
        </button>
        <button
          type="button"
          className={boutonSecondaire}
          onClick={() => {
            if (confirm("Remplacer les réglages affichés par le barème du guide enseignants ? (Rien n'est enregistré avant « Enregistrer la notation ».)"))
              setNotation(structuredClone(NOTATION_PAR_DEFAUT));
          }}
        >
          Reprendre le barème par défaut
        </button>
        {!parDefaut && (
          <button
            name="reinitialiser"
            value="1"
            className="text-sm text-red-700 hover:underline"
            onClick={(ev) => {
              if (!confirm("Effacer les réglages enregistrés et revenir au barème par défaut ?")) ev.preventDefault();
            }}
          >
            Effacer les réglages enregistrés
          </button>
        )}
        {erreur ? <span className="text-sm text-red-700">{erreur}</span> : <Retour etat={etat} />}
      </div>
    </form>
  );
}

function CarteEpreuve({
  epreuve: e,
  rang,
  dernier,
  numeroRdv,
  typeDesactive,
  onChange,
  onDeplacer,
  onRetirer,
}: {
  epreuve: Epreuve;
  rang: number;
  dernier: boolean;
  numeroRdv: number;
  typeDesactive: (t: TypeEpreuve) => boolean;
  onChange: (f: (e: Epreuve) => Epreuve) => void;
  onDeplacer: (sens: -1 | 1) => void;
  onRetirer: () => void;
}) {
  const fixer = <K extends keyof Epreuve>(cle: K, valeur: Epreuve[K]) => onChange((x) => ({ ...x, [cle]: valeur }));
  const majCritere = (i: number, f: (c: CritereNotation) => CritereNotation) => fixer("criteres", e.criteres.map((c, j) => (j === i ? f(c) : c)));
  const total = totalCriteres(e.criteres);
  return (
    <section className="rounded-xl border border-line bg-surface">
      <header className="flex flex-wrap items-center gap-3 border-b border-line px-4 py-3">
        <span className="rounded-full bg-primary-soft px-2.5 py-0.5 text-xs font-medium text-primary">
          {e.type === "rdv" ? `RDV ${numeroRdv}` : TYPES_EPREUVE.find((t) => t.code === e.type)!.libelle}
        </span>
        <input value={e.libelle} onChange={(ev) => fixer("libelle", ev.target.value)} aria-label="Intitulé de l'épreuve" className={`${base} min-w-0 flex-1 font-medium`} />
        <label className="flex items-center gap-1.5 text-sm">
          Poids
          <ChampNombre valeur={e.poids} onChange={(n) => fixer("poids", n)} label="Poids en pourcentage" />%
        </label>
        <span className="flex items-center gap-2">
          <button type="button" className={lienAction} disabled={rang === 0} onClick={() => onDeplacer(-1)} title="Monter">
            ↑
          </button>
          <button type="button" className={lienAction} disabled={dernier} onClick={() => onDeplacer(1)} title="Descendre">
            ↓
          </button>
          <button
            type="button"
            className={lienRetrait}
            onClick={() => confirm(`Retirer l'épreuve « ${e.libelle} » ? Les notes déjà saisies sont conservées mais ne comptent plus.`) && onRetirer()}
          >
            Retirer
          </button>
        </span>
      </header>

      <div className="grid gap-4 p-4 lg:grid-cols-[260px_1fr]">
        <div className="space-y-3 text-sm">
          <label className="block">
            <span className="mb-1 block text-xs text-muted">Type</span>
            <select value={e.type} onChange={(ev) => fixer("type", ev.target.value as TypeEpreuve)} className={champ}>
              {TYPES_EPREUVE.map((t) => (
                <option key={t.code} value={t.code} disabled={typeDesactive(t.code)}>
                  {t.libelle}
                </option>
              ))}
            </select>
            <span className="mt-1 block text-xs text-muted">{TYPES_EPREUVE.find((t) => t.code === e.type)!.aide}.</span>
            {e.type === "rdv" && <span className="mt-1 block text-xs text-muted">Les rendez-vous sont numérotés dans l&apos;ordre de la liste.</span>}
          </label>
          <label className="block">
            <span className="mb-1 block text-xs text-muted">Période (indicative)</span>
            <input value={e.periode} onChange={(ev) => fixer("periode", ev.target.value)} placeholder="ex. Entre le 10/11 et le 15/01" className={champ} />
          </label>
          <label className="block">
            <span className="mb-1 block text-xs text-muted">Consignes (affichées aux étudiant·e·s et aux enseignant·e·s)</span>
            <textarea value={e.consignes} onChange={(ev) => fixer("consignes", ev.target.value)} rows={4} className={champ} />
          </label>
        </div>

        <div className="space-y-3">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <h3 className="text-sm font-semibold">Grille d&apos;évaluation</h3>
            <span className="text-xs text-muted">
              {e.criteres.length
                ? `${e.criteres.length} critère${e.criteres.length > 1 ? "s" : ""}, ${String(total).replace(".", ",")} pts${total !== 20 ? " (ramenés sur 20)" : ""}`
                : "Sans grille : l'enseignant·e saisit directement la note sur 20."}
            </span>
          </div>
          {e.criteres.map((c, i) => (
            <div key={i} className="rounded-lg border border-line p-3">
              <div className="flex flex-wrap items-center gap-2">
                <input
                  value={c.libelle}
                  onChange={(ev) => majCritere(i, (x) => ({ ...x, libelle: ev.target.value }))}
                  aria-label="Intitulé du critère"
                  placeholder="Critère (ex. Aspect réflexif)"
                  className={`${base} min-w-0 flex-1`}
                />
                <label className="flex items-center gap-1.5 text-sm">
                  sur <ChampNombre valeur={c.points} onChange={(n) => majCritere(i, (x) => ({ ...x, points: n }))} label="Points du critère" /> pts
                </label>
                <button type="button" className={lienRetrait} onClick={() => fixer("criteres", e.criteres.filter((_, j) => j !== i))}>
                  Retirer
                </button>
              </div>
              <div className="mt-2 space-y-2">
                {(c.niveaux ?? []).map((n, k) => (
                  <div key={k} className="grid grid-cols-[1fr_auto_auto] items-center gap-2 rounded-md bg-background p-2">
                    <input
                      value={n.libelle}
                      onChange={(ev) => majCritere(i, (x) => ({ ...x, niveaux: x.niveaux!.map((y, m) => (m === k ? { ...y, libelle: ev.target.value } : y)) }))}
                      aria-label="Intitulé du niveau"
                      placeholder="Niveau (ex. La normalité)"
                      className={champ}
                    />
                    <span className="flex items-center gap-1 text-xs text-muted">
                      de
                      <ChampNombre
                        valeur={n.min}
                        onChange={(v) => majCritere(i, (x) => ({ ...x, niveaux: x.niveaux!.map((y, m) => (m === k ? { ...y, min: v } : y)) }))}
                        label="Points minimum du niveau"
                        className={champNombreCourt}
                      />
                      à
                      <ChampNombre
                        valeur={n.max}
                        onChange={(v) => majCritere(i, (x) => ({ ...x, niveaux: x.niveaux!.map((y, m) => (m === k ? { ...y, max: v } : y)) }))}
                        label="Points maximum du niveau"
                        className={champNombreCourt}
                      />
                    </span>
                    <textarea
                      value={n.descriptif}
                      onChange={(ev) => majCritere(i, (x) => ({ ...x, niveaux: x.niveaux!.map((y, m) => (m === k ? { ...y, descriptif: ev.target.value } : y)) }))}
                      aria-label="Descriptif du niveau"
                      placeholder="Ce qui caractérise ce niveau"
                      rows={2}
                      className={`${champ} col-span-3 order-last`}
                    />
                    <button
                      type="button"
                      className={lienRetrait}
                      onClick={() => majCritere(i, (x) => ({ ...x, niveaux: x.niveaux!.filter((_, m) => m !== k) }))}
                    >
                      Retirer
                    </button>
                  </div>
                ))}
                <button
                  type="button"
                  className={lienAction}
                  onClick={() => majCritere(i, (x) => ({ ...x, niveaux: [...(x.niveaux ?? []), { libelle: "", min: 0, max: x.points, descriptif: "" }] }))}
                >
                  + Ajouter un niveau
                </button>
              </div>
            </div>
          ))}
          <button type="button" className={boutonSecondaire} onClick={() => fixer("criteres", [...e.criteres, { libelle: "", points: 10, niveaux: [] }])}>
            + Ajouter un critère
          </button>

          <div className="border-t border-line pt-3">
            <h3 className="mb-2 text-sm font-semibold">Malus</h3>
            {e.malus.map((m, i) => (
              <div key={i} className="mb-2 flex flex-wrap items-center gap-2">
                <input
                  value={m.libelle}
                  onChange={(ev) => fixer("malus", e.malus.map((x, j) => (j === i ? { ...x, libelle: ev.target.value } : x)))}
                  aria-label="Intitulé du malus"
                  placeholder="ex. Il a fallu fixer un autre rendez-vous"
                  className={`${base} min-w-0 flex-1`}
                />
                <label className="flex items-center gap-1.5 text-sm">
                  −<ChampNombre valeur={m.points} onChange={(n) => fixer("malus", e.malus.map((x, j) => (j === i ? { ...x, points: n } : x)))} label="Points retirés" /> pts
                </label>
                <button type="button" className={lienRetrait} onClick={() => fixer("malus", e.malus.filter((_, j) => j !== i))}>
                  Retirer
                </button>
              </div>
            ))}
            <button type="button" className={lienAction} onClick={() => fixer("malus", [...e.malus, { libelle: "", points: 2 }])}>
              + Ajouter un malus
            </button>
            <p className="mt-1 text-xs text-muted">Coché par l&apos;enseignant·e, un malus est retiré de la note proposée par la grille.</p>
          </div>
        </div>
      </div>
    </section>
  );
}
