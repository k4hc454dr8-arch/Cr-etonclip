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
console.log(rate ? `\nServeur : ${rate} erreur(s)` : '\nServeur : TOUT EST BON'); process.exit(rate ? 1 : 0);
