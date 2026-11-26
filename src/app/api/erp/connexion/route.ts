import { NextResponse } from "next/server";
import { compteArriveeErp, consommerJetonErp } from "@/lib/db";
import { verifierJeton } from "@/lib/liaison-erp";
import { COOKIE_SESSION, creerSession, optionsCookieSession } from "@/lib/session";
import { urlPublique } from "@/lib/url-publique";

// Arrivée depuis le lien « Folio GEA » de l'ERP : jeton signé par l'ERP (clé partagée ERP_CLE, une minute, une seule
// fois). Le compte est retrouvé par l'adresse mail ; sinon retour à la page de connexion.
export async function GET(requete: Request) {
  const url = new URL(requete.url);
  const base = urlPublique() ?? url.origin;
  const j = verifierJeton(url.searchParams.get("jeton") ?? "", "vers-folio");
  const compte = j && (await consommerJetonErp(j.n)) ? await compteArriveeErp(String(j.email ?? "").trim().toLowerCase(), !!j.admin) : undefined;
  if (!compte) return NextResponse.redirect(new URL("/connexion?erreur=lien_invalide", base));
  const destination = compte.role === "etudiant" ? `/portfolio/${compte.id}` : "/enseignant";
  const reponse = NextResponse.redirect(new URL(destination, base));
  reponse.cookies.set(COOKIE_SESSION, await creerSession(compte.id), optionsCookieSession());
  return reponse;
}
