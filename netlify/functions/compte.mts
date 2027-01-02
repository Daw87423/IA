// Supprime le compte de la personne connectée, avec tous ses travaux.
import { getStore } from "@netlify/blobs";
import { admin, AuthError, getUser, verifyRequestOrigin } from "@netlify/identity";
import type { Config } from "@netlify/functions";

export default async (req: Request) => {
  try { verifyRequestOrigin(req); } catch (e) { if (e instanceof AuthError) return Response.json({ error: "origine" }, { status: 403 }); throw e; }
  const user = await getUser();
  if (!user) return Response.json({ error: "connexion" }, { status: 401 });
  const store = getStore({ name: "travaux", consistency: "strong" });
  const { blobs } = await store.list({ prefix: `${user.id}/` });
  await Promise.all(blobs.map(b => store.delete(b.key)));
  await admin.deleteUser(user.id);
  return Response.json({ ok: true });
};

export const config: Config = { path: "/api/compte", method: "DELETE" };