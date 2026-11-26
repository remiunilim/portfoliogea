import fs from "node:fs";
import { cheminFichier, getDepots, getTrace } from "@/lib/db";
import { peutConsulter, utilisateurCourant } from "@/lib/session";

// Sert le PDF d'une trace à l'étudiant·e concerné·e et, une fois le dépôt publié, aux personnes qui
// peuvent consulter son portfolio (enseignant·e·s, étudiant·e évaluateur·rice qui en est chargé·e).
export async function GET(requete: Request, ctx: RouteContext<"/fichiers/[id]">) {
  const { id } = await ctx.params;
  const trace = await getTrace(id);
  if (!trace) return new Response("Introuvable", { status: 404 });
  const u = await utilisateurCourant();
  if (!(await peutConsulter(u, trace.etudiant_id))) {
    return new Response("Accès refusé", { status: 403 });
  }
  if (u!.id !== trace.etudiant_id && !(await getDepots(trace.etudiant_id)).some((d) => d.annee === trace.annee && d.competence === trace.competence)) {
    return new Response("Dépôt non publié", { status: 403 });
  }
  const contenu = fs.readFileSync(cheminFichier(id));
  const telecharger = new URL(requete.url).searchParams.has("telecharger");
  return new Response(contenu, {
    headers: {
      "Content-Type": "application/pdf",
      "Content-Disposition": `${telecharger ? "attachment" : "inline"}; filename*=UTF-8''${encodeURIComponent(trace.fichier_nom)}`,
      "Cache-Control": "private, no-store",
    },
  });
}
