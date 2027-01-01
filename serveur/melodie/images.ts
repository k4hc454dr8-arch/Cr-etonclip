// Banque de photos, dessins et retouches par IA
import { db, pub } from "./commun.ts";
export const PIXA = () => { const t = Deno.env.get("PIXABAY_KEY") ?? ""; return t.match(/\d+-[0-9a-f]{25}/i)?.[0] ?? t.trim(); };
export async function copier(id: number, src: string) {
 const chemin = `melodie/banque/${id}.jpg`, adresse = pub(chemin);
 if ((await fetch(adresse, { method: "HEAD", signal: AbortSignal.timeout(8000) })).ok) return adresse;
 const r = await fetch(src, { signal: AbortSignal.timeout(15000) });
 if (!r.ok || !(r.headers.get("content-type") ?? "").startsWith("image/")) throw new Error("Image " + r.status);
 const { error } = await db.storage.from("photos").upload(chemin, await r.arrayBuffer(), { contentType: "image/jpeg", upsert: true, cacheControl: "31536000" });
 if (error) throw error;
 return adresse;
}
export async function pixabay(q: string, sens: string, lang: string) {
 const p = new URLSearchParams({ key: PIXA(), q: q.slice(0, 100), lang, image_type: "photo", safesearch: "true", min_width: "900", per_page: "12", ...(sens ? { orientation: sens === "portrait" ? "vertical" : "horizontal" } : {}) });
 const r = await fetch("https://pixabay.com/api/?" + p, { signal: AbortSignal.timeout(10000) });
 if (!r.ok) throw new Error("Pixabay " + r.status);
 return ((await r.json()).hits ?? []).map((h: { id: number; largeImageURL: string; webformatURL: string; user: string }) => ({ id: h.id, src: h.largeImageURL || h.webformatURL, auteur: h.user }));
}
export async function chercher(q: string, sens: string) {
 const cle = `melodie2|${q}|${sens}`;
 const { data } = await db.from("banque").select("resultats").eq("requete", cle).gte("created_at", new Date(Date.now() - 20 * 3600000).toISOString()).maybeSingle();
 if (data) return data.resultats as { id: number; src: string; auteur: string }[];
 const fr = q.replace(/\brap\b/gi, "rappeur").replace(/\brappeurs?\b/gi, "rappeur");
 const [a, b] = await Promise.all([pixabay(q, sens, "en").catch(() => []), pixabay(fr, sens, "fr").catch(() => [])]);
 const vus = new Set<number>(), l: { id: number; src: string; auteur: string }[] = [];
 for (let i = 0; i < Math.max(a.length, b.length); i++) for (const h of [a[i], b[i]]) if (h && !vus.has(h.id)) { vus.add(h.id); l.push(h); }
 await db.from("banque").upsert({ requete: cle, resultats: l, created_at: new Date().toISOString() });
 return l;
}
export async function dessiner(prompt: string) {
 const { data: r } = await db.from("reglages").select("valeur").eq("cle", "dessins").maybeSingle();
 if (!r?.valeur?.adresse) throw new Error("Le dessin IA n'est pas installé.");
 const x = await fetch(r.valeur.adresse, { method: "POST", headers: { "x-cle": r.valeur.cle, "content-type": "application/json" }, body: JSON.stringify({ prompt }), signal: AbortSignal.timeout(45000) });
 if (!x.ok || !(x.headers.get("content-type") ?? "").startsWith("image/")) throw new Error("Dessin " + x.status + " " + (await x.text()).slice(0, 200));
 return await x.arrayBuffer();
}
export const SCRIPT_RETOUCHE = `
export default {
 async fetch(req, env) {
 if (req.method !== "POST" || req.headers.get("x-cle") !== env.CLE) return new Response(null, { status: 404 });
 try {
 const corps = await req.json();
 if (corps.quoi === "paroles") {
 const audio = Uint8Array.from(atob(corps.audio), (c) => c.charCodeAt(0));
 const r = await env.AI.run("@cf/openai/whisper", { audio: [...audio] });
 return Response.json({ texte: r.text || "", mots: (r.words || []).map((w) => ({ w: w.word, s: w.start, e: w.end })) });
 }
 const { consigne, image, largeur, hauteur } = corps;
 let prompt = String(consigne || "").slice(0, 500);
 try { const t = await env.AI.run("@cf/meta/m2m100-1.2b", { text: prompt, source_lang: "french", target_lang: "english" }); if (t && t.translated_text) prompt = t.translated_text; } catch (e) {}
 const bytes = Uint8Array.from(atob(image), (c) => c.charCodeAt(0)), l = Number(largeur) || 378, h = Number(hauteur) || 504, k = 1024 / Math.max(l, h), cote = (x) => String(Math.max(256, Math.round(x * k / 16) * 16));
 let err;
 for (const modele of ["@cf/black-forest-labs/flux-2-klein-4b", "@cf/black-forest-labs/flux-2-klein-9b"]) {
 try {
 const f = new FormData();
 f.append("prompt", prompt + ". Edit this photo: change only what is asked, keep the same person, same face, same pose and same framing. Photorealistic, cinematic.");
 f.append("input_image_0", new Blob([bytes], { type: "image/jpeg" }), "photo.jpg"); f.append("width", cote(l)); f.append("height", cote(h));
 const r = new Response(f), out = await env.AI.run(modele, { multipart: { body: r.body, contentType: r.headers.get("content-type") } });
 if (!out || !out.image) throw new Error("image vide");
 return new Response(Uint8Array.from(atob(out.image), (c) => c.charCodeAt(0)), { headers: { "content-type": "image/jpeg" } });
 } catch (e) { err = e; }
 }
 throw err;
 } catch (e) { return Response.json({ erreur: String(e && e.message || e).slice(0, 300) }, { status: 502 }); }
 },
};
`;
export async function cf(methode: string, chemin: string, corps?: unknown) {
 const forme = corps instanceof FormData;
 const r = await fetch("https://api.cloudflare.com/client/v4" + chemin, { method: methode, signal: AbortSignal.timeout(25000), headers: { Authorization: "Bearer " + (Deno.env.get("CLOUDFLARE_TOKEN") ?? "").trim(), ...(forme || !corps ? {} : { "Content-Type": "application/json" }) }, body: !corps ? undefined : forme ? corps as FormData : JSON.stringify(corps) });
 const d = await r.json().catch(() => null);
 if (!r.ok || !d?.success) throw new Error(`Cloudflare ${r.status} ${(d?.errors ?? []).map((e: { code: number; message: string }) => e.code + " " + e.message).join(" ; ")}`.slice(0, 300));
 return d.result;
}
export async function installerRetouche() {
 const base = `/accounts/${(await cf("GET", "/accounts"))[0].id}/workers`, cle = crypto.randomUUID() + crypto.randomUUID(), sous = (await cf("GET", base + "/subdomain")).subdomain;
 const f = new FormData();
 f.append("metadata", new Blob([JSON.stringify({ main_module: "index.js", compatibility_date: "2026-10-01", bindings: [{ type: "ai", name: "AI" }, { type: "secret_text", name: "CLE", text: cle }] })], { type: "application/json" }));
 f.append("index.js", new Blob([SCRIPT_RETOUCHE], { type: "application/javascript+module" }), "index.js");
 await cf("PUT", base + "/scripts/melodie-retouche", f);
 await cf("POST", base + "/scripts/melodie-retouche/subdomain", { enabled: true });
 const v = { adresse: `https://melodie-retouche.${sous}.workers.dev/`, cle, version: 3 };
 await db.from("reglages").upsert({ cle: "melodie_retouche", valeur: v }).throwOnError();
 return v;
}
export async function programme() {
 const { data: r } = await db.from("reglages").select("valeur").eq("cle", "melodie_retouche").maybeSingle();
 return r?.valeur?.adresse && r.valeur.version >= 3 ? r.valeur : await installerRetouche();
}
export async function appeler(corps: unknown) {
 const v = await programme();
 let x: Response | null = null;
 for (let essai = 0; essai < 5; essai++) {
 try { x = await fetch(v.adresse, { method: "POST", headers: { "x-cle": v.cle, "content-type": "application/json" }, body: JSON.stringify(corps), signal: AbortSignal.timeout(90000) }); }
 catch (e) { if (essai >= 4) throw e; x = null; }
 if (x && (x.status !== 404 || essai >= 4)) break;
 await new Promise((ok) => setTimeout(ok, 5000)); // programme tout juste installé
 }
 return x!;
}
export async function retoucher(image: string, consigne: string, largeur: number, hauteur: number) {
 const x = await appeler({ image, consigne, largeur, hauteur });
 if (!x!.ok || !(x!.headers.get("content-type") ?? "").startsWith("image/")) throw new Error("Retouche " + x!.status + " " + (await x!.text()).slice(0, 200));
 return await x!.arrayBuffer();
}
export const OA = () => (Deno.env.get("OPENAI_API_KEY") ?? "").trim();
export const tailleOA = (sens: string) => sens === "paysage" ? "1536x1024" : sens === "carre" ? "1024x1024" : "1024x1536";
export let oaPause = 0;
export const oaCle = () => !!OA();
export const oaOk = () => !!OA() && Date.now() > oaPause;
// Pourquoi OpenAI n'a pas répondu : « credits » (à recharger) ou « panne » (autre chose). Pause courte : après une recharge, ça repart vite
export let oaRaison = "credits";
export const oaEchec = (e: unknown) => { console.error(e); oaRaison = /quota|credit|billing|balance/i.test(String(e)) ? "credits" : "panne"; if (/429|quota|credit|billing|balance/i.test(String(e))) oaPause = Date.now() + 2 * 60000; };
// OpenAI arrête régulièrement ses anciens modèles : si le premier n'existe plus, on passe au suivant
const MODELES_OA = ["gpt-image-2.6-flare", "gpt-image-2.5-flare"];
async function oa(chemin: string, corps: (model: string) => { body: BodyInit; type?: string }) {
 for (let k = 0; ; k++) {
 const { body, type } = corps(MODELES_OA[k]);
 const r = await fetch("https://api.openai.com/v1/images/" + chemin, { method: "POST", signal: AbortSignal.timeout(100000), headers: { Authorization: "Bearer " + OA(), ...(type ? { "content-type": type } : {}) }, body });
 const d = await r.json().catch(() => null);
 if (r.ok && d?.data?.[0]?.b64_json) return Uint8Array.from(atob(d.data[0].b64_json), (c) => c.charCodeAt(0));
 const err = "OpenAI " + r.status + " " + JSON.stringify(d?.error ?? d).slice(0, 300);
 if (k + 1 < MODELES_OA.length && /model_not_found|deprecated|does not exist/i.test(err)) { console.error(MODELES_OA[k], err); continue; }
 throw new Error(err);
 }
}
export const dessinOA = (prompt: string, sens: string) => oa("generations", (model) => ({ type: "application/json", body: JSON.stringify({ model, prompt, size: tailleOA(sens), quality: "high", n: 1 }) }));
export const retoucheOA = (image: string, consigne: string, sens: string) => oa("edits", (model) => {
 const f = new FormData();
 f.append("model", model); f.append("prompt", consigne + ". Change only what is asked. Keep the same people, faces, pose and framing, photorealistic."); f.append("size", tailleOA(sens)); f.append("quality", "high");
 f.append("image[]", new Blob([Uint8Array.from(atob(image), (c) => c.charCodeAt(0))], { type: "image/jpeg" }), "photo.jpg");
 return { body: f };
});
