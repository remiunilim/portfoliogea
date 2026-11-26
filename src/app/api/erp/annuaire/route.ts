import { appliquerAnnuaireErp } from "@/lib/db";
import { appelErpAutorise, lireAnnuaire } from "@/lib/liaison-erp";

// Annuaire envoyé par l'ERP GEA toutes les 5 minutes (enseignants, étudiant·e·s) : comptes créés, mis à jour ou désactivés.
// Le bilan renvoyé est noté dans le journal de l'ERP.
export async function PUT(requete: Request) {
  if (!appelErpAutorise(requete)) return new Response("Accès refusé", { status: 403 });
  const annuaire = lireAnnuaire(await requete.json().catch(() => null));
  if (!annuaire) return new Response("Annuaire illisible", { status: 400 });
  return Response.json(await appliquerAnnuaireErp(annuaire));
}
