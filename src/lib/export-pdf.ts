import fs from "node:fs";
import { PDFDocument, rgb, StandardFonts, type PDFFont, type PDFPage, type RGB } from "pdf-lib";
import {
  cheminFichier,
  getArgumentaires,
  getDepots,
  getEvaluations,
  getRendezVous,
  getNotesEpreuves,
  notationCourante,
  notesDeLAnnee,
  getPresentation,
  getTraces,
  getUtilisateur,
  referentielDe,
  acsDeTrace,
  type Utilisateur,
} from "./db";
import { cleDepot, depotsPublieSet } from "./affichage";
import {
  codeAC,
  competencesDeLAnnee,
  formatNote,
  libelleEvaluation,
  infosParcours,
  type AnneeBUT,
} from "./referentiel";
import { epreuveCompetence, epreuvesAnnuelles, epreuvesDe, formatPoids, formuleNoteFinale, libelleCourt, numeroRdv } from "./notation";

// Assemble le portfolio complet en un seul PDF : couverture, sommaire, présentation,
// puis pour chaque année et chaque compétence l'argumentaire suivi des traces PDF déposées.
// Seules les évaluations publiées y figurent.

const A4 = { largeur: 595.28, hauteur: 841.89 };
const MARGE = 56;
const LARGEUR_TEXTE = A4.largeur - 2 * MARGE;

const hex = (h: string): RGB => rgb(parseInt(h.slice(1, 3), 16) / 255, parseInt(h.slice(3, 5), 16) / 255, parseInt(h.slice(5, 7), 16) / 255);
const COULEURS = {
  texte: hex("#1c2430"),
  discret: hex("#5d6878"),
  ligne: hex("#e2e6ec"),
  primaire: hex("#1f5f8b"),
  fondPrimaire: hex("#e6f0f7"),
  C1: hex("#0284c7"),
  C2: hex("#d97706"),
  C3: hex("#059669"),
  C4: hex("#7c3aed"),
  C5: hex("#e11d48"),
} as const;

type Polices = { normale: PDFFont; grasse: PDFFont; italique: PDFFont };

// Les polices standard du PDF ne couvrent que le jeu WinAnsi : on remplace le reste.
const REMPLACEMENTS: Record<string, string> = {
  "‘": "'", "’": "'", "“": '"', "”": '"', "–": "-", "—": "-",
  "…": "...", " ": " ", " ": " ", " ": " ", "→": "->", "≤": "<=", "≥": ">=",
};
function nettoyer(texte: string, police: PDFFont): string {
  let sortie = "";
  for (const car of texte.replace(/\r/g, "")) {
    const c = REMPLACEMENTS[car] ?? car;
    try {
      police.widthOfTextAtSize(c, 10);
      sortie += c;
    } catch {
      sortie += "?";
    }
  }
  return sortie;
}

function couperLignes(texte: string, police: PDFFont, taille: number, largeur: number): string[] {
  const lignes: string[] = [];
  for (const paragraphe of nettoyer(texte, police).split("\n")) {
    let courante = "";
    for (const mot of paragraphe.split(/ +/)) {
      const essai = courante ? `${courante} ${mot}` : mot;
      if (police.widthOfTextAtSize(essai, taille) <= largeur || !courante) {
        courante = essai;
      } else {
        lignes.push(courante);
        courante = mot;
      }
    }
    lignes.push(courante);
  }
  return lignes;
}

// Mise en page séquentielle : gère le curseur vertical et les sauts de page.
class Redaction {
  page!: PDFPage;
  y = 0;
  constructor(
    private doc: PDFDocument,
    private polices: Polices,
    private pagesGenerees: Set<PDFPage>,
  ) {}

  nouvellePage() {
    this.page = this.doc.addPage([A4.largeur, A4.hauteur]);
    this.pagesGenerees.add(this.page);
    this.y = A4.hauteur - MARGE;
    return this.page;
  }

  assurer(hauteur: number) {
    if (this.y - hauteur < MARGE + 20) this.nouvellePage();
  }

  espace(h: number) {
    this.y -= h;
  }

  texte(
    contenu: string,
    o: { taille?: number; police?: keyof Polices; couleur?: RGB; interligne?: number; retrait?: number; puce?: boolean } = {},
  ) {
    const taille = o.taille ?? 10.5;
    const police = this.polices[o.police ?? "normale"];
    const interligne = o.interligne ?? taille * 1.45;
    const retrait = o.retrait ?? 0;
    const couleur = o.couleur ?? COULEURS.texte;
    couperLignes(contenu, police, taille, LARGEUR_TEXTE - retrait).forEach((ligne, i) => {
      this.assurer(interligne);
      this.y -= interligne;
      const base = this.y + interligne - taille;
      if (o.puce && i === 0) this.page.drawText("•", { x: MARGE + 2, y: base, size: taille, font: police, color: COULEURS.discret });
      this.page.drawText(ligne, { x: MARGE + retrait, y: base, size: taille, font: police, color: couleur });
    });
  }

  puces(elements: string[], taille = 10) {
    for (const el of elements) this.texte(el, { taille, retrait: 12, puce: true });
  }

  titreSection(titre: string, couleur: RGB = COULEURS.primaire) {
    this.assurer(40);
    this.espace(14);
    this.texte(titre.toUpperCase(), { taille: 9, police: "grasse", couleur });
    this.espace(4);
    this.page.drawLine({ start: { x: MARGE, y: this.y }, end: { x: A4.largeur - MARGE, y: this.y }, thickness: 0.6, color: COULEURS.ligne });
    this.espace(4);
  }
}

// `pourReferent` : true quand le PDF est généré pour quelqu'un d'autre que l'étudiant·e (son
// référent ou l'administrateur) — dans ce cas, les dépôts (présentation, argumentaire, traces) non
// encore publiés par l'étudiant·e sont omis, comme dans l'affichage à l'écran.
export async function genererPortfolioPdf(etudiant: Utilisateur, pourReferent = false): Promise<Uint8Array> {
  const ref = referentielDe(etudiant);
  const parcoursEtudiant = infosParcours(ref, etudiant.parcours);
  const doc = await PDFDocument.create();
  const nomComplet = `${etudiant.prenom} ${etudiant.nom}`;
  doc.setTitle(`Portfolio de compétences - ${nomComplet}`);
  doc.setAuthor(nomComplet);
  doc.setSubject(`BUT GEA parcours ${parcoursEtudiant.code}`);
  doc.setProducer("Folio GEA");
  const polices: Polices = {
    normale: await doc.embedFont(StandardFonts.Helvetica),
    grasse: await doc.embedFont(StandardFonts.HelveticaBold),
    italique: await doc.embedFont(StandardFonts.HelveticaOblique),
  };
  const pagesGenerees = new Set<PDFPage>();
  const r = new Redaction(doc, polices, pagesGenerees);
  const sommaire: { titre: string; niveau: 0 | 1; page: PDFPage }[] = [];

  const anneeMax = (etudiant.annee_but ?? 1) as AnneeBUT;
  const referent = etudiant.referent_id ? await getUtilisateur(etudiant.referent_id) : undefined;
  const presentation = await getPresentation(etudiant.id);
  const argumentaires = await getArgumentaires(etudiant.id);
  const traces = await getTraces(etudiant.id);
  const evaluations = await getEvaluations(etudiant.id);
  const rendezVous = await getRendezVous(etudiant.id);
  const notesEpreuves = await getNotesEpreuves(etudiant.id);
  const donneesNotes = { evaluations, rendezVous, notesEpreuves };
  const depotsPublies = depotsPublieSet(await getDepots(etudiant.id));
  const presentationVisible = !pourReferent || !!presentation?.publie_le;
  const dateExport = new Intl.DateTimeFormat("fr-FR", { dateStyle: "long" }).format(new Date());
  const dateCourte = (iso: string) => new Intl.DateTimeFormat("fr-FR", { dateStyle: "medium" }).format(new Date(iso));

  // ---- Couverture ----
  const couverture = r.nouvellePage();
  couverture.drawRectangle({ x: 0, y: A4.hauteur - 300, width: A4.largeur, height: 300, color: COULEURS.primaire });
  couverture.drawText("PORTFOLIO DE COMPÉTENCES", { x: MARGE, y: A4.hauteur - 120, size: 12, font: polices.grasse, color: rgb(1, 1, 1) });
  couverture.drawText(nettoyer(nomComplet, polices.grasse), { x: MARGE, y: A4.hauteur - 170, size: 32, font: polices.grasse, color: rgb(1, 1, 1) });
  couverture.drawText(nettoyer(`BUT Gestion des entreprises et des administrations - BUT${anneeMax}`, polices.normale), {
    x: MARGE, y: A4.hauteur - 205, size: 13, font: polices.normale, color: rgb(1, 1, 1),
  });
  couverture.drawText(nettoyer(`Parcours ${parcoursEtudiant.code} : ${parcoursEtudiant.intitule}`, polices.normale), {
    x: MARGE, y: A4.hauteur - 225, size: 11, font: polices.normale, color: rgb(1, 1, 1),
  });
  r.y = A4.hauteur - 360;
  const ligneInfo = (libelle: string, valeur: string) => {
    r.texte(libelle, { taille: 9, police: "grasse", couleur: COULEURS.discret });
    r.texte(valeur, { taille: 12 });
    r.espace(10);
  };
  ligneInfo("GROUPE", etudiant.groupe ?? "-");
  ligneInfo("ENSEIGNANT·E RÉFÉRENT·E", referent ? `${referent.prenom} ${referent.nom}` : "Non affecté");
  ligneInfo("ANNÉES COUVERTES", Array.from({ length: anneeMax }, (_, i) => `BUT${i + 1}`).join(", "));
  ligneInfo("DOCUMENT GÉNÉRÉ LE", dateExport);

  // ---- Présentation ----
  r.nouvellePage();
  sommaire.push({ titre: "Présentation", niveau: 0, page: r.page });
  r.texte("Présentation", { taille: 22, police: "grasse" });
  r.espace(8);
  r.titreSection("Qui suis-je ?");
  r.texte(
    !presentationVisible ? "Brouillon non encore publié par l'étudiant·e." : presentation?.texte || "Non renseigné.",
    { police: presentationVisible && presentation?.texte ? "normale" : "italique" },
  );
  r.titreSection("Projet professionnel");
  r.texte(
    !presentationVisible ? "Brouillon non encore publié par l'étudiant·e." : presentation?.projet_pro || "Non renseigné.",
    { police: presentationVisible && presentation?.projet_pro ? "normale" : "italique" },
  );

  // ---- Compétences, année par année ----
  for (let annee = 1 as AnneeBUT; annee <= anneeMax; annee = (annee + 1) as AnneeBUT) {
    let premiereDeLAnnee = true;
    for (const c of competencesDeLAnnee(ref, annee, etudiant.parcours)) {
      const niveau = c.niveaux[annee]!;
      const couleur = COULEURS[c.code as keyof typeof COULEURS] ?? COULEURS.primaire;
      const depotVisible = !pourReferent || depotsPublies.has(cleDepot(annee, c.code));
      const arg = depotVisible ? argumentaires.find((a) => a.annee === annee && a.competence === c.code) : undefined;
      const ev = evaluations.find((e) => e.annee === annee && e.competence === c.code);
      const tracesComp = depotVisible ? traces.filter((t) => t.annee === annee && t.competence === c.code) : [];

      const page = r.nouvellePage();
      if (premiereDeLAnnee) {
        sommaire.push({ titre: `BUT${annee}`, niveau: 0, page });
        premiereDeLAnnee = false;
      }
      sommaire.push({ titre: `${c.code} · ${c.intitule}`, niveau: 1, page });

      // Bandeau de la compétence
      page.drawRectangle({ x: 0, y: A4.hauteur - 128, width: A4.largeur, height: 128, color: couleur });
      page.drawText(nettoyer(`BUT${annee} · ${c.code} · ${c.troncCommun ? "Tronc commun" : `Parcours ${parcoursEtudiant.code}`}`, polices.grasse), {
        x: MARGE, y: A4.hauteur - 46, size: 9.5, font: polices.grasse, color: rgb(1, 1, 1),
      });
      let yBandeau = A4.hauteur - 72;
      for (const ligne of couperLignes(c.intitule, polices.grasse, 18, LARGEUR_TEXTE)) {
        page.drawText(ligne, { x: MARGE, y: yBandeau, size: 18, font: polices.grasse, color: rgb(1, 1, 1) });
        yBandeau -= 22;
      }
      page.drawText(nettoyer(`Niveau ${niveau.niveau} - ${niveau.libelle}`, polices.normale), {
        x: MARGE, y: A4.hauteur - 116, size: 10.5, font: polices.normale, color: rgb(1, 1, 1),
      });
      r.y = A4.hauteur - 150;

      r.titreSection("Évaluation", couleur);
      if (ev?.publiee_le && ev.niveau_publie) {
        const noteComp = ev.note_publiee;
        const epComp = epreuveCompetence(epreuvesDe(notationCourante(), annee));
        r.texte(`${libelleEvaluation(ev.niveau_publie)}${noteComp !== null ? ` · ${epComp ? `${epComp.libelle} : ` : ""}${formatNote(noteComp)}` : ""}`, { taille: 12, police: "grasse" });
        const finale = notesDeLAnnee(donneesNotes, annee, true).finale(c.code);
        if (finale !== null) {
          r.texte(`Note finale de la compétence : ${formatNote(finale)} (toutes épreuves de l'année)`, { taille: 10, police: "grasse", couleur });
        }
        if (ev.commentaire_publie) r.texte(ev.commentaire_publie);
        r.texte(`Publiée le ${dateCourte(ev.publiee_le)}`, { taille: 8.5, couleur: COULEURS.discret });
      } else {
        r.texte("Pas encore d'évaluation publiée.", { police: "italique", couleur: COULEURS.discret });
      }

      r.titreSection("Apprentissages critiques visés", couleur);
      r.puces(niveau.apprentissagesCritiques.map((ac, i) => `${codeAC(c, annee, i)}  ${ac}`), 9.5);

      r.titreSection("Argumentaire", couleur);
      r.texte(
        !depotVisible ? "Brouillon non encore publié par l'étudiant·e." : arg?.texte || "Aucun argumentaire déposé.",
        { police: depotVisible && arg?.texte ? "normale" : "italique" },
      );

      r.titreSection(`Traces jointes (${tracesComp.length})`, couleur);
      if (!depotVisible) r.texte("Brouillon non encore publié par l'étudiant·e.", { police: "italique", couleur: COULEURS.discret });
      else if (tracesComp.length === 0) r.texte("Aucune trace déposée.", { police: "italique", couleur: COULEURS.discret });
      tracesComp.forEach((t, i) => {
        r.texte(`Trace ${i + 1} : ${t.titre}`, { police: "grasse" });
        if (t.description) r.texte(t.description, { taille: 9.5, couleur: COULEURS.discret, retrait: 12 });
        const ac = acsDeTrace(t);
        const details = [t.date_realisation ? `Réalisée le ${dateCourte(t.date_realisation)}` : "", ac.length ? `AC couverts : ${ac.join(", ")}` : ""]
          .filter(Boolean)
          .join(" · ");
        if (details) r.texte(details, { taille: 9.5, couleur: COULEURS.discret, retrait: 12 });
      });

      // Pages des traces, à la suite de la compétence
      for (const [i, t] of tracesComp.entries()) {
        const etiquette = nettoyer(`${c.code} BUT${annee} · Trace ${i + 1} : ${t.titre}`, polices.normale);
        try {
          const source = await PDFDocument.load(fs.readFileSync(cheminFichier(t.id)), { ignoreEncryption: true });
          const pages = await doc.copyPages(source, source.getPageIndices());
          for (const p of pages) {
            doc.addPage(p);
            // Petite étiquette en pied de page pour situer la trace dans le portfolio.
            const { width } = p.getSize();
            const largeur = Math.min(polices.normale.widthOfTextAtSize(etiquette, 7) + 10, width - 20);
            p.drawRectangle({ x: 10, y: 6, width: largeur, height: 12, color: rgb(1, 1, 1), opacity: 0.85 });
            p.drawText(etiquette, { x: 15, y: 9.5, size: 7, font: polices.normale, color: COULEURS.discret, maxWidth: largeur - 10 });
          }
        } catch {
          r.nouvellePage();
          r.texte(etiquette, { police: "grasse" });
          r.espace(8);
          r.texte(`Le fichier « ${t.fichier_nom} » n'a pas pu être intégré (PDF protégé ou endommagé). Il reste consultable dans Folio GEA.`, {
            police: "italique",
            couleur: COULEURS.discret,
          });
        }
      }
    }

    // ---- Épreuves et notes finales de l'année (notes publiées uniquement), selon la notation ----
    const { epreuves, noteAnnuelle, noteCompetence, finale } = notesDeLAnnee(donneesNotes, annee, true);
    if (epreuves.length) {
      const pageNotes = r.nouvellePage();
      sommaire.push({ titre: `Notes de l'année et notes finales · BUT${annee}`, niveau: 1, page: pageNotes });
      r.texte(`Notes de l'année et notes finales · BUT${annee}`, { taille: 18, police: "grasse" });
      r.espace(6);
      for (const e of epreuvesAnnuelles(epreuves)) {
        const ligne =
          e.type === "rdv"
            ? rendezVous.find((x) => x.annee === annee && x.numero === numeroRdv(epreuves, e))
            : notesEpreuves.find((x) => x.annee === annee && x.epreuve === e.id);
        r.titreSection(`${e.libelle} (${formatPoids(e.poids)} de chaque note finale)`);
        if (ligne?.publie_le && ligne.note_publiee !== null) {
          const date = ligne && "date_rdv" in ligne && ligne.date_rdv ? ` · rendez-vous du ${dateCourte(ligne.date_rdv)}` : "";
          r.texte(`${formatNote(ligne.note_publiee)}${date}`, { taille: 12, police: "grasse" });
          if (ligne.commentaire_publie) r.texte(ligne.commentaire_publie);
        } else {
          r.texte("Pas encore de note publiée.", { police: "italique", couleur: COULEURS.discret });
        }
      }
      r.titreSection("Notes finales par compétence");
      // Colonnes : compétence, une par épreuve, note finale.
      const largeurEpreuve = Math.min(80, (LARGEUR_TEXTE - 150 - 70) / epreuves.length);
      const colonnes = [MARGE, ...epreuves.map((_, i) => MARGE + 150 + i * largeurEpreuve), MARGE + 150 + epreuves.length * largeurEpreuve];
      const ligneTableau = (cellules: string[], police: keyof Polices, couleur: RGB = COULEURS.texte, taille = 9.5) => {
        r.assurer(18);
        r.y -= 16;
        cellules.forEach((t, i) =>
          r.page.drawText(nettoyer(t, polices[police]), { x: colonnes[i], y: r.y + 4, size: taille, font: polices[police], color: couleur, maxWidth: (colonnes[i + 1] ?? A4.largeur - MARGE) - colonnes[i] - 4 }),
        );
        r.page.drawLine({ start: { x: MARGE, y: r.y }, end: { x: A4.largeur - MARGE, y: r.y }, thickness: 0.4, color: COULEURS.ligne });
      };
      ligneTableau(
        ["Compétence", ...epreuves.map((e) => `${e.type === "competence" ? e.libelle : libelleCourt(epreuves, e)} (${formatPoids(e.poids)})`), "Note finale"],
        "grasse",
        COULEURS.discret,
        8,
      );
      const v = (n: number | null) => (n === null ? "-" : formatNote(n));
      for (const c of competencesDeLAnnee(ref, annee, etudiant.parcours)) {
        const f = finale(c.code);
        ligneTableau(
          [`${c.code} ${c.nomCourt}`, ...epreuves.map((e) => v(e.type === "competence" ? noteCompetence(c.code) : noteAnnuelle(e.id))), f === null ? "en attente" : formatNote(f)],
          "normale",
        );
      }
      r.espace(10);
      r.texte(`Note finale = ${formuleNoteFinale(epreuves)}, calculée sur les notes publiées.`, { taille: 8.5, couleur: COULEURS.discret });
    }
  }

  // ---- Sommaire, inséré après la couverture une fois les numéros de page connus ----
  const pageSommaire = doc.insertPage(1, [A4.largeur, A4.hauteur]);
  pagesGenerees.add(pageSommaire);
  const toutes = doc.getPages();
  const numero = (p: PDFPage) => toutes.indexOf(p) + 1;
  pageSommaire.drawText("Sommaire", { x: MARGE, y: A4.hauteur - MARGE - 22, size: 22, font: polices.grasse, color: COULEURS.texte });
  let y = A4.hauteur - MARGE - 60;
  for (const entree of sommaire) {
    const police = entree.niveau === 0 ? polices.grasse : polices.normale;
    const taille = entree.niveau === 0 ? 11.5 : 10;
    if (entree.niveau === 0) y -= 8;
    const retrait = entree.niveau === 0 ? 0 : 14;
    const num = String(numero(entree.page));
    const largeurNum = police.widthOfTextAtSize(num, taille);
    const titre = couperLignes(entree.titre, police, taille, LARGEUR_TEXTE - retrait - 40)[0];
    pageSommaire.drawText(titre, { x: MARGE + retrait, y, size: taille, font: police, color: COULEURS.texte });
    pageSommaire.drawText(num, { x: A4.largeur - MARGE - largeurNum, y, size: taille, font: police, color: COULEURS.discret });
    y -= taille * 1.8;
  }

  // ---- Pieds de page des pages générées ----
  const total = toutes.length;
  const pied = nettoyer(`${nomComplet} · Portfolio BUT GEA`, polices.normale);
  for (const p of toutes) {
    if (!pagesGenerees.has(p) || p === toutes[0]) continue;
    p.drawText(pied, { x: MARGE, y: 28, size: 8, font: polices.normale, color: COULEURS.discret });
    const texteNum = `${numero(p)} / ${total}`;
    p.drawText(texteNum, { x: A4.largeur - MARGE - polices.normale.widthOfTextAtSize(texteNum, 8), y: 28, size: 8, font: polices.normale, color: COULEURS.discret });
  }

  return doc.save();
}
