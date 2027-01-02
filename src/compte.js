// Comptes et sauvegarde. Les mots de passe sont gérés par Netlify Identity, jamais par ce site.
import { getUser, handleAuthCallback, login, logout, refreshSession, requestPasswordRecovery, signup, updateUser } from "@netlify/identity";

// Identity demande une adresse : un pseudo devient une fausse adresse, qui ne peut recevoir aucun e-mail.
const PSEUDO = "@pseudo.invalid";
const TYPES = { resume: "Résumé", quiz: "Quiz", correction: "Correction", discussion: "Discussion" };
let creating = false, busy = false;

function address(text) {
  const id = text.trim().toLowerCase();
  if (id.includes("@")) return /^\S+@\S+\.\S+$/.test(id) ? id : "";
  return /^[a-z0-9_-]{3,20}$/.test(id) ? id + PSEUDO : "";
}
const nameOf = user => (user.email || "").endsWith(PSEUDO) ? user.email.slice(0, -PSEUDO.length) : user.email || "";

/* Connexion */
function drawAuth() {
  const title = creating ? "Créer un compte" : "Se connecter";
  $("authTitle").textContent = title; $("authOk").textContent = title;
  $("authSwitch").textContent = creating ? "J'ai déjà un compte" : "Créer un compte";
  $("authNote").hidden = !creating; $("authForgot").hidden = creating;
  $("authPass").autocomplete = creating ? "new-password" : "current-password";
  for (const id of ["authOk", "authSwitch", "authForgot"]) $(id).disabled = busy;
}
function authError(e) {
  const m = String(e && e.message || e), s = e && e.status;
  if (s === 429) return "Trop d'essais. Attends quelques minutes, puis réessaie.";
  if (/already|exist|registered/i.test(m)) return "Ce pseudo ou cet e-mail est déjà pris.";
  if (!creating && (s === 400 || s === 401)) return "Pseudo, e-mail ou mot de passe incorrect.";
  if (/fetch|network/i.test(m)) return "Pas de connexion internet. Réessaie dans un instant.";
  return creating ? "Le compte n'a pas pu être créé. Réessaie dans un instant." : "La connexion n'a pas marché. Réessaie dans un instant.";
}
async function authTask(job) {
  if (busy) return;
  busy = true; drawAuth(); say("authStatus", "Un instant…");
  try { say("authStatus", await job() || ""); } catch (e) { console.error(e); say("authStatus", authError(e)); }
  busy = false; drawAuth();
}
$("authSwitch").onclick = () => { creating = !creating; say("authStatus", ""); drawAuth(); $("authId").focus(); };
$("authForm").onsubmit = e => {
  e.preventDefault();
  const email = address($("authId").value), pass = $("authPass").value;
  if (!email) return say("authStatus", "Le pseudo doit faire 3 à 20 caractères : lettres sans accent, chiffres, - ou _. Ou mets un e-mail complet.");
  if (creating && pass.length < 8) return say("authStatus", "Choisis un mot de passe d'au moins 8 caractères.");
  authTask(async () => {
    if (creating) await signup(email, pass);
    let user = await getUser();
    if (!user) { await login(email, pass); user = await getUser(); }
    if (!user) throw Error("connexion impossible");
    $("authPass").value = ""; enter(user);
  });
};
$("authForgot").onclick = () => {
  const email = address($("authId").value);
  if (!email) return say("authStatus", "Écris d'abord ton e-mail au-dessus.");
  if (email.endsWith(PSEUDO)) return say("authStatus", "Un compte créé avec un pseudo n'a pas d'e-mail : son mot de passe ne peut pas être récupéré.");
  authTask(async () => { await requestPasswordRecovery(email); return "Si un compte existe avec cet e-mail, un lien vient d'être envoyé. Regarde aussi dans les indésirables."; });
};
function enter(user) {
  $("connexion").hidden = true; $("loading").hidden = true; $("app").hidden = false; $("who").hidden = false;
  say("whoName", nameOf(user));
  saveWork = keep;
}
function leave() { waiting.clear(); location.replace(location.pathname); }
$("logout").onclick = async () => {
  if (waiting.size && !confirm("Un travail n'est pas encore enregistré. Se déconnecter quand même ?")) return;
  try { await logout(); } catch (e) { console.error(e); }
  leave();
};

/* Échanges avec le serveur */
async function api(path, options = {}, again = true) {
  const r = await fetch("/api/" + path, options);
  if (r.status === 401 && again) { await refreshSession().catch(() => null); return api(path, options, false); }
  if (!r.ok) { const e = Error("api"); e.status = r.status; throw e; }
  return r.json();
}
const apiError = e => ({ 401: "Ta session est terminée : déconnecte-toi, puis reconnecte-toi.", 409: "Tu as déjà 200 travaux : supprimes-en dans « Mes travaux ».", 413: "Ce travail est trop long pour être enregistré." })[e.status] || "Connexion au serveur impossible.";

/* Sauvegarde : un envoi à la fois, dans l'ordre. Un échec reste en attente et peut être relancé. */
const waiting = new Map();
let sending = false;
function keep(work) { waiting.set(work.id, structuredClone(work)); send(); }
async function send() {
  if (sending) return;
  sending = true; $("saveRetry").hidden = true;
  try {
    while (waiting.size) {
      say("saveStatus", "Enregistrement…");
      const [id, work] = waiting.entries().next().value;
      await api("travaux/" + id, { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify(work) });
      if (waiting.get(id) === work) waiting.delete(id);
    }
    say("saveStatus", "Enregistré sur ton compte.");
    if (!$("works").hidden) listWorks();
  } catch (e) { console.error(e); say("saveStatus", "Pas enregistré. " + apiError(e)); $("saveRetry").hidden = false; }
  sending = false;
}
$("saveRetry").onclick = send;
addEventListener("beforeunload", e => { if (waiting.size) e.preventDefault(); });

/* Mes travaux */
async function listWorks() {
  say("worksStatus", "Chargement…");
  try {
    const works = await api("travaux");
    say("worksStatus", works.length ? "" : "Rien pour l'instant. Tes résumés, quiz, corrections et discussions apparaîtront ici.");
    $("worksList").replaceChildren(...works.map(w => {
      const li = el("li"), open = el("button", w.title || "Sans titre", "open"), del = el("button", "Supprimer", "link");
      open.title = w.title;
      open.onclick = async () => {
        try { openWork(await api("travaux/" + w.id)); $("showWorks").click(); $("llmTools").scrollIntoView({ block: "start" }); }
        catch (e) { console.error(e); say("worksStatus", apiError(e)); }
      };
      del.setAttribute("aria-label", "Supprimer : " + w.title);
      del.onclick = async () => {
        if (!confirm(`Supprimer « ${w.title} » ?`)) return;
        try { waiting.delete(w.id); await api("travaux/" + w.id, { method: "DELETE" }); forgetWork(w.id); await listWorks(); }
        catch (e) { console.error(e); say("worksStatus", apiError(e)); }
      };
      li.append(open, el("small", `${TYPES[w.type] || ""} · ${new Date(w.date).toLocaleDateString("fr-FR", { day: "numeric", month: "short" })}`), del);
      return li;
    }));
    drawLlm();
  } catch (e) { console.error(e); say("worksStatus", apiError(e)); }
}
// Une discussion supprimée mais encore à l'écran deviendrait un nouveau travail si on la continue.
function forgetWork(id) { if (id === talkId) newTalk(); }
function toggle(button, panel) {
  const show = $(panel).hidden;
  for (const [b, p] of [["showWorks", "works"], ["showAccount", "account"]]) { $(p).hidden = !(show && p === panel); $(b).setAttribute("aria-pressed", String(show && b === button)); }
  return show;
}
$("showWorks").onclick = () => { if (toggle("showWorks", "works")) listWorks(); };
$("showAccount").onclick = () => toggle("showAccount", "account");

/* Mon compte */
$("passForm").onsubmit = async e => {
  e.preventDefault(); say("accountStatus", "Un instant…");
  try { await updateUser({ password: $("newPass").value }); $("newPass").value = ""; say("accountStatus", "Mot de passe changé."); }
  catch (error) { console.error(error); say("accountStatus", "Le mot de passe n'a pas pu être changé. Déconnecte-toi, reconnecte-toi, puis réessaie."); }
};
$("deleteAccount").onclick = async () => {
  if (!confirm("Supprimer ton compte et tous tes travaux ? C'est définitif.")) return;
  say("accountStatus", "Suppression…");
  try { waiting.clear(); await api("compte", { method: "DELETE" }); await logout().catch(() => {}); leave(); }
  catch (e) { console.error(e); say("accountStatus", "La suppression n'a pas marché. " + apiError(e)); }
};

/* Démarrage */
drawAuth();
(async () => {
  let user = null, message = "";
  try {
    const back = await handleAuthCallback(); // retour d'un lien reçu par e-mail
    user = await getUser();
    if (user && back && back.type === "recovery") { enter(user); $("showAccount").click(); say("accountStatus", "Choisis ton nouveau mot de passe."); $("newPass").focus(); return; }
  } catch (e) { console.error(e); message = "Ce lien n'est plus valable, ou la connexion a échoué. Réessaie."; }
  if (user) return enter(user);
  $("loading").hidden = true; $("connexion").hidden = false; say("authStatus", message);
})();