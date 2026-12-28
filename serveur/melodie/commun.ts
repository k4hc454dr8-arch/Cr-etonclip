// La base et les outils communs du serveur Mélodie
import { createClient } from "npm:@supabase/supabase-js@2";
// Aucun appel ne peut attendre sans fin
export function limite(u: string | URL | Request, o?: RequestInit) { return fetch(u, { ...o, signal: o?.signal ?? AbortSignal.timeout(60000) }); }
// Lit la demande sans jamais tomber : caractère nul, moitié d'émoji ou texte abîmé
export const propre = (x: string) => (x.includes("\0") ? x.replaceAll("\0", "") : x).toWellFormed();
export function nettoie(x: any): any {
 if (typeof x === "string") return propre(x);
 if (Array.isArray(x)) return x.map(nettoie);
 if (x && typeof x === "object") return Object.fromEntries(Object.entries(x).map(([k, v]) => [propre(k), nettoie(v)]));
 return x;
}
export async function corpsDe(req: Request): Promise<Record<string, any>> {
 try { const x = nettoie(JSON.parse(await req.text())); return x && typeof x === "object" && !Array.isArray(x) ? x : {}; } catch { return {}; }
}
// Une box en IPv6 a des milliards d'adresses : on garde le début, commun à toute la box (/56)
export function box(ip: string) {
 const v4 = /^(?:::ffff:)?(\d+\.\d+\.\d+\.\d+)$/i.exec(ip); if (v4) return v4[1];
 if (!ip.includes(":")) return ip;
 const [a, b] = ip.toLowerCase().split("%")[0].split("::"), x = a ? a.split(":") : [], y = b ? b.split(":") : [];
 const g = (b === undefined ? x : [...x, ...Array(Math.max(0, 8 - x.length - y.length)).fill("0"), ...y]).slice(0, 4).map((n) => n.padStart(4, "0"));
 return g.join(":").slice(0, 17) + "::/56";
}
export const connexionDe = async (req: Request) => (await hex("melodie-ip:" + box(req.headers.get("cf-connecting-ip")?.trim() || (req.headers.get("x-forwarded-for") ?? "").split(",")[0].trim() || "inconnue"))).slice(0, 32);
export const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false }, global: { fetch: limite } });
export const cors = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info, x-atelier", "Access-Control-Allow-Methods": "POST, OPTIONS" };
export const json = (b: unknown, s = 200) => new Response(JSON.stringify(b), { status: s, headers: { ...cors, "Content-Type": "application/json" } });
export const hex = async (t: string) => [...new Uint8Array(await crypto.subtle.digest("SHA-1", new TextEncoder().encode(t)))].map((b) => b.toString(16).padStart(2, "0")).join("").slice(0, 24);
export const pub = (chemin: string) => db.storage.from("photos").getPublicUrl(chemin).data.publicUrl;
