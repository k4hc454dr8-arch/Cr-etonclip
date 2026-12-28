// Le VRAI serveur de Mélodie sur une base d'essai, avec de faux Stripe, stockage, e-mails et IA. Rien n'est dépensé.
// deno-lint-ignore-file no-explicit-any
import postgres from "npm:postgres@3";
const env = Deno.env, REST = env.get("TEST_REST")!, SOURCE = env.get("SOURCE")!, BASE = "https://ojvtvkfuhqxzgktinoli.supabase.co";
const sql = postgres(env.get("TEST_DB")!, { onnotice: () => {}, max: 5 });
const b64 = (x: Uint8Array | string) => btoa(typeof x === "string" ? x : String.fromCharCode(...x)).replace(/=+$/, "").replace(/\+/g, "-").replace(/\//g, "_");
const tete = b64('{"alg":"HS256","typ":"JWT"}') + "." + b64('{"role":"service_role"}'), k = await crypto.subtle.importKey("raw", new TextEncoder().encode(env.get("TEST_SECRET")!), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
for (const [n, v] of Object.entries({ SUPABASE_URL: BASE, SUPABASE_SERVICE_ROLE_KEY: tete + "." + b64(new Uint8Array(await crypto.subtle.sign("HMAC", k, new TextEncoder().encode(tete)))), STRIPE_MELODIE_KEY: "sk_test_x", RESEND_KEY: "re", ANTHROPIC_API_KEY: "ia", GITHUB_ATELIER_TOKEN: "gh", RUNWAY_API_KEY: "rw", ELEVENLABS_API_KEY: "el" })) env.set(n, v);
// Faux Stripe : il garde ses pages de paiement, abonnements et remboursements
const S = { sess: new Map<string, any>(), abos: new Map<string, any>(), rendus: [] as string[], panne: "", n: 0, github: 0, runway: 0 };
const payer = (id: string) => { const s = S.sess.get(id); if (s.status !== "open") return false; s.status = "complete"; s.payment_status = "paid"; if (s.mode === "subscription") { s.subscription = "sub_" + id; s.invoice = "in_" + id; S.abos.set(s.subscription, { id: s.subscription, status: "active" }); } return true; };
const actifs = () => [...S.abos.values()].filter((a) => a.status === "active").length;
function stripe(m: string, c: string, p: URLSearchParams): [number, any] {
  if (S.panne && c.includes(S.panne)) return [500, { error: { message: "panne" } }];
  const [, quoi, id, geste] = c.split("?")[0].split("/");
  if (quoi === "checkout") { const sid = c.split("/")[3]; if (!sid) { const s = { id: "cs_" + ++S.n, status: "open", payment_status: "unpaid", mode: p.get("mode"), client_reference_id: p.get("client_reference_id"), metadata: { formule: p.get("metadata[formule]") }, customer: "cus_1", url: "https://stripe.test/" + S.n }; S.sess.set(s.id, s); return [200, s]; }
    const s = S.sess.get(sid); if (!s) return [404, { error: { message: "absent" } }]; if (c.endsWith("/expire")) { if (s.status !== "open") return [400, { error: { message: "fermée" } }]; s.status = "expired"; } return [200, s]; }
  if (quoi === "subscriptions") { const a = S.abos.get(id); if (!a) return [404, { error: {} }]; if (m === "DELETE") { a.status = "canceled"; a.ended_at = Date.now() / 1000; } return [200, a]; }
  if (quoi === "invoices") return [200, { id, payment_intent: "pi_" + id }];
  if (quoi === "refunds") { if (S.rendus.includes(p.get("payment_intent")!)) return [400, { error: { code: "charge_already_refunded" } }]; S.rendus.push(p.get("payment_intent")!); return [200, { id: "re_1" }]; }
  return [404, { error: { message: c + geste } }];
}
const vrai = globalThis.fetch, rep = (x: unknown, s = 200) => new Response(JSON.stringify(x), { status: s, headers: { "content-type": "application/json" } });
let programme: (r: Request) => Promise<Response>, silence = false; const sansDelai = new Set<string>();
globalThis.fetch = (async (a: string | URL | Request, o?: RequestInit) => {
  if (!o?.signal && !(a instanceof Request && a.signal)) sansDelai.add(String(a instanceof Request ? a.url : a).split("?")[0]);
  const r = new Request(a, o), u = new URL(r.url), corps = r.method === "GET" || r.method === "HEAD" ? "" : null;
  if (r.url.startsWith(BASE + "/rest/v1")) return vrai(new Request(REST + u.pathname.slice(8) + u.search, { method: r.method, headers: r.headers, body: corps === "" ? undefined : await r.arrayBuffer() }));
  if (u.origin === BASE && u.pathname === "/auth/v1/user") { const id = (r.headers.get("authorization") ?? "").slice(9), [p] = /^[0-9a-f-]{36}$/.test(id) ? await sql`select id, email from auth.users where id = ${id}` : []; return p ? rep(p) : rep({ msg: "non" }, 401); }
  if (u.origin === BASE && u.pathname.startsWith("/auth/v1/admin/users/")) return rep((await sql`select id, email from auth.users where id = ${u.pathname.split("/").pop()!}`)[0] ?? {});
  if (u.origin === BASE && u.pathname === "/auth/v1/admin/generate_link") return rep({ id: crypto.randomUUID(), email: "x@y.fr", email_otp: "123456", action_link: "https://x.fr", hashed_token: "h", redirect_to: "", verification_type: "magiclink" });
  const st = /^\/storage\/v1\/object\/(upload\/sign\/|list\/|public\/)?(melodie|photos)\/?(.*)$/.exec(u.pathname);
  if (u.origin === BASE && st) {
    const [, geste, seau, nom] = st;
    if (geste === "public/") return (await sql`select 1 from storage.objects where bucket_id = ${seau} and name = ${nom}`).length ? new Response("x") : rep({}, 404);
    if (geste === "upload/sign/") return rep({ url: `/object/upload/sign/${seau}/${nom}?token=t`, token: "t" });
    if (geste === "list/") { const { prefix } = await r.json(), l = await sql`select * from storage.objects where bucket_id = ${seau} and name like ${prefix + "/%"}`, vus = new Map<string, any>(); for (const x of l) { const s = x.name.slice(prefix.length + 1).split("/"); vus.set(s[0], s.length > 1 ? { name: s[0], id: null } : { ...x, name: s[0] }); } return rep([...vus.values()]); }
    if (r.method === "DELETE") { for (const x of (await r.json()).prefixes) await sql`delete from storage.objects where bucket_id = ${seau} and name = ${x}`; return rep([]); }
    await sql`insert into storage.objects(bucket_id, name, metadata) values (${seau}, ${nom}, '{"size":1000}') on conflict do nothing`; return rep({ Key: nom, Id: "1" });
  }
  if (u.hostname === "api.stripe.com") { const [s, x] = stripe(r.method, u.pathname.slice(3) + u.search, new URLSearchParams(await r.text())); return rep(x, s); }
  if (u.hostname === "api.resend.com") return rep({ id: "1" });
  if (u.hostname === "api.github.com") { S.github++; return new Response(null, { status: 204 }); }
  if (u.hostname === "dessins.test") return new Response("image", { headers: { "content-type": "image/jpeg" } });
  if (u.hostname === "api.anthropic.com") return rep({ content: [{ type: "text", text: '{"mots":"nuit"}' }] });
  if (u.hostname === "api.dev.runwayml.com") return u.pathname.endsWith("/organization") ? rep({ creditBalance: 1000 }) : u.pathname.startsWith("/v1/tasks/") ? rep({ status: "RUNNING", progress: .5 }) : rep({ id: "tache-" + ++S.runway });
  throw new Error("Adresse non prévue : " + r.url);
}) as typeof fetch;
const fond: Promise<unknown>[] = []; (globalThis as any).EdgeRuntime = { waitUntil: (p: Promise<unknown>) => fond.push(p) };
const servir = Deno.serve; (Deno as any).serve = (f: any) => { programme = f; }; await import(`file://${SOURCE}/serveur/melodie/index.ts`); (Deno as any).serve = servir;
const dit = console.error; console.error = (...a) => { if (!silence) dit(...a); };
async function appel(corps: unknown, qui?: string, ip = "1.1.1.1", plus: HeadersInit = {}): Promise<any> {
  const r = await programme(new Request(BASE + "/functions/v1/melodie", { method: "POST", headers: { "x-forwarded-for": ip, ...(qui ? { authorization: "Bearer j." + qui } : {}), ...plus }, body: typeof corps === "string" ? corps : JSON.stringify(corps) }));
  const t = await r.text(); while (fond.length) await fond.shift(); return { ...JSON.parse(t), code: r.status };
}
const personne = async (o: { admin?: boolean; abo?: string } = {}) => { const [u] = await sql`insert into auth.users(email) values (${crypto.randomUUID().slice(0, 8) + "@test.fr"}) returning id`; if (o.admin) await sql`insert into clients values (${u.id}, true)`; await appel({ action: "compte" }, u.id); if (o.abo) { S.abos.set(o.abo, { id: o.abo, status: "active" }); await sql`update melodie_comptes set stripe_abonnement = ${o.abo}, formule = 'essentiel' where user_id = ${u.id}`; } return u.id as string; };
const vraiQue = (x: unknown, quoi: string, vu?: unknown) => { if (!x) throw new Error(quoi + (vu === undefined ? "" : " — reçu : " + JSON.stringify(vu))); };
const ensemble = <T>(n: number, f: (i: number) => Promise<T>) => Promise.all(Array.from({ length: n }, (_, i) => f(i))), nb = (l: any[], c: number) => l.filter((x) => x.code === c).length;
const compteDe = async (u: string) => (await sql`select * from melodie_comptes where user_id = ${u}`)[0];
const chemin = (url: string) => url.split("/public/melodie/")[1];
const arrive = (url: string, taille = 1000, age = "0 days") => sql`insert into storage.objects(bucket_id, name, metadata, created_at) values ('melodie', ${chemin(url)}, ${sql.json({ size: taille })}, now() - ${age}::interval)`;
const fichiers = (n: number, mo = 1) => Array.from({ length: n }, () => ({ ext: "jpg", taille: mo * 1e6 }));
const test = (nom: string, f: () => Promise<void>) => Deno.test({ name: nom, sanitizeOps: false, sanitizeResources: false, fn: async () => {
  await sql`truncate auth.users, envois, clients, reglages, storage.objects, melodie_comptes, melodie_essais, melodie_mouvements, melodie_commandes, melodie_taches restart identity cascade`;
  await sql`insert into reglages values ('dessins', '{"adresse":"https://dessins.test/","cle":"x"}'), ('essai_domaine', '{"jeton":"cle-de-test"}')`; Object.assign(S, { sess: new Map(), abos: new Map(), rendus: [], panne: "", github: 0 }); silence = false; await f(); } });

test("G1 · Stockage : 300 Mo et 200 fichiers par jour, même tout au même instant", async () => {
  const u = await personne(), l = await ensemble(20, () => appel({ action: "depots", projet: "p1", fichiers: fichiers(1, 45) }, u)); vraiQue(nb(l, 200) === 6 && nb(l, 429) === 14, "6 × 45 Mo, pas plus", l.map((x) => x.code));
  vraiQue((await appel({ action: "depots", fichiers: fichiers(1, 51) }, u)).code === 413, "51 Mo refusé"); for (const taille of [-5, "abc", 1e20, {}]) vraiQue([200, 413].includes((await appel({ action: "depots", fichiers: [{ ext: "jpg", taille }] }, u)).code), "taille absurde");
  const v = await personne(); let ok = 0; for (let i = 0; i < 25; i++) { const r = await appel({ action: "depots", projet: "p1", fichiers: fichiers(10) }, v); if (r.code !== 200) break; ok += 10; for (const d of r.depots) await arrive(d.url); } vraiQue(ok === 200, "200 fichiers", ok);
  await appel({ action: "supprimer_projet", projet: "p1" }, v); vraiQue(!(await sql`select 1 from storage.objects where name like ${"sources/" + v + "/%"}`).length, "projet effacé"); vraiQue((await appel({ action: "depots", fichiers: fichiers(1) }, v)).code === 429, "effacer un projet ne remet pas le compteur à zéro");
});
test("G2 · Un fichier plus gros qu'annoncé est effacé et bloque les envois jusqu'au lendemain", async () => {
  const u = await personne(), { depots: [a, b] } = await appel({ action: "depots", projet: "p1", fichiers: fichiers(2) }, u); await arrive(a.url, 45e6); await arrive(b.url, 9e5);
  vraiQue((await appel({ action: "depots", fichiers: fichiers(1) }, u)).code === 429, "les envois s'arrêtent"); vraiQue((await appel({ action: "menage", jeton: "faux" })).code === 403, "le ménage est protégé"); vraiQue((await appel({ action: "menage" })).code === 403, "sans jeton non plus");
  const m = await appel({ action: "menage", jeton: "cle-de-test" }); vraiQue(m.effaces === 1, "un fichier effacé", m); const r = (await sql`select name from storage.objects`).map((x) => x.name); vraiQue(r.length === 1 && r[0] === chemin(b.url), "le bon reste", r);
});
test("G3 · Stockage presque plein : refusé, sans gêner les autres applis", async () => {
  const u = await personne(); await sql`insert into storage.objects(bucket_id, name, metadata) values ('photos', 'imagine/gros', '{"size":880000000}')`; vraiQue((await appel({ action: "depots", fichiers: fichiers(1, 30) }, u)).code === 507, "plein"); vraiQue((await appel({ action: "depots", fichiers: fichiers(1, 5) }, u)).code === 200, "un petit fichier passe");
});
test("G4 · Fichiers envoyés effacés après 7 jours, jamais les clips ni pendant une fabrication", async () => {
  const u = await personne(), v = await personne(), P = BASE + "/storage/v1/object/public/melodie/"; for (const [n, j] of [[`sources/${u}/p1/vieux.jpg`, "8 days"], [`sources/${u}/p1/neuf.jpg`, "6 days"], [`chant/${u}/vieux.wav`, "8 days"], ["clips/vieux.mp4", "90 days"], [`musique/${u}/v.mp3`, "90 days"], [`sources/${v}/p1/occupe.jpg`, "8 days"]]) await arrive(P + n, 1000, j);
  await sql`insert into melodie_commandes(demandeur, statut, recette) values (${v}, 'fabrication', '{}')`; await appel({ action: "menage", jeton: "cle-de-test" }); const r = (await sql`select name from storage.objects order by name`).map((x) => x.name); vraiQue(r.length === 4 && !r.some((n) => /sources\/.*vieux|chant/.test(n)), "seuls les vieux envois partent", r);
  const recette = { musique: { url: P + `sources/${u}/p1/vieux.jpg`, len: 30 }, medias: [{ type: "img", url: P + `sources/${u}/p1/neuf.jpg` }] }, c = await appel({ action: "commander", recette }, u); vraiQue(c.code === 410 && c.manquants === true && S.github === 0, "on le dit tout de suite, sans réveiller l'atelier", c);
  recette.musique.url = P + `sources/${u}/p1/neuf.jpg`; vraiQue((await appel({ action: "commander", recette }, u)).id, "avec les bons fichiers, ça part");
});
test("G5 · Deux demandes d'abonnement au même instant : une seule page de paiement", async () => {
  const u = await personne(), l = await ensemble(10, () => appel({ action: "abonner", formule: "essentiel" }, u)); vraiQue([...S.sess.values()].filter((s) => s.status === "open").length === 1, "une seule page ouverte", l.map((x) => x.code));
  const a = [...S.sess.values()].find((s) => s.status === "open"); await appel({ action: "abonner", formule: "pro" }, u); vraiQue(a.status === "expired", "l'ancienne page se ferme"); const b = [...S.sess.values()].find((s) => s.status === "open"); payer(b.id);
  const r = await appel({ action: "abonner", formule: "createur" }, u); vraiQue(r.code === 409 && actifs() === 1, "payé juste avant : refusé", r); const c = await compteDe(u); vraiQue(c.formule === "pro" && c.credits === 410 && !c.stripe_attente.length && !c.verrou, "et l'abonnement payé est bien compté", c);
});
test("G6 · Deux abonnements payés quand même : le second est annulé et remboursé, une seule fois", async () => {
  const u = await personne(), page = async (f: string) => { S.n++; const s = { id: "cs_x" + S.n, status: "open", payment_status: "unpaid", mode: "subscription", client_reference_id: u, metadata: { formule: f }, customer: "cus_1" }; S.sess.set(s.id, s); payer(s.id); return s.id; }, a = await page("essentiel"), b = await page("pro");
  await sql`update melodie_comptes set stripe_attente = ${[a, b]} where user_id = ${u}`; const l = await Promise.all([appel({ action: "paiement_verifier", session: a }, u), appel({ action: "paiement_verifier", session: b }, u), appel({ action: "compte" }, u)]); await appel({ action: "compte" }, u);
  vraiQue(actifs() === 1 && S.rendus.length === 1, "un actif, un remboursé", { actifs: actifs(), rendus: S.rendus, l }); const c = await compteDe(u); vraiQue(S.abos.get(c.stripe_abonnement).status === "active" && c.credits === 60 + (c.formule === "pro" ? 350 : 50) && !c.stripe_attente.length, "les crédits d'un seul", c);
  vraiQue(!S.rendus.includes("pi_in_" + c.stripe_abonnement.slice(4)), "c'est bien l'autre qui est remboursé", S.rendus);
});
test("G7 · Stripe en panne pendant un remboursement : on recommence, rien ne se perd", async () => {
  silence = true; const u = await personne({ abo: "sub_ancien" }), s = { id: "cs_p", status: "open", payment_status: "unpaid", mode: "subscription", client_reference_id: u, metadata: { formule: "pro" }, customer: "cus_1" }; S.sess.set(s.id, s); payer("cs_p"); await sql`update melodie_comptes set stripe_attente = '{cs_p}' where user_id = ${u}`;
  S.panne = "refunds"; await appel({ action: "compte" }, u); vraiQue((await compteDe(u)).stripe_attente.length === 1 && !S.rendus.length, "gardé en attente"); S.panne = ""; await appel({ action: "compte" }, u); await appel({ action: "compte" }, u); const c = await compteDe(u); vraiQue(S.rendus.length === 1 && !c.stripe_attente.length && c.stripe_abonnement === "sub_ancien" && c.formule === "essentiel", "remboursé ensuite", c);
  S.abos.get("sub_ancien").status = "canceled"; const t = { ...s, id: "cs_q", status: "open" }; S.sess.set(t.id, t); payer("cs_q"); vraiQue((await appel({ action: "paiement_verifier", session: "cs_q" }, u)).formule === "pro", "un abonnement fini laisse sa place");
});
test("G8 · Une recharge payée compte une fois, et un compte supprimé ferme ses pages de paiement", async () => {
  const u = await personne(); await appel({ action: "abonner", formule: "recharge" }, u); const [s] = [...S.sess.values()]; payer(s.id); await ensemble(8, () => appel({ action: "paiement_verifier", session: s.id }, u)); await appel({ action: "compte" }, u); vraiQue((await compteDe(u)).credits === 160, "100 crédits, une fois", (await compteDe(u)).credits);
  await appel({ action: "abonner", formule: "pro" }, u); const p = [...S.sess.values()].at(-1); vraiQue((await appel({ action: "supprimer_compte", confirme: true }, u)).ok && p.status === "expired", "la page ouverte se ferme", p);
});
test("G9 · Limites communes : une ou deux personnes ne les épuisent plus", async () => {
  const a = await personne(), b = await personne(), c = await personne(), f = (u: string, ip: string, n: number) => ensemble(n, (i) => appel({ action: "dessin", idee: "une ville la nuit " + u + i }, u, ip)); vraiQue(nb(await f(a, "1.1.1.1", 30), 200) === 15, "15 par personne"); vraiQue(nb(await f(b, "1.1.1.1", 30), 200) === 15, "pareil pour la suivante"); vraiQue(nb(await f(c, "1.1.1.1", 5), 200) === 0, "trois comptes sur une même box : non");
  const d = await personne(), e = await personne(); vraiQue(nb(await f(d, "2.2.2.2", 30), 200) === 15, "une autre maison a sa part"); vraiQue(nb(await f(e, "3.3.3.3", 5), 200) === 0, "les trois quarts sont pris"); const p = await personne({ abo: "sub_z" }); vraiQue(nb(await f(p, "4.4.4.4", 20), 200) === 15, "le dernier quart reste aux abonnés");
  const { box } = await import(`file://${SOURCE}/serveur/melodie/commun.ts`); vraiQue(box("2a01:cb00:12:3401::1") === box("2a01:cb00:12:34ff::9") && box("2a01:cb00:12:3401::1") !== box("2a01:cb00:12:3501::1"), "une box en IPv6 compte pour une");
});
test("G10 · Le suivi d'une création reste à son propriétaire", async () => {
  const a = await personne(), b = await personne(), ad = await personne({ admin: true }); await sql`insert into melodie_taches(id, type, user_id, url) values ('t1', 'image', ${a}, 'https://x/secret.jpg'), ('t2', 'image', null, 'https://x/admin.jpg')`;
  vraiQue((await appel({ action: "rw_suivi", id: "t1" }, a)).url, "le sien"); vraiQue((await appel({ action: "rw_suivi", id: "t1" }, b)).code === 404, "pas celui d'un autre"); vraiQue((await appel({ action: "rw_suivi", id: "t2" }, b)).code === 404, "ni ceux de l'administrateur"); vraiQue((await appel({ action: "rw_suivi", id: "t2" }, ad)).url, "l'administrateur voit les siens");
});
test("G11 · Un clip lent n'est plus annoncé raté, un clip mort rend les crédits", async () => {
  const u = await personne(); const [m] = await sql`select melodie_debiter(${u}, 30, 'Musique IA', 'achat:1') n`; vraiQue(m.n === 30, "débit"); const [c] = await sql`insert into melodie_commandes(demandeur, statut, recette, updated_at) values (${u}, 'attente', '{"_paye":{"credits":30,"ref":"achat:1"}}', now() - interval '15 minutes') returning id`, voir = () => appel({ action: "commande", id: c.id }, u);
  vraiQue((await voir()).statut === "attente", "15 minutes d'attente chez GitHub : on patiente"); await sql`update melodie_commandes set statut = 'fabrication', updated_at = now() - interval '9 minutes'`; vraiQue((await voir()).statut === "fabrication", "9 minutes : on patiente");
  await sql`update melodie_commandes set updated_at = now() - interval '11 minutes'`; const l = await ensemble(5, voir); vraiQue(l.every((x) => x.statut === "erreur") || (await voir()).statut === "erreur", "11 minutes de silence : arrêté", l); vraiQue((await compteDe(u)).credits === 60, "crédits rendus une seule fois", (await compteDe(u)).credits);
  const s = Deno.readTextFileSync(SOURCE + "/atelier/fabrique.mjs"); vraiQue(/setInterval\(\(\) => api\('atelier_etat'/.test(s), "l'atelier donne signe de vie chaque minute");
});
test("G12 · Demandes abîmées : jamais d'erreur du serveur", async () => {
  silence = true; const u = await personne(), Z = "\\u0000", M = "\\ud83d"; for (const q of [undefined, u]) for (const c of ["", "null", "[]", "5", "{", '"x"', `{"action":"a${Z}"}`, `{"action":"rw_suivi","id":"${Z}${M}"}`, `{"action":"supprimer_projet","projet":"${Z}"}`, '{"action":"depots","fichiers":[null,5]}', '{"action":"commander","recette":null}', `{"action":"idee","texte":"${Z}${M}"}`]) { const r = await appel(c, q); vraiQue(r.code < 500, c || "rien", r); }
});
test("G13 · Aucun appel n'attend sans fin", async () => {
  const u = await personne(); await appel({ action: "code_envoi", email: "a@b.fr" }); await appel({ action: "dessin", idee: "une ville" }, u); await appel({ action: "style", mots: "nuit" }, u); vraiQue(!sansDelai.size, "appels sans délai", [...sansDelai]);
});
