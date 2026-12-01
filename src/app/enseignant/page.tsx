import Link from "next/link";
import { redirect } from "next/navigation";
import { EnTete } from "@/components/EnTete";
import { BadgeEvaluation, Journal } from "@/components/portfolio";
import {
  brouillonNonPublie,
  getArgumentaires,
  getDepots,
  getDerniereConsultation,
  getDernieresModifsEtudiant,
  getEvaluations,
  getJournal,
  getPresentation,
  getNotesEpreuves,
  getRendezVous,
  getTraces,
  notationCourante,
  listerEnseignants,
  listerEtudiants,
  pnParAnnee,
  referentielDe,
  tousLesCodesParcours,
  tousLesReferentiels,
  type Utilisateur,
} from "@/lib/db";
import { estAdmin, estEnseignant, utilisateurCourant } from "@/lib/session";
import {
  ANNEES,
  competencesDeLAnnee,
  estAnneeBUT,
  formatNote,
  infosParcours,
  PARCOURS_PAR_DEFAUT,
  type AnneeBUT,
  type Competence,
} from "@/lib/referentiel";
import { epreuvesAnnuelles, epreuvesDe, formatPoids, libelleCourt, numeroRdv } from "@/lib/notation";
import { cleDepot, couleurCompetence, dateRelative, depotsPublieSet, entreeJournalVisible } from "@/lib/affichage";

type EtatCellule = {
  // Compétence absente du référentiel ou du parcours de cet·te étudiant·e cette année.
  sansObjet?: boolean;
  depot: "vide" | "partiel" | "complet";
  nbTraces: number;
  aArgumentaire: boolean;
  evaluation?: string;
  note: number | null;
  publiee: boolean;
  nonPublie: boolean;
  nouveau: boolean;
  aRevoir: boolean;
  derniereModif?: string;
};

export default async function TableauEnseignant(props: PageProps<"/enseignant">) {
  const u = await utilisateurCourant();
  if (!u) redirect("/connexion");
  if (!estEnseignant(u)) redirect(`/portfolio/${u.id}`);

  const { promo: promoParam, referent: referentParam, parcours: parcoursParam, tous: tousParam } = await props.searchParams;
  const promoDemandee = Number(promoParam);
  const promo: AnneeBUT = estAnneeBUT(promoDemandee) ? promoDemandee : 1;
  const codesParcours = tousLesCodesParcours();
  const filtreParcours = typeof parcoursParam === "string" && codesParcours.includes(parcoursParam) ? parcoursParam : "";

  // Un enseignant voit ses étudiants, ou tous les étudiants avec le bouton « Afficher tous les
  // étudiants » (consultation seule pour ceux qu'il ne suit pas) ; l'administrateur voit tout le
  // monde et peut filtrer par référent.
  const admin = estAdmin(u);
  const tous = !admin && tousParam === "1";
  const enseignants = await listerEnseignants();
  const filtreReferent = admin ? (typeof referentParam === "string" ? referentParam : "") : tous ? "" : u.id;
  const visible = (e: Utilisateur) =>
    (!filtreReferent || (filtreReferent === "aucun" ? !e.referent_id : e.referent_id === filtreReferent)) &&
    (!filtreParcours || infosParcours(referentielDe(e), e.parcours).code === filtreParcours);
  const etudiants = (await listerEtudiants({ anneeBut: promo })).filter(visible);
  const effectifs = Object.fromEntries(
    await Promise.all(ANNEES.map(async (a) => [a, (await listerEtudiants({ anneeBut: a })).filter(visible).length])),
  );
  const lienFiltre = (p: { promo?: number; referent?: string; parcours?: string; tous?: boolean }) => {
    const ref = p.referent ?? filtreReferent;
    const parc = p.parcours ?? filtreParcours;
    const t = p.tous ?? tous;
    return `/enseignant?promo=${p.promo ?? promo}${admin && ref ? `&referent=${ref}` : ""}${parc ? `&parcours=${parc}` : ""}${!admin && t ? "&tous=1" : ""}`;
  };
  // Bouton à côté de BUT1 BUT2 BUT3 : bascule entre « mes étudiants » et « tous les étudiants ».
  const vueMesEtudiants = admin ? filtreReferent === u.id : !tous;
  const lienBascule = admin ? lienFiltre({ referent: vueMesEtudiants ? "" : u.id }) : lienFiltre({ tous: !tous });

  // Colonnes : les compétences de l'année, selon la version du référentiel (PN) et le parcours de
  // chaque étudiant·e affiché·e (une promotion peut mêler deux PN, ex. redoublants). Sans étudiant,
  // celles de la version attribuée aux nouveaux comptes de cette année.
  const refParDefaut = referentielDe((await pnParAnnee())[promo]);
  const competencesEtu = (e: Utilisateur) => competencesDeLAnnee(referentielDe(e), promo, e.parcours);
  const toutes: Competence[] = etudiants.length
    ? etudiants.flatMap(competencesEtu)
    : competencesDeLAnnee(refParDefaut, promo, filtreParcours || PARCOURS_PAR_DEFAUT);
  const competences = [...new Map(toutes.map((c) => [c.code, c])).values()].sort((a, b) => a.code.localeCompare(b.code, "fr", { numeric: true }));
  const nomsParCode = (code: string) => [...new Set(toutes.filter((c) => c.code === code).map((c) => c.nomCourt))];
  const enTete = (code: string, nomParDefaut: string) => (nomsParCode(code).length > 1 ? "selon parcours" : nomParDefaut);
  const plusieursPN = new Set(etudiants.map((e) => referentielDe(e).code)).size > 1;
  const nomReferent = (id: string | null) => {
    const r = enseignants.find((e) => e.id === id);
    return r ? `${r.prenom} ${r.nom}` : "Sans référent";
  };
  const lienExport = (() => {
    const p = new URLSearchParams();
    if (admin && filtreReferent) p.set("referent", filtreReferent);
    if (filtreParcours) p.set("parcours", filtreParcours);
    const q = p.toString();
    return `/enseignant/export${q ? `?${q}` : ""}`;
  })();

  // Épreuves notées une fois dans l'année (rendez-vous, classeur…) : une colonne chacune.
  const epreuvesPromo = epreuvesDe(notationCourante(), promo);
  const annuelles = epreuvesAnnuelles(epreuvesPromo);

  const lignes = await Promise.all(
    etudiants.map(async (etu) => {
      // Étudiant·e suivi·e (référent·e ou administrateur) : brouillons d'évaluation et « nouveau » ;
      // sinon, consultation : seulement ce qui est publié.
      const suivi = admin || etu.referent_id === u.id;
      const codesEtu = new Set(competencesEtu(etu).map((c) => c.code));
      const args = await getArgumentaires(etu.id);
      const traces = await getTraces(etu.id);
      const evals = await getEvaluations(etu.id);
      const modifsBrutes = await getDernieresModifsEtudiant(etu.id);
      const depots = await getDepots(etu.id);
      const depotsPublies = depotsPublieSet(depots);
      const presentation = await getPresentation(etu.id);
      // Tant qu'un dépôt n'est pas publié, le référent ne doit rien en voir : ni son contenu réel
      // (traité ci-dessous), ni même la date de dernière modification.
      const modifs = new Map([...modifsBrutes].filter(([cle]) => depotsPublies.has(cle)));
      const vu = await getDerniereConsultation(u.id, etu.id);
      const cellules: Record<string, EtatCellule> = {};
      for (const c of competences) {
        if (!codesEtu.has(c.code)) {
          cellules[c.code] = { sansObjet: true, depot: "vide", nbTraces: 0, aArgumentaire: false, note: null, publiee: false, nonPublie: false, nouveau: false, aRevoir: false };
          continue;
        }
        const publie = depotsPublies.has(cleDepot(promo, c.code));
        const aArgumentaire = publie && !!args.find((a) => a.annee === promo && a.competence === c.code)?.texte.trim();
        const nbTraces = publie ? traces.filter((t) => t.annee === promo && t.competence === c.code).length : 0;
        const ev = evals.find((e) => e.annee === promo && e.competence === c.code);
        const derniereModif = modifs.get(cleDepot(promo, c.code));
        cellules[c.code] = {
          depot: aArgumentaire && nbTraces ? "complet" : aArgumentaire || nbTraces ? "partiel" : "vide",
          nbTraces,
          aArgumentaire,
          evaluation: suivi ? ev?.niveau : (ev?.niveau_publie ?? undefined),
          note: suivi ? (ev?.note ?? null) : (ev?.note_publiee ?? null),
          publiee: !!ev?.publiee_le,
          nonPublie: suivi && !!ev && ev.niveau !== "non_evalue" && brouillonNonPublie(ev),
          nouveau: suivi && !!derniereModif && (!vu || derniereModif > vu),
          aRevoir: suivi && !!ev && !!derniereModif && derniereModif > ev.maj_le,
          derniereModif,
        };
      }
      // Années antérieures complétées après coup (historique BUT1/BUT2).
      const historique = [...modifs.entries()].filter(([cle]) => Number(cle.split("-")[0]) < promo).length;
      const rdvs = await getRendezVous(etu.id);
      const notesEp = await getNotesEpreuves(etu.id);
      const epreuves = annuelles.map((e) => {
        const l =
          e.type === "rdv"
            ? rdvs.find((r) => r.annee === promo && r.numero === numeroRdv(epreuvesPromo, e))
            : notesEp.find((n) => n.annee === promo && n.epreuve === e.id);
        // Hors de ses étudiants, un·e enseignant·e ne voit que les notes publiées.
        const note = !l ? null : suivi ? l.note : l.publie_le ? l.note_publiee : null;
        const nonPublie = suivi && !!l && l.note !== null && (l.note_publiee !== l.note || (l.commentaire_publie ?? "") !== l.commentaire);
        return { id: e.id, note, nonPublie };
      });
      return { etu, cellules, historique, epreuves, depotsPublies, presentationPubliee: !!presentation?.publie_le, suivi };
    }),
  );

  const cellulesUtiles = lignes.flatMap((l) => Object.values(l.cellules)).filter((c) => !c.sansObjet);
  const stats = {
    complets: cellulesUtiles.filter((c) => c.depot === "complet").length,
    publiees: cellulesUtiles.filter((c) => c.publiee).length,
    aPublier:
      cellulesUtiles.filter((c) => c.nonPublie).length +
      lignes.flatMap((l) => l.epreuves).filter((e) => e.nonPublie).length,
    nouveaux: cellulesUtiles.filter((c) => c.nouveau).length,
    total: cellulesUtiles.length,
  };
  const infosParEtudiant = new Map(lignes.map((l) => [l.etu.id, { depotsPublies: l.depotsPublies, presentationPubliee: l.presentationPubliee }]));
  const journal = (
    await getJournal({
      anneeBut: promo,
      referentId: filtreReferent && filtreReferent !== "aucun" ? filtreReferent : undefined,
      limite: 40,
    })
  )
    .filter((j) => etudiants.some((e) => e.id === j.etudiant_id))
    .filter((j) => {
      const infos = infosParEtudiant.get(j.etudiant_id);
      return !infos || entreeJournalVisible(j, infos.depotsPublies, infos.presentationPubliee);
    })
    .slice(0, 25);

  return (
    <>
      <EnTete utilisateur={u} />
      <main className="mx-auto w-full max-w-7xl flex-1 px-4 py-6 sm:px-6">
        <div className="mb-5 flex flex-wrap items-end justify-between gap-4">
          <div>
            <h1 className="text-2xl font-semibold">{admin ? "Suivi des portfolios" : tous ? "Tous les étudiants" : "Mes étudiants"}</h1>
            <p className="text-sm text-muted">
              {admin
                ? vueMesEtudiants
                  ? "Vue administrateur : étudiants dont vous êtes l'enseignant·e référent·e"
                  : "Vue administrateur : tous les étudiants"
                : tous
                  ? "Tous les portfolios en consultation ; vous évaluez seulement les étudiants dont vous êtes le ou la référent·e"
                  : "Étudiants dont vous êtes l'enseignant·e référent·e"}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-3">
            <div className="flex items-center gap-1 rounded-lg border border-line bg-surface p-1">
              {ANNEES.map((a) => (
                <Link
                  key={a}
                  href={lienFiltre({ promo: a })}
                  className={`rounded-md px-3 py-1.5 text-sm font-medium ${a === promo ? "bg-primary text-white" : "hover:bg-primary-soft"}`}
                >
                  BUT{a} <span className={`text-xs ${a === promo ? "text-white/80" : "text-muted"}`}>({effectifs[a]})</span>
                </Link>
              ))}
            </div>
            <Link
              href={lienBascule}
              className={`rounded-md border px-3 py-2 text-sm font-medium ${
                vueMesEtudiants ? "border-line bg-surface hover:bg-primary-soft" : "border-primary bg-primary-soft text-primary hover:opacity-90"
              }`}
            >
              {vueMesEtudiants ? "Afficher tous les étudiants" : "Afficher mes étudiants"}
            </Link>
            <a
              href={lienExport}
              className="rounded-md border border-line bg-surface px-3 py-2 text-sm font-medium hover:bg-primary-soft"
              title="Toutes les années, au format Excel"
            >
              Exporter les notes (Excel)
            </a>
          </div>
        </div>

        {admin && (
          <div className="mb-5 flex flex-wrap items-center gap-2 text-sm">
            <span className="text-muted">Référent :</span>
            {[{ id: "", nom: "Tous" }, ...enseignants.map((e) => ({ id: e.id, nom: `${e.prenom} ${e.nom}` })), { id: "aucun", nom: "Sans référent" }].map(
              (r) => (
                <Link
                  key={r.id || "tous"}
                  href={lienFiltre({ referent: r.id })}
                  className={`rounded-full border px-3 py-1 ${filtreReferent === r.id ? "border-primary bg-primary-soft text-primary" : "border-line bg-surface hover:bg-primary-soft"}`}
                >
                  {r.nom}
                </Link>
              ),
            )}
            <Link href="/admin/affectations" className="ml-auto text-primary hover:underline">
              Gérer les affectations →
            </Link>
          </div>
        )}

        <div className="mb-5 flex flex-wrap items-center gap-2 text-sm">
          <span className="text-muted">Parcours :</span>
          {[{ code: "", libelle: "Tous" }, ...codesParcours.map((code) => ({ code, libelle: code }))].map((p) => (
            <Link
              key={p.code || "tous"}
              href={lienFiltre({ parcours: p.code })}
              title={p.code ? (tousLesReferentiels().flatMap((r) => r.parcours).find((x) => x.code === p.code)?.intitule ?? p.code) : "Tous les parcours"}
              className={`rounded-full border px-3 py-1 ${filtreParcours === p.code ? "border-primary bg-primary-soft text-primary" : "border-line bg-surface hover:bg-primary-soft"}`}
            >
              {p.libelle}
            </Link>
          ))}
          {!filtreParcours && competences.some((c) => !c.troncCommun) && (
            <span className="text-xs text-muted">Les compétences de parcours dépendent du parcours de chaque étudiant·e.</span>
          )}
          {plusieursPN && <span className="text-xs text-amber-800">Cette promotion mêle plusieurs programmes nationaux (PN) : « — » si une compétence ne concerne pas l&apos;étudiant·e.</span>}
        </div>

        <div className="mb-6 grid grid-cols-2 gap-3 sm:grid-cols-5">
          <Indicateur valeur={etudiants.length} libelle="étudiants" />
          <Indicateur valeur={`${stats.complets}/${stats.total}`} libelle="dépôts complets" />
          <Indicateur valeur={`${stats.publiees}/${stats.total}`} libelle="évaluations publiées" />
          <Indicateur valeur={stats.aPublier} libelle="brouillons à publier" ton={stats.aPublier > 0 ? "ambre" : undefined} />
          <Indicateur valeur={stats.nouveaux} libelle="modifiés depuis votre dernière visite" ton={stats.nouveaux > 0 ? "rose" : undefined} />
        </div>

        <div className="grid gap-6 xl:grid-cols-[1fr_340px]">
          <section className="overflow-x-auto rounded-xl border border-line bg-surface">
            <table className="w-full min-w-[640px] text-sm">
              <thead>
                <tr className="border-b border-line text-left">
                  <th className="px-4 py-3 font-medium">Étudiant·e</th>
                  {competences.map((c) => (
                    <th
                      key={c.code}
                      className="px-2 py-3 text-center font-medium"
                      title={nomsParCode(c.code).length > 1 ? `Selon le parcours : ${nomsParCode(c.code).join(", ")}` : c.intitule}
                    >
                      <span className="inline-flex items-center gap-1.5">
                        <span className={`h-2 w-2 rounded-full ${couleurCompetence(c.code).pastille}`} />
                        {c.code} {enTete(c.code, c.nomCourt)}
                      </span>
                    </th>
                  ))}
                  {annuelles.map((e) => (
                    <th key={e.id} className="px-2 py-3 text-center font-medium" title={`${e.libelle} (${formatPoids(e.poids)} de chaque note finale)`}>
                      {libelleCourt(epreuvesPromo, e)}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {lignes.map(({ etu, cellules, historique, epreuves, suivi }) => (
                  <tr key={etu.id} className="border-b border-line last:border-0">
                    <td className="px-4 py-3">
                      <Link href={`/portfolio/${etu.id}?annee=${promo}&onglet=complet`} className="font-medium hover:text-primary hover:underline">
                        {etu.nom} {etu.prenom}
                      </Link>
                      <div className="text-xs text-muted">
                        {infosParcours(referentielDe(etu), etu.parcours).code}
                        {etu.groupe && ` · ${etu.groupe}`}
                        {(admin || tous) && ` · ${nomReferent(etu.referent_id)}`}
                        {plusieursPN && ` · ${referentielDe(etu).code}`}
                        {!suivi && " · consultation"}
                        {historique > 0 && ` · historique complété (${historique})`}
                      </div>
                    </td>
                    {competences.map((c) => (
                      <td key={c.code} className="px-2 py-2 text-center">
                        <CelluleSuivi href={`/portfolio/${etu.id}?annee=${promo}&onglet=${c.code}`} etat={cellules[c.code]} />
                      </td>
                    ))}
                    {epreuves.map((x) => (
                      <td key={x.id} className="px-2 py-2 text-center">
                        <Link
                          href={`/portfolio/${etu.id}?annee=${promo}&onglet=suivi`}
                          className="inline-flex min-w-[56px] flex-col items-center rounded-lg border border-line px-2 py-1.5 hover:ring-2 hover:ring-primary/30"
                        >
                          <span className="text-sm font-semibold tabular-nums">{x.note !== null ? formatNote(x.note) : "—"}</span>
                          {x.nonPublie && <span className="text-[10px] text-slate-500">non publiée</span>}
                        </Link>
                      </td>
                    ))}
                  </tr>
                ))}
                {lignes.length === 0 && (
                  <tr>
                    <td colSpan={competences.length + 1 + annuelles.length} className="px-4 py-8 text-center text-muted">
                      {admin || tous ? "Aucun étudiant pour ce filtre." : "Aucun étudiant ne vous est affecté dans cette promotion."}
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
            <Legende />
          </section>

          <section className="h-fit rounded-xl border border-line bg-surface p-5 text-sm">
            <h2 className="mb-3 text-base font-semibold">Activité récente · BUT{promo}</h2>
            <Journal entrees={journal} avecEtudiant />
          </section>
        </div>
      </main>
    </>
  );
}

function Indicateur({ valeur, libelle, ton }: { valeur: React.ReactNode; libelle: string; ton?: "rose" | "ambre" }) {
  const styles = {
    rose: ["border-rose-200 bg-rose-50", "text-rose-700"],
    ambre: ["border-amber-200 bg-amber-50", "text-amber-800"],
  };
  const [cadre, chiffre] = ton ? styles[ton] : ["border-line bg-surface", ""];
  return (
    <div className={`rounded-xl border p-4 ${cadre}`}>
      <div className={`text-2xl font-semibold ${chiffre}`}>{valeur}</div>
      <div className="text-xs text-muted">{libelle}</div>
    </div>
  );
}

function CelluleSuivi({ href, etat }: { href: string; etat: EtatCellule }) {
  if (etat.sansObjet) {
    return (
      <span title="Compétence non travaillée par cet·te étudiant·e (autre parcours ou autre PN)" className="text-slate-300">
        —
      </span>
    );
  }
  const fond =
    etat.depot === "complet" ? "border-emerald-200 bg-emerald-50/60" : etat.depot === "partiel" ? "border-amber-200 bg-amber-50/60" : "border-dashed border-slate-200";
  const detail = [
    etat.aArgumentaire ? "argumentaire" : "pas d'argumentaire",
    `${etat.nbTraces} trace${etat.nbTraces > 1 ? "s" : ""}`,
    etat.derniereModif ? `modifié ${dateRelative(etat.derniereModif)}` : null,
  ]
    .filter(Boolean)
    .join(" · ");
  return (
    <Link href={href} title={detail} className={`relative mx-auto flex min-h-[58px] max-w-[150px] flex-col items-center justify-center gap-1 rounded-lg border px-2 py-1.5 hover:ring-2 hover:ring-primary/30 ${fond}`}>
      {etat.nouveau && <span className="absolute right-1.5 top-1.5 h-2 w-2 rounded-full bg-rose-600" title="Modifié depuis votre dernière visite" />}
      <span className="text-xs text-muted">
        {etat.depot === "vide" ? "—" : `${etat.aArgumentaire ? "Arg." : "∅ arg."} · ${etat.nbTraces} PDF`}
      </span>
      {etat.evaluation && etat.evaluation !== "non_evalue" ? (
        <BadgeEvaluation niveau={etat.evaluation} note={etat.note} compact />
      ) : (
        etat.depot !== "vide" && <span className="text-[11px] text-slate-500">À évaluer</span>
      )}
      {etat.nonPublie && <span className="text-[10px] font-medium text-slate-500">non publiée</span>}
      {etat.aRevoir && <span className="text-[10px] font-medium text-amber-700">modifié après éval.</span>}
    </Link>
  );
}

function Legende() {
  return (
    <div className="flex flex-wrap gap-x-5 gap-y-1 border-t border-line px-4 py-3 text-xs text-muted">
      <span className="flex items-center gap-1.5"><span className="h-3 w-3 rounded border border-emerald-200 bg-emerald-50" /> Argumentaire + trace</span>
      <span className="flex items-center gap-1.5"><span className="h-3 w-3 rounded border border-amber-200 bg-amber-50" /> Dépôt incomplet</span>
      <span className="flex items-center gap-1.5"><span className="h-3 w-3 rounded border border-dashed border-slate-300" /> Rien déposé</span>
      <span className="flex items-center gap-1.5"><span className="h-2 w-2 rounded-full bg-rose-600" /> Modifié depuis votre dernière visite</span>
      <span>« non publiée » : évaluation en brouillon, invisible pour l&apos;étudiant·e</span>
    </div>
  );
}
