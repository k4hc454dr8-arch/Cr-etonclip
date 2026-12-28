import { createRemoteJWKSet, jwtVerify } from "npm:jose@5";
import { limite, propre, corpsDe, box, connexionDe, db, cors, json, hex, pub } from "./commun.ts";
import { copier, chercher, dessiner, appeler, retoucher, oaOk, oaEchec, dessinOA, retoucheOA } from "./images.ts";
async function reserver(ctx: { places: number[] }, cible: string, max: number, qui: string | null = null, secondes = 86400, nombre = 1) {
 const { data, error } = await db.rpc("melodie_compter", { p_cible: cible, p_qui: qui, p_max: max, p_secondes: secondes, p_nombre: nombre });
 if (error) throw error;
 if (!data) return false;
 ctx.places.push(...data); return true;
}
async function liberer(ctx: { places: number[] }) {
 if (ctx.places.length) await db.from("envois").delete().in("id", ctx.places.splice(0));
}
declare const EdgeRuntime: { waitUntil(p: Promise<unknown>): void };
/* ================= COMPTES CLIENTS ET CRÉDITS MÉLODIE =================
 1 crédit = 1 seconde de clip. Chaque action coûte des crédits selon ce qu'elle coûte vraiment.
 Le crédit est retiré AVANT l'action, et rendu automatiquement si elle échoue. */
const PRIX = { rw_image: 4, rw_video: 12, musique_min: 60, paroles_min: 0, voix_100: 1, chant_5s: 3, essai: 60 };
const FORMULES: Record<string, { nom: string; prix: number; credits: number; unique?: boolean }> = {
 essentiel: { nom: "Essentiel", prix: 999, credits: 50 },
 createur: { nom: "Créateur", prix: 2599, credits: 200 },
 pro: { nom: "Pro", prix: 4599, credits: 350 },
 recharge: { nom: "Recharge 100 crédits", prix: 499, credits: 100, unique: true },
};
const SEMAINE = 7 * 86400000;
const GRATUIT: Record<string, number> = { depots: 60, chant_avatar: 5, banque: 60, idee: 60, commander: 6 };
/* Ce qui est gratuit mais compté pour tout le monde : [total par jour, par personne, par abonné].
 Un quart du total reste réservé aux abonnés, et une même connexion n'a que le double d'une personne, même avec plusieurs comptes. */
const COMMUN: Record<string, [number, number, number]> = { dessin: [60, 15, 30], retouche: [40, 8, 15], paroles: [30, 6, 12], el_paroles: [12, 3, 6], style: [80, 16, 40] };
type Ctx = { places: number[]; uid: string | null; admin: boolean; atelier: boolean; email?: string; box?: string };
function emailUnique(e: string) {
 let [nom, dom] = e.trim().toLowerCase().split("@"); if (!dom) return e;
 nom = nom.split("+")[0];
 if (dom === "googlemail.com") dom = "gmail.com";
 if (dom === "gmail.com") nom = nom.replace(/\./g, "");
 return nom + "@" + dom;
}
async function compte(uid: string) {
 const { data } = await db.from("melodie_comptes").select("*").eq("user_id", uid).maybeSingle();
 if (data) return data;
 await db.from("melodie_comptes").insert({ user_id: uid }).select().maybeSingle();
 let offrir = true;
 try {
 const { data: u } = await db.auth.admin.getUserById(uid);
 if (u?.user?.email) { const { error } = await db.from("melodie_essais").insert({ cle: emailUnique(u.user.email), user_id: uid }); if (error) offrir = false; }
 } catch { /* en cas de doute, on offre */ }
 if (offrir) await db.rpc("melodie_crediter", { p_user: uid, p_credits: PRIX.essai, p_raison: "Crédits offerts à l'inscription", p_ref: "essai:" + uid });
 return (await db.from("melodie_comptes").select("*").eq("user_id", uid).single()).data;
}
async function payer(ctx: Ctx, credits: number, raison: string) {
 if (ctx.admin || ctx.atelier || credits <= 0) return null;
 await compte(ctx.uid!);
 const ref = "achat:" + crypto.randomUUID();
 const { data } = await db.rpc("melodie_debiter", { p_user: ctx.uid, p_credits: credits, p_raison: raison, p_ref: ref });
 if (data === null || data < 0) {
 const c = await compte(ctx.uid!);
 throw new Error(`CREDITS:Il te faut ${credits} crédits Mélodie (tu en as ${c?.credits ?? 0}). Choisis une formule dans ⚙️ Mon compte.`);
 }
 return ref;
}
async function rendre(uid: string | null, credits: number, ref: string | null, raison = "Remboursement : la création a échoué") {
 if (!uid || !ref || credits <= 0) return;
 await db.rpc("melodie_crediter", { p_user: uid, p_credits: credits, p_raison: raison, p_ref: "remb:" + ref });
}
async function quotaOk(ctx: Ctx, action: string) {
 if (ctx.admin || ctx.atelier || !GRATUIT[action]) return true;
 return await reserver(ctx, "mq:" + action, GRATUIT[action], ctx.uid);
}
async function commun(ctx: Ctx, action: string) {
 const [total, seul, abonne] = COMMUN[action];
 if (ctx.admin || ctx.atelier) return await reserver(ctx, "melodie:" + action, total);
 const c = await compte(ctx.uid!), abo = !!c?.stripe_abonnement;
 if (!(await reserver(ctx, "mq:" + action, abo ? abonne : seul, ctx.uid))) return false;
 if (!abo && !(await reserver(ctx, "mb:" + action, seul * 2, ctx.box ?? "inconnue"))) return false;
 return await reserver(ctx, "melodie:" + action, abo ? total : Math.floor(total * 3 / 4));
}
const secWav = (b64: string) => Math.max(1, (b64.replace(/^data:[^,]+,/, "").length * 0.75 - 44) / 32000);
function wavOk(b64: string) {
 try {
 const t = atob(b64.slice(0, 60)), v = new DataView(Uint8Array.from(t, (c) => c.charCodeAt(0)).buffer);
 return t.startsWith("RIFF") && t.slice(8, 12) === "WAVE" && v.getUint16(20, true) === 1 && v.getUint16(22, true) === 1 && v.getUint32(24, true) === 16000 && v.getUint16(34, true) === 16;
 } catch { return false; }
}
const DEPOT = { fichier: 50, jour: 300, nombre: 200, attente: 30 }; // en Mo par fichier et par jour, en fichiers par jour, et en fichiers annoncés mais pas encore arrivés
type Fichier = { chemin: string; created_at: string; metadata: { size?: number } | null };
async function lister(seau: string, dossier: string): Promise<Fichier[]> {
 const out: Fichier[] = [];
 for (let debut = 0; ; debut += 1000) {
 const { data, error } = await db.storage.from(seau).list(dossier, { limit: 1000, offset: debut });
 if (error) throw error;
 for (const f of data ?? []) {
 if (f.id) out.push({ chemin: dossier + "/" + f.name, created_at: f.created_at ?? "", metadata: f.metadata as Fichier["metadata"] });
 else out.push(...await lister(seau, dossier + "/" + f.name)); // sous-dossier
 }
 if ((data ?? []).length < 1000) return out;
 }
}
async function effacer(seau: string, chemins: string[]) {
 for (let k = 0; k < chemins.length; k += 100) { const { error } = await db.storage.from(seau).remove(chemins.slice(k, k + 100)); if (error) throw error; }
}
const cheminDe = (url: unknown) => String(url ?? "").match(/\/object\/public\/melodie\/([^?]+)/)?.[1] ?? null;
const projetOk = (p: unknown) => /^p\d{1,20}$/.test(String(p ?? "")) ? String(p) : "p0";
async function effacerCommandes(uid: string, projet?: string) {
 const { data, error } = await db.from("melodie_commandes").select("id, recette, video_url").eq("demandeur", uid);
 if (error) throw error;
 const l = (data ?? []).filter((c) => !projet || projetOk(c.recette?.projet) === projet);
 await effacer("melodie", l.map((c) => cheminDe(c.video_url)).filter((x): x is string => !!x));
 if (l.length) { const { error: e } = await db.from("melodie_commandes").delete().in("id", l.map((c) => c.id)); if (e) throw e; }
}
function coutAction(b: Record<string, any>) {
 switch (b.action) {
 case "rw_image": return PRIX.rw_image;
 case "rw_video": return PRIX.rw_video;
 case "el_musique": return Math.ceil(Math.max(10, Math.min(300, Number(b.secondes) || 30)) / 60 * PRIX.musique_min);
 case "el_paroles": return Math.ceil(secWav(String(b.audio ?? "")) / 60 * PRIX.paroles_min);
 case "el_voix": return Math.ceil(String(b.texte ?? "").trim().slice(0, 600).length / 100 * PRIX.voix_100);
 case "chant": return Math.ceil(secWav(String(b.audio ?? "")) / 5 * PRIX.chant_5s);
 default: return 0;
 }
}
async function appliquerSession(uid: string, id: string): Promise<"ok" | "attente" | "introuvable" | "expire" | "double"> {
 let sess: Record<string, any>;
 try { sess = await stripe("/checkout/sessions/" + encodeURIComponent(id)); } catch (e) { return /^Stripe 40[04]/.test(String((e as Error).message)) ? "introuvable" : "attente"; } // Stripe ne répond pas : on redemandera, un paiement ne se perd jamais
 if (sess.client_reference_id !== uid) return "introuvable";
 if (sess.status === "expired") return "expire";
 if (sess.payment_status !== "paid" && sess.payment_status !== "no_payment_required") return "attente"; // l'argent doit être vraiment encaissé
 const fid = String(sess.metadata?.formule ?? ""), f = FORMULES[fid];
 if (!f) return "introuvable";
 await compte(uid);
 const { data: deja } = await db.from("melodie_mouvements").select("id").eq("ref", "stripe:" + sess.id).maybeSingle();
 if (deja) return "ok";
 if (f.unique) {
 const { error } = await db.rpc("melodie_recharger", { p_user: uid, p_credits: f.credits, p_raison: f.nom, p_ref: "stripe:" + sess.id }); if (error) throw error;
 } else {
 const poser = async (remplace: string | null) => { const { data, error } = await db.rpc("melodie_abonner", { p_user: uid, p_abonnement: sess.subscription, p_client: sess.customer, p_formule: fid, p_credits: f.credits, p_remplace: remplace }); if (error) throw error; return data as string; };
 let place = await poser(null);
 if (place !== sess.subscription) {
 // Un autre abonnement est déjà là : s'il est vraiment fini on le remplace, sinon le nouveau est annulé et remboursé
 try {
 const a = await stripe("/subscriptions/" + place);
 if (["canceled", "incomplete_expired"].includes(a.status)) place = await poser(place);
 if (place !== sess.subscription) { await annulerDouble(uid, sess); return "double"; }
 } catch (e) { console.error("double abonnement", e); return "attente"; } // on recommencera à la prochaine ouverture du compte
 }
 const { error } = await db.rpc("melodie_hebdo", { p_user: uid, p_hebdo: f.credits, p_raison: "Formule " + f.nom + " : crédits de la semaine", p_ref: "stripe:" + sess.id, p_prochain: new Date(Date.now() + SEMAINE).toISOString() }); if (error) throw error;
 }
 return "ok";
}
async function paiementsEnAttente(uid: string, ids: string[]) {
 const finis: string[] = [];
 for (const id of ids) if (await appliquerSession(uid, id) !== "attente") finis.push(id);
 if (finis.length) { const { error } = await db.rpc("melodie_attente", { p_user: uid, p_ajoute: null, p_retire: finis }); if (error) throw error; }
 return ids.length - finis.length;
}
// Ferme les pages de paiement encore ouvertes, puis compte celles déjà payées
async function fermerPaiements(uid: string, ids: string[]) {
 for (const id of ids) { try { await stripe(`/checkout/sessions/${id}/expire`, {}); } catch { /* déjà payée ou fermée */ } }
 return await paiementsEnAttente(uid, ids);
}
// Deux abonnements payés en même temps : le second est arrêté tout de suite et son argent rendu
async function annulerDouble(uid: string, sess: Record<string, any>) {
 const a = await stripe("/subscriptions/" + sess.subscription);
 if (a.status !== "canceled") await stripe("/subscriptions/" + sess.subscription, undefined, "DELETE");
 const facture = String(sess.invoice ?? a.latest_invoice ?? "");
 const inv = await stripe("/invoices/" + facture);
 const pi = inv.payment_intent ?? (await stripe("/invoice_payments?invoice=" + facture)).data?.[0]?.payment?.payment_intent;
 if (!pi) throw new Error("Stripe : paiement à rembourser introuvable");
 try { await stripe("/refunds", { payment_intent: String(pi) }, "POST", "double:" + sess.id); } catch (e) { if (!/charge_already_refunded/.test(String((e as Error).message))) throw e; }
 const { error } = await db.rpc("melodie_crediter", { p_user: uid, p_credits: 0, p_raison: "Double abonnement annulé et remboursé", p_ref: "stripe:" + sess.id }); if (error) throw error;
}
// Un seul paiement s'ouvre à la fois par compte ; le verrou saute tout seul après 90 secondes
async function avecVerrou(uid: string, f: () => Promise<Response>): Promise<Response> {
 await compte(uid);
 const pris = new Date().toISOString(), { data, error } = await db.from("melodie_comptes").update({ verrou: pris }).eq("user_id", uid).or(`verrou.is.null,verrou.lt.${new Date(Date.now() - 90000).toISOString()}`).select("user_id");
 if (error) throw error;
 if (!data?.length) return json({ erreur: "Un paiement s'ouvre déjà. Attends un instant." }, 409);
 try { return await f(); } finally { await db.from("melodie_comptes").update({ verrou: null }).eq("user_id", uid).eq("verrou", pris); }
}
const STRIPE = () => (Deno.env.get("STRIPE_MELODIE_KEY") ?? "").trim();
const APPLI = "https://k4hc454dr8-arch.github.io/Cr-etonclip/";
async function stripe(chemin: string, corps?: Record<string, string>, methode = corps ? "POST" : "GET", unique?: string) {
 const r = await fetch("https://api.stripe.com/v1" + chemin, { method: methode, signal: AbortSignal.timeout(20000), headers: { Authorization: "Bearer " + STRIPE(), ...(unique ? { "Idempotency-Key": unique } : {}), ...(corps ? { "content-type": "application/x-www-form-urlencoded" } : {}) }, body: corps ? new URLSearchParams(corps) : undefined });
 const d = await r.json();
 if (!r.ok) throw new Error("Stripe " + r.status + " " + JSON.stringify(d.error ?? d).slice(0, 200));
 return d;
}
function semainesDues(debut: number, jusqua: number) {
 let prochain = debut, semaines = 0;
 while (prochain <= jusqua) { prochain += SEMAINE; semaines++; }
 return { semaines, prochain };
}
async function renouveler(c: Record<string, any>) {
 if (!STRIPE() || !c.stripe_abonnement || !c.renouvellement || Date.parse(c.renouvellement) > Date.now()) return c;
 try {
 const a = await stripe("/subscriptions/" + c.stripe_abonnement);
 const actif = a.status === "active" || a.status === "trialing";
 if (!actif && a.status === "past_due") return c; // paiement en retard : on attend
 const jusqua = actif ? Date.now() : Number(a.ended_at ?? a.canceled_at ?? 0) * 1000;
 const { semaines, prochain } = semainesDues(Date.parse(c.renouvellement), jusqua);
 if (semaines > 0) await db.rpc("melodie_hebdo", { p_user: c.user_id, p_hebdo: c.credits_mensuels * semaines, p_raison: semaines > 1 ? `Crédits de ${semaines} semaines` : "Crédits de la semaine", p_ref: "hebdo:" + c.stripe_abonnement + ":" + c.renouvellement, p_prochain: new Date(prochain).toISOString() });
 if (!actif) await db.from("melodie_comptes").update({ formule: "essai", credits_mensuels: 0, stripe_abonnement: null, renouvellement: null }).eq("user_id", c.user_id);
 } catch (e) { console.error("renouveler", e); }
 return (await db.from("melodie_comptes").select("*").eq("user_id", c.user_id).single()).data;
}
async function envoyerCode(email: string, code: string) {
 const cle = (Deno.env.get("RESEND_KEY") ?? "").trim();
 if (!cle) throw new Error("Envoi d'e-mail pas branché");
 const html = `<div style="font-family:Arial,sans-serif;max-width:460px;margin:auto;padding:24px;background:#140c24;color:#fff;border-radius:18px"><h2 style="margin:0 0 8px">🎵 Mélodie Studio</h2><p>Voici ton code de connexion :</p><p style="margin:16px 0;padding:16px;font-size:34px;font-weight:bold;letter-spacing:6px;text-align:center;background:#2a1748;border-radius:14px">${code}</p><p style="color:#bbb;font-size:13px">Utilisable une seule fois. Ne le donne à personne.</p></div>`;
 const r = await fetch("https://api.resend.com/emails", { method: "POST", signal: AbortSignal.timeout(15000), headers: { Authorization: "Bearer " + cle, "Content-Type": "application/json" }, body: JSON.stringify({ from: `"Mélodie Studio" <melodie@confia-service.fr>`, to: [email], subject: `${code} : ton code Mélodie Studio`, html, text: `Ton code de connexion Mélodie Studio : ${code}\n\nUtilisable une seule fois. Ne le donne à personne.` }) });
 if (!r.ok) throw new Error("Resend " + r.status + " " + (await r.text()).slice(0, 200));
}
const cleClaude = (): Record<string, string> => ({ ["x-api" + "-key"]: (Deno.env.get("ANTHROPIC_API_KEY") ?? "").trim() });
const EL = () => (Deno.env.get("ELEVENLABS_API_KEY") ?? "").trim();
const elH = (): Record<string, string> => ({ ["xi-api" + "-key"]: EL() });
const EL_COUT = { paroles_min: 330, musique_min: 900, voix_car: 1 };
async function elSolde() {
 const r = await fetch("https://api.elevenlabs.io/v1/user/subscription", { headers: elH(), signal: AbortSignal.timeout(20000) });
 if (!r.ok) throw new Error("ElevenLabs " + r.status);
 const d = await r.json();
 return Math.max(0, Number(d.character_limit ?? 0) - Number(d.character_count ?? 0));
}
async function elAssez(cout: number) {
 if (!EL()) throw new Error("PAS_DE_CLE_EL");
 const s = await elSolde();
 return s >= cout ? null : `Crédit ElevenLabs insuffisant : il reste ${s} crédits, il en faut environ ${cout}.`;
}
async function ranger(dossier: string, data: ArrayBuffer, type: string, ext: string) {
 const chemin = `${dossier}/${crypto.randomUUID()}.${ext}`;
 const { error } = await db.storage.from("melodie").upload(chemin, data, { contentType: type, cacheControl: "31536000" });
 if (error) throw error;
 return db.storage.from("melodie").getPublicUrl(chemin).data.publicUrl;
}
const RW = () => (Deno.env.get("RUNWAY_API_KEY") ?? "").trim();
const COUT = { image: 5, video: 16 };
let RATIO_VIDEO = "auto_480p";
async function rw(chemin: string, corps?: unknown) {
 const r = await fetch("https://api.dev.runwayml.com" + chemin, { method: corps ? "POST" : "GET", signal: AbortSignal.timeout(30000), headers: { Authorization: "Bearer " + RW(), "X-Runway-Version": "2024-11-06", ...(corps ? { "content-type": "application/json" } : {}) }, body: corps ? JSON.stringify(corps) : undefined });
 const d = await r.json().catch(() => ({}));
 if (!r.ok) throw new Error("Runway " + r.status + " " + JSON.stringify(d).slice(0, 300));
 return d;
}
async function solde() { return Number((await rw("/v1/organization")).creditBalance ?? 0); }
type Payeur = { uid: string | null; credits: number }; // qui a payé cette création (à qui rendre les crédits si elle échoue)
async function lancer(type: "image" | "video", chemin: string, corps: unknown, payeur: Payeur) {
 if (!RW()) throw new Error("PAS_DE_CLE");
 const s = await solde();
 if (s < COUT[type]) return { erreur: `Crédit Runway insuffisant : il reste ${s} crédits, il en faut ${COUT[type]}. Recharge sur dev.runwayml.com.`, solde: s };
 const t = await rw(chemin, corps);
 const { error } = await db.from("melodie_taches").insert({ id: t.id, type, cout: COUT[type], user_id: payeur.uid, credits: payeur.credits });
 if (error) throw error; // sans suivi, la création serait perdue : on rend les crédits
 return { tache: t.id, cout: COUT[type], solde: s };
}
const RATIO_IMG: Record<string, string> = { portrait: "1088:1920", paysage: "1920:1088", carre: "1920:1920" };
/* ================= ATELIER : fabrication des clips sur un serveur (GitHub), sans écran =================
 L'atelier prouve qui il est avec un jeton signé par GitHub (aucun mot de passe partagé à garder). */
const DEPOT_GIT = "k4hc454dr8-arch/Cr-etonclip";
const GH_JWKS = createRemoteJWKSet(new URL("https://token.actions.githubusercontent.com/.well-known/jwks"));
async function atelierOk(req: Request) {
 const j = req.headers.get("x-atelier") ?? "";
 if (!j) return false;
 try {
 const { payload } = await jwtVerify(j, GH_JWKS, { issuer: "https://token.actions.githubusercontent.com", audience: "melodie" });
 return payload.repository === DEPOT_GIT;
 } catch (e) { console.error("atelier jeton", e); return false; }
}
async function atelier(b: Record<string, any>) {
 const id = String(b.id ?? "");
 const { data: c } = await db.from("melodie_commandes").select("*").eq("id", id).maybeSingle();
 if (!c) return json({ erreur: "Commande inconnue." }, 404);
 const maj = (v: Record<string, unknown>) => db.from("melodie_commandes").update({ ...v, updated_at: new Date().toISOString() }).eq("id", id);
 if (b.action === "atelier_lire" && c.statut !== "attente" && c.statut !== "fabrication") return json({ erreur: "Commande déjà terminée." }, 409); // annoncée ratée et remboursée : on ne la fabrique plus
 if (b.action === "atelier_lire") { await maj({ statut: "fabrication", progres: 1 }); return json({ recette: c.recette }); }
 if (b.action === "atelier_etat") { await maj({ progres: Math.max(1, Math.min(99, Math.round(Number(b.progres) || 0))) }); return json({ ok: true }); }
 if (b.action === "atelier_depot") {
 const chemin = `clips/${crypto.randomUUID()}.mp4`; // au hasard : le numéro de commande est visible sur GitHub, pas l'adresse du clip
 const { data, error } = await db.storage.from("melodie").createSignedUploadUrl(chemin, { upsert: true });
 if (error) throw error;
 await maj({ recette: { ...c.recette, _clip: chemin } });
 return json({ url: data.signedUrl });
 }
 if (b.action === "atelier_fini") {
 if (b.erreur && (c.statut === "erreur" || c.statut === "fini")) return json({ ok: true });
 if (b.erreur) { await maj({ statut: "erreur", erreur: String(b.erreur).slice(0, 300) }); const pm = c.recette?._paye; if (pm) await rendre(c.demandeur, pm.credits, pm.ref); return json({ ok: true }); }
 if (!c.recette?._clip) return json({ erreur: "Vidéo pas envoyée." }, 400);
 const url = db.storage.from("melodie").getPublicUrl(c.recette._clip).data.publicUrl;
 await maj({ statut: "fini", progres: 100, video_url: url });
 return json({ ok: true });
 }
 return json({ erreur: "Action inconnue." }, 400);
}
async function lancerAtelier(id: string) {
 const t = (Deno.env.get("GITHUB_ATELIER_TOKEN") ?? "").trim();
 if (!t) return "Atelier pas encore branché (clé GitHub manquante).";
 const r = await fetch(`https://api.github.com/repos/${DEPOT_GIT}/dispatches`, { method: "POST", signal: AbortSignal.timeout(20000), headers: { Authorization: "Bearer " + t, Accept: "application/vnd.github+json", "User-Agent": "melodie", "X-GitHub-Api-Version": "2022-11-28" }, body: JSON.stringify({ event_type: "clip", client_payload: { id } }) });
 if (r.status === 204) return null;
 const e = await r.text(); console.error("github", r.status, e.slice(0, 200));
 return r.status === 401 || r.status === 403 || r.status === 404 ? "La clé GitHub de l'atelier est refusée (vérifie ses droits)." : "GitHub ne répond pas, réessaie.";
}
// Seules les adresses de notre propre stockage (dossiers melodie et photos) sont acceptées
const STOCKAGE = /^https:\/\/ojvtvkfuhqxzgktinoli\.supabase\.co\/storage\/v1\/object\/public\/(melodie|photos)\/[^?#\s\\]+$/;
const DUREE_MAX = 420; // 7 minutes, comme dans l'appli
function recetteOk(r: Record<string, any>) {
 const url = (u: unknown) => typeof u === "string" && u.length <= 1000 && STOCKAGE.test(u) && !/\/\.\.?(\/|$)|%2e|%2f/i.test(u);
 if (!r || typeof r !== "object") return "Recette vide.";
 const mots = typeof r.mots === "string" && r.mots.trim().length >= 2;
 const musIA = r.musique_ia && typeof r.musique_ia.texte === "string" && r.musique_ia.texte.trim().length >= 3;
 if (!(r.musique && url(r.musique.url)) && !musIA) return "Musique manquante.";
 if (r.medias != null && !Array.isArray(r.medias)) return "Photos illisibles.";
 const medias = r.medias ?? [];
 if ((!medias.length && !mots) || medias.length > 60) return "Il faut entre 1 et 60 photos ou vidéos (ou quelques mots pour que l'IA crée les images).";
 if (medias.some((m: any) => !url(m.url) || (m.depth && !url(m.depth)))) return "Une image n'est pas dans le stockage.";
 if (r.voix && !url(r.voix.url)) return "Voix off illisible.";
 if (r.chants != null && (!Array.isArray(r.chants) || r.chants.length > 30 || r.chants.some((c: any) => !url(c.url) || !(Number(c.d) > 0) || !(Number(c.t) >= 0)))) return "Passage chanté illisible.";
 if (r.musique && r.musique.url != null) {
 const len = r.musique.len;
 if (typeof len !== "number" || !Number.isFinite(len) || len < 1) return "Durée du clip illisible (entre 1 seconde et 7 minutes).";
 if (len > DUREE_MAX) return "Clip trop long pour l'atelier : 7 minutes maximum.";
 if (r.musique.from != null && (typeof r.musique.from !== "number" || !Number.isFinite(r.musique.from) || r.musique.from < 0)) return "Début du passage illisible.";
 }
 if (JSON.stringify(r).length > 200000) return "Recette trop lourde.";
 return null;
}
Deno.serve(async (req) => {
 if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
 try {
 let b: Record<string, any>, u: any = null;
 const ctx: Ctx = { places: [], uid: null, admin: false, atelier: false };
 if (!req.headers.get("x-atelier") && !(req.headers.get("authorization") || "").replace(/^Bearer\s+/i, "").includes(".")) {
 const b0 = await corpsDe(req);
 if (b0.action === "menage") {
 const { data: cle } = await db.from("reglages").select("valeur").eq("cle", "essai_domaine").maybeSingle();
 if (!cle?.valeur?.jeton || b0.jeton !== cle.valeur.jeton) return json({ erreur: "Interdit." }, 403);
 await db.rpc("melodie_pointer").throwOnError();
 const { data: l } = await db.rpc("melodie_a_effacer").throwOnError();
 await effacer("melodie", ((l ?? []) as { chemin: string }[]).map((x) => x.chemin));
 return json({ ok: true, effaces: (l ?? []).length });
 }
 if (b0.action === "code_envoi") {
 const email = String(b0.email ?? "").trim().toLowerCase();
 if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 200) return json({ erreur: "Écris une adresse e-mail valide." }, 400);
 const non = async (erreur: string, code = false) => { await liberer(ctx); return json({ erreur, code }, 429); };
 const ipH = await connexionDe(req);
 if (!(await reserver(ctx, "melodie-code45:" + email, 1, null, 45))) return await non("Un code vient déjà de partir. Regarde ton dernier e-mail et écris-le ici.", true);
 if (!(await reserver(ctx, "melodie-code:" + email, 10, null, 3600))) return await non("Plusieurs codes sont déjà partis. Celui du dernier e-mail reçu marche encore : écris-le ici.", true);
 if (!(await reserver(ctx, "melodie-code-ip", 5, ipH, 3600))) return await non("Trop de demandes depuis cet appareil. Réessaie dans une heure.");
 const { data: connu } = await db.from("melodie_essais").select("cle").eq("cle", emailUnique(email)).maybeSingle();
 if (!connu && !(await reserver(ctx, "melodie-code-tous", 60, null, 3600))) return await non("Beaucoup de demandes en ce moment. Réessaie dans quelques minutes.");
 try {
 const { data, error } = await db.auth.admin.generateLink({ type: "magiclink", email, options: { redirectTo: APPLI } });
 if (error) throw error;
 await envoyerCode(email, data.properties.email_otp);
 } catch (e) { await liberer(ctx); throw e; } // rien n'est parti : on peut réessayer tout de suite
 return json({ ok: true });
 }
 return json({ erreur: "Connecte-toi d'abord dans ⚙️ Mon compte.", connexion: true }, 401);
 }
 if (req.headers.get("x-atelier")) {
 if (!(await atelierOk(req))) return json({ erreur: "Atelier non reconnu." }, 401);
 b = await corpsDe(req);
 if (String(b.action).startsWith("atelier_")) return await atelier(b);
 if (!["style", "dessin", "banque", "paroles", "el_musique", "rw_suivi"].includes(b.action)) return json({ erreur: "Action refusée à l'atelier." }, 403);
 ctx.atelier = true;
 } else {
 const jeton = (req.headers.get("authorization") || "").replace(/^Bearer\s+/i, "");
 ({ data: u } = await db.auth.getUser(jeton));
 if (!u?.user) return json({ erreur: "Ta connexion a expiré : reconnecte-toi dans ⚙️ Mon compte.", connexion: true }, 401);
 const { data: d } = await db.rpc("droits", { p_user: u.user.id, p_project: null });
 ctx.uid = u.user.id; ctx.admin = !!d?.admin; ctx.email = u.user.email; ctx.box = await connexionDe(req);
 b = await corpsDe(req);
 }
 if (!(await quotaOk(ctx, String(b.action)))) return json({ erreur: "Tu as atteint la limite gratuite d'aujourd'hui pour cette action. Réessaie demain." }, 429);
 const cout = coutAction(b);
 let ref: string | null;
 try { ref = await payer(ctx, cout, "Création : " + b.action); } catch (e) { await liberer(ctx); throw e; }
 let rep: Response;
 try { rep = await actions(b, u, ctx, cout, ref); }
 catch (e) { await rendre(ctx.uid, cout, ref); await liberer(ctx); throw e; }
 if (rep.status >= 400) { await rendre(ctx.uid, cout, ref); await liberer(ctx); }
 return rep;
 } catch (e) {
 if (String((e as Error).message).startsWith("CREDITS:")) return json({ erreur: (e as Error).message.slice(8), credits: true }, 402);
 return erreurJson(e);
 }
});
async function actions(b: Record<string, any>, u: any, ctx: Ctx, cout: number, ref: string | null): Promise<Response> {
 try {
 if (b.action === "atelier_branche") return json({ branche: !!(Deno.env.get("GITHUB_ATELIER_TOKEN") ?? "").trim() });
 if (b.action === "moi") return json({ ok: true, email: u.user.email });
 if (b.action === "compte") {
 let c = await compte(ctx.uid!);
 if ((c.stripe_attente ?? []).length && STRIPE()) { await paiementsEnAttente(ctx.uid!, c.stripe_attente); c = await compte(ctx.uid!); }
 c = await renouveler(c);
 EdgeRuntime.waitUntil(tachesOubliees(ctx.uid!));
 const { data: m } = await db.from("melodie_mouvements").select("delta,raison,created_at").eq("user_id", ctx.uid).order("created_at", { ascending: false }).limit(15);
 return json({ email: ctx.email, admin: ctx.admin, credits: c.credits, achetes: c.credits_achetes ?? 0, formule: c.formule, renouvellement: c.renouvellement, prix: PRIX, gratuit: { ...GRATUIT, ...Object.fromEntries(Object.entries(COMMUN).map(([k, v]) => [k, c.stripe_abonnement ? v[2] : v[1]])) }, formules: Object.entries(FORMULES).map(([id, f]) => ({ id, ...f })), paiement: !!STRIPE(), mouvements: m ?? [], avatar: !!c.avatar_id, abonne: !!c.stripe_abonnement });
 }
 if (b.action === "abonner") {
 const f = FORMULES[String(b.formule)];
 if (!f) return json({ erreur: "Formule inconnue." }, 400);
 if (!STRIPE()) return json({ erreur: "Le paiement n'est pas encore branché. Reviens bientôt !" }, 503);
 return await avecVerrou(ctx.uid!, async () => {
 let c = await compte(ctx.uid!);
 const reste = (c.stripe_attente ?? []).length ? await fermerPaiements(ctx.uid!, c.stripe_attente) : 0; c = await compte(ctx.uid!);
 if (!f.unique) {
 if (reste) return json({ erreur: "Un paiement précédent est encore en vérification. Réessaie dans quelques minutes." }, 409);
 if (c.stripe_abonnement) {
 const a = await stripe("/subscriptions/" + c.stripe_abonnement);
 if (!["canceled", "incomplete_expired"].includes(a.status)) return json({ erreur: `Tu as déjà l'abonnement ${FORMULES[c.formule]?.nom ?? ""}. Pour en changer, arrête-le d'abord : tu pourras choisir l'autre quand il sera terminé.` }, 409);
 c = await renouveler(c);
 }
 }
 const p: Record<string, string> = {
 mode: f.unique ? "payment" : "subscription", client_reference_id: ctx.uid!, "metadata[formule]": String(b.formule),
 success_url: APPLI + "?paiement={CHECKOUT_SESSION_ID}", cancel_url: APPLI + "?paiement=annule", locale: "fr",
 "line_items[0][quantity]": "1", "line_items[0][price_data][currency]": "eur", "line_items[0][price_data][unit_amount]": String(f.prix),
 "line_items[0][price_data][product_data][name]": `Mélodie Studio : ${f.nom} (${f.credits} crédits${f.unique ? "" : " par semaine"})`,
 };
 if (!f.unique) p["line_items[0][price_data][recurring][interval]"] = "month";
 if (c.stripe_client) p.customer = c.stripe_client; else p.customer_email = ctx.email ?? "";
 const sess = await stripe("/checkout/sessions", p);
 const { error } = await db.rpc("melodie_attente", { p_user: ctx.uid, p_ajoute: sess.id, p_retire: [] });
 if (error) { try { await stripe(`/checkout/sessions/${sess.id}/expire`, {}); } catch { /* se ferme seule */ } throw error; } // jamais de page de paiement que le compte ne connaît pas
 return json({ url: sess.url });
 });
 }
 if (b.action === "supprimer_projet") {
 const projet = projetOk(b.projet);
 await db.rpc("melodie_pointer", { p_user: ctx.uid }); // les fichiers effacés restent comptés dans la journée
 await effacer("melodie", (await lister("melodie", `sources/${ctx.uid}/${projet}`)).map((f) => f.chemin));
 await effacerCommandes(ctx.uid!, projet);
 return json({ ok: true });
 }
 if (b.action === "supprimer_compte") {
 if (b.confirme !== true) return json({ erreur: "Confirmation manquante." }, 400);
 let c = await compte(ctx.uid!);
 if ((c.stripe_attente ?? []).length && STRIPE()) {
 if (await fermerPaiements(ctx.uid!, c.stripe_attente)) return json({ erreur: "Un paiement est encore en vérification. Réessaie dans quelques minutes." }, 409);
 c = await compte(ctx.uid!);
 }
 if (c.stripe_abonnement) {
 if (!STRIPE()) return json({ erreur: "Paiement pas branché : impossible de vérifier ton abonnement." }, 503);
 const a = await stripe("/subscriptions/" + c.stripe_abonnement);
 if (!["canceled", "incomplete_expired"].includes(a.status) && !a.cancel_at_period_end) return json({ erreur: "Arrête d'abord ton abonnement, juste au-dessus, puis recommence." }, 409);
 }
 const { data: enCours } = await db.from("melodie_commandes").select("id").eq("demandeur", ctx.uid).in("statut", ["attente", "fabrication"]).gte("updated_at", new Date(Date.now() - 10 * 60000).toISOString());
 if (enCours?.length) return json({ erreur: "Un clip est en fabrication. Attends qu'il soit fini, puis recommence." }, 409);
 await db.rpc("melodie_pointer", { p_user: ctx.uid });
 for (const d of ["sources", "chant", "voix", "musique"]) await effacer("melodie", (await lister("melodie", `${d}/${ctx.uid}`)).map((f) => f.chemin));
 await effacer("photos", (await lister("photos", `melodie/retouche/${ctx.uid}`)).map((f) => f.chemin));
 const { data: t } = await db.from("melodie_taches").select("url").eq("user_id", ctx.uid);
 await effacer("melodie", (t ?? []).map((x) => cheminDe(x.url)).filter((x): x is string => !!x));
 await effacerCommandes(ctx.uid!);
 if (c.avatar_id && RW()) { try { await fetch("https://api.dev.runwayml.com/v1/avatars/" + c.avatar_id, { method: "DELETE", signal: AbortSignal.timeout(15000), headers: { Authorization: "Bearer " + RW(), "X-Runway-Version": "2024-11-06" } }); } catch (e) { console.error("avatar", e); } }
 { const { error } = await db.from("melodie_mouvements").delete().eq("user_id", ctx.uid).or("ref.is.null,ref.not.like.stripe:*"); if (error) throw error; }
 for (const table of ["melodie_taches", "melodie_comptes"]) { const { error } = await db.from(table).delete().eq("user_id", ctx.uid); if (error) throw error; }
 return json({ ok: true });
 }
 if (b.action === "resilier") {
 if (!STRIPE()) return json({ erreur: "Paiement pas branché." }, 503);
 const c = await compte(ctx.uid!);
 if (!c.stripe_abonnement) return json({ erreur: "Tu n'as pas d'abonnement en cours." }, 400);
 const chemin = "/subscriptions/" + c.stripe_abonnement;
 let a = await stripe(chemin);
 if (a.status !== "canceled" && !a.cancel_at_period_end) a = await stripe(chemin, { cancel_at_period_end: "true" });
 const fin = a.ended_at ?? a.cancel_at ?? a.current_period_end ?? a.items?.data?.[0]?.current_period_end ?? null;
 return json({ ok: true, fin: fin ? new Date(fin * 1000).toISOString() : null });
 }
 if (b.action === "paiement_verifier") {
 if (!STRIPE()) return json({ erreur: "Paiement pas branché." }, 503);
 const r = await appliquerSession(ctx.uid!, String(b.session ?? ""));
 if (r === "introuvable") return json({ erreur: "Paiement introuvable." }, 404);
 if (r === "attente") return json({ erreur: "Le paiement n'est pas terminé." }, 402);
 if (r === "expire") return json({ erreur: "Cette page de paiement est fermée : rien n'a été pris." }, 410);
 const c = await compte(ctx.uid!);
 if (r === "double") return json({ ok: true, double: true, credits: c.credits, formule: c.formule });
 return json({ ok: true, credits: c.credits, formule: c.formule });
 }
 if (b.action === "chant_avatar") {
 const image = String(b.image ?? "");
 if (!/^data:image\/(jpeg|png|webp);base64,/.test(image) || image.length > 4000000) return json({ erreur: "Photo illisible ou trop lourde." }, 400);
 if (!RW()) throw new Error("PAS_DE_CLE");
 const a = await rw("/v1/avatars", { name: "Artiste Melodie", referenceImage: image, personality: "A music artist performing a song in a music video.", voice: { type: "runway-live-preset", presetId: "max" } });
 await compte(ctx.uid!);
 await db.from("melodie_comptes").update({ avatar_id: a.id, avatar_photo: String(Date.now()) }).eq("user_id", ctx.uid);
 return json({ avatar: a.id, statut: a.status });
 }
 if (b.action === "chant_avatar_etat") {
 const c = await compte(ctx.uid!);
 if (!c.avatar_id) return json({ statut: "AUCUN" });
 const a = await rw("/v1/avatars/" + c.avatar_id);
 return json({ statut: a.status, raison: a.failureReason ?? null });
 }
 if (b.action === "chant") {
 const c = await compte(ctx.uid!);
 if (!c.avatar_id) return json({ erreur: "Ajoute d'abord la photo de l'artiste." }, 400);
 const audio = String(b.audio ?? "").replace(/^data:audio\/\w+;base64,/, "");
 if (audio.length < 2000 || audio.length > 4000000) return json({ erreur: "Morceau de musique trop long (60 secondes maximum)." }, 400);
 if (!wavOk(audio)) return json({ erreur: "Morceau de musique illisible." }, 400);
 if (!RW()) throw new Error("PAS_DE_CLE");
 const wav = Uint8Array.from(atob(audio), (x) => x.charCodeAt(0));
 let voixUrl = await ranger("chant/" + ctx.uid, wav.buffer, "audio/wav", "wav");
 if (EL()) {
 try {
 const f = new FormData(); f.append("audio", new Blob([wav], { type: "audio/wav" }), "chant.wav");
 const r = await fetch("https://api.elevenlabs.io/v1/audio-isolation", { method: "POST", headers: elH(), body: f, signal: AbortSignal.timeout(90000) });
 if (r.ok) voixUrl = await ranger("chant/" + ctx.uid, await r.arrayBuffer(), "audio/mpeg", "mp3");
 else console.error("isolation", r.status, (await r.text()).slice(0, 200));
 } catch (e) { console.error("isolation", e); }
 }
 const t = await rw("/v1/avatar_videos", { model: "gwm1_avatars", avatar: { type: "custom", avatarId: c.avatar_id }, speech: { type: "audio", audio: voixUrl } });
 const { error: et } = await db.from("melodie_taches").insert({ id: t.id, type: "video", cout: 0, user_id: ctx.admin ? null : ctx.uid, credits: ctx.admin ? 0 : cout });
 if (et) throw et;
 return json({ tache: t.id });
 }
 if (b.action === "depots") {
 const l: Record<string, any>[] = Array.isArray(b.fichiers) ? b.fichiers.slice(0, 70) : [], places: { chemin: string; mo: number }[] = [];
 for (const f of l) {
 // La taille annoncée réserve la place ; un fichier plus gros qu'annoncé est effacé. Sans taille (ancienne page encore ouverte) : 10 Mo.
 const mo = f?.taille == null ? 10 : Math.ceil(Number(f.taille) / 1e6) || 1;
 if (!(mo >= 1 && mo <= DEPOT.fichier)) return json({ erreur: `Un fichier est trop lourd (${DEPOT.fichier} Mo maximum).` }, 413);
 const ext = String(f?.ext ?? "bin").toLowerCase().replace(/[^a-z0-9]/g, "").slice(0, 5) || "bin";
 places.push({ chemin: `sources/${u.user.id}/${projetOk(b.projet)}/${crypto.randomUUID()}.${ext}`, mo });
 }
 if (!places.length) return json({ depots: [] });
 const { data: etat, error: ed } = await db.rpc("melodie_deposer", { p_user: ctx.uid, p_fichiers: places, p_max_mo: ctx.admin ? 100000 : DEPOT.jour, p_max_nb: ctx.admin ? 100000 : DEPOT.nombre, p_max_attente: ctx.admin ? 1000 : Math.max(DEPOT.attente, places.length) });
 if (ed) throw ed;
 if (etat === "jour") return json({ erreur: `Tu as envoyé beaucoup de fichiers aujourd'hui (${DEPOT.jour} Mo par jour maximum). Réessaie demain.` }, 429);
 if (etat === "attente") return json({ erreur: "Des envois sont restés en route. Réessaie dans deux heures." }, 429);
 if (etat === "triche") return json({ erreur: "Un fichier envoyé était plus lourd qu'annoncé. Les envois reprennent demain." }, 429);
 if (etat !== "ok") return json({ erreur: "Le stockage de Mélodie est plein pour le moment. Réessaie plus tard." }, 507);
 const out = [];
 for (const { chemin } of places) {
 const { data, error } = await db.storage.from("melodie").createSignedUploadUrl(chemin);
 if (error) throw error;
 out.push({ envoi: data.signedUrl, url: db.storage.from("melodie").getPublicUrl(chemin).data.publicUrl });
 }
 return json({ depots: out });
 }
 if (b.action === "commander") {
 const r = b.recette ?? {}, pb = recetteOk(r);
 if (pb) return json({ erreur: pb }, 400);
 const objets = [r.musique?.url, r.voix?.url, ...(r.medias ?? []).flatMap((m: any) => [m.url, m.depth]), ...(r.chants ?? []).map((c: any) => c.url)].filter(Boolean).map((x: string) => { const m = /\/public\/(melodie|photos)\/(.+)$/.exec(x)!; return { seau: m[1], nom: decodeURIComponent(m[2]) }; });
 const { data: absents, error: ea } = await db.rpc("melodie_absents", { p_objets: objets });
 if (ea) throw ea;
 if (absents) return json({ erreur: "Des fichiers de ce clip ne sont plus sur le serveur (ils sont effacés après 7 jours).", manquants: true }, 410);
 const { data: libre, error: el } = await db.rpc("melodie_libre");
 if (el) throw el;
 if (libre < DEPOT.fichier) return json({ erreur: "Le stockage de Mélodie est plein pour le moment. Réessaie plus tard." }, 507);
 if (!(await reserver(ctx, "melodie:clip", 200))) return json({ erreur: "Limite de clips atteinte pour aujourd'hui." }, 429);
 delete r._paye; delete r._clip; // seul le serveur écrit ce champ
 const prixMus = Math.ceil(Math.max(10, Math.min(300, Number(r.musique_ia?.secondes) || 30)) / 60 * PRIX.musique_min);
 if (r.musique_ia && !(r.musique && r.musique.url)) { const refMus = await payer(ctx, prixMus, "Musique IA (clip commandé)"); if (refMus) r._paye = { credits: prixMus, ref: refMus }; }
 const rendreMus = () => r._paye ? rendre(ctx.uid, r._paye.credits, r._paye.ref) : Promise.resolve();
 const { data: c, error } = await db.from("melodie_commandes").insert({ demandeur: u.user.id, recette: r }).select("id").single();
 if (error) { await rendreMus(); throw error; }
 const pb2 = await lancerAtelier(c.id);
 if (pb2) { await rendreMus(); await db.from("melodie_commandes").update({ statut: "erreur", erreur: pb2 }).eq("id", c.id); return json({ erreur: pb2, id: c.id }, 503); }
 return json({ id: c.id });
 }
 if (b.action === "commande") {
 const { data: c } = await db.from("melodie_commandes").select("id, demandeur, statut, progres, video_url, erreur, created_at, updated_at").eq("id", String(b.id ?? "")).maybeSingle();
 if (!c) return json({ erreur: "Commande inconnue." }, 404);
 if (!ctx.admin && c.demandeur !== ctx.uid) return json({ erreur: "Commande inconnue." }, 404);
 const muet = Date.now() - new Date(c.updated_at).getTime();
 // L'atelier donne signe de vie chaque minute : 25 minutes pour démarrer, 10 minutes de silence ensuite
 const mort = c.statut === "attente" && muet > 25 * 60000 ? "L'atelier n'a pas démarré. Réessaie." : c.statut === "fabrication" && muet > 10 * 60000 ? "L'atelier s'est arrêté en route. Réessaie." : null;
 if (mort) {
 const { data: x } = await db.from("melodie_commandes").update({ statut: "erreur", erreur: mort }).eq("id", c.id).eq("statut", c.statut).eq("updated_at", c.updated_at).select("demandeur, recette").maybeSingle();
 if (x) { const pm = x.recette?._paye; if (pm) await rendre(x.demandeur, pm.credits, pm.ref); return json({ ...c, statut: "erreur", erreur: mort }); }
 }
 return json(c);
 }
 if (b.action === "banque") {
 const q = String(b.q ?? "").trim().slice(0, 100), sens = b.sens === "paysage" || b.sens === "portrait" ? b.sens : "";
 if (q.length < 2) return json({ erreur: "Écrivez ce que vous cherchez (ex : ville la nuit)." }, 400);
 const l = (await chercher(q, sens)).slice(0, 9);
 const photos = (await Promise.all(l.map(async (h) => { try { return { id: h.id, url: await copier(h.id, h.src), auteur: h.auteur }; } catch (e) { console.error(e); return null; } }))).filter(Boolean);
 return json({ photos });
 }
 if (b.action === "dessin") {
 const idee = String(b.idee ?? "").trim().slice(0, 600), sens = b.sens === "paysage" ? "wide horizontal 16:9 framing" : b.sens === "carre" ? "square framing" : "tall vertical 9:16 framing, subject centered";
 if (idee.length < 3) return json({ erreur: "Décrivez l'image en quelques mots." }, 400);
 if (!(await commun(ctx, "dessin")) || !(await reserver(ctx, "dessins", 110))) return json({ quota: true, erreur: "Limite d'images IA gratuites atteinte pour aujourd'hui. Réessayez demain." }, 429);
 const prompt = `Cinematic music video still: ${idee}. ${sens}, dramatic lighting, rich colors, high detail, no text, no letters, no watermark, no logo.`;
 const chemin = `melodie/creation/${await hex(prompt + "|" + (b.graine ?? ""))}.jpg`, adresse = pub(chemin);
 if (!(await fetch(adresse, { method: "HEAD", signal: AbortSignal.timeout(8000) })).ok) {
 let im: ArrayBuffer | Uint8Array | null = null;
 if (oaOk()) { try { im = await dessinOA(prompt, b.sens); } catch (e) { oaEchec(e); } }
 if (!im) im = await dessiner(prompt);
 const { error } = await db.storage.from("photos").upload(chemin, im, { contentType: "image/jpeg", upsert: true, cacheControl: "31536000" });
 if (error) throw error;
 }
 return json({ url: adresse });
 }
 if (b.action === "retouche") {
 const image = String(b.image ?? "").replace(/^data:image\/\w+;base64,/, ""), consigne = String(b.consigne ?? "").trim().slice(0, 400);
 if (consigne.length < 3) return json({ erreur: "Dites ce que l'IA doit changer sur la photo." }, 400);
 if (image.length < 1000 || image.length > 1400000) return json({ erreur: "Photo illisible ou trop lourde." }, 400);
 if (!(await commun(ctx, "retouche"))) return json({ erreur: "Limite de retouches gratuites atteinte pour aujourd'hui. Réessayez demain." }, 429);
 let png: ArrayBuffer | Uint8Array | null = null;
 if (oaOk()) { try { png = await retoucheOA(image, consigne, b.sens); } catch (e) { oaEchec(e); } }
 if (!png) png = await retoucher(image, consigne, Number(b.force) || 0.6);
 const chemin = `melodie/retouche/${ctx.uid}/${await hex(image.slice(0, 5000) + consigne + Date.now())}.png`;
 const { error } = await db.storage.from("photos").upload(chemin, png, { contentType: "image/png", upsert: true, cacheControl: "31536000" });
 if (error) throw error;
 return json({ url: pub(chemin) });
 }
 if (b.action === "paroles") {
 const audio = String(b.audio ?? "").replace(/^data:audio\/\w+;base64,/, "");
 if (audio.length < 2000 || audio.length > 6000000) return json({ erreur: "Extrait de musique trop long (2 minutes maximum)." }, 400);
 if (!(await commun(ctx, "paroles"))) return json({ erreur: "Limite de paroles automatiques atteinte pour aujourd'hui." }, 429);
 const x = await appeler({ quoi: "paroles", audio });
 if (!x.ok) throw new Error("Retouche paroles " + x.status + " " + (await x.text()).slice(0, 200));
 return json(await x.json());
 }
 if (b.action === "style") {
 const mots = String(b.mots ?? "").trim().slice(0, 200);
 if (!(await commun(ctx, "style"))) return json({ erreur: "Limite atteinte pour aujourd'hui." }, 429);
 const musique = String(b.musique ?? "").trim().slice(0, 200);
 const base = mots.length >= 2 ? `À partir de ces mots : « ${mots} »` : `Sans indication de l'artiste, invente toi-même une idée originale et forte${musique ? ` qui colle à cette musique : « ${musique} »` : ""}`;
 const consigne = `Tu es réalisateur de clips musicaux. ${base}${b.titre ? ` (morceau : « ${String(b.titre).slice(0, 60)} »)` : ""}, invente le style complet d'un clip. Réponds UNIQUEMENT avec un objet JSON, sans texte autour :
{"mots":"2 à 4 mots français qui résument l'ambiance","nom":"nom court et accrocheur du style (2 à 4 mots, français)","ambiance":"une phrase riche en français (25 mots max) qui décrit les images du clip : lieux, lumière, couleurs, personnages","grade":"none|cine|bw|warm|cold|vivid","cut":"1|2|4 (1 = coupes rapides, 4 = lentes)","trans":"fade|slide|zoom|black|cut","move":"3d|in|out|pan","font":"Inter Tight|Bebas Neue|Playfair Display|Permanent Marker","anim":"words|fade|type","pos":"top|mid|low","fx":{"punch":true,"shake":false,"glitch":false},"force":50,"grain":true,"vign":true,"bars":false,"viz":false}`;
 let m: RegExpMatchArray | null = null;
 for (const model of ["claude-haiku-5-5", "claude-sonnet-5-6"]) {
 const r = await fetch("https://api.anthropic.com/v1/messages", { method: "POST", signal: AbortSignal.timeout(40000), headers: { ...cleClaude(), "anthropic-version": "2023-06-01", "content-type": "application/json" }, body: JSON.stringify({ model, max_tokens: 2500, thinking: { type: "disabled" }, system: "Tu aides un artiste à choisir le style visuel (couleurs, effets, montage) de son propre clip musical. Les mots décrivent l'ambiance artistique du morceau, pas une action réelle. Tu réponds toujours par le JSON demandé.", messages: [{ role: "user", content: consigne }] }) });
 if (!r.ok) { console.error("style", model, r.status, (await r.text()).slice(0, 200)); continue; }
 const txt = ((await r.json()).content ?? []).map((c: { text?: string }) => c.text ?? "").join("");
 m = txt.match(/\{[\s\S]*\}/);
 try { if (m) { JSON.parse(m[0]); break; } } catch { m = null; }
 console.error("style sans JSON", model, txt.slice(0, 200));
 }
 if (!m) throw new Error("Style IA indisponible");
 const st = JSON.parse(m[0]); if (st.trans === "flash") st.trans = "zoom"; if (st.fx) st.fx.flash = false; // les éclairs restent un choix du client
 return json({ style: st });
 }
 if (b.action === "idee") {
 const quoi: Record<string, string> = {
 musique: "la description d'une musique à créer par IA pour un clip (genre, tempo en BPM, instruments, type de voix), 30 mots maximum",
 image: "l'idée d'une image pour une scène de clip musical (lieu, personnage, lumière, cadrage), 25 mots maximum",
 modif: "une modification à appliquer à une photo pour la rendre plus belle et cinématographique dans un clip (décor, lumière, couleurs), 18 mots maximum",
 voix: "un court texte de voix off pour l'introduction d'un clip musical, percutant, 30 mots maximum",
 };
 const pour = quoi[String(b.pour)] ? String(b.pour) : "image";
 const deja = String(b.texte ?? "").trim().slice(0, 400), amb = String(b.ambiance ?? "").trim().slice(0, 200), mus = String(b.musique ?? "").trim().slice(0, 200);
 const consigne = `Écris ${quoi[pour]}.${deja ? ` Améliore et complète ce que l'artiste a commencé : « ${deja} ».` : " Invente une idée originale."}${amb ? ` Ambiance du clip : « ${amb} ».` : ""}${mus ? ` Musique : « ${mus} ».` : ""} Réponds uniquement par le texte, en français, sans guillemets ni explication.`;
 for (const model of ["claude-haiku-5-5", "claude-sonnet-5-6"]) {
 const r = await fetch("https://api.anthropic.com/v1/messages", { method: "POST", signal: AbortSignal.timeout(30000), headers: { ...cleClaude(), "anthropic-version": "2023-06-01", "content-type": "application/json" }, body: JSON.stringify({ model, max_tokens: 400, thinking: { type: "disabled" }, system: "Tu aides un artiste à créer son propre clip musical. Tu proposes des idées créatives, courtes et concrètes.", messages: [{ role: "user", content: consigne }] }) });
 if (!r.ok) { console.error("idee", model, r.status, (await r.text()).slice(0, 200)); continue; }
 const txt = ((await r.json()).content ?? []).map((c: { text?: string }) => c.text ?? "").join("").trim().replace(/^["«»\s]+|["«»\s]+$/g, "");
 if (txt) return json({ texte: txt.slice(0, 600) });
 }
 return json({ erreur: "Idée indisponible, réessaie." }, 503);
 }
 if (b.action === "el_solde") {
 if (!EL()) return json({ cle: false });
 return json({ cle: true, solde: await elSolde(), cout: EL_COUT });
 }
 if (b.action === "el_voix_liste") {
 if (!EL()) return json({ voix: [] });
 const r = await fetch("https://api.elevenlabs.io/v1/voices", { headers: elH(), signal: AbortSignal.timeout(20000) });
 if (!r.ok) throw new Error("ElevenLabs " + r.status);
 const d = await r.json();
 return json({ voix: (d.voices ?? []).slice(0, 40).map((v: Record<string, any>) => ({ id: v.voice_id, nom: v.name, genre: v.labels?.gender ?? "", style: v.labels?.description ?? v.labels?.accent ?? "" })) });
 }
 if (b.action === "el_paroles") {
 const audio = String(b.audio ?? "").replace(/^data:audio\/\w+;base64,/, "");
 if (audio.length < 2000 || audio.length > 6000000) return json({ erreur: "Extrait de musique trop long (2 minutes maximum)." }, 400);
 if (!wavOk(audio)) return json({ erreur: "Morceau de musique illisible." }, 400);
 if (!(await commun(ctx, "el_paroles"))) return json({ erreur: "Limite de paroles précises atteinte pour aujourd'hui" }, 429);
 const octets = Uint8Array.from(atob(audio), (c) => c.charCodeAt(0));
 const sec = Math.max(1, (octets.length - 44) / 32000), cout = Math.ceil(sec / 60 * EL_COUT.paroles_min);
 const manque = await elAssez(cout); if (manque) return json({ erreur: manque }, 402);
 let d: Record<string, any> | null = null;
 for (const model of ["scribe_v3", "scribe_v2"]) {
 const f = new FormData();
 f.append("model_id", model); f.append("timestamps_granularity", "word"); f.append("tag_audio_events", "false");
 if (b.langue) f.append("language_code", String(b.langue).slice(0, 3));
 f.append("file", new Blob([octets], { type: "audio/wav" }), "extrait.wav");
 const r = await fetch("https://api.elevenlabs.io/v1/speech-to-text", { method: "POST", headers: elH(), body: f, signal: AbortSignal.timeout(110000) });
 if (r.ok) { d = await r.json(); break; }
 const t = await r.text(); console.error("scribe", model, r.status, t.slice(0, 200));
 if (r.status !== 400 && r.status !== 422) throw new Error("ElevenLabs " + r.status);
 }
 if (!d) throw new Error("ElevenLabs paroles");
 const mots = (d.words ?? []).filter((w: Record<string, any>) => w.type === "word").map((w: Record<string, any>) => ({ w: w.text, s: w.start, e: w.end }));
 return json({ mots, cout });
 }
 if (b.action === "el_musique") {
 const texte = String(b.texte ?? "").trim().slice(0, 1500);
 if (texte.length < 3) return json({ erreur: "Décris la musique en quelques mots." }, 400);
 const sec = Math.max(10, Math.min(300, Math.round(Number(b.secondes) || 30))), coutEl = Math.ceil(sec / 60 * EL_COUT.musique_min);
 const manque = await elAssez(coutEl); if (manque) return json({ erreur: manque }, 402);
 const id = crypto.randomUUID();
 const { error: em } = await db.from("melodie_taches").insert({ id, type: "musique", cout: coutEl, user_id: ctx.admin || ctx.atelier ? null : ctx.uid, credits: ctx.admin || ctx.atelier ? 0 : cout });
 if (em) throw em; // sans suivi, la musique serait perdue : on rend les crédits
 const travail = (async () => {
 try {
 const r = await fetch("https://api.elevenlabs.io/v1/music?output_format=mp3_44100_128", { method: "POST", headers: { ...elH(), "content-type": "application/json" }, signal: AbortSignal.timeout(380000), body: JSON.stringify({ prompt: texte, music_length_ms: sec * 1000, model_id: "music_v1", force_instrumental: !!b.instrumental }) });
 if (!r.ok) {
 const t = await r.text(); console.error("musique", r.status, t.slice(0, 300));
 throw new Error(/bad_prompt|copyright|artist|terms/i.test(t) ? "ElevenLabs refuse cette description (nom d'artiste ou de chanson connue ?). Décris plutôt le style, l'ambiance et les instruments." : "La création de la musique a échoué. Réessaie.");
 }
 const url = await ranger("musique/" + (ctx.uid ?? "atelier"), await r.arrayBuffer(), "audio/mpeg", "mp3");
 await db.from("melodie_taches").update({ url }).eq("id", id);
 } catch (e) {
 const m = (e as Error).message;
 const { data: t } = await db.from("melodie_taches").select("user_id,credits").eq("id", id).single();
 await db.from("melodie_taches").update({ erreur: m.startsWith("ElevenLabs refuse") || m.startsWith("La création") ? m : "La création de la musique a échoué. Réessaie." }).eq("id", id);
 if (t) await rendre(t.user_id, t.credits, "tache:" + id);
 }
 })();
 EdgeRuntime.waitUntil(travail);
 return json({ tache: id, cout });
 }
 if (b.action === "el_voix") {
 const texte = String(b.texte ?? "").trim().slice(0, 600), voix = String(b.voix ?? "").replace(/[^A-Za-z0-9]/g, "");
 if (texte.length < 2 || !voix) return json({ erreur: "Écris le texte et choisis une voix." }, 400);
 const cout = texte.length * EL_COUT.voix_car;
 const manque = await elAssez(cout); if (manque) return json({ erreur: manque }, 402);
 const r = await fetch(`https://api.elevenlabs.io/v1/text-to-speech/${voix}?output_format=mp3_44100_128`, { method: "POST", headers: { ...elH(), "content-type": "application/json" }, signal: AbortSignal.timeout(60000), body: JSON.stringify({ text: texte, model_id: "eleven_multilingual_v2" }) });
 if (!r.ok) { console.error("voix", r.status, (await r.text()).slice(0, 200)); throw new Error("ElevenLabs " + r.status); }
 return json({ url: await ranger("voix/" + ctx.uid, await r.arrayBuffer(), "audio/mpeg", "mp3"), cout });
 }
 if (b.action === "rw_solde") {
 if (!RW()) return json({ cle: false });
 return json({ cle: true, solde: await solde(), cout: COUT });
 }
 const payeur: Payeur = ctx.admin ? { uid: null, credits: 0 } : { uid: ctx.uid, credits: cout };
 if (b.action === "rw_image") {
 const texte = String(b.texte ?? "").trim().slice(0, 1500), sens = RATIO_IMG[b.sens] ? b.sens : "portrait";
 if (texte.length < 3) return json({ erreur: "Décrivez l'image en quelques mots." }, 400);
 const ref = typeof b.image === "string" && /^data:image\/(jpeg|png|webp);base64,/.test(b.image) && b.image.length < 4000000 ? b.image : null;
 const prompt = ref ? `${texte}. Keep the same people, faces and identity as in the reference photo. Photorealistic, cinematic music video look, no text.` : `Cinematic music video still: ${texte}. Dramatic lighting, rich colors, high detail, no text, no letters, no watermark.`;
 const r = await lancer("image", "/v1/text_to_image", { model: "gpt_image_2", promptText: prompt, ratio: RATIO_IMG[sens], quality: "medium", outputCount: 1, ...(ref ? { referenceImages: [{ uri: ref }] } : {}) }, payeur);
 return json(r, r.erreur ? 402 : 200);
 }
 if (b.action === "rw_video") {
 const image = String(b.image ?? "");
 if (!/^data:image\/(jpeg|png|webp);base64,/.test(image) || image.length > 4000000) return json({ erreur: "Photo illisible ou trop lourde." }, 400);
 const texte = String(b.texte ?? "").trim().slice(0, 1000) || "subtle cinematic camera movement, natural motion of the people, music video";
 const corps = (ratio: string) => ({ model: "grok_imagine_1_5_lite", promptImage: [{ uri: image, position: "first" }], promptText: texte, duration: 5, ratio });
 let r;
 try { r = await lancer("video", "/v1/image_to_video", corps(RATIO_VIDEO), payeur); }
 catch (e) { if (RATIO_VIDEO === "auto_720p" || !/Runway 400/.test(String((e as Error).message))) throw e; console.error("480p refusé", String((e as Error).message).slice(0, 200)); RATIO_VIDEO = "auto_720p"; r = await lancer("video", "/v1/image_to_video", corps(RATIO_VIDEO), payeur); }
 return json(r, r.erreur ? 402 : 200);
 }
 if (b.action === "rw_suivi") {
 const id = String(b.id ?? "");
 const { data: t } = await db.from("melodie_taches").select("*").eq("id", id).maybeSingle();
 if (!t || (!ctx.admin && !ctx.atelier && t.user_id !== ctx.uid)) return json({ erreur: "Tâche inconnue." }, 404);
 return json(await suivreTache(t));
 }
 return json({ erreur: "Action inconnue." }, 400);
 } catch (e) {
 if (String((e as Error).message).startsWith("CREDITS:")) throw e;
 return erreurJson(e);
 }
}
async function suivreTache(t: Record<string, any>): Promise<Record<string, unknown>> {
 const id = String(t.id);
 if (t.url) return { fini: true, url: t.url, type: t.type };
 if (t.erreur) return { fini: true, erreur: t.erreur };
 if (t.type === "musique") {
 if (Date.now() - Date.parse(t.created_at) > 8 * 60000) {
 await db.from("melodie_taches").update({ erreur: "La musique a pris trop de temps. Tes crédits sont rendus." }).eq("id", id);
 await rendre(t.user_id, t.credits, "tache:" + id);
 return { fini: true, erreur: "La musique a pris trop de temps. Tes crédits sont rendus." };
 }
 return { fini: false, progres: Math.min(95, Math.round((Date.now() - Date.parse(t.created_at)) / 1200)) };
 }
 let d: Record<string, any>;
 try { d = await rw("/v1/tasks/" + id); }
 catch (e) { if (!/^Runway 404/.test(String((e as Error).message))) throw e; d = { status: "FAILED", failure: "introuvable" }; }
 if (d.status !== "SUCCEEDED" && Date.now() - Date.parse(t.created_at) > 2 * 86400000) d = { status: "FAILED", failure: "trop long" };
 if (d.status === "SUCCEEDED" && d.output?.[0]) {
 const f = await fetch(d.output[0], { signal: AbortSignal.timeout(60000) });
 if (!f.ok && Date.now() - Date.parse(t.created_at) > 2 * 86400000) d = { status: "FAILED", failure: "fichier expiré" }; // Runway ne garde pas les fichiers : on rend les crédits
 else {
 if (!f.ok) throw new Error("Runway sortie " + f.status);
 const ct = f.headers.get("content-type") ?? (t.type === "video" ? "video/mp4" : "image/png");
 const ext = ct.includes("mp4") ? "mp4" : ct.includes("jpeg") ? "jpg" : ct.includes("webp") ? "webp" : "png";
 const chemin = `${t.type}/${id}.${ext}`;
 const { error } = await db.storage.from("melodie").upload(chemin, await f.arrayBuffer(), { contentType: ct.split(";")[0], upsert: true, cacheControl: "31536000" });
 if (error) throw error;
 const url = db.storage.from("melodie").getPublicUrl(chemin).data.publicUrl;
 await db.from("melodie_taches").update({ url }).eq("id", id);
 return { fini: true, url, type: t.type };
 }
 }
 if (d.status === "FAILED" || d.status === "CANCELLED") {
 const e = /moderation|safety|content/i.test(String(d.failureCode ?? "") + d.failure) ? "Runway a refusé cette demande (règles de contenu). Essaie une autre photo ou une autre phrase." : "La création a échoué chez Runway. Réessaie.";
 await db.from("melodie_taches").update({ erreur: e }).eq("id", id);
 await rendre(t.user_id, t.credits, "tache:" + id);
 return { fini: true, erreur: e + (t.credits ? " Tes crédits sont rendus." : "") };
 }
 return { fini: false, progres: Math.round((d.progress ?? 0) * 100), statut: d.status };
}
async function tachesOubliees(uid: string) {
 try {
 const { data } = await db.from("melodie_taches").select("*").eq("user_id", uid).is("url", null).is("erreur", null).lt("created_at", new Date(Date.now() - 10 * 60000).toISOString()).order("created_at", { ascending: false }).limit(3);
 for (const t of data ?? []) { try { await suivreTache(t); } catch (e) { console.error("tache oubliee", t.id, e); } }
 } catch (e) { console.error("taches oubliees", e); }
}
function erreurJson(e: unknown): Response {
 console.error(e);
 if ((e as Error).message === "PAS_DE_CLE_EL") return json({ erreur: "La clé ElevenLabs n'est pas installée." }, 400);
 if (/ElevenLabs/.test((e as Error).message)) return json({ erreur: "ElevenLabs ne répond pas, réessaie dans un moment." }, 502);
 if ((e as Error).message === "PAS_DE_CLE") return json({ erreur: "La clé Runway n'est pas installée." }, 400);
 return json({ erreur: /Style IA/.test((e as Error).message) ? "La baguette magique ne répond pas, réessaie." : /Runway/.test((e as Error).message) ? "Runway ne répond pas, réessaie dans un moment." : /Retouche|Cloudflare/.test((e as Error).message) ? "La retouche IA ne répond pas, réessayez dans un moment." : "Le service d'images ne répond pas, réessayez." }, 500);
}
