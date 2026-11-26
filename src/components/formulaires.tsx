"use client";

import { useActionConservee } from "./useActionConservee";
import { useEffect, useState } from "react";
import {
  commenterAction,
  deposerTrace,
  enregistrerRendezVousAction,
  evaluer,
  evaluerPairAction,
  lireCommentaires,
  lireNotifications,
  marquerPortfolioConsulte,
  modifierTraceAction,
  publierAnnee,
  sauverArgumentaire,
  sauverPresentation,
  supprimerCommentaireAction,
  supprimerTraceAction,
  type EtatFormulaire,
} from "@/app/actions";
import { NIVEAUX_EVALUATION, NOTE_MAX, noteProposeeGrille, totalPointsGrille, type CritereGrille } from "@/lib/referentiel";

type AC = { code: string; libelle: string };
const aujourdHui = () => new Date().toISOString().slice(0, 10);

// Apprentissages critiques couverts par la trace (au moins un) et date de réalisation : obligatoires.
function ChampsAcEtDate({ acs, coches = [], date = "" }: { acs: AC[]; coches?: string[]; date?: string }) {
  return (
    <div className="grid gap-3 sm:grid-cols-[1fr_auto]">
      <fieldset className="rounded-md border border-line bg-surface p-3">
        <legend className="px-1 text-sm font-medium">Apprentissages critiques couverts *</legend>
        {acs.length === 0 ? (
          <p className="text-xs text-muted">Aucun apprentissage critique défini pour cette compétence.</p>
        ) : (
          <div className="space-y-1.5">
            {acs.map((ac) => (
              <label key={ac.code} className="flex items-start gap-2 text-sm">
                <input type="checkbox" name="acs" value={ac.code} defaultChecked={coches.includes(ac.code)} className="mt-0.5 accent-[var(--primary)]" />
                <span>
                  <span className="mr-1.5 font-mono text-xs font-semibold text-primary">{ac.code}</span>
                  {ac.libelle}
                </span>
              </label>
            ))}
          </div>
        )}
      </fieldset>
      <label className="block">
        <span className="mb-1 block text-sm font-medium">Date de réalisation *</span>
        <input type="date" name="date_realisation" required max={aujourdHui()} defaultValue={date} className={`${champ} w-auto`} />
      </label>
    </div>
  );
}

// Grille d'évaluation de la compétence : points par critère, total et note proposée sur 20.
// « onNote » reporte la note proposée dans le champ de note (enseignant·e).
function ChampsGrille({ grille, points, onNote }: { grille: CritereGrille[]; points: (number | null)[]; onNote?: (note: number) => void }) {
  const [saisies, setSaisies] = useState(points.map((p) => (p === null ? "" : String(p).replace(".", ","))));
  if (!grille.length) return null;
  const valeurs = saisies.map((s, i) => {
    const n = Number(s.replace(",", "."));
    return s.trim() && Number.isFinite(n) ? Math.min(Math.max(n, 0), grille[i].points) : null;
  });
  const total = totalPointsGrille(grille);
  const somme = valeurs.reduce<number>((s, v) => s + (v ?? 0), 0);
  const proposee = noteProposeeGrille(valeurs, grille);
  return (
    <fieldset className="rounded-md border border-line p-3">
      <legend className="px-1 text-sm font-medium">Grille d&apos;évaluation</legend>
      <div className="space-y-1.5">
        {grille.map((c, i) => (
          <label key={i} className="flex items-center justify-between gap-2 text-sm">
            <span className="leading-tight">{c.libelle}</span>
            <span className="flex shrink-0 items-center gap-1">
              <input
                name={`grille_${i}`}
                inputMode="decimal"
                value={saisies[i]}
                onChange={(e) => setSaisies((s) => s.map((v, j) => (j === i ? e.target.value : v)))}
                aria-label={`Points pour « ${c.libelle} »`}
                className="w-14 rounded-md border border-line bg-surface px-2 py-1 text-right text-sm"
              />
              <span className="w-10 text-xs text-muted">/ {String(c.points).replace(".", ",")}</span>
            </span>
          </label>
        ))}
      </div>
      <div className="mt-2 flex flex-wrap items-center justify-between gap-2 border-t border-line pt-2 text-sm">
        <span>
          Total : <strong className="tabular-nums">{String(somme).replace(".", ",")}</strong> / {String(total).replace(".", ",")}
          {proposee !== null && (
            <span className="text-muted">
              {" "}
              → <strong className="text-foreground">{String(proposee).replace(".", ",")}</strong> / {NOTE_MAX}
            </span>
          )}
        </span>
        {onNote && (
          <button
            type="button"
            disabled={proposee === null}
            onClick={() => proposee !== null && onNote(proposee)}
            className="rounded-md border border-line px-2 py-1 text-xs hover:bg-background disabled:opacity-50"
            title={proposee === null ? "Renseignez tous les critères" : "Reporter cette note dans le champ « Note »"}
          >
            Reporter dans la note
          </button>
        )}
      </div>
    </fieldset>
  );
}

function Retour({ etat }: { etat: EtatFormulaire }) {
  if (!etat) return null;
  return (
    <span role="status" className={`text-sm ${etat.ok ? "text-emerald-700" : "text-red-700"}`}>
      {etat.message}
    </span>
  );
}

const bouton =
  "rounded-md bg-primary px-4 py-2 text-sm font-medium text-white hover:opacity-90 disabled:cursor-wait disabled:opacity-60";
const boutonSecondaire = "rounded-md border border-line bg-surface px-3 py-1.5 text-sm hover:bg-background";
const champ =
  "w-full rounded-md border border-line bg-surface px-3 py-2 text-sm outline-none focus:border-primary focus:ring-2 focus:ring-primary/20";

function Compteur({ texte }: { texte: string }) {
  const mots = texte.trim() ? texte.trim().split(/\s+/).length : 0;
  return <span className="text-xs text-muted">{mots} mots</span>;
}

// ---------- Présentation ----------

export function FormPresentation(props: { etudiantId: string; texte: string; projetPro: string; publiee: boolean }) {
  const [etat, action, enCours] = useActionConservee(sauverPresentation, null);
  const [texte, setTexte] = useState(props.texte);
  return (
    <form onSubmit={action} className="space-y-4">
      <input type="hidden" name="etudiant" value={props.etudiantId} />
      <label className="block">
        <span className="mb-1 flex justify-between text-sm font-medium">
          Qui suis-je ? <Compteur texte={texte} />
        </span>
        <textarea
          name="texte"
          rows={7}
          className={champ}
          value={texte}
          onChange={(e) => setTexte(e.target.value)}
          placeholder="Votre parcours, vos expériences (stages, alternance, engagements), vos centres d'intérêt…"
        />
      </label>
      <label className="block">
        <span className="mb-1 block text-sm font-medium">Mon projet professionnel</span>
        <textarea
          name="projet_pro"
          rows={4}
          className={champ}
          defaultValue={props.projetPro}
          placeholder="Le métier ou le secteur visé, la poursuite d'études envisagée…"
        />
      </label>
      <div className="flex flex-wrap items-center gap-2">
        {props.publiee ? (
          <button className={bouton} disabled={enCours}>
            {enCours ? "Enregistrement…" : "Enregistrer"}
          </button>
        ) : (
          <>
            <button className={boutonSecondaire} disabled={enCours}>
              Enregistrer le brouillon
            </button>
            <button name="publier" value="1" className={bouton} disabled={enCours}>
              {enCours ? "Enregistrement…" : "Enregistrer et publier à mon référent"}
            </button>
          </>
        )}
        <Retour etat={etat} />
      </div>
      {!props.publiee && (
        <p className="text-xs text-muted">Brouillon : invisible par votre référent jusqu&apos;à ce que vous publiiez.</p>
      )}
    </form>
  );
}

// ---------- Argumentaire ----------

type Cellule = { etudiantId: string; annee: number; competence: string };

function ChampsCellule({ etudiantId, annee, competence }: Cellule) {
  return (
    <>
      <input type="hidden" name="etudiant" value={etudiantId} />
      <input type="hidden" name="annee" value={annee} />
      <input type="hidden" name="competence" value={competence} />
    </>
  );
}

export function FormArgumentaire(props: Cellule & { texte: string; publie: boolean }) {
  const [etat, action, enCours] = useActionConservee(sauverArgumentaire, null);
  const [texte, setTexte] = useState(props.texte);
  const modifie = texte !== props.texte;
  return (
    <form onSubmit={action} className="space-y-3">
      <ChampsCellule {...props} />
      <textarea
        name="texte"
        rows={12}
        className={`${champ} leading-relaxed`}
        value={texte}
        onChange={(e) => setTexte(e.target.value)}
        placeholder="Décrivez la situation, ce que vous avez fait, ce que vous en avez appris, et en quoi vos traces en témoignent…"
      />
      <div className="flex flex-wrap items-center gap-3">
        {props.publie ? (
          <button className={bouton} disabled={enCours || !modifie}>
            {enCours ? "Enregistrement…" : "Enregistrer l'argumentaire"}
          </button>
        ) : (
          <>
            <button className={boutonSecondaire} disabled={enCours || !modifie}>
              Enregistrer le brouillon
            </button>
            <button name="publier" value="1" className={bouton} disabled={enCours}>
              {enCours ? "Enregistrement…" : "Enregistrer et publier à mon référent"}
            </button>
          </>
        )}
        <Compteur texte={texte} />
        {modifie && !enCours && <span className="text-xs text-amber-700">Modifications non enregistrées</span>}
        <Retour etat={etat} />
      </div>
      {!props.publie && (
        <p className="text-xs text-muted">
          Brouillon : l&apos;argumentaire et les traces de cette compétence restent invisibles par votre référent jusqu&apos;à ce que vous publiiez.
        </p>
      )}
    </form>
  );
}

// ---------- Traces ----------

export function FormNouvelleTrace({ acs, ...props }: Cellule & { acs: AC[] }) {
  const [ouvert, setOuvert] = useState(false);
  const [etat, action, enCours] = useActionConservee(async (precedent: EtatFormulaire, donnees: FormData) => {
    const resultat = await deposerTrace(precedent, donnees);
    if (resultat?.ok) setOuvert(false);
    return resultat;
  }, null);

  if (!ouvert) {
    return (
      <div className="flex items-center gap-3">
        <button type="button" onClick={() => setOuvert(true)} className={boutonSecondaire}>
          + Déposer une trace (PDF)
        </button>
        <Retour etat={etat} />
      </div>
    );
  }
  return (
    <form onSubmit={action} className="space-y-3 rounded-lg border border-dashed border-primary/40 bg-primary-soft/40 p-4">
      <ChampsCellule {...props} />
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="block">
          <span className="mb-1 block text-sm font-medium">Titre de la trace *</span>
          <input name="titre" required className={champ} placeholder="Ex. : Rapport de SAÉ diagnostic" />
        </label>
        <label className="block">
          <span className="mb-1 block text-sm font-medium">Fichier PDF * (10 Mo max.)</span>
          <input name="fichier" type="file" accept="application/pdf,.pdf" required className="block w-full text-sm file:mr-3 file:rounded file:border-0 file:bg-primary file:px-3 file:py-1.5 file:text-white" />
        </label>
      </div>
      <ChampsAcEtDate acs={acs} />
      <label className="block">
        <span className="mb-1 block text-sm font-medium">Contexte (facultatif)</span>
        <input name="description" className={champ} placeholder="SAÉ, stage, projet associatif…" />
      </label>
      <div className="flex items-center gap-3">
        <button className={bouton} disabled={enCours}>
          {enCours ? "Envoi…" : "Déposer"}
        </button>
        <button type="button" onClick={() => setOuvert(false)} className={boutonSecondaire}>
          Annuler
        </button>
        <Retour etat={etat} />
      </div>
    </form>
  );
}

export function EditionTrace(props: { traceId: string; titre: string; description: string; acs: AC[]; coches: string[]; dateRealisation: string }) {
  const [ouvert, setOuvert] = useState(false);
  const [etat, action, enCours] = useActionConservee(async (precedent: EtatFormulaire, donnees: FormData) => {
    const resultat = await modifierTraceAction(precedent, donnees);
    if (resultat?.ok) setOuvert(false);
    return resultat;
  }, null);

  return (
    <div className="no-print">
      {!ouvert ? (
        <div className="flex items-center gap-2">
          <button type="button" onClick={() => setOuvert(true)} className="text-xs text-primary hover:underline">
            Modifier / remplacer
          </button>
          <form
            action={supprimerTraceAction}
            onSubmit={(e) => {
              if (!confirm(`Supprimer la trace « ${props.titre} » ?`)) e.preventDefault();
            }}
          >
            <input type="hidden" name="trace" value={props.traceId} />
            <button className="text-xs text-red-700 hover:underline">Supprimer</button>
          </form>
          <Retour etat={etat} />
        </div>
      ) : (
        <form onSubmit={action} className="mt-2 space-y-2 rounded-md border border-line bg-background p-3">
          <input type="hidden" name="trace" value={props.traceId} />
          <input name="titre" defaultValue={props.titre} className={champ} required />
          <input name="description" defaultValue={props.description} className={champ} placeholder="Contexte" />
          <ChampsAcEtDate acs={props.acs} coches={props.coches} date={props.dateRealisation} />
          <label className="block text-xs text-muted">
            Remplacer le fichier (facultatif)
            <input name="fichier" type="file" accept="application/pdf,.pdf" className="mt-1 block w-full text-sm" />
          </label>
          <div className="flex items-center gap-2">
            <button className={bouton} disabled={enCours}>
              {enCours ? "Enregistrement…" : "Enregistrer"}
            </button>
            <button type="button" onClick={() => setOuvert(false)} className={boutonSecondaire}>
              Annuler
            </button>
            <Retour etat={etat} />
          </div>
        </form>
      )}
    </div>
  );
}

// ---------- Évaluation (enseignant) ----------

export function FormEvaluation(
  props: Cellule & { niveau: string; note: number | null; commentaire: string; grille: CritereGrille[]; points: (number | null)[] },
) {
  const [etat, action, enCours] = useActionConservee(evaluer, null);
  const [niveau, setNiveau] = useState(props.niveau);
  const [note, setNote] = useState(props.note !== null ? String(props.note).replace(".", ",") : "");
  const evalue = niveau !== "non_evalue";
  return (
    <form onSubmit={action} className="space-y-3">
      <ChampsCellule {...props} />
      <fieldset className="space-y-1.5">
        <legend className="mb-1 text-sm font-medium">Niveau atteint</legend>
        {NIVEAUX_EVALUATION.map((n) => (
          <label key={n.code} className="flex items-center gap-2 text-sm">
            <input
              type="radio"
              name="niveau"
              value={n.code}
              defaultChecked={props.niveau === n.code}
              onChange={() => setNiveau(n.code)}
              className="accent-[var(--primary)]"
            />
            {n.libelle}
          </label>
        ))}
      </fieldset>
      <ChampsGrille grille={props.grille} points={props.points} onNote={(n) => setNote(String(n).replace(".", ","))} />
      <label className="block">
        <span className="mb-1 block text-sm font-medium">
          Note sur {NOTE_MAX} {evalue && <span className="text-red-700">*</span>}
        </span>
        <span className="flex items-center gap-2">
          <input
            name="note"
            inputMode="decimal"
            // Accepte la virgule (12,5) comme le point.
            pattern="\d{1,2}([.,]\d{1,2})?"
            required={evalue}
            disabled={!evalue}
            value={note}
            onChange={(e) => setNote(e.target.value)}
            placeholder={evalue ? "ex. 13,5" : "—"}
            title={`Nombre entre 0 et ${NOTE_MAX}, virgule acceptée`}
            className={`${champ} w-24`}
          />
          <span className="whitespace-nowrap text-sm text-muted">/ {NOTE_MAX}</span>
        </span>
        {evalue && <span className="mt-1 block text-xs text-muted">Obligatoire : la note accompagne le niveau qualitatif.</span>}
      </label>
      <label className="block">
        <span className="mb-1 block text-sm font-medium">Commentaire</span>
        <textarea name="commentaire" rows={5} defaultValue={props.commentaire} className={champ} placeholder="Points forts, axes de progrès, éléments attendus…" />
      </label>
      <div className="flex flex-wrap items-center gap-2">
        <button className={boutonSecondaire} disabled={enCours}>
          Enregistrer le brouillon
        </button>
        <button name="publier" value="1" className={bouton} disabled={enCours}>
          {enCours ? "Enregistrement…" : "Enregistrer et publier"}
        </button>
      </div>
      <Retour etat={etat} />
    </form>
  );
}

// Évaluation par un pair (étudiant·e évaluateur·rice) : niveau, commentaire, grille éventuelle, sans note.
export function FormEvaluationPair(props: Cellule & { niveau: string; commentaire: string; grille: CritereGrille[]; points: (number | null)[] }) {
  const [etat, action, enCours] = useActionConservee(evaluerPairAction, null);
  return (
    <form onSubmit={action} className="space-y-3">
      <ChampsCellule {...props} />
      <fieldset className="space-y-1.5">
        <legend className="mb-1 text-sm font-medium">Niveau atteint selon vous</legend>
        {NIVEAUX_EVALUATION.filter((n) => n.code !== "non_evalue").map((n) => (
          <label key={n.code} className="flex items-center gap-2 text-sm">
            <input type="radio" name="niveau" value={n.code} required defaultChecked={props.niveau === n.code} className="accent-[var(--primary)]" />
            {n.libelle}
          </label>
        ))}
      </fieldset>
      <ChampsGrille grille={props.grille} points={props.points} />
      <label className="block">
        <span className="mb-1 block text-sm font-medium">Commentaire *</span>
        <textarea
          name="commentaire"
          rows={5}
          required
          defaultValue={props.commentaire}
          className={champ}
          placeholder="Ce qui est réussi, ce qui pourrait être plus clair, une piste pour progresser…"
        />
      </label>
      <div className="flex flex-wrap items-center gap-2">
        <button className={bouton} disabled={enCours}>
          {enCours ? "Enregistrement…" : "Enregistrer mon évaluation"}
        </button>
        <Retour etat={etat} />
      </div>
    </form>
  );
}

export function FormRendezVous(props: {
  etudiantId: string;
  annee: number;
  numero: number;
  date: string | null;
  note: number | null;
  commentaire: string;
}) {
  const [etat, action, enCours] = useActionConservee(enregistrerRendezVousAction, null);
  return (
    <form onSubmit={action} className="space-y-3">
      <input type="hidden" name="etudiant" value={props.etudiantId} />
      <input type="hidden" name="annee" value={props.annee} />
      <input type="hidden" name="numero" value={props.numero} />
      <div className="flex flex-wrap gap-3">
        <label className="block">
          <span className="mb-1 block text-sm font-medium">Date</span>
          <input type="date" name="date" defaultValue={props.date ?? ""} className={`${champ} w-auto`} />
        </label>
        <label className="block">
          <span className="mb-1 block text-sm font-medium">
            Note sur {NOTE_MAX} <span className="text-red-700">*</span>
          </span>
          <span className="flex items-center gap-2">
            <input
              name="note"
              inputMode="decimal"
              pattern="\d{1,2}([.,]\d{1,2})?"
              required
              defaultValue={props.note !== null ? String(props.note).replace(".", ",") : ""}
              placeholder="ex. 14"
              title={`Nombre entre 0 et ${NOTE_MAX}, virgule acceptée`}
              className={`${champ} w-24`}
            />
            <span className="whitespace-nowrap text-sm text-muted">/ {NOTE_MAX}</span>
          </span>
        </label>
      </div>
      <label className="block">
        <span className="mb-1 block text-sm font-medium">Compte rendu</span>
        <textarea name="commentaire" rows={4} defaultValue={props.commentaire} className={champ} placeholder="Points abordés, progrès, objectifs pour la suite…" />
      </label>
      <div className="flex flex-wrap items-center gap-2">
        <button className={boutonSecondaire} disabled={enCours}>
          Enregistrer le brouillon
        </button>
        <button name="publier" value="1" className={bouton} disabled={enCours}>
          {enCours ? "Enregistrement…" : "Enregistrer et publier"}
        </button>
      </div>
      <Retour etat={etat} />
    </form>
  );
}

export function FormPublierAnnee({ etudiantId, annee, enAttente }: { etudiantId: string; annee: number; enAttente: number }) {
  const [etat, action, enCours] = useActionConservee(publierAnnee, null);
  return (
    <form onSubmit={action} className="no-print flex flex-wrap items-center gap-3">
      <input type="hidden" name="etudiant" value={etudiantId} />
      <input type="hidden" name="annee" value={annee} />
      <button className={enAttente ? bouton : boutonSecondaire} disabled={enCours || enAttente === 0}>
        {enAttente > 1 ? `Publier les ${enAttente} notes en brouillon` : enAttente === 1 ? "Publier la note en brouillon" : "Tout est publié"}
      </button>
      <Retour etat={etat} />
    </form>
  );
}

// Marque les notifications comme lues après affichage : les pastilles restent visibles pendant la lecture.
export function MarqueurNotificationsLues(): null {
  useEffect(() => {
    lireNotifications();
  }, []);
  return null;
}

// Enregistre la visite de l'enseignant après affichage, pour que les badges « nouveau » restent visibles pendant la consultation.
export function MarqueurConsultation({ etudiantId }: { etudiantId: string }) {
  useEffect(() => {
    marquerPortfolioConsulte(etudiantId);
  }, [etudiantId]);
  return null;
}

// ---------- Commentaires de l'enseignant ----------

export function FormCommentaire(props: { etudiantId: string; annee: number; section: string }) {
  const [etat, action, enCours] = useActionConservee(commenterAction, null, { viderSiSucces: true });
  return (
    <form onSubmit={action} className="space-y-2">
      <input type="hidden" name="etudiant" value={props.etudiantId} />
      <input type="hidden" name="annee" value={props.annee} />
      <input type="hidden" name="section" value={props.section} />
      <textarea
        name="texte"
        rows={3}
        maxLength={2000}
        required
        className={champ}
        placeholder="Un conseil, une question, un point à reprendre… (facultatif)"
      />
      <div className="flex flex-wrap items-center gap-3">
        <button className={bouton} disabled={enCours}>
          {enCours ? "Envoi…" : "Envoyer le commentaire"}
        </button>
        <Retour etat={etat} />
      </div>
    </form>
  );
}

export function BoutonSupprimerCommentaire({ id }: { id: number }) {
  return (
    <form action={supprimerCommentaireAction}>
      <input type="hidden" name="id" value={id} />
      <button className="text-xs text-red-700 hover:underline">Retirer</button>
    </form>
  );
}

// Marque les commentaires de la section comme lus après affichage : la bulle rouge reste visible
// pendant cette visite et redevient neutre à la suivante.
export function MarqueurCommentairesLus({ etudiantId, annee, section }: { etudiantId: string; annee: number; section: string }) {
  useEffect(() => {
    lireCommentaires(etudiantId, annee, section);
  }, [etudiantId, annee, section]);
  return null;
}
