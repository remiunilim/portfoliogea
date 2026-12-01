import ExcelJS from "exceljs";
import { getEvaluations, getNotesEpreuves, getRendezVous, notationCourante, notesDeLAnnee, referentielDe, type Utilisateur } from "./db";
import { ANNEES, competencesDeLAnnee, infosParcours, libelleEvaluation } from "./referentiel";
import { epreuveCompetence, epreuvesAnnuelles, epreuvesDe, numeroRdv } from "./notation";

// Export Excel des notes (brouillons et publiées) d'une liste d'étudiants, une feuille par année
// de BUT, avec une colonne par épreuve de la notation en vigueur. Utilisé par un enseignant
// référent (ses étudiants) et par l'administrateur (tous les étudiants, ou un filtre par
// référent/parcours) — voir /enseignant/export.

export async function genererNotesExcel(etudiants: Utilisateur[], nomReferent: (id: string | null) => string): Promise<Buffer> {
  const classeur = new ExcelJS.Workbook();

  for (const annee of ANNEES) {
    const promo = etudiants.filter((e) => e.annee_but === annee);
    const feuille = classeur.addWorksheet(`BUT${annee}`);
    const epreuves = epreuvesDe(notationCourante(), annee);
    const annuelles = epreuvesAnnuelles(epreuves);
    const parComp = epreuveCompetence(epreuves);
    // Les compétences travaillées (et leurs libellés) dépendent du référentiel et du parcours de
    // chaque étudiant ; une colonne par code rencontré dans la promotion, vide si non applicable.
    const codes = [...new Set(promo.flatMap((e) => competencesDeLAnnee(referentielDe(e), annee, e.parcours).map((c) => c.code)))].sort((a, b) =>
      a.localeCompare(b, "fr", { numeric: true }),
    );

    const colonnes = [
      { header: "Nom", width: 16 },
      { header: "Prénom", width: 16 },
      { header: "Parcours", width: 10 },
      { header: "Groupe", width: 10 },
      { header: "Référent", width: 20 },
    ];
    for (const code of codes) {
      colonnes.push({ header: `${code} Niveau`, width: 24 });
      if (parComp) colonnes.push({ header: `${code} ${parComp.libelle} (${parComp.poids} %)`, width: 14 });
      colonnes.push({ header: `${code} Publiée`, width: 9 });
    }
    for (const e of annuelles) {
      colonnes.push({ header: `${e.libelle} (${e.poids} %)`, width: 14 });
      colonnes.push({ header: `${e.libelle} Publiée`, width: 9 });
    }
    if (epreuves.length) for (const code of codes) colonnes.push({ header: `${code} Note finale`, width: 12 });
    feuille.columns = colonnes;
    feuille.getRow(1).font = { bold: true };

    for (const etu of promo) {
      const evaluations = await getEvaluations(etu.id);
      const rendezVous = await getRendezVous(etu.id);
      const notesEpreuves = await getNotesEpreuves(etu.id);
      const ref = referentielDe(etu);
      const competences = competencesDeLAnnee(ref, annee, etu.parcours);
      const { finale } = notesDeLAnnee({ evaluations, rendezVous, notesEpreuves }, annee, false);

      const ligne: (string | number)[] = [etu.nom, etu.prenom, infosParcours(ref, etu.parcours).code, etu.groupe ?? "", nomReferent(etu.referent_id)];
      for (const code of codes) {
        const c = competences.find((cc) => cc.code === code);
        const ev = c ? evaluations.find((e) => e.annee === annee && e.competence === code) : undefined;
        ligne.push(c ? (ev?.niveau ? libelleEvaluation(ev.niveau) : "") : "");
        if (parComp) ligne.push(c && ev?.note !== null && ev?.note !== undefined ? ev.note : "");
        ligne.push(c ? (ev?.publiee_le ? "Oui" : "Non") : "");
      }
      for (const e of annuelles) {
        const l =
          e.type === "rdv"
            ? rendezVous.find((r) => r.annee === annee && r.numero === numeroRdv(epreuves, e))
            : notesEpreuves.find((n) => n.annee === annee && n.epreuve === e.id);
        ligne.push(l?.note ?? "");
        ligne.push(l ? (l.publie_le ? "Oui" : "Non") : "");
      }
      if (epreuves.length) {
        for (const code of codes) {
          const c = competences.find((cc) => cc.code === code);
          ligne.push(c ? (finale(code) ?? "") : "");
        }
      }
      feuille.addRow(ligne);
    }
    if (promo.length === 0) feuille.addRow(["Aucun étudiant."]);
  }

  return Buffer.from(await classeur.xlsx.writeBuffer());
}
