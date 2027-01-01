// Atelier de Mélodie : fabrique un clip sans écran, sur un serveur GitHub.
// 1. lit la « recette » de la commande, 2. ouvre Mélodie dans un Chrome invisible,
// 3. dessine le clip image par image, 4. assemble images + son avec ffmpeg, 5. range la vidéo.
import puppeteer from 'puppeteer';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

// Le numéro de commande arrive par le fichier d'événement de GitHub : il ne s'affiche pas dans le journal
const evenement = () => { try { const e = JSON.parse(fs.readFileSync(process.env.GITHUB_EVENT_PATH, 'utf8')); return e.client_payload?.id || e.inputs?.id; } catch { return null; } };
const ID = process.argv[2] || evenement();
// ⚠️ Le journal de l'atelier est PUBLIC. Tout passe par ici : aucune adresse ni numéro de client ne doit y apparaître.
const cacher = t => String(t).replace(/(https?|blob|data):[^\s'"<>]+/gi, '[adresse cachée]').replace(/[0-9a-f]{8}-[0-9a-f-]{27}/gi, '[numéro caché]').slice(0, 600);
const journal = (...l) => console.log(...l.map(cacher));
const API = 'https://ojvtvkfuhqxzgktinoli.supabase.co/functions/v1/melodie';
const CLE_PUBLIQUE = 'sb_publishable_QK7Xh8EgtnUyjiJqwzS9jw_XnE5MDIl';
const RACINE = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const IPS = 30;              // images par seconde
const MAX_OCTETS = 46e6;     // le stockage gratuit accepte 50 Mo par fichier
const TMP = '/tmp/atelier';

// Jeton signé par GitHub : prouve au serveur que c'est bien l'atelier de ce dépôt
async function jeton() {
  if (process.env.ATELIER_JETON_TEST) return process.env.ATELIER_JETON_TEST;
  const r = await fetch(process.env.ACTIONS_ID_TOKEN_REQUEST_URL + '&audience=melodie', { headers: { Authorization: 'Bearer ' + process.env.ACTIONS_ID_TOKEN_REQUEST_TOKEN } });
  if (!r.ok) throw new Error('Jeton GitHub refusé (' + r.status + ')');
  return (await r.json()).value;
}
async function api(action, extra = {}) {
  if (process.env.ATELIER_API_TEST) return JSON.parse(await (await fetch(process.env.ATELIER_API_TEST, { method: 'POST', body: JSON.stringify({ action, id: ID, ...extra }) })).text());
  const r = await fetch(API, { method: 'POST', headers: { 'content-type': 'application/json', apikey: CLE_PUBLIQUE, 'x-atelier': await jeton() }, body: JSON.stringify({ action, id: ID, ...extra }), signal: AbortSignal.timeout(60000) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.erreur || 'Serveur ' + r.status);
  return j;
}
async function telecharger(url, fichier) {
  for (let k = 0; ; k++) {
    let statut = 'réseau';
    try { const r = await fetch(url, { signal: AbortSignal.timeout(300000) }); statut = r.status; if (r.ok) { fs.writeFileSync(fichier, Buffer.from(await r.arrayBuffer())); return fichier; } } catch {}
    if (k >= 2 || (statut >= 400 && statut < 500 && statut !== 429)) throw new Error('Téléchargement impossible (' + statut + ')');
    await new Promise(ok => setTimeout(ok, 2000 * (k + 1)));
  }
}
// Petit serveur local qui sert les fichiers de Mélodie au Chrome invisible
function serveur() {
  const types = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.json': 'application/json', '.png': 'image/png', '.mp4': 'video/mp4', '.wav': 'audio/wav' };
  return new Promise(ok => {
    const s = http.createServer((req, res) => {
      const u = decodeURIComponent(new URL(req.url, 'http://x').pathname), prep = u.startsWith('/_prep/'), base = prep ? TMP : RACINE;
      const p = path.join(base, prep ? u.slice(7) : u);
      if (!p.startsWith(base) || !fs.existsSync(p) || fs.statSync(p).isDirectory()) { res.writeHead(404); res.end(); return; }
      const type = types[path.extname(p)] || 'application/octet-stream', taille = fs.statSync(p).size, m = /bytes=(\d+)-(\d*)/.exec(req.headers.range || '');
      if (m) { // Chrome demande les vidéos par morceaux
        const a = +m[1], z = Math.min(taille - 1, m[2] ? +m[2] : taille - 1); if (a >= taille) { res.writeHead(416, { 'content-range': `bytes */${taille}` }); res.end(); return; }
        res.writeHead(206, { 'content-type': type, 'accept-ranges': 'bytes', 'content-range': `bytes ${a}-${z}/${taille}`, 'content-length': z - a + 1 }); fs.createReadStream(p, { start: a, end: z }).pipe(res); return;
      }
      res.writeHead(200, { 'content-type': type, 'accept-ranges': 'bytes', 'content-length': taille }); fs.createReadStream(p).pipe(res);
    });
    s.listen(0, '127.0.0.1', () => ok(s));
  });
}
function ffmpeg(args) {
  const f = spawn('ffmpeg', args, { stdio: ['pipe', 'ignore', 'pipe'] });
  let log = ''; f.stderr.on('data', d => { log = (log + d).slice(-3000); });
  const fin = new Promise((ok, ko) => f.on('close', c => c === 0 ? ok() : ko(new Error('ffmpeg ' + c + ' : ' + log.slice(-400)))));
  return { f, fin };
}

// Musique et vidéos remises dans un format que Chrome lit à coup sûr (M4A, MOV et HEVC de l'iPhone…).
// Dans les vidéos, chaque image est complète : aller à un instant précis devient presque immédiat.
const sonder = f => new Promise(ok => { const p = spawn('ffprobe', ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=color_transfer', '-of', 'csv=p=0', f]); let t = ''; p.stdout.on('data', x => t += x); p.on('close', () => ok(t.trim())); p.on('error', () => ok('')); });
// Vidéos HDR (iPhone récents) : ramenées à des couleurs normales, sinon elles sortent ternes
const HDR = 'zscale=t=linear:npl=203,format=gbrpf32le,zscale=p=bt709,tonemap=clip,zscale=t=bt709:m=bt709:r=tv,format=yuv420p,';
async function preparer(R, base) {
  let k = 0;
  const convertir = async (url, ext, options) => {
    const n = ++k, brut = await telecharger(url, path.join(TMP, `brut-${n}`)), nom = `prep-${n}.${ext}`;
    if (typeof options === 'function') options = options(await sonder(brut));
    const { f, fin } = ffmpeg(['-y', '-i', brut, ...options, path.join(TMP, nom)]); f.stdin.on('error', () => {}); f.stdin.end(); await fin; fs.rmSync(brut);
    return `${base}/_prep/${nom}`;
  };
  const cote = R.hd ? 1920 : 960;
  const video = url => convertir(url, 'mp4', tr => ['-an', '-vf', `scale='if(gt(iw,ih),-2,min(iw,${cote}))':'if(gt(iw,ih),min(ih,${cote}),-2)',${/arib-std-b67|smpte2084/.test(tr) ? HDR : ''}fps=${IPS}`, '-c:v', 'libx264', '-preset', 'ultrafast', '-g', '1', '-crf', '20', '-pix_fmt', 'yuv420p', '-movflags', '+faststart']);
  if (R.musique?.url && !/\.(mp3|wav)(\?|$)/i.test(R.musique.url)) { R.musique.url = await convertir(R.musique.url, 'wav', ['-vn', '-ar', '44100', '-ac', '2']); R.musique.nom = 'musique.wav'; }
  for (const m of R.medias || []) if (m.type === 'video') m.url = await video(m.url);
  for (const c of R.chants || []) c.url = await video(c.url);
}

// Synchro labiale gratuite : chaque passage est calculé ici, puis rangé pour ne pas avoir à le refaire
const script = (nom, args) => new Promise((ok, ko) => { const p = spawn('bash', [path.join(RACINE, 'atelier/synchro', nom), ...args]); let t = ''; p.stdout.on('data', d => t += d); p.stderr.on('data', d => t = (t + d).slice(-2000)); p.on('error', ko); p.on('close', c => c === 0 ? ok() : ko(new Error(c === 3 ? 'on ne voit pas bien le visage sur la photo choisie pour chanter. Prends une photo de face, bien éclairée' : 'synchro ' + c + ' ' + t.slice(-300)))); });
async function envoyer(fichier, extra) {
  const { url } = await api('atelier_depot', extra), up = await fetch(url, { method: 'PUT', headers: { 'content-type': 'video/mp4', 'x-upsert': 'true' }, body: fs.readFileSync(fichier), signal: AbortSignal.timeout(300000) });
  if (!up.ok) throw new Error('Envoi de la vidéo refusé (' + up.status + ') ' + (await up.text()).slice(0, 200));
}
async function synchros(R, base) {
  const l = R.synchros || []; if (!l.length) return;
  journal(`Synchro : ${l.length} passage(s)`); await script('installer.sh', []);
  const musique = await telecharger(R.musique.url, path.join(TMP, 'musique-synchro')); R.chants = R.chants || []; let k = 0;
  for (const x of l) {
    const photo = await telecharger(x.url, path.join(TMP, `photo-${++k}.jpg`)), nom = `chant-${k}.mp4`;
    await script('chanter.sh', [photo, musique, String(+x.t), String(+x.d), path.join(TMP, nom)]); journal(`Passage ${k}/${l.length} chanté ✓`);
    try { await envoyer(path.join(TMP, nom), { chant: { t: +x.t, d: +x.d } }); } catch (e) { journal('Passage pas rangé :', e.message); }
    R.chants.push({ url: `${base}/_prep/${nom}`, t: +x.t, d: +x.d });
  }
}

async function principal() {
  if (!ID) throw new Error('Numéro de commande manquant');
  fs.mkdirSync(TMP, { recursive: true });
  journal('Commande reçue');
  const { recette: R } = await api('atelier_lire');
  // Signe de vie chaque minute, même pendant les longues préparations : le serveur ne croit plus l'atelier arrêté
  let etape = 1; const vie = setInterval(() => api('atelier_etat', { progres: etape }).catch(() => {}), 60000); vie.unref();

  const srv = await serveur(), port = srv.address().port;
  await preparer(R, `http://127.0.0.1:${port}`);
  if (R.synchros?.length) { await api('atelier_etat', { progres: etape = 2 }); await synchros(R, `http://127.0.0.1:${port}`); }
  await api('atelier_etat', { progres: etape = 3 });
  const nav = await puppeteer.launch({ headless: true, protocolTimeout: 900000, args: ['--no-sandbox', '--autoplay-policy=no-user-gesture-required', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
  const page = await nav.newPage();
  page.on('console', m => { if (m.type() === 'error') journal('page:', m.text()); });
  page.on('pageerror', e => journal('page erreur:', e.message));
  // La page peut demander à l'IA (style, images, paroles, musique) en prouvant qu'elle est l'atelier
  await page.exposeFunction('atelierJeton', jeton);
  await page.goto(`http://127.0.0.1:${port}/index.html?atelier=1`, { waitUntil: 'load', timeout: 120000 });
  await page.waitForFunction('window.atelierPret && window.atelier', { timeout: 120000 });
  const info = await page.evaluate(r => window.atelier.charger(r), R);
  journal(`Clip prêt à dessiner : ${info.scenes} scènes, ${(info.fin - info.debut).toFixed(1)} s, ${info.largeur}x${info.hauteur}`);
  await api('atelier_etat', { progres: etape = 5 });

  const duree = Math.max(1, info.fin - info.debut), n = Math.ceil(duree * IPS);
  const musique = await telecharger(info.musique || R.musique.url, path.join(TMP, 'musique'));
  const voix = R.voix && R.voix.url ? await telecharger(R.voix.url, path.join(TMP, 'voix')) : null;
  // Débit vidéo calculé pour rester sous la limite de taille du stockage (jusqu'à 7 minutes de clip)
  const kbps = Math.max(600, Math.min(info.largeur > 600 ? 9000 : 4500, Math.floor(MAX_OCTETS * 8 / duree / 1000) - 220));
  const fondu = Math.min(1.5, duree / 4);
  const filtre = voix
    ? `[1:a]afade=t=out:st=${(duree - fondu).toFixed(2)}:d=${fondu.toFixed(2)}[m];[2:a]volume=1.4,asplit=2[v1][v2];[m][v1]sidechaincompress=threshold=0.03:ratio=8:attack=20:release=400[mc];[mc][v2]amix=inputs=2:duration=first:normalize=0[a]`
    : `[1:a]afade=t=out:st=${(duree - fondu).toFixed(2)}:d=${fondu.toFixed(2)}[a]`;
  const sortie = path.join(TMP, 'clip.mp4');
  const { f, fin } = ffmpeg(['-y', '-f', 'image2pipe', '-framerate', String(IPS), '-c:v', 'mjpeg', '-i', '-',
    '-ss', info.debut.toFixed(3), '-t', duree.toFixed(3), '-i', musique, ...(voix ? ['-i', voix] : []),
    '-filter_complex', filtre, '-map', '0:v', '-map', '[a]',
    '-c:v', 'libx264', '-preset', 'veryfast', '-b:v', kbps + 'k', '-maxrate', Math.round(kbps * 1.3) + 'k', '-bufsize', kbps * 2 + 'k', '-pix_fmt', 'yuv420p',
    '-c:a', 'aac', '-b:a', '160k', '-movflags', '+faststart', '-t', duree.toFixed(3), sortie]);

  let dernier = Date.now();
  for (let k = 0; k < n; k++) {
    const data = await page.evaluate(t => window.atelier.image(t), info.debut + k / IPS);
    const buf = Buffer.from(data.slice(data.indexOf(',') + 1), 'base64');
    if (!f.stdin.write(buf)) await new Promise(ok => f.stdin.once('drain', ok));
    if (Date.now() - dernier > 5000) { dernier = Date.now(); const p = 5 + Math.round(k / n * 88); journal(`Image ${k}/${n} (${p} %)`); api('atelier_etat', { progres: etape = p }).catch(() => {}); }
  }
  f.stdin.end(); await fin;
  await nav.close(); srv.close();
  const taille = fs.statSync(sortie).size; journal('Vidéo :', (taille / 1e6).toFixed(1), 'Mo');
  await api('atelier_etat', { progres: etape = 96 });

  if (process.env.ATELIER_API_TEST) { journal('Test terminé'); return; }
  await envoyer(sortie);
  clearInterval(vie); await api('atelier_fini');
  journal('Clip rangé ✓');
}

principal().catch(async e => {
  journal('ÉCHEC :', e.message || e);
  try { await api('atelier_fini', { erreur: 'Fabrication impossible : ' + cacher(e.message || e) }); } catch {}
  process.exit(1);
});
