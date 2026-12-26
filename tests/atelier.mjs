// Tests de l'atelier (fabrication sur GitHub) avec un faux serveur : rien n'est envoyé, rien n'est dépensé.
// Lancer : node tests/atelier.mjs      (APPLI=/autre/dossier pour tester une autre version)
import http from 'node:http'; import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path'; import { spawn, execFileSync } from 'node:child_process'; import { fileURLToPath } from 'node:url';
const APPLI = process.env.APPLI || path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..'), D = fs.mkdtempSync(path.join(os.tmpdir(), 'at-'));
const ID = '11111111-2222-4333-8444-555555555555', SECRET = 'clip-secret-du-client';
const ff = (...a) => execFileSync('ffmpeg', ['-v', 'error', '-y', ...a]);
const video = (n, codec, taille, s) => ff('-f', 'lavfi', '-i', `testsrc2=s=${taille}:r=30:d=${s}`, '-c:v', codec, '-preset', 'ultrafast', ...(codec === 'libx265' ? ['-tag:v', 'hvc1', '-x265-params', 'log-level=error'] : ['-g', '60', '-b:v', '8M']), '-pix_fmt', 'yuv420p', path.join(D, n));
for (const n of [1, 2, 3]) video(`v${n}.mp4`, 'libx264', '1080x1920', 10);
video('iphone.mov', 'libx265', '720x1280', 6);
ff('-f', 'lavfi', '-i', 'sine=frequency=220:duration=30', '-c:a', 'aac', path.join(D, 'son.m4a')); ff('-f', 'lavfi', '-i', 'sine=frequency=220:duration=30', path.join(D, 'son.mp3'));
ff('-f', 'lavfi', '-i', 'color=red:s=270x480', '-frames:v', '1', path.join(D, 'p.jpg'));
// Rouge vif filmé en HDR (HLG), comme sur un iPhone récent
ff('-f', 'lavfi', '-i', 'color=red:s=720x1280:r=30:d=6,format=gbrp', '-vf', 'zscale=pin=bt709:tin=iec61966-2-1:min=gbr:p=bt2020:t=arib-std-b67:m=bt2020nc:r=tv:npl=203,format=yuv420p10le', '-c:v', 'libx265', '-tag:v', 'hvc1', '-x265-params', 'log-level=error:colorprim=bt2020:transfer=arib-std-b67:colormatrix=bt2020nc', '-color_primaries', 'bt2020', '-color_trc', 'arib-std-b67', '-colorspace', 'bt2020nc', path.join(D, 'hdr.mov'));
let recette, fini, recu;
const srv = http.createServer((q, r) => {
  if (q.method === 'POST') { let b = ''; q.on('data', x => b += x).on('end', () => { const j = JSON.parse(b); if (j.action === 'atelier_fini') fini = j;
    r.end(JSON.stringify(j.action === 'atelier_lire' ? { recette } : j.action === 'atelier_depot' ? { url: base + 'envoi' } : { ok: true, url: base + SECRET + '.mp4' })); }); return; }
  if (q.method === 'PUT') { const l = []; q.on('data', x => l.push(x)).on('end', () => { recu = Buffer.concat(l); r.end('{}'); }); return; }
  const f = path.join(D, path.basename(new URL(q.url, 'http://x').pathname)); r.setHeader('access-control-allow-origin', '*');
  if (!fs.existsSync(f)) { r.writeHead(404); return r.end(); }
  const Z = fs.statSync(f).size, m = /bytes=(\d+)-(\d*)/.exec(q.headers.range || ''); r.setHeader('accept-ranges', 'bytes'); r.setHeader('content-type', { mp4: 'video/mp4', mov: 'video/quicktime', m4a: 'audio/mp4', mp3: 'audio/mpeg', jpg: 'image/jpeg' }[f.split('.').pop()]);
  if (m) { const a = +m[1], z = m[2] ? +m[2] : Z - 1; r.writeHead(206, { 'content-range': `bytes ${a}-${z}/${Z}`, 'content-length': z - a + 1 }); fs.createReadStream(f, { start: a, end: z }).pipe(r); } else { r.setHeader('content-length', Z); fs.createReadStream(f).pipe(r); }
});
await new Promise(ok => srv.listen(0, '127.0.0.1', ok)); const base = `http://127.0.0.1:${srv.address().port}/`;
const style = { grade: 'none', cut: '2', trans: 'fade', move: 'in', fx: { punch: true }, grain: false, vign: false };
async function fabriquer(medias, len, musique = 'son.mp3') {
  recette = { titre: 'T', artiste: '', paroles: '', paroles_auto: false, musique: { url: base + musique, nom: musique, from: 0, len }, medias, chants: [], style }; fini = recu = null;
  // Même chemin que sur GitHub : l'envoi final est vrai, seul le serveur est remplacé
  const src = fs.readFileSync(path.join(APPLI, 'atelier/fabrique.mjs'), 'utf8').replace(/const API = '[^']+'/, `const API = '${base}api'`), copie = path.join(APPLI, 'atelier', `.test-${process.pid}.mjs`); fs.writeFileSync(copie, src);
  const ev = path.join(D, 'ev.json'); fs.writeFileSync(ev, JSON.stringify({ client_payload: { id: ID } })); const t0 = Date.now();
  const args = /GITHUB_EVENT_PATH/.test(src) ? [copie] : [copie, ID], p = spawn('node', args, { env: { ...process.env, ATELIER_JETON_TEST: 'x', GITHUB_EVENT_PATH: ev } }); let log = ''; p.stdout.on('data', x => log += x); p.stderr.on('data', x => log += x);
  const fin = await new Promise(ok => { const s = setTimeout(() => { p.kill(); ok('trop long'); }, 240000); p.on('close', c => { clearTimeout(s); ok(c); }); }); fs.rmSync(copie);
  return { log, fin, sec: (Date.now() - t0) / 1000 };
}
const verifier = (c, m) => { if (!c) throw new Error(m); };
const image = (t) => { const f = path.join(D, 'r.mp4'); fs.writeFileSync(f, recu); return execFileSync('ffmpeg', ['-v', 'error', '-ss', String(t), '-i', f, '-frames:v', '1', '-vf', 'scale=16:16', '-f', 'rawvideo', '-pix_fmt', 'gray', '-']); };
const TESTS = {
  A1: ["Aucun lien ni numéro de client dans le journal public", async () => {
    const r = await fabriquer([{ type: 'img', url: base + 'p.jpg', nom: 'p' }], 3); verifier(r.fin === 0 && recu, 'le clip ne se fabrique plus : ' + r.log.slice(-300));
    verifier(!r.log.includes(SECRET) && !/https?:\/\//.test(r.log), 'une adresse est écrite : ' + (r.log.match(/.*https?:\/\/.*/) || r.log.match(new RegExp('.*' + SECRET + '.*')))?.[0]); verifier(!r.log.includes(ID), 'le numéro de commande est écrit');
    const y = fs.readFileSync(path.join(APPLI, '.github/workflows/atelier.yml'), 'utf8'); verifier(!/client_payload/.test(y), 'GitHub affiche le numéro de commande dans son journal');
    recette = null; const e = await fabriquer([{ type: 'img', url: base + 'absente-' + SECRET + '.jpg', nom: 'p' }], 3); verifier(!e.log.includes(SECRET) && !JSON.stringify(fini).includes('http'), 'une adresse est écrite quand ça échoue');
  }],
  A3: ["Musique M4A et vidéo MOV de l'iPhone (HEVC) lues par l'atelier", async () => {
    const r = await fabriquer([{ type: 'video', url: base + 'iphone.mov', nom: 'v', speed: 1, offset: 0 }], 4, 'son.m4a'); verifier(r.fin === 0 && recu, 'fabrication impossible : ' + (fini?.erreur || r.fin)); const i = image(2); verifier(Math.max(...i) - Math.min(...i) > 60, 'la vidéo est vide dans le clip');
  }],
  E3: ["Une vidéo HDR d'iPhone garde ses couleurs vives", async () => {
    const r = await fabriquer([{ type: 'video', url: base + 'hdr.mov', nom: 'v', speed: 1, offset: 0 }], 3); verifier(r.fin === 0 && recu, 'fabrication impossible : ' + (fini?.erreur || r.fin)); const f = path.join(D, 'r.mp4'); fs.writeFileSync(f, recu);
    const [R, V, B] = execFileSync('ffmpeg', ['-v', 'error', '-ss', '1.5', '-i', f, '-frames:v', '1', '-vf', 'scale=1:1', '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-']); verifier(R > 225 && V < 60 && B < 60, `rouge terne : ${R},${V},${B}`);
  }],
  F6: ["Une scène introuvable arrête la fabrication au lieu d'être oubliée", async () => { const r = await fabriquer([{ type: 'img', url: base + 'p.jpg', nom: 'a' }, { type: 'img', url: base + 'absente.jpg', nom: 'b' }], 3); verifier(r.fin !== 0 && /Scène 2 introuvable/.test(fini?.erreur || ''), 'clip fabriqué sans la scène 2'); }],
  B2: ["Un clip de 5 minutes fait de vidéos tient dans les 30 minutes", async () => {
    const m = [1, 2, 3].map(n => ({ type: 'video', url: base + `v${n}.mp4`, nom: 'v' + n, speed: 1, offset: 0 })), a = await fabriquer(m, 5), b = await fabriquer(m, 15); verifier(a.fin === 0 && b.fin === 0, 'fabrication impossible : ' + (fini?.erreur || b.fin));
    const parSeconde = Math.max(.01, (b.sec - a.sec) / 10), total = (a.sec + parSeconde * 295) / 60; console.log(`      (${(30 / parSeconde).toFixed(0)} images par seconde, soit ${total.toFixed(1)} min pour un clip de 5 min)`); verifier(total < 20, `${total.toFixed(1)} minutes, trop près de la limite`);
  }],
};
const veut = process.argv.slice(2), rate = [];
for (const [n, [nom, f]] of Object.entries(TESTS)) { if (veut.length && !veut.includes(n)) continue; try { await f(); console.log(`✅ ${n}  ${nom}`); } catch (e) { rate.push(n); console.log(`❌ ${n}  ${nom}\n      → ${String(e.message).slice(0, 300)}`); } }
srv.close(); fs.rmSync(D, { recursive: true }); console.log(rate.length ? `\nAtelier : ${rate.length} erreur(s) revenue(s) : ${rate.join(', ')}` : '\nAtelier : TOUT EST BON'); process.exit(rate.length ? 1 : 0);
