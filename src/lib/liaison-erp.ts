import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";

// Liaison avec l'ERP GEA (gestion des enseignements, site séparé). C'est l'ERP qui appelle Folio toutes les 5 minutes,
// jamais l'inverse (voir src/lib/folio.ts dans l'ERP) :
//  - PUT /api/erp/annuaire : enseignants et étudiants de l'ERP (comptes créés, mis à jour, désactivés) ;
//  - GET /api/erp/notes : notes publiées du portfolio, rangées dans l'ERP par compétence.
// Passage d'un site à l'autre sans se reconnecter : jeton signé (HMAC avec la clé partagée), valable une minute, à usage
// unique (GET /api/erp/connexion pour arriver de l'ERP, GET /api/erp/vers-erp pour y aller).
// Réglages (.env.local) : ERP_CLE (même valeur que FOLIO_CLE de l'ERP) et ERP_URL_PUBLIQUE (adresse de l'ERP vue par le
// navigateur, pour le lien « ERP GEA » de l'en-tête).

export const erpConfigure = () => !!process.env.ERP_CLE;
export const erpUrlPublique = () => (process.env.ERP_URL_PUBLIQUE ?? "").trim().replace(/\/+$/, "");

// Appel de l'ERP : en-tête « Authorization: Bearer <ERP_CLE> ».
export function appelErpAutorise(requete: Request): boolean {
  const cle = process.env.ERP_CLE;
  if (!cle) return false;
  const recu = Buffer.from(requete.headers.get("authorization") ?? "");
  const attendu = Buffer.from(`Bearer ${cle}`);
  return recu.length === attendu.length && timingSafeEqual(recu, attendu);
}

// sens : « vers-folio » (émis par l'ERP) ou « vers-erp » (émis par Folio) ; un jeton ne sert que dans son sens.
export type JetonLiaison = { sens: "vers-folio" | "vers-erp"; email: string; admin?: boolean; exp: number; n: string };

const signature = (corps: string, cle: string) => createHmac("sha256", cle).update(corps).digest("base64url");

export function signerJeton(j: Omit<JetonLiaison, "exp" | "n">, cle = process.env.ERP_CLE ?? ""): string {
  const corps = Buffer.from(JSON.stringify({ ...j, exp: Date.now() + 60_000, n: randomBytes(9).toString("base64url") })).toString("base64url");
  return `${corps}.${signature(corps, cle)}`;
}

export function verifierJeton(jeton: string, sens: JetonLiaison["sens"], cle = process.env.ERP_CLE ?? ""): JetonLiaison | null {
  const [corps, sig] = String(jeton ?? "").split(".");
  if (!cle || !corps || !sig) return null;
  const attendu = Buffer.from(signature(corps, cle));
  const recu = Buffer.from(sig);
  if (attendu.length !== recu.length || !timingSafeEqual(attendu, recu)) return null;
  try {
    const j = JSON.parse(Buffer.from(corps, "base64url").toString()) as JetonLiaison;
    return j.sens === sens && typeof j.exp === "number" && j.exp > Date.now() ? j : null;
  } catch {
    return null;
  }
}

/* ---------- Annuaire reçu de l'ERP ---------- */

export type EtudiantErp = { email: string; nom: string; prenom: string; annee: number; parcours: string | null; groupe: string | null; referent: string | null; referentiel: string };
export type EnseignantErp = { email: string; nom: string; prenom: string };
export type AnnuaireErp = { enseignants: EnseignantErp[]; etudiants: EtudiantErp[] };

const texte = (v: unknown, max = 255) => String(v ?? "").trim().slice(0, max);
const adresse = (v: unknown) => {
  const x = texte(v).toLowerCase();
  return /^[^\s@]+@[^\s@]+$/.test(x) ? x : "";
};

// Contrôle du corps reçu : lignes invalides écartées, champs bornés.
export function lireAnnuaire(corps: unknown): AnnuaireErp | null {
  const c = corps as Partial<AnnuaireErp> | null;
  if (!c || !Array.isArray(c.enseignants) || !Array.isArray(c.etudiants)) return null;
  const enseignants = c.enseignants.map((e) => ({ email: adresse(e?.email), nom: texte(e?.nom), prenom: texte(e?.prenom) })).filter((e) => e.email && e.nom);
  const etudiants = c.etudiants
    .map((e) => ({
      email: adresse(e?.email),
      nom: texte(e?.nom),
      prenom: texte(e?.prenom),
      annee: Number(e?.annee),
      parcours: texte(e?.parcours, 20) || null,
      groupe: texte(e?.groupe, 50) || null,
      referent: adresse(e?.referent) || null,
      referentiel: texte(e?.referentiel, 20),
    }))
    .filter((e) => e.email && e.nom && [1, 2, 3].includes(e.annee));
  return { enseignants, etudiants };
}
