import { NextResponse } from "next/server";
import { erpConfigure, erpUrlPublique, signerJeton } from "@/lib/liaison-erp";
import { estEnseignant, utilisateurCourant } from "@/lib/session";
import { urlPublique } from "@/lib/url-publique";

// Lien « ERP GEA » de l'en-tête (enseignant·e·s et administrateurs) : ouvre l'ERP sur le même compte, sans se reconnecter.
export async function GET(requete: Request) {
  const base = urlPublique() ?? new URL(requete.url).origin;
  const u = await utilisateurCourant();
  if (!estEnseignant(u) || !erpConfigure() || !erpUrlPublique()) return NextResponse.redirect(new URL("/", base));
  const jeton = signerJeton({ sens: "vers-erp", email: u!.email.toLowerCase(), admin: u!.role === "admin" });
  return NextResponse.redirect(`${erpUrlPublique()}/connexion/folio?jeton=${encodeURIComponent(jeton)}`);
}
