// Les travaux d'une personne : résumés, quiz, corrections et discussions.
// Chaque travail est rangé sous l'identifiant de son compte, vérifié par le serveur.
import { getStore } from "@netlify/blobs";
import { AuthError, getUser, verifyRequestOrigin } from "@netlify/identity";
import type { Config, Context } from "@netlify/functions";

const TYPES = ["resume", "quiz", "correction", "discussion"];
const MAX_WORKS = 200, MAX_SIZE = 200_000;
const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
const no = (status: number, error: string) => Response.json({ error }, { status, headers: { "Cache-Control": "no-store" } });
const ok = (body: unknown) => Response.json(body, { headers: { "Cache-Control": "no-store" } });

export default async (req: Request, context: Context) => {
  if (req.method !== "GET") {
    try { verifyRequestOrigin(req); } catch (e) { if (e instanceof AuthError) return no(403, "origine"); throw e; }
  }
  const user = await getUser();
  if (!user) return no(401, "connexion");

  const store = getStore({ name: "travaux", consistency: "strong" });
  const id = context.params.id, prefix = `${user.id}/`;

  if (!id) {
    if (req.method !== "GET") return no(405, "methode");
    const { blobs } = await store.list({ prefix });
    const works = await Promise.all(blobs.map(async b => {
      const m = await store.getMetadata(b.key);
      return m && { id: b.key.slice(prefix.length), ...m.metadata };
    }));
    return ok(works.filter(Boolean).sort((a: any, b: any) => b.date - a.date));
  }

  if (!UUID.test(id)) return no(400, "identifiant");
  const key = prefix + id;

  if (req.method === "GET") {
    const work = await store.get(key, { type: "json" });
    return work ? ok(work) : no(404, "introuvable");
  }
  if (req.method === "DELETE") {
    await store.delete(key);
    return ok({ ok: true });
  }
  if (req.method === "PUT") {
    const text = await req.text();
    if (text.length > MAX_SIZE) return no(413, "taille");
    let work: any;
    try { work = JSON.parse(text); } catch { return no(400, "format"); }
    if (!work || !TYPES.includes(work.type) || typeof work.title !== "string" || !work.data || typeof work.data !== "object") return no(400, "format");
    if (!(await store.getMetadata(key))) {
      const { blobs } = await store.list({ prefix });
      if (blobs.length >= MAX_WORKS) return no(409, "plein");
    }
    const title = work.title.slice(0, 80), date = Date.now();
    await store.setJSON(key, { id, type: work.type, title, data: work.data }, { metadata: { type: work.type, title, date } });
    return ok({ ok: true });
  }
  return no(405, "methode");
};

export const config: Config = { path: ["/api/travaux", "/api/travaux/:id"] };