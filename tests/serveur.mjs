// Tests du serveur Mélodie (sans le lancer) : la vérification des recettes envoyées à l'atelier.
// Lancer : node tests/serveur.mjs
import { readFileSync } from 'node:fs';
const src = readFileSync(new URL('../serveur/melodie/index.ts', import.meta.url), 'utf8');
const bout = (debut, fin) => { const i = src.indexOf(debut); if (i < 0) throw new Error('introuvable : ' + debut); return src.slice(i, src.indexOf(fin, i) + fin.length); };
const ts = [bout('const STOCKAGE =', ';\n'), bout('const DUREE_MAX =', ';'), bout('function recetteOk(', '\n return null;\n}')].join('\n');
const js = ts.replace(/\(r: Record<string, any>\)/, '(r)').replace(/\((\w+): (?:unknown|any)\)/g, '($1)');
const recetteOk = new Function(js + '\nreturn recetteOk;')();
const S = 'https://ojvtvkfuhqxzgktinoli.supabase.co/storage/v1/object/public/';
const ok = (o = {}) => ({ musique: { url: S + 'melodie/sources/u/p/a.mp3', from: 0, len: 30 }, medias: [{ type: 'img', url: S + 'melodie/sources/u/p/b.jpg' }], ...o });
const avec = (f) => { const r = ok(); f(r); return r; };
const cas = [
  ['Recette normale acceptée', ok(), true],
  ['Durée de 7 minutes pile acceptée', avec(r => r.musique.len = 420), true],
  ['Durée de 1 s acceptée', avec(r => r.musique.len = 1), true],
  ['Image IA du dossier photos acceptée', avec(r => r.medias[0].url = S + 'photos/melodie/x.jpg'), true],
  ['Musique IA sans fichier acceptée', { musique_ia: { texte: 'rap doux', secondes: 60 }, mots: 'nuit pluie' }, true],
  ['Durée absente refusée', avec(r => delete r.musique.len), false],
  ['Durée « abc » refusée', avec(r => r.musique.len = 'abc'), false],
  ['Durée en texte « 60 » refusée', avec(r => r.musique.len = '60'), false],
  ['Durée nulle refusée', avec(r => r.musique.len = 0), false],
  ['Durée négative refusée', avec(r => r.musique.len = -5), false],
  ['Durée infinie refusée', avec(r => r.musique.len = Infinity), false],
  ['Durée NaN refusée', avec(r => r.musique.len = NaN), false],
  ['Durée null refusée', avec(r => r.musique.len = null), false],
  ['Durée de 420,5 s refusée', avec(r => r.musique.len = 420.5), false],
  ['Durée de 421 s refusée', avec(r => r.musique.len = 421), false],
  ['Durée de 30 min refusée', avec(r => r.musique.len = 1800), false],
  ['Début négatif refusé', avec(r => r.musique.from = -1), false],
  ['Musique d\'un autre projet Supabase refusée', avec(r => r.musique.url = 'https://autreprojet.supabase.co/storage/v1/object/public/melodie/a.mp3'), false],
  ['Image d\'un autre projet Supabase refusée', avec(r => r.medias[0].url = 'https://xyz.supabase.co/storage/v1/object/public/photos/a.jpg'), false],
  ['Autre dossier du stockage refusé', avec(r => r.medias[0].url = S + 'prive/a.jpg'), false],
  ['Faux domaine qui commence pareil refusé', avec(r => r.medias[0].url = 'https://ojvtvkfuhqxzgktinoli.supabase.co.pirate.com/storage/v1/object/public/melodie/a.jpg'), false],
  ['Adresse en http refusée', avec(r => r.medias[0].url = S.replace('https', 'http') + 'melodie/a.jpg'), false],
  ['Remontée de dossier « .. » refusée', avec(r => r.medias[0].url = S + 'melodie/../prive/a.jpg'), false],
  ['Remontée encodée « %2e%2e » refusée', avec(r => r.medias[0].url = S + 'melodie/%2e%2e/prive/a.jpg'), false],
  ['Profondeur d\'un autre site refusée', avec(r => r.medias[0].depth = 'https://exemple.com/d.png'), false],
  ['Voix off d\'un autre site refusée', avec(r => r.voix = { url: 'https://exemple.com/v.mp3' }), false],
  ['Passage chanté d\'un autre projet refusé', avec(r => r.chants = [{ url: 'https://abc.supabase.co/storage/v1/object/public/melodie/c.mp4', t: 0, d: 5 }]), false],
  ['61 médias refusés', avec(r => r.medias = Array(61).fill(r.medias[0])), false],
  ['60 médias acceptés', avec(r => r.medias = Array(60).fill(r.medias[0])), true],
];
let rate = 0;
for (const [nom, r, attendu] of cas) {
  const pb = recetteOk(r), bon = attendu ? pb === null : typeof pb === 'string';
  if (!bon) rate++; console.log(`${bon ? '✅' : '❌'} ${nom}${bon ? '' : `  → ${pb === null ? 'accepté' : pb}`}`);
}
// OpenAI et Runway : modèles encore en service, et passage au suivant si l'un est arrêté
{
  const im = readFileSync(new URL('../serveur/melodie/images.ts', import.meta.url), 'utf8');
  const js = im.slice(im.indexOf('export const OA =')).replace(/export /g, '').replace('corps: (model: string) => { body: BodyInit; type?: string }', 'corps').replace(/\b(chemin|prompt|sens|image|consigne): string/g, '$1').replace(/\(e: unknown\)/g, '(e)').replace(/: FormData/g, '');
  const jouer = async (reponses, quoi) => {
    const vus = [], faux = async (u, o) => { vus.push({ u, model: o.body instanceof FormData ? o.body.get('model') : JSON.parse(o.body).model, type: o.headers['content-type'] }); const [st, d] = reponses.shift(); return { ok: st === 200, status: st, json: async () => d }; };
    const m = new Function('Deno', 'fetch', 'console', js + '\nreturn { dessinOA, retoucheOA, oaEchec, oaOk, raison: () => oaRaison };')({ env: { get: () => 'x' } }, faux, { error() {} });
    let r = null, e = null; try { r = await quoi(m); } catch (x) { e = x; m.oaEchec(x); } return { vus, r, e, m };
  };
  const bon = [200, { data: [{ b64_json: btoa('ok') }] }], mort = [404, { error: { code: 'model_not_found' } }], vide = [429, { error: { code: 'insufficient_quota' } }];
  const dire = (nom, x, d = '') => { if (!x) rate++; console.log(`${x ? '✅' : '❌'} ${nom}${x ? '' : '  → ' + d}`); };
  let t = await jouer([bon], m => m.dessinOA('a', 'portrait')); dire('Image OpenAI créée du premier coup', t.r?.length === 2 && t.vus.length === 1, String(t.e));
  t = await jouer([mort, bon], m => m.retoucheOA(btoa('photo'), 'nuit', 'paysage')); dire('Modèle OpenAI arrêté : le suivant prend le relais', t.r && t.vus.length === 2 && t.vus[0].model !== t.vus[1].model && !t.vus[0].type, String(t.e));
  t = await jouer([vide], m => m.dessinOA('a', 'portrait')); dire('OpenAI sans crédits : dit « crédits », une seule demande', t.e && t.vus.length === 1 && t.m.raison() === 'credits' && !t.m.oaOk());
  t = await jouer([[500, {}]], m => m.dessinOA('a', 'portrait')); dire('OpenAI en panne : ne dit pas « plus de crédits »', t.m.raison() === 'panne' && t.m.oaOk());
  { // le petit programme des photos gratuites, avec une fausse IA
    const script = im.slice(im.indexOf('SCRIPT_RETOUCHE = `') + 19, im.indexOf('\n`;', im.indexOf('SCRIPT_RETOUCHE = `'))), prog = new Function(script.replace('export default', 'return'))();
    const lancer = async refuse => { const vus = []; const AI = { run: async (m, o) => { if (/m2m100/.test(m)) return { translated_text: 'make it night' }; vus.push(m); if (vus.length <= refuse) throw new Error('5018: not allowed'); const f = await new Response(o.multipart.body, { headers: { 'content-type': o.multipart.contentType } }).formData(); vus.f = [f.get('prompt').startsWith('make it night'), f.get('width'), f.get('height'), f.get('input_image_0').size]; return { image: btoa('jpeg') }; } };
      const r = await prog.fetch(new Request('http://x', { method: 'POST', headers: { 'x-cle': 'k' }, body: JSON.stringify({ image: btoa('photo'), consigne: 'mets la nuit', largeur: 504, hauteur: 336 }) }), { CLE: 'k', AI }); return { r, vus }; };
    let p = await lancer(0); dire('Photo gratuite : bonne demande, même forme que la photo', p.r.status === 200 && p.r.headers.get('content-type') === 'image/jpeg' && String(p.vus.f) === 'true,1024,688,5', String(p.vus.f));
    p = await lancer(1); dire('Photo gratuite : si une IA est refusée, l\'autre prend le relais', p.r.status === 200 && p.vus.length === 2); p = await lancer(9); dire('Photo gratuite : tout refusé, erreur claire', p.r.status === 502);
    dire('Le nouveau programme remplace l\'ancien', /version: 3 \}/.test(im) && /version >= 3/.test(im) && !/stable-diffusion-v1-5/.test(im));
  }
  dire('Aucun modèle OpenAI arrêté dans le serveur', !/gpt-image-1|dall-e/.test(im + src)); dire('Vidéos Runway en 720p', /auto_720p/.test(src) && !/auto_480p/.test(src));
}
console.log(rate ? `\nServeur : ${rate} erreur(s)` : '\nServeur : TOUT EST BON'); process.exit(rate ? 1 : 0);
