import { notesPortfolioPubliees } from "@/lib/db";
import { appelErpAutorise } from "@/lib/liaison-erp";

// Notes publiées du portfolio, récupérées par l'ERP GEA (rangées dans ses notes, compétence par compétence).
export async function GET(requete: Request) {
  if (!appelErpAutorise(requete)) return new Response("Accès refusé", { status: 403 });
  return Response.json(await notesPortfolioPubliees());
}
