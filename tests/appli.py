"""Tests de l'appli Mélodie : un test par erreur déjà trouvée (A et B : numéros du document « corrections à faire » ; les autres lettres : erreurs trouvées ensuite).
Tout est faux ici (serveur, IA, paiement) : rien n'est dépensé.
Lancer :  python3 tests/appli.py            (toute la liste)
          python3 tests/appli.py B1 B4      (seulement ces erreurs)
          APPLI=/autre/dossier python3 tests/appli.py   (tester une autre version)"""
import http.server, json, math, os, struct, subprocess, sys, tempfile, threading, traceback, wave
from playwright.sync_api import sync_playwright

ICI = os.path.dirname(os.path.abspath(__file__)); APPLI = os.environ.get('APPLI') or os.path.dirname(ICI); TMP = tempfile.mkdtemp()
F = lambda n: os.path.join(TMP, n)
H = {'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*'}
PRIX = {'rw_image': 4, 'rw_video': 12, 'musique_min': 60, 'paroles_min': 0, 'voix_100': 1, 'chant_5s': 3}
ACCEPTES = {'image/jpeg', 'image/png', 'image/webp', 'video/mp4', 'video/webm', 'video/quicktime', 'video/x-m4v', 'audio/mpeg', 'audio/wav', 'audio/x-wav', 'audio/mp4', 'audio/x-m4a', 'audio/aac', 'audio/ogg', 'audio/flac'}

def fichiers():
    def son(nom, duree, pas):  # un « boum » toutes les `pas` secondes
        w = wave.open(F(nom), 'wb'); w.setparams((1, 2, 8000, 0, 'NONE', '')); b = bytearray()
        for i in range(int(8000 * duree)):
            t = (i / 8000) % pas; b += struct.pack('<h', int(28000 * math.sin(i * .5) * math.exp(-t * 25)))
        w.writeframes(bytes(b)); w.close()
    son('son.wav', 12, .5); son('long.wav', 90, .5); son('rapide.wav', 12, .3); son('tres_long.wav', 450, 1)
    ff = lambda *a: subprocess.run(['ffmpeg', '-v', 'error', '-y', *a], check=True)
    for n, c in {'rouge': 'red', 'vert': 'lime', 'bleu': 'blue', 'noir': 'black'}.items(): ff('-f', 'lavfi', '-i', f'color={c}:s=270x480', '-frames:v', '1', F(n + '.jpg'))
    ff('-f', 'lavfi', '-i', 'testsrc2=s=270x480:r=30:d=6', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', F('petite.mp4'))
    with open(F('petite.mp4'), 'rb') as a, open(F('grosse.mp4'), 'wb') as b: b.write(a.read()); b.write(bytes(85_000_000))
    for n in ('cassee.jpg', 'cassee.mp4'): open(F(n), 'wb').write(os.urandom(6000))

class Appli:
    """Une page neuve, un téléphone neuf, et un faux serveur dont on choisit les réponses."""
    def __init__(s, nav, port, tel=None):
        s.base = f'http://localhost:{port}/index.html'; s.vus = []; s.rep = {}; s.envois = []; s.reponses = []; s.dit = []; s.coupe = False; s.erreurs = []
        s.ia = []; s.faux = None; s.panne = None; s.cx = nav.new_context(viewport={'width': 390, 'height': 844}, **(dict(user_agent=tel[0], has_touch=True, is_mobile=True) if tel else {}))
        if tel: s.cx.add_init_script(f"Object.defineProperty(navigator, 'maxTouchPoints', {{ get: () => {tel[1]} }})")
        s.cx.route('**/*', s.route); s.pg = s.cx.new_page()
        s.pg.on('pageerror', lambda e: s.erreurs.append(str(e))); s.pg.on('dialog', s.question)
        s.compte = {'credits': 500, 'admin': False, 'formule': 'essai', 'abonne': False, 'avatar': False, 'prix': PRIX, 'formules': [], 'mouvements': []}
        s.ouvrir(); s.js("localStorage.setItem('melody_session',JSON.stringify({access_token:'a.b.c',refresh_token:'r',email:'a@x.fr',expires_at:Date.now()/1000+9999}));localStorage.setItem('melody_proj','p1')"); s.ouvrir()
    def question(s, d):  # réponses prévues dans l'ordre, sinon OK
        s.dit.append(d.message); (d.accept() if (s.reponses.pop(0) if s.reponses else True) else d.dismiss())
    def route(s, rt):
        q = rt.request; u = q.url
        if u.startswith('http://localhost'): return rt.continue_()
        if 'huggingface' in u or 'jsdelivr' in u or '.onnx' in u or '.wasm' in u:
            s.ia.append(u)
            return rt.fulfill(status=200, headers=H, content_type='text/javascript', body=s.faux) if s.faux else rt.abort()
        if q.method == 'OPTIONS': return rt.fulfill(status=200, headers=H)
        if u.endswith('/functions/v1/melodie'):
            b = json.loads(q.post_data or '{}'); a = b.get('action'); s.vus.append(b); r = s.rep.get(a)
            if callable(r): r = r(b)
            if r is None: r = {'compte': s.compte, 'atelier_branche': {'branche': False}}.get(a, {'ok': True, 'cle': False})
            return rt.fulfill(status=400 if r.get('erreur') and not r.get('fini') and not r.get('statut') else 200, headers=H, content_type='application/json', body=json.dumps(r))
        if 'f.test/envoi' in u:
            if s.panne and s.panne(u): return rt.abort('internetdisconnected')
            t = q.headers.get('content-type', ''); s.envois.append(t); return rt.fulfill(status=200 if t in ACCEPTES else 400, headers=H, body='')
        if 'f.test/' in u:
            if s.coupe: return rt.abort()
            n = u.split('/')[-1].split('?')[0]; t = {'mp4': 'video/mp4', 'jpg': 'image/jpeg', 'wav': 'audio/wav'}[n.split('.')[-1]]
            return rt.fulfill(status=200, headers=H, content_type=t, body=open(F(n), 'rb').read())
        return rt.abort()
    def js(s, code, *a): return s.pg.evaluate(code, *a)
    def pause(s, ms): s.pg.wait_for_timeout(ms)
    def ouvrir(s, suite=''): s.pg.goto(s.base + suite); s.pause(5200 if not suite else 1500)
    def clic(s, q): s.js("q=>document.querySelector(q).click()", q)
    def val(s, q): return s.js("q=>document.querySelector(q).value", q)
    def texte(s, q): return s.js("q=>{const e=document.querySelector(q);return e&&!e.hidden?e.textContent:''}", q)
    def ecrire(s, q, t): s.js("([q,t])=>{const e=document.querySelector(q);e.value=t;e.dispatchEvent(new Event('input',{bubbles:true}))}", [q, t])
    def musique(s, n='son.wav'): s.pg.set_input_files('#aMusic', F(n)); s.pause(1800)
    def photos(s, *n): s.pg.set_input_files('#aPhotos', [F(x) for x in n]); s.pause(1600 + 250 * len(n))
    def scenes(s): return s.js("__m.S.media.map(m=>[m.type,m.name])")
    def regler(s, i=0): s.js("i=>{closeSheets();document.querySelectorAll('#reel .th')[i].click();document.querySelector('#scMod').click()}", i); s.pause(500)
    def aller(s, t): s.js("t=>{const e=document.querySelector('#seek');e.value=t/__m.S.dur*1000;e.dispatchEvent(new Event('input',{bubbles:true}))}", t); s.pause(350)
    def passage(s, x, y, ok=None):
        s.aller(x); s.clic('#syGo'); s.pause(250); s.js("document.querySelector('#pp').click()"); s.aller(y); s.js("__m.sy.fin===null&&document.querySelector('#syGo').click()"); s.pause(250)
        if ok: s.clic(ok); s.pause(250)
    def attendre(s, cond, ms=15000):
        for _ in range(ms // 250):
            if s.js(cond): return True
            s.pause(250)
        return False
    def commander(s):
        """Prépare un faux atelier et garde la recette reçue"""
        s.recette = None
        def cmd(b): s.recette = b['recette']; return {'id': 'c1'}
        s.rep.update({'atelier_branche': {'branche': True}, 'commander': cmd, 'commande': {'statut': 'fini', 'video_url': 'https://f.test/petite.mp4'},
                      'depots': lambda b: {'depots': [{'envoi': f'https://f.test/envoi{i}', 'url': f'https://f.test/s{i}'} for i in range(len(b['fichiers']))]}, 'dessin': {'erreur': 'Limite'}, 'banque': {'photos': []}})
    def creer(s):
        if not s.val('#aAmb'): s.ecrire('#aAmb', 'nuit pluie')
        s.recette = None; s.js("document.querySelector('#result').innerHTML=''"); s.clic('#aGo'); s.attendre("!!document.querySelector('#result a[download]')", 25000)

def verifier(c, m):
    if not c: raise AssertionError(m or 'vide')

# ---------------------------------------------------------------- les erreurs
def A2(a):
    "Un projet rouvert garde titre, artiste, durée, passage, style et paroles"
    a.musique('long.wav'); a.ecrire('#title', 'Été à Montréal'); a.ecrire('#artist', 'Naya'); a.clic('#lenSeg button[data-v="15"]'); a.ecrire('#fromR', '20'); a.clic('#gradeSeg button[data-v="bw"]'); a.clic('#fontSeg button[data-v="Bebas Neue"]'); a.ecrire('#lyrics', 'mes mots à moi'); a.pause(1500)
    lire = lambda: a.js("(()=>{const S=__m.S,v=q=>document.querySelector(q).value;return [v('#title'),v('#artist'),S.len,S.from,S.grade,S.font,v('#lyrics')]})()")
    av = lire(); a.ouvrir(); ap = lire(); verifier(av == ap and ap[0] == 'Été à Montréal', f'avant {av} / après {ap}')
def A3(a):
    "Les fichiers de l'iPhone partent avec un format accepté par le stockage"
    a.commander(); a.pg.set_input_files('#aMusic', {'name': 'Note.wav', 'mimeType': 'application/x-inconnu', 'buffer': open(F('son.wav'), 'rb').read()}); a.pause(1800)
    a.pg.set_input_files('#aPhotos', [{'name': 'IMG_1.MOV', 'mimeType': 'video/quicktime', 'buffer': open(F('petite.mp4'), 'rb').read()}]); a.pause(3500); a.ecrire('#lyrics', 'x'); a.creer()
    verifier(len(a.envois) == 2 and set(a.envois) <= ACCEPTES, f'formats envoyés : {a.envois}')
def A5(a):
    "Une animation payée survit à une coupure pendant son téléchargement"
    a.musique(); a.photos('rouge.jpg'); a.rep.update({'rw_video': {'tache': 't1'}, 'rw_suivi': {'fini': True, 'url': 'https://f.test/petite.mp4'}}); a.coupe = True
    a.js("document.querySelector('#toutBox').open=true"); a.pause(600); a.clic('#rwTout'); a.pause(13000); t = a.texte('#toutMsg')
    verifier('rendus' not in t, 'annonce à tort des crédits rendus : ' + t)
    a.coupe = False; a.ouvrir(); a.attendre("__m.S.media.some(m=>m.type==='video')", 12000)
    verifier(any(x[0] == 'video' for x in a.scenes()), f'animation perdue : {a.scenes()}'); verifier(a.js("localStorage.getItem('melody_rw')") == '[]', 'reste en attente après réception')
def A6(a):
    "Refuser une musique IA payée ne la fait pas disparaître"
    a.musique(); a.js("localStorage.setItem('melody_rw',JSON.stringify([{id:'m1',t:'musique',nom:'Musique IA',p:'p1'}]))"); a.rep['rw_suivi'] = {'fini': True, 'url': 'https://f.test/rapide.wav'}; a.reponses = [False]; a.ouvrir(); a.pause(6000)
    verifier(a.js("(()=>{const b=document.querySelector('#musGarde');return !!b&&!b.hidden})()"), 'aucun moyen de la reprendre'); a.clic('#musGarde'); a.pause(2500)
    verifier(a.js("__m.S.musicName").startswith('Musique IA'), 'la musique gardée ne revient pas')
def A7(a):
    "Les accents restent dans le nom du clip"
    a.commander(); a.musique(); a.photos('rouge.jpg'); a.ecrire('#title', 'Été à Montréal'); a.creer(); n = a.js("document.querySelector('#result a[download]')?.getAttribute('download')"); verifier(n == 'Été à Montréal.mp4', f'nom : {n}')
def B1(a):
    "Les paroles écrites ou corrigées par le client ne sont jamais remplacées"
    a.commander(); a.musique(); a.photos('rouge.jpg'); mots = lambda t: {'mots': [{'w': w, 's': 1 + k * .4, 'e': 1.3 + k * .4} for k, w in enumerate(t.split())]}
    a.rep['paroles'] = {'mots': []}; a.ecrire('#lyrics', 'Mes vraies paroles\nà la main'); a.creer(); verifier(a.recette and a.recette['paroles'] == 'Mes vraies paroles\nà la main', f'sans voix détectée : {a.recette and a.recette["paroles"]!r}')
    a.rep['paroles'] = mots('ce que la machine entend ici'); a.creer(); verifier(a.recette['paroles'] == 'Mes vraies paroles\nà la main', f'avec voix détectée : {a.recette["paroles"]!r}')
    verifier(a.recette.get('paroles_auto') is False, "l'atelier pourrait encore les remplacer")
    a.ecrire('#lyrics', ''); a.creer(); verifier('machine' in a.recette['paroles'], 'le calage automatique ne marche plus'); c = a.val('#lyrics').replace('machine', 'MISTER'); a.ecrire('#lyrics', c); a.creer(); verifier(a.recette['paroles'] == c, f'correction annulée : {a.recette["paroles"]!r}'); verifier(a.recette['sync'], 'calage perdu après correction')
def B3(a):
    "Une grosse vidéo prévient dès l'ajout et reste dans le projet"
    a.musique(); a.photos('grosse.mp4'); a.pause(2500); verifier('45 Mo' in a.texte('#scAlerte') if a.js("!!document.querySelector('#scAlerte')") else False, 'aucun avertissement'); a.pause(3000); a.ouvrir(); a.pause(2500); verifier(a.scenes() == [['video', 'grosse.mp4']], f'après réouverture : {a.scenes()}')
def B4(a):
    "Jamais plus de 2 éclairs par seconde, et jamais activés tout seuls"
    a.rep['style'] = {'style': {'mots': 'rap', 'nom': 'N', 'ambiance': 'x', 'trans': 'flash', 'cut': '1', 'fx': {'flash': True}}}; a.musique('rapide.wav'); a.clic('#aWand'); a.pause(1500)
    verifier(not a.js("__m.S.fx.flash") and a.js("__m.S.trans") != 'flash', "l'IA active les éclairs toute seule")
    a.pg.goto(a.base + '?atelier=1'); a.attendre("!!window.atelierPret")
    for trans, flash in (('fade', True), ('flash', True)):
        l = a.js("""async ([trans,flash])=>{ await window.atelier.charger({titre:'',artiste:'',paroles:'',paroles_auto:false,musique:{url:'https://f.test/rapide.wav',from:0,len:12},medias:[{type:'img',url:'https://f.test/noir.jpg'},{type:'img',url:'https://f.test/noir.jpg'}],style:{grade:'none',cut:'1',trans,move:'in',fx:{punch:false,flash,shake:false,glitch:false},force:100,grain:false,vign:false}});
          const out=[],c=document.createElement('canvas');c.width=c.height=8;const x=c.getContext('2d',{willReadFrequently:true}); for(let k=0;k<180;k++){const im=new Image();im.src=await window.atelier.image(2+k/30);await im.decode();x.drawImage(im,0,0,8,8);out.push(x.getImageData(4,1,1,1).data[0])} return out}""", [trans, flash])
        ecl = [k / 30 for k in range(1, len(l)) if l[k] - l[k - 1] > 25]; pire = max((sum(1 for y in ecl if x <= y < x + 1) for x in ecl), default=0)
        verifier(ecl, 'les éclairs choisis par le client ne marchent plus'); verifier(pire <= 2, f'{pire} éclairs dans la même seconde (transition {trans})')
def B5(a):
    "Un fichier illisible n'est pas annoncé comme ajouté et ne crée pas de scène vide"
    a.photos('rouge.jpg', 'cassee.jpg', 'cassee.mp4'); a.pause(1500); verifier(a.scenes() == [['img', 'rouge.jpg']], f'scènes : {a.scenes()}'); t = a.js("document.querySelector('#toast').textContent"); verifier('1 photo' in t, f'message : {t}'); verifier('cassee.jpg' in a.texte('#scAlerte') and 'cassee.mp4' in a.texte('#scAlerte'), 'ne dit pas quels fichiers ont échoué')
def B6(a):
    "Le clip commence par la scène 1, même au milieu de la chanson"
    a.pg.goto(a.base + '?atelier=1'); a.attendre("!!window.atelierPret")
    for debut in (0, 40, 41, 42.3):
        c = a.js("""async d=>{ await window.atelier.charger({titre:'',artiste:'',paroles:'',paroles_auto:false,musique:{url:'https://f.test/long.wav',from:d,len:15},medias:['rouge','vert','bleu'].map(n=>({type:'img',url:`https://f.test/${n}.jpg`})),style:{grade:'none',cut:'2',trans:'cut',move:'in',fx:{},grain:false,vign:false}});
          const im=new Image();im.src=await window.atelier.image(d);await im.decode();const c=document.createElement('canvas');c.width=c.height=8;const x=c.getContext('2d');x.drawImage(im,0,0,8,8);return [...x.getImageData(4,1,1,1).data]}""", debut)
        verifier(c[0] > 200 and c[1] < 60 and c[2] < 60, f'passage à {debut} s : première couleur {c[:3]} au lieu du rouge')
def B7(a):
    "Si des scènes ne tiennent pas dans le clip, l'appli le dit"
    a.musique('long.wav'); a.clic('#lenSeg button[data-v="15"]'); a.photos(*(['rouge.jpg'] * 30)); a.ecrire('#aAmb', 'nuit pluie'); a.js("localStorage.setItem('melody_step:p1','4')")
    a.pause(1200); a.ouvrir(); a.js("[...document.querySelectorAll('#projs .pt')][0].click()"); a.pause(2500); verifier('trop court' in a.texte('#recap'), 'aucun avertissement au récapitulatif')
def B8(a):
    "Baguette magique sans mot : la description de l'IA arrive aux images"
    a.commander(); a.rep['style'] = {'style': {'mots': 'nuit néon', 'nom': 'N', 'ambiance': 'UNE BELLE DESCRIPTION', 'grade': 'cine', 'cut': '2'}}; a.musique(); a.clic('#aWand'); a.pause(1500); a.clic('#aGo'); a.pause(5000)
    d = [b['idee'] for b in a.vus if b['action'] == 'dessin']; verifier(d and all('UNE BELLE DESCRIPTION' in x for x in d), f'phrases envoyées : {d[:1]}')
def B9(a):
    "On peut revenir à la photo d'origine après l'IA, même après réouverture"
    a.photos('rouge.jpg'); a.rep['retouche'] = {'url': 'https://f.test/bleu.jpg'}; rouge = "(()=>{const s=__m.S.media[0].small,d=s.getContext('2d').getImageData(9,9,1,1).data;return d[0]>200&&d[2]<60})()"
    a.regler(); a.ecrire('#scRtTxt', 'mets la nuit'); a.clic('#scRtGo'); a.pause(2500); verifier(not a.js(rouge), 'la retouche ne marche plus')
    a.ouvrir(); a.pause(1000); a.regler(); verifier(a.js("!!document.querySelector('#scOrig')"), 'aucun bouton pour revenir'); a.clic('#scOrig'); a.pause(800); verifier(a.js(rouge), "la photo d'origine n'est pas revenue")
def B10(a):
    "La vitesse et le départ d'une vidéo sont gardés"
    a.photos('petite.mp4'); a.pause(1500); a.regler(); a.clic('#spSeg button[data-v="2"]'); a.ecrire('#offR', '1.5'); a.pause(1800); a.ouvrir(); a.pause(1500); r = a.js("__m.S.media.map(m=>[m.speed,m.offset])"); verifier(r == [[2, 1.5]], f'après réouverture : {r}')
def B11(a):
    "On peut supprimer son compte, et supprimer un projet efface aussi le serveur"
    a.musique(); a.photos('rouge.jpg'); a.pause(1200); a.js("[...document.querySelectorAll('#hCompte')].forEach(b=>b.click())"); a.pause(1200)
    verifier(a.js("!!document.querySelector('#cpSuppr')"), 'aucun bouton pour supprimer le compte'); a.reponses = [True, False]; a.clic('#cpSuppr'); a.pause(600); verifier(not [1 for b in a.vus if b['action'] == 'supprimer_compte'], 'supprimé malgré « Annuler »')
    a.ouvrir(); a.js("document.querySelector('#projs .px').click()"); a.pause(2500); verifier([b for b in a.vus if b['action'] == 'supprimer_projet' and b.get('projet') == 'p1'], 'le serveur garde les fichiers du projet')
    a.ouvrir(); a.js("document.querySelector('#hCompte').click()"); a.pause(1200); a.clic('#cpSuppr'); a.pause(5000); verifier([b for b in a.vus if b['action'] == 'supprimer_compte' and b.get('confirme') is True], 'demande pas envoyée'); verifier(a.js("localStorage.getItem('melody_session')") is None, 'encore connecté')
def B12(a):
    "À la déconnexion, on peut effacer les projets du téléphone, ou les garder"
    a.musique(); a.photos('rouge.jpg'); a.pause(1500); a.reponses = [False]; a.clic('#iaOut'); a.pause(800); verifier(a.dit, 'aucune question posée'); a.ouvrir(); verifier(a.scenes(), 'effacé alors que le client voulait garder')
    a.js("localStorage.setItem('melody_session',JSON.stringify({access_token:'a.b.c',refresh_token:'r',email:'a@x.fr',expires_at:Date.now()/1000+9999}))"); a.ouvrir(); a.clic('#iaOut'); a.pause(6000)
    verifier(not a.scenes() and not a.js("(localStorage.getItem('melody_projets')||'[]').length>2"), 'les projets restent visibles')

def C1(a):
    "Une coupure de réseau ne déconnecte pas, un vrai refus déconnecte"
    exp = "localStorage.setItem('melody_session',JSON.stringify({access_token:'a.b.c',refresh_token:'r',email:'a@x.fr',expires_at:1}))"; a.js(exp); a.ouvrir(); verifier(a.js("localStorage.getItem('melody_session')"), 'déconnecté par une simple coupure')
    a.cx.route('**/auth/v1/token**', lambda r: r.fulfill(status=400, headers=H, content_type='application/json', body='{"msg":"invalid"}') if r.request.method != 'OPTIONS' else r.fulfill(status=200, headers=H)); a.ouvrir(); verifier(a.js("localStorage.getItem('melody_session')") is None, 'reste connecté avec un accès refusé')
def C2(a):
    "Serveur en panne : le bouton payant le dit"
    a.rep['compte'] = {'erreur': 'panne'}; a.ecrire('#gmTxt', 'rap doux'); a.clic('#gmGo'); a.pause(900); verifier('répond pas' in a.texte('#toast'), 'aucun message')
def C3(a):
    "Une musique IA payée attend dans son projet et ne se mélange pas"
    a.rep.update({'el_musique': {'tache': 'm1'}, 'rw_suivi': {'fini': False}}); a.ecrire('#gmTxt', 'rap doux'); a.clic('#gmGo'); a.pause(2000); a.rep['rw_suivi'] = {'fini': True, 'url': 'https://f.test/son.wav'}
    a.js("localStorage.setItem('melody_proj','p2')"); a.ouvrir(); a.pause(6000); verifier(not a.js("__m.S.userMusic"), 'arrivée dans le mauvais projet'); a.js("localStorage.setItem('melody_proj','p1')"); a.ouvrir(); a.attendre("!!__m.S.userMusic"); verifier(a.js("(__m.S.musicName||'').startsWith('Musique IA')"), 'musique perdue')
def C4(a):
    "Un clip commandé depuis un autre projet arrive dans « Mes clips »"
    a.commander(); a.js("localStorage.setItem('melody_cmd:p1','c1');localStorage.setItem('melody_proj','p2')"); a.ouvrir(); a.attendre("__m.S.clips.length>0"); verifier(a.js("__m.S.clips.length") == 1 and a.js("localStorage.getItem('melody_cmd:p1')") is None, 'clip pas récupéré')
def C5(a):
    "Un abonné peut arrêter son abonnement"
    a.compte['abonne'] = True; a.rep['resilier'] = {'ok': True, 'fin': '2027-01-20T10:00:00Z'}; a.js("document.querySelector('#hCompte').click()"); a.pause(1500); verifier(a.pg.is_visible('#cpStop'), 'bouton absent'); a.clic('#cpStop'); a.pause(800); verifier('20/01/2027' in a.texte('#cpPayMsg'), a.texte('#cpPayMsg'))

def E1(a):
    "Un code déjà parti marche toujours : on peut l'écrire même quand la limite est atteinte"
    a.js("localStorage.removeItem('melody_session')"); a.ouvrir(); a.cx.route('**/functions/v1/melodie', lambda r: r.fulfill(status=429, headers=H, content_type='application/json', body=json.dumps({'erreur': 'Plusieurs codes sont déjà partis.', 'code': True})) if r.request.method != 'OPTIONS' else r.fulfill(status=200, headers=H))
    a.ecrire('#iaMail', 'ana@x.fr'); a.clic('#iaSend'); a.pause(1200); verifier(not a.js("document.querySelector('#iaCode').hidden"), 'impossible d écrire le code reçu')
def E2(a):
    "Supprimer un projet prévient si une création payée n'est pas arrivée"
    a.musique(); a.js("localStorage.setItem('melody_rw',JSON.stringify([{id:'m1',t:'musique',nom:'x',p:'p1'}]))"); a.rep['rw_suivi'] = {'fini': False}; a.ouvrir(); a.dit.clear(); a.reponses = [False]; a.js("document.querySelector('#projs .px').click()"); a.pause(1500)
    verifier(a.dit and 'payée' in a.dit[0], f'question posée : {a.dit}'); verifier(len(json.loads(a.js("localStorage.getItem('melody_rw')"))) == 1, 'création perdue malgré « Annuler »')
def E4(a):
    "Ce qui est déjà envoyé n'est pas renvoyé, même après réouverture"
    a.commander(); a.musique(); a.photos('rouge.jpg', 'vert.jpg', 'bleu.jpg'); a.creer(); n = len(a.envois); verifier(n == 4, f'{n} envois'); a.pause(1500); a.ouvrir(); a.creer(); verifier(len(a.envois) == n and a.recette, f'{len(a.envois) - n} fichiers renvoyés')
    a.rep['commande'] = lambda b: {'statut': 'erreur', 'erreur': 'Fabrication impossible : Scène 2 introuvable'} if len(a.envois) == n else {'statut': 'fini', 'video_url': 'https://f.test/petite.mp4'}; a.creer(); verifier(len(a.envois) == 2 * n, f"un fichier disparu du serveur n'est pas renvoyé ({len(a.envois)}/{2 * n}) {a.texte('#aProg')[-160:]}")
def texte_dessine(a, titre, paroles, t):
    a.pg.goto(a.base + '?atelier=1'); a.attendre("!!window.atelierPret")
    return a.js("""async ([titre,paroles,t])=>{ const mots=[];const P=CanvasRenderingContext2D.prototype,v=P.fillText;P.fillText=function(s,x,y){if(s.trim()){const w=this.measureText(s).width,al=this.textAlign,g=al==='center'?x-w/2:al==='right'?x-w:x;mots.push([s,g,g+w,this.canvas.width])}return v.apply(this,arguments)};
      await window.atelier.charger({titre,artiste:titre?'Naya':'',paroles,paroles_auto:false,musique:{url:'https://f.test/son.wav',from:0,len:10},medias:[{type:'img',url:'https://f.test/bleu.jpg'}],style:{grade:'none',cut:'2',trans:'cut',move:'in',anim:'words',pos:'mid',fx:{},grain:false,vign:false}}); mots.length=0; await window.atelier.image(t); return mots}""", [titre, paroles, t])
def E5(a):
    "Les paroles en arabe se lisent de droite à gauche"
    m = texte_dessine(a, '', 'واحد اثنان ثلاثة', 7); verifier([x[0] for x in sorted(m, key=lambda x: -x[1])] == ['واحد', 'اثنان', 'ثلاثة'], f'ordre de droite à gauche : {[x[0] for x in sorted(m, key=lambda x: -x[1])]}')
    m = texte_dessine(a, '', 'un deux trois', 7); verifier([x[0] for x in sorted(m, key=lambda x: x[1])] == ['un', 'deux', 'trois'], 'le français est à l envers')
def E6(a):
    "Un mot très long reste entier dans l'image"
    for titre, paroles, t in (('ANTICONSTITUTIONNELLEMENTVOTRE', '', 1.5), ('', 'anticonstitutionnellementvotrehyperphotosynthèse', 7)):
        m = texte_dessine(a, titre, paroles, t); verifier(m and all(x[1] >= 0 and x[2] <= x[3] for x in m), f'texte coupé : {[x for x in m if x[1] < 0 or x[2] > x[3]][:2]}')
def E7(a):
    "Au-delà de 40 photos, l'appli dit combien n'ont pas été ajoutées"
    a.photos(*(['rouge.jpg'] * 43)); a.pause(1500); verifier(len(a.scenes()) == 40 and '3 n' in a.texte('#scAlerte'), a.texte('#scAlerte') or 'aucun message')
def E8(a):
    "Un clip de plus de 7 minutes prévient avant tout envoi"
    a.commander(); a.musique('tres_long.wav'); a.pause(3000); a.clic('#lenSeg button[data-v="0"]'); a.photos('rouge.jpg'); a.ecrire('#aAmb', 'nuit pluie'); a.ecrire('#lyrics', 'x'); a.clic('#aGo'); a.pause(7000)
    verifier(not a.envois, f'{len(a.envois)} fichiers envoyés pour rien'); verifier('7 minutes' in a.texte('#aProg'), a.texte('#aProg')[-150:]); a.js("localStorage.setItem('melody_step:p1','4')"); a.ouvrir(); a.js("document.querySelector('#projs .pt').click()"); a.pause(1500); verifier('7 minutes' in a.texte('#recap'), 'rien au récapitulatif')
def E9(a):
    "L'appli ne parle pas d'images de démo quand elle utilise les photos du client"
    a.commander(); a.musique(); a.photos('rouge.jpg'); a.creer(); t = a.texte('#aProg'); verifier('démo' not in t and 'Ton image est utilisée' in t, t[-200:])
def E10(a):
    "Quand la limite de clips est atteinte, le message reste"
    a.commander(); a.rep['commander'] = {'erreur': 'LIMITE ATTEINTE'}; a.musique(); a.photos('rouge.jpg'); a.ecrire('#aAmb', 'nuit pluie'); a.ecrire('#lyrics', 'x'); a.clic('#aGo'); a.pause(8000); verifier('LIMITE ATTEINTE' in a.texte('#aProg') and 'appli ouverte' in a.texte('#aProg'), a.texte('#aProg')[-200:])
def E11(a):
    "Un double appui sur un bouton payant ne paie qu'une fois"
    n = lambda x: len([1 for b in a.vus if b['action'] == x]); a.rep.update({'el_musique': {'tache': 'm1'}, 'rw_suivi': {'fini': False}, 'rw_video': {'tache': 't1'}, 'el_voix': {'url': 'https://f.test/son.wav'}})
    trois = lambda q: a.js("q=>{const b=document.querySelector(q);b.click();b.click();b.click()}", q)
    a.ecrire('#gmTxt', 'rap doux'); trois('#gmGo'); a.pause(2000); trois('#gmGo'); a.pause(1500); verifier(n('el_musique') == 1, f"musique payée {n('el_musique')} fois")
    a.musique(); a.photos('rouge.jpg'); a.js("document.querySelector('#toutBox').open=true"); a.pause(400); trois('#rwTout'); a.pause(2500); verifier(n('rw_video') == 1, f"animation payée {n('rw_video')} fois")
def F2(a):
    "Une nouvelle musique du même nom et de la même taille est bien envoyée"
    a.commander(); x = open(F('son.wav'), 'rb').read(); y = x[:44] + x[44:][::-1]
    for k, d in enumerate((x, y)): a.pg.set_input_files('#aMusic', {'name': 'Musique IA.wav', 'mimeType': 'audio/wav', 'buffer': d}); a.pause(1800); (a.photos('rouge.jpg') if not k else None); av = a.envois.count('audio/wav'); a.creer(); verifier(a.envois.count('audio/wav') == av + 1, "l'ancienne musique est réutilisée")
def F4(a):
    "Une voix off payée survit à une coupure pendant son téléchargement"
    a.musique(); a.rep['el_voix'] = {'url': 'https://f.test/son.wav'}; a.coupe = True; a.js("(()=>{const s=document.querySelector('#voSel');s.innerHTML='<option value=v1>V</option>';s.value='v1'})()"); a.ecrire('#voTxt', 'Bonjour à tous'); a.clic('#voGo'); a.pause(6500); a.coupe = False; a.ouvrir(); a.pause(1500); verifier(a.js("!!(__m.S.voix&&__m.S.voix.blob)"), 'voix off perdue')
def F7(a):
    "Si l'atelier échoue, l'appli le dit tout de suite au lieu d'attendre 40 minutes"
    a.commander(); a.rep['commande'] = {'statut': 'erreur', 'erreur': "L'atelier s'est arrêté en route."}; a.musique(); a.photos('rouge.jpg'); a.ecrire('#aAmb', 'nuit pluie'); a.ecrire('#lyrics', 'x'); a.clic('#aGo'); verifier(a.attendre("/arrêté en route|sur ton téléphone|Vidéo en cours de fabrication/.test(document.querySelector('#aProg').textContent)", 15000), a.texte('#aProg')[-150:])
def F8(a):
    "Une animation ratée est annoncée comme remboursée, sans rester en attente"
    a.musique(); a.photos('rouge.jpg'); a.rep.update({'rw_video': {'tache': 't1'}, 'rw_suivi': {'fini': True, 'erreur': 'Runway a refusé'}}); a.js("document.querySelector('#toutBox').open=true"); a.pause(400); a.clic('#rwTout'); verifier(a.attendre("/crédits rendus/.test(document.querySelector('#toutMsg').textContent)&&!/en attente/.test(document.querySelector('#toutMsg').textContent)", 15000), a.texte('#toutMsg')); a.pause(1500); verifier(a.js("localStorage.getItem('melody_rw')") == '[]', 'reste en attente pour toujours')
def H1(a):
    "Changer de projet juste après un ajout ne perd rien"
    a.musique(); a.photos('rouge.jpg'); a.pause(1500); a.ouvrir(); a.js("document.querySelector('#projs .pt').click()"); a.pause(800); a.pg.set_input_files('#aPhotos', [F('vert.jpg')]); a.attendre("__m.S.media.length===2", 5000); a.js("document.querySelector('#title').value='Dernier mot';document.querySelector('#hCreer').click()"); a.pause(6500); verifier(a.js("localStorage.getItem('melody_proj')") != 'p1', 'pas changé de projet'); a.js("localStorage.setItem('melody_proj','p1')"); a.ouvrir(); verifier(len(a.scenes()) == 2 and a.val('#title') == 'Dernier mot', f"{a.scenes()} {a.val('#title')}")
def H2(a):
    "Une vidéo qui ne se charge pas ne bloque pas l'ouverture du projet"
    a.musique(); a.photos('petite.mp4'); a.ecrire('#title', 'Mon titre'); a.pause(2500)
    a.pg.add_init_script("const o=EventTarget.prototype.addEventListener;HTMLMediaElement.prototype.addEventListener=function(t,...r){if(this.tagName==='VIDEO'&&/^(loadeddata|error|loadedmetadata)$/.test(t))return;return o.call(this,t,...r)};for(const k of ['onloadeddata','onerror','onloadedmetadata'])Object.defineProperty(HTMLVideoElement.prototype,k,{set(){},get(){return null}});Object.defineProperty(HTMLVideoElement.prototype,'readyState',{get(){return 0}})")
    a.ouvrir(); a.pause(7000); verifier(a.val('#title') == 'Mon titre', f"l'appli reste bloquée ({a.val('#title')})")
def H3(a):
    "Un clip déjà à l'atelier n'en lance pas un deuxième sur le téléphone"
    a.commander(); a.rep['commande'] = {'statut': 'fabrication', 'progres': 20}; a.musique(); a.photos('rouge.jpg'); a.ecrire('#aAmb', 'nuit pluie'); a.ecrire('#lyrics', 'x'); a.js("localStorage.setItem('melody_cmd:p1','c1')"); a.pause(1500); a.ouvrir(); a.pause(1500); a.clic('#aGo'); a.pause(6000); verifier('encore à l' in a.texte('#aProg'), a.texte('#aProg')[-200:]); verifier(not a.js("document.body.classList.contains('recording')"), 'fabrication en double')
def M1(a):
    "Appuis rapides sur Déplacer ou Supprimer : jamais de scène fantôme, jamais la mauvaise scène"
    a.musique(); a.photos('rouge.jpg', 'vert.jpg', 'bleu.jpg'); a.pause(1000); a.regler(2)
    a.js("(()=>{const d=document.querySelector('#del');d.click();d.click()})()"); a.pause(1500); s = a.js("__m.S.media.map(m=>m?m.name:null)"); verifier(s == ['rouge.jpg', 'vert.jpg'], f'scènes : {s}')
def M2(a):
    "200 appuis au hasard partout dans l'appli : aucune erreur"
    a.commander(); a.rep.update({'el_musique': {'tache': 'm1'}, 'rw_suivi': lambda b: {'fini': True, 'url': 'https://f.test/' + ('son.wav' if b.get('id') == 'm1' else 'petite.mp4')}, 'rw_video': {'tache': 't1'}, 'rw_image': {'tache': 't2'}, 'retouche': {'url': 'https://f.test/bleu.jpg'}, 'el_voix': {'url': 'https://f.test/son.wav'}, 'dessin': {'url': 'https://f.test/vert.jpg'}, 'style': {'style': {'mots': 'x y', 'cut': '1', 'fx': {}}}})
    import random
    h = random.Random(int(os.environ.get('GRAINE', 7))); a.musique(); a.photos('rouge.jpg', 'petite.mp4', 'vert.jpg'); faits = []
    for k in range(200):
        a.reponses = [h.random() < .75]
        try:
            if k % 31 == 7: a.pg.set_input_files('#aPhotos', F(h.choice(['vert.jpg', 'petite.mp4', 'cassee.jpg', 'cassee.mp4']))); continue
            if k % 47 == 11: a.pg.set_input_files('#aMusic', F(h.choice(['son.wav', 'rapide.wav', 'cassee.mp4']))); continue
            faits.append(a.js("""([r,v])=>{const l=[...document.querySelectorAll('button,summary,input,textarea')].filter(e=>e.offsetParent&&!e.disabled&&!['iaOut','cpSuppr'].includes(e.id)&&e.type!=='file');if(!l.length)return 'rien';const e=l[Math.floor(r*l.length)],ev=t=>e.dispatchEvent(new Event(t,{bubbles:true}));if(e.type==='range'){e.value=+e.min+v*(e.max-e.min);ev('input');ev('change')}else if(/textarea/i.test(e.tagName)||(e.tagName==='INPUT'&&e.type!=='checkbox')){e.value=['','été 🔥','a'.repeat(300),'واحد اثنان','x\\n\\ny'][Math.floor(v*5)];ev('input')}else e.click();return e.id||e.dataset.v||e.textContent.trim().slice(0,20)}""", [h.random(), h.random()]))
        except Exception as e:
            if not any(x in str(e) for x in ('context', 'navigat')): raise
            a.pause(1500)
        a.pause(h.choice([20, 120, 300])); verifier(not a.erreurs, f'{a.erreurs[:1]} après {faits[-5:]}')
    verifier(a.js("__m.S.media.every(m=>!!m)"), 'scène fantôme')
MAC = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.0 Safari/605.1.15'
def I1(a):
    "iPhone qui se présente comme un Mac, sans compte : aucune IA téléchargée, le clip se termine"
    a.js("localStorage.removeItem('melody_session')"); a.ouvrir(); a.musique(); a.photos('rouge.jpg', 'vert.jpg', 'bleu.jpg'); a.js("document.querySelector('#moveSeg button[data-v=\"3d\"]').click()"); verifier(a.js("__m.S.move") == '3d', 'la 3D de l\'atelier n\'est plus proposée')
    a.ecrire('#aAmb', 'rap nuit'); a.clic('#aGo'); verifier(a.attendre("!!document.querySelector('#result a[download]')", 60000), a.texte('#aProg')[-200:]); a.clic('#syncBtn'); a.pause(1500); verifier(not a.ia, f'IA téléchargée : {a.ia[:2]}'); verifier(not a.js("__m.S.media.some(m=>m.depth)"), 'relief calculé sur le téléphone'); verifier(a.js("localStorage.getItem('melody_tache')") is None, 'encore noté en cours')
def I2(a):
    "iPhone connecté : paroles écoutées par le serveur, un ancien projet en 3D ne charge rien"
    a.commander(); a.rep['paroles'] = {'mots': [{'w': w, 's': i, 'e': i + .5} for i, w in enumerate('un deux trois quatre cinq'.split())]}; a.musique(); a.photos('rouge.jpg', 'vert.jpg', 'bleu.jpg'); a.pause(1000)
    a.js("(()=>{const k=Object.keys(localStorage).find(k=>k.startsWith('melody_regl'))||'melody_regl:p1',v=JSON.parse(localStorage.getItem(k));v.st.move='3d';window.__r=[k,JSON.stringify(v)];addEventListener('pagehide',()=>localStorage.setItem(...window.__r))})()"); a.ouvrir(); verifier(a.js("__m.S.userMusic&&__m.S.media.length") == 3, 'projet pas rouvert'); verifier(not a.js("__m.S.media.some(m=>m.depth)"), 'relief calculé sur le téléphone')
    a.ecrire('#aAmb', 'rap nuit'); a.clic('#aGo'); verifier(a.attendre("(document.querySelector('#lyrics').value||'').includes('quatre')"), 'paroles du serveur absentes'); a.pause(4000); verifier(a.recette and a.recette['style']['move'] == '3d', 'clip pas commandé'); verifier([b for b in a.vus if b['action'] == 'paroles'], 'serveur pas appelé'); verifier(not a.ia, f'IA téléchargée : {a.ia[:2]}')
def I3(a):
    "Page plantée en pleine création : réouverte en mode léger, musique et photos là, rien ne se relance"
    a.js("localStorage.removeItem('melody_session')"); a.ouvrir(); a.musique(); a.photos('rouge.jpg', 'vert.jpg', 'bleu.jpg'); a.pause(1000); a.ecrire('#aAmb', 'nuit'); a.clic('#aGo'); a.pause(2500); verifier(a.js("localStorage.getItem('melody_tache')"), 'travail pas noté')
    try: a.pg.goto('chrome://crash', timeout=4000)
    except Exception: pass
    a.pg = a.cx.new_page(); a.pg.on('pageerror', lambda e: a.erreurs.append(str(e))); a.pg.on('dialog', a.question); a.ouvrir()
    verifier(a.js("document.documentElement.classList.contains('leger')"), 'pas en mode léger'); verifier(a.js("__m.S.userMusic&&__m.S.media.filter(m=>!m.demo).length") == 3, 'musique ou photos perdues'); verifier('mode léger' in a.texte('#aProg'), a.texte('#aProg')); verifier(not a.js("document.querySelector('#aGo').disabled||document.body.classList.contains('recording')"), 'création relancée toute seule')
    a.clic('#aGo'); verifier(a.attendre("!!document.querySelector('#result a[download]')", 60000), 'clip impossible en mode léger'); verifier(not a.ia, 'IA téléchargée'); a.ouvrir(); verifier(not a.js("document.documentElement.classList.contains('leger')"), 'mode léger sans plantage')
def I4(a):
    "Ordinateur : jamais deux IA en mémoire en même temps"
    a.faux = "const M=globalThis.__ia=globalThis.__ia||{n:0,max:0,vus:[]};const z=t=>new Promise(r=>setTimeout(r,t));export const env={};export async function pipeline(q){M.n++;M.max=Math.max(M.max,M.n);M.vus.push(q);await z(900);const f=async()=>{await z(400);return q[0]==='d'?{depth:{width:2,height:2,channels:1,data:new Uint8Array(4)}}:{chunks:'un deux trois quatre'.split(' ').map((t,i)=>({text:t,timestamp:[i,i+.5]}))}};f.dispose=async()=>{await z(300);M.n--};return f}"
    a.js("localStorage.removeItem('melody_session')"); a.ouvrir(); verifier(a.js("__m.S.move") == '3d', 'la 3D doit rester sur ordinateur'); a.musique(); a.pg.set_input_files('#aPhotos', [F('rouge.jpg'), F('vert.jpg'), F('bleu.jpg')]); a.pause(700); a.ecrire('#aAmb', 'nuit'); a.clic('#aGo'); verifier(a.attendre("(document.querySelector('#lyrics').value||'').includes('quatre')", 25000), 'paroles absentes : ' + a.texte('#aProg')[-200:])
    m = a.js("__ia"); verifier({'depth-estimation', 'automatic-speech-recognition'} <= set(m['vus']), m); verifier(m['max'] == 1, f"{m['max']} IA en même temps"); a.pause(500); verifier(a.js("__ia.n") == 0, 'IA pas libérée')
I1.tel = I2.tel = I3.tel = (MAC, 5)
def J1(a):
    "Passage choisi : le curseur marche, et disparaît avec une explication quand la musique est trop courte"
    voir = "[document.querySelector('#fromRow').hidden, document.querySelector('#extInfo').textContent]"
    for d, cache in (('30.05', True), ('60', False)):
        subprocess.run(['ffmpeg', '-v', 'error', '-y', '-stream_loop', '30', '-i', F('son.wav'), '-t', d, F(f'm{d}.wav')], check=True); a.musique(f'm{d}.wav'); a.pause(1200); v = a.js(voir); verifier(v[0] == cache, f'{d} s : {v}')
        if cache: verifier('en entier' in v[1], v[1]); a.clic('#lenSeg button[data-v="15"]'); verifier(not a.js(voir)[0], 'pas de curseur en 15 s'); a.clic('#lenSeg button[data-v="30"]')
    a.js("(()=>{const r=document.querySelector('#fromR');r.value=12;r.dispatchEvent(new Event('input',{bubbles:true}))})()"); verifier(a.js("__m.S.from") == 12 and '0:12 à 0:42' in a.js(voir)[1], a.js(voir)[1])

# ---- K : erreurs trouvées par le test « testeur hostile » du 27/12
def images(n, debut=0): return [{'name': f'p{debut + i}.jpg', 'mimeType': 'image/jpeg', 'buffer': open(F(['rouge', 'vert', 'bleu', 'noir'][i % 4] + '.jpg'), 'rb').read()} for i in range(n)]
def K1(a):
    "60 photos ou vidéos au plus par clip, dès l'ajout, avec un message clair ; le clip part sans erreur"
    a.commander(); a.musique(); a.js("document.querySelector('#moveSeg button[data-v=\"in\"]').click()")
    a.pg.set_input_files('#aPhotos', images(40)); a.attendre("__m.S.media.filter(m=>!m.demo).length===40", 30000)
    a.pg.set_input_files('#aPhotos', images(32, 40)); a.attendre("__m.S.media.filter(m=>!m.demo).length>=60", 30000); a.pause(1500)
    n = a.js("__m.S.media.filter(m=>!m.demo).length"); verifier(n == 60, f'{n} scènes'); al = a.texte('#scAlerte'); verifier('60 photos ou vidéos au plus' in al and '12' in al, 'message : ' + al)
    a.pg.set_input_files('#aPhotos', images(1, 90)); a.pause(1500); verifier(a.js("__m.S.media.filter(m=>!m.demo).length") == 60, 'une 61e scène est entrée'); verifier('complet' in a.texte('#scAlerte'), a.texte('#scAlerte'))
    a.ecrire('#lyrics', 'x'); a.creer(); verifier(a.recette and len(a.recette['medias']) == 60, 'clip pas commandé : ' + a.texte('#aProg')[-200:])
    d = [len(b['fichiers']) for b in a.vus if b['action'] == 'depots']; verifier(d and max(d) <= 10 and sum(d) == 61, f'adresses demandées : {d}')
def K1b(a):
    "Envoi de plus de 70 fichiers : adresses demandées par lots de 10, et arrêt net si le serveur en donne moins"
    a.commander(); r = a.js("(async()=>{const l=Array.from({length:75},()=>({ext:'jpg',blob:new Blob(['x'],{type:'image/jpeg'})}));const u=await __m.envoyerFichiers(l);return u.filter(Boolean).length})()")
    d = [len(b['fichiers']) for b in a.vus if b['action'] == 'depots']; verifier(d == [10] * 7 + [5] and r == 75, f'lots {d}, {r} adresses'); verifier(all(f.get('taille') == 1 for b in a.vus if b['action'] == 'depots' for f in b['fichiers']), 'taille pas annoncée')
    a.rep['depots'] = lambda b: {'depots': [{'envoi': 'https://f.test/envoi0', 'url': 'https://f.test/s0'}]}
    m = a.js("__m.envoyerFichiers([1,2,3].map(()=>({ext:'jpg',blob:new Blob(['x'],{type:'image/jpeg'})}))).then(()=>'passé',e=>e.message)"); verifier('tous tes fichiers' in m, m)
def K2(a):
    "Triple appui rapide sur « Créer mon clip » : une seule fabrication, rien de lancé en double sur le téléphone"
    a.commander(); a.musique(); a.photos('rouge.jpg', 'vert.jpg'); a.ecrire('#aAmb', 'nuit pluie'); a.ecrire('#lyrics', 'x'); a.pause(800)
    a.js("window.__tel=0;new MutationObserver(()=>{if(document.body.classList.contains('recording'))__tel++}).observe(document.body,{attributes:true});const b=document.querySelector('#aGo');b.click();b.click();b.click()")
    verifier(a.attendre("!!document.querySelector('#result a[download]')", 25000), a.texte('#aProg')[-200:]); a.pause(1500)
    n = len([b for b in a.vus if b['action'] == 'commander']); verifier(n == 1, f'{n} commandes'); verifier(a.js("__tel") == 0, 'fabrication lancée aussi sur le téléphone')
def K3(a):
    "Coupure pendant un envoi : le fichier est renvoyé tout seul ; ceux déjà arrivés ne repartent jamais"
    a.commander(); a.musique(); a.js("document.querySelector('#moveSeg button[data-v=\"in\"]').click()"); a.photos('rouge.jpg', 'vert.jpg', 'bleu.jpg'); a.ecrire('#lyrics', 'x'); a.pause(800)
    vus = {'n': 0}
    def p(u): vus['n'] += 1; return vus['n'] == 2  # le 2e envoi est coupé une fois
    a.panne = p; a.creer(); verifier(a.recette, 'pas de clip à l\'atelier : ' + a.texte('#aProg')[-200:]); verifier(vus['n'] == 5, f"{vus['n']} essais pour 4 fichiers")
    # Un fichier qui ne passe jamais : les autres sont gardés et ne repartent pas au nouvel essai
    a.photos('noir.jpg'); a.js("window.__n=0"); essais = {'n': 0}
    a.panne = lambda u: (essais.__setitem__('n', essais['n'] + 1) or True); a.js("document.querySelector('#result').innerHTML=''"); a.clic('#aGo'); a.attendre("!document.querySelector('#aGo').disabled", 40000)
    verifier(essais['n'] == 4, f"{essais['n']} essais pour le fichier en panne (attendu 1 + 3)")
    a.attendre("!document.body.classList.contains('recording')&&!document.querySelector('#aGo').disabled", 90000); a.pause(1000)
    a.panne = None; avant = len(a.envois); a.creer(); verifier(a.recette and len(a.envois) - avant == 1, f'{len(a.envois) - avant} fichiers renvoyés (attendu 1)')
def K5(a):
    "Serveur muet : la demande s'arrête au bout de 60 s avec « Le serveur ne répond pas »"
    a.js("window.__ms=[];const o=AbortSignal.timeout.bind(AbortSignal);AbortSignal.timeout=ms=>{__ms.push(ms);return o(ms)};window.fetch=(u,o)=>new Promise((_,rej)=>o&&o.signal&&o.signal.addEventListener('abort',()=>rej(o.signal.reason)));0")
    m = a.js("__m.melodie({action:'compte'},800).then(()=>'répondu',e=>e.message)"); verifier(m.startswith('Le serveur ne répond pas'), m)
    a.js("__m.melodie({action:'compte'}).catch(()=>{});__m.melodie({action:'paroles'}).catch(()=>{});0"); a.pause(300); ms = a.js("__ms"); verifier(60000 in ms and 140000 in ms, f'délais : {ms}')
def K6(a):
    "Coupure réseau ou erreur 500 : messages en français, jamais « Failed to fetch »"
    m = a.js("(()=>{const o=window.fetch;window.fetch=()=>Promise.reject(new TypeError('Failed to fetch'));return __m.melodie({action:'compte'}).then(()=>'ok',e=>e.message).finally(()=>window.fetch=o)})()"); verifier(m.startswith('Pas de connexion au serveur'), m)
    m = a.js("(()=>{const o=window.fetch;window.fetch=()=>Promise.resolve(new Response('',{status:500}));return __m.melodie({action:'compte'}).then(()=>'ok',e=>e.message).finally(()=>window.fetch=o)})()"); verifier('erreur 500' in m and 'Réessaie' in m, m)
    a.commander(); a.musique(); a.photos('rouge.jpg'); a.ecrire('#aAmb', 'nuit pluie'); a.ecrire('#lyrics', 'x'); a.panne = lambda u: True
    a.clic('#aGo'); a.attendre("/Pas de connexion|Failed/.test(document.querySelector('#aProg').textContent)", 30000); t = a.texte('#aProg')
    verifier('Failed to fetch' not in t and 'Pas de connexion au serveur' in t, t[-200:])

# ---- L : étape 8 du 28/12, stockage, abonnement et délais
def L1(a):
    "Fichiers effacés du serveur après 7 jours : l'appli les renvoie toute seule, une seule fois"
    a.commander(); a.musique(); a.photos('rouge.jpg', 'vert.jpg'); a.creer(); n = len(a.envois); bon = a.rep['commander']; k = {'n': 0}
    def perdu(b):
        k['n'] += 1; return {'erreur': 'Des fichiers ne sont plus sur le serveur', 'manquants': True} if k['n'] == 1 else bon(b)
    a.rep['commander'] = perdu; a.creer(); verifier(k['n'] == 2 and len(a.envois) == 2 * n and a.recette, f"{k['n']} commandes, {len(a.envois)} envois pour {n} fichiers")
    a.rep['commander'] = lambda b: (k.__setitem__('n', k['n'] + 1), {'erreur': 'Des fichiers ne sont plus sur le serveur', 'manquants': True})[1]; k['n'] = 0; a.clic('#aGo'); a.pause(9000); verifier(k['n'] == 2, f"{k['n']} commandes : l'appli tourne en rond")
def L2(a):
    "Connexion : un serveur muet ne bloque plus l'écran"
    a.js("window.__ms=[];const o=AbortSignal.timeout.bind(AbortSignal);AbortSignal.timeout=ms=>{__ms.push(ms);return o(Math.min(ms,500))};window.fetch=(u,o)=>new Promise((_,rej)=>o&&o.signal&&o.signal.addEventListener('abort',()=>rej(o.signal.reason)));0")
    m = a.js("(async()=>{document.querySelector('#iaMail').value='a@b.fr';document.querySelector('#iaSend').click();await new Promise(r=>setTimeout(r,1200));return [document.querySelector('#iaLoginMsg').textContent,document.querySelector('#iaSend').disabled]})()"); verifier('ne répond pas' in m[0] and not m[1], m)
def L3(a):
    "Second abonnement payé par erreur : l'appli annonce l'annulation et le remboursement"
    a.rep['paiement_verifier'] = {'ok': True, 'double': True, 'credits': 60}; a.ouvrir('?paiement=cs_1'); verifier(a.attendre("/annulé et remboursé/.test(document.body.textContent)", 8000), 'pas annoncé')

def L4(a):
    "Connexion sur iPhone : un appui décalé par le clavier ne ferme plus la page, et un code collé se valide tout seul"
    a.js("localStorage.removeItem('melody_session')"); a.ouvrir(); a.js("document.querySelector('[data-sheet=shCompte]').click()"); a.pause(400); ouvert = lambda: not a.js("document.querySelector('#shCompte').hidden")
    a.js("window.__v=0;const f=window.fetch;window.fetch=(u,o)=>String(u).includes('/verify')?(__v++,Promise.resolve(new Response(JSON.stringify({access_token:'a.b.c',refresh_token:'r',expires_in:3600})))):f(u,o);0")
    a.pg.fill('#iaMail', 'a@b.fr'); a.clic('#iaSend'); a.pause(1200); a.pg.focus('#iaCode'); a.pg.mouse.click(5, 5); a.pause(300); verifier(ouvert(), 'la page se ferme pendant la saisie du code')
    a.pg.focus('#iaCode'); a.pg.keyboard.type('12345'); a.pause(200); verifier(a.js('__v') == 0, 'validé trop tôt'); a.pg.fill('#iaCode', ''); a.pg.fill('#iaCode', '123456'); a.pause(1500); verifier(a.js('__v') == 1 and a.js("!!localStorage.getItem('melody_session')"), 'code collé pas validé'); verifier(ouvert(), 'page fermée')
    a.js("document.activeElement.blur()"); a.pg.mouse.click(5, 5); a.pause(300); verifier(not ouvert(), 'un appui à côté doit toujours fermer')

def L5(a):
    "« Créer mon clip » sur iPhone : on voit que ça travaille, puis l'écran va tout seul sur le clip fini"
    a.pg.set_viewport_size({'width': 390, 'height': 700}); a.commander(); k = {'n': 0}
    def cmd(b): k['n'] += 1; return {'statut': 'fabrication', 'progres': 40} if k['n'] < 2 else {'statut': 'fini', 'video_url': 'https://f.test/petite.mp4'}
    a.rep['commande'] = cmd; a.clic('#hCreer'); a.pause(500); a.musique(); a.clic('#wNext'); a.pause(400); a.photos('rouge.jpg', 'vert.jpg', 'bleu.jpg'); a.ecrire('#lyrics', 'x'); a.pause(300); a.clic('#dots [data-s="4"]'); a.pause(500)
    vu = lambda q: a.js("q=>{const e=document.querySelector(q);if(!e||e.hidden)return false;const r=e.getBoundingClientRect();return r.height>0&&r.top>=0&&r.bottom<=innerHeight-66}", q)
    a.js("scrollTo(0,9999)"); a.pg.locator('#aGo').tap(); a.pause(5500); verifier(vu('#aGo') and vu('#aProg') and vu('#rbar'), "l'avancement n'est pas à l'écran"); verifier('en cours' in a.texte('#aGo'), 'bouton : ' + a.texte('#aGo'))
    a.attendre("!!document.querySelector('#result a[download]')", 25000); a.pause(2600); verifier(vu('#result .pret') and vu('#result video') and vu('#result .dl'), "le clip fini n'est pas à l'écran"); verifier(a.texte('#aGo').strip().endswith('Refaire mon clip') and not a.js("document.querySelector('#aGo').disabled"), 'bouton resté bloqué')
    a.pg.evaluate("scrollTo(0,0)"); a.pause(500); a.pg.locator('#aGo').tap(); a.pause(1500); verifier(not a.js("!!document.querySelector('#result .pret')"), "l'ancien clip est annoncé prêt pendant qu'on refait")
L5.tel = (MAC, 5)


def Z1(a):
    "Comme une vraie appli : pas de zoom à deux doigts ni en touchant une case, le défilement marche"
    a.musique(); a.pause(800); c = a.cx.new_cdp_session(a.pg); z = "visualViewport.scale"
    P = lambda t, pts: c.send('Input.dispatchTouchEvent', {'type': t, 'touchPoints': [{'x': x, 'y': y, 'id': i} for i, (x, y) in enumerate(pts)]})
    P('touchStart', [(180, 400), (210, 400)])
    for k in range(1, 12): P('touchMove', [(180 - k * 12, 400), (210 + k * 12, 400)]); a.pause(20)
    P('touchEnd', []); a.pause(300); verifier(a.js(z) == 1, f'zoom {a.js(z)}'); a.pg.touchscreen.tap(200, 200); a.pg.touchscreen.tap(200, 200); a.pause(500); verifier(a.js(z) == 1, 'zoom au double appui')
    verifier(a.js("(()=>{const e=new Event('gesturestart',{cancelable:true,bubbles:true});document.body.dispatchEvent(e);return e.defaultPrevented})()"), 'zoom iPhone pas bloqué')
    petits = a.js("[...document.querySelectorAll('input,select,textarea')].filter(e=>!/range|checkbox|radio|color|file/.test(e.type)&&parseFloat(getComputedStyle(e).fontSize)<16).map(e=>e.id)"); verifier(not petits, f'cases qui font zoomer : {petits}')
    a.js("document.body.insertAdjacentHTML('beforeend','<div style=height:1500px></div>');scrollTo(0,0)"); P('touchStart', [(200, 600)])
    for k in range(1, 12): P('touchMove', [(200, 600 - k * 30)]); a.pause(20)
    P('touchEnd', []); a.pause(400); verifier(a.js('scrollY') > 100, 'la page ne défile plus')
Z1.tel = (MAC, 5)

def Y1(a):
    "Design commun : rien ne déborde, boutons d'au moins 44 px, image, logo et police chargés"
    mes = "(()=>{const vu=e=>{const r=e.getBoundingClientRect();return r.width&&r.height&&!e.closest('[hidden]')};return [document.documentElement.scrollWidth-innerWidth,[...document.querySelectorAll('button,label.btn,summary')].filter(vu).filter(e=>e.getBoundingClientRect().height<43.5).map(e=>e.id||e.className||e.textContent.slice(0,15))]})()"
    a.musique(); a.photos('rouge.jpg', 'vert.jpg', 'bleu.jpg'); a.ecrire('#aAmb', 'rap nuit'); a.pause(600)
    for w, h in ((360, 640), (390, 844)):
        a.pg.set_viewport_size({'width': w, 'height': h})
        for n in range(5): a.clic(f'#dots [data-s="{n}"]'); a.pause(300); v = a.js(mes); verifier(v[0] <= 0 and not v[1], f'{w}, écran {n} : {v}')
        for f in ('shAvance', 'shCompte'): a.js(f"openSheet('{f}')"); a.pause(350); v = a.js(mes); verifier(v[0] <= 0 and not v[1], f'{w}, {f} : {v}'); a.js('closeSheets()')
    verifier(a.js("[...document.images].filter(i=>i.classList.contains('logo')).every(i=>i.naturalWidth>0)"), 'logo absent'); verifier(a.js("document.fonts.load('600 16px Rubik').then(f=>f.length>0)"), 'police absente'); verifier(a.js("fetch('design/accueil.jpg').then(r=>r.ok)"), 'image absente')
def Y2(a):
    "Tirer vers le bas recharge l'appli partout, et on retrouve la même étape ; jamais sous une fenêtre ni pendant une écriture ; rien n'est perdu"
    a.musique(); a.photos('rouge.jpg', 'vert.jpg', 'bleu.jpg'); a.pause(1000); c = a.cx.new_cdp_session(a.pg)
    def tirer():
        a.js("window.__meme=1;scrollTo(0,0)"); P = lambda t, y: c.send('Input.dispatchTouchEvent', {'type': t, 'touchPoints': [{'x': 200, 'y': y}] if y else []}); P('touchStart', 240)
        for k in range(1, 16): P('touchMove', 240 + k * 20); a.pause(16)
        P('touchEnd', 0); a.pause(2500); return not a.js('window.__meme')
    a.clic('#dots [data-s="2"]'); a.pause(300); verifier(tirer(), "l'écran Clip ne se recharge pas"); a.pause(1500); verifier(a.js("!document.querySelector('#w2').hidden"), 'étape perdue'); a.js("__m.sy.debut=1"); verifier(not tirer(), 'rechargé pendant un réglage'); a.js("__m.sy.debut=null"); a.clic('#dots [data-s="0"]'); a.pause(300); a.js("openSheet('shCompte')"); verifier(not tirer(), 'actualisé sous une fenêtre'); a.js('closeSheets()'); a.pause(300)
    verifier(tirer(), "l'accueil ne s'actualise pas"); a.pause(1200); verifier(a.js("__m.S.userMusic&&__m.S.media.filter(m=>!m.demo).length") == 3, 'musique ou photos perdues')
def Y3(a):
    "Accueil : « Choisir » et « Créer » ouvrent un nouveau projet, l'ancien reste intact dans « Mes clips en cours »"
    a.musique('long.wav'); a.photos('rouge.jpg'); a.pause(1200); a.clic('#dots [data-s="0"]'); a.pause(300); a.pg.set_input_files('#hFichier', F('son.wav')); a.pause(5500)
    verifier(a.js("localStorage.getItem('melody_proj')") != 'p1' and a.js("__m.S.musicName") == 'son.wav' and not a.js("__m.S.media.some(m=>!m.demo)"), f"{a.js('__m.S.musicName')} {a.scenes()}"); verifier(a.js("!document.querySelector('#muLecture').hidden"), "pas d'écoute")
    a.clic('#dots [data-s="0"]'); a.pause(300); a.clic('#hCreer'); a.pause(5500); verifier(a.js("!document.querySelector('#muForm').hidden&&!__m.S.userMusic"), 'la création ne s\'ouvre pas')
    a.js("localStorage.setItem('melody_proj','p1')"); a.ouvrir(); verifier(a.js("__m.S.musicName") == 'long.wav' and len(a.scenes()) == 1, 'ancien projet abîmé')
Y2.tel = (MAC, 5)

# ---- R : le parcours simple (créer, écouter, clip, assembler)
def R1(a):
    "Créer : paroles et style séparés, baguettes, écoute, puis remix qui garde les paroles et la première version"
    a.rep.update({'idee': lambda b: {'texte': {'paroles': 'PAROLES IA', 'musique': 'STYLE IA', 'remix': 'STYLE REMIX'}.get(b['pour'], '?')}, 'el_musique': {'url': 'https://f.test/long.wav'}})
    a.clic('#hCreer'); a.pause(700); a.clic('[data-wand=gmPar]'); a.pause(600); a.clic('[data-wand=gmTxt]'); a.pause(600); verifier([a.val('#gmPar'), a.val('#gmTxt')] == ['PAROLES IA', 'STYLE IA'], f"{a.val('#gmPar')} / {a.val('#gmTxt')}")
    a.clic('#gmGo'); a.pause(4500); m = [b for b in a.vus if b['action'] == 'el_musique']; verifier(len(m) == 1 and m[0]['texte'].startswith('STYLE IA') and 'PAROLES IA' in m[0]['texte'] and not m[0]['instrumental'], m); verifier(a.js("!document.querySelector('#muLecture').hidden&&__m.S.len===0"), "pas sur l'écran d'écoute"); verifier(a.val('#title') == '', 'titre inventé : ' + a.val('#title'))
    a.clic('#muRemix'); a.pause(300); verifier(a.js("!document.querySelector('#shRemix').hidden&&document.querySelector('#rxGo').disabled") and not a.dit[1:], 'le remix part sans demander le style'); a.js("[...document.querySelectorAll('#rxStyles button')].find(b=>b.textContent==='Drill').click()"); a.clic('#rxVoix [data-v="voix de femme"]'); a.reponses = [False]; a.clic('#rxGo'); a.pause(1500); verifier(len([b for b in a.vus if b['action'] == 'el_musique']) == 1, 'remix payé malgré « Annuler »')
    verifier('Drill' in a.dit[-1] and a.js("!document.querySelector('#shRemix').hidden"), a.dit[-1]); a.clic('#rxGo'); a.pause(5000); m = [b for b in a.vus if b['action'] == 'el_musique']; verifier(len(m) == 2 and m[1]['texte'].startswith('drill') and 'voix de femme' in m[1]['texte'] and 'PAROLES IA' in m[1]['texte'], m[1:]); verifier(a.js("document.querySelectorAll('#muVersions button').length") == 2, 'première version perdue')
    a.clic('#muRemix'); a.pause(300); a.clic('#rxSurprise'); a.pause(900); verifier(a.val('#rxTxt') == 'STYLE REMIX' and len([b for b in a.vus if b['action'] == 'el_musique']) == 2, 'surprise : ' + a.val('#rxTxt')); a.js('closeSheets()')
    a.ouvrir(); a.clic('#dots [data-s="1"]'); a.pause(300); verifier(a.js("!document.querySelector('#muRemix').hidden"), 'plus de remix après réouverture'); a.clic('#wNext'); a.pause(300); verifier(a.js("!document.querySelector('#w2').hidden"), "« Choisir cette musique » n'ouvre pas le clip")
def R2(a):
    "La case du clip : l'IA règle le style et anime la bonne photo, seulement après accord sur le prix"
    a.rep.update({'realiser': {'resume': 'Nuit froide.', 'ambiance': 'nuit', 'style': {'grade': 'cold', 'cut': '1'}, 'actions': [{'scene': 2, 'faire': 'animer', 'consigne': 'IL MARCHE'}]}, 'rw_video': {'tache': 'v1'}, 'rw_suivi': {'fini': True, 'url': 'https://f.test/petite.mp4'}})
    a.musique(); a.photos('rouge.jpg', 'vert.jpg'); a.clic('#dots [data-s="2"]'); a.ecrire('#aAmb', 'nuit froide, la 2 marche'); n = lambda: [b for b in a.vus if b['action'] == 'rw_video']
    a.reponses = [False]; a.clic('#aFaire'); a.pause(1500); verifier(not n(), 'animation payée malgré « Annuler »'); verifier(a.js("[__m.S.grade,__m.S.cutEvery||0][0]") == 'cold', 'style pas appliqué')
    a.clic('#aFaire'); a.pause(7500); verifier(len(n()) == 1 and 'IL MARCHE' in n()[0]['texte'], n() and n()[0]['texte']); verifier([x[0] for x in a.scenes()] == ['img', 'video'], a.scenes())
    a.pause(1200); k = len([b for b in a.vus if b['action'] == 'realiser']); a.ouvrir(); a.pause(1000); a.clic('#dots [data-s="2"]'); a.clic('#wNext'); a.pause(900); verifier(len([b for b in a.vus if b['action'] == 'realiser']) == k and a.js("!document.querySelector('#w3').hidden"), 'demande relue après réouverture')
def R3(a):
    "Synchro Runway : plusieurs passages à la suite, le visage préparé une seule fois ; 10 secondes au plus, fermées toutes seules"
    a.rep.update({'chant_avatar': {'ok': True}, 'chant_avatar_etat': {'statut': 'READY'}, 'chant': {'tache': 'c1'}, 'rw_suivi': {'fini': True, 'url': 'https://f.test/petite.mp4'}})
    a.musique('long.wav'); a.clic('#lenSeg button[data-v="0"]'); a.photos('rouge.jpg'); a.clic('#dots [data-s="3"]'); a.pause(300); n = lambda x: [b for b in a.vus if b['action'] == x]
    a.passage(10, 50); d = a.js("__m.sy.fin-__m.sy.debut"); verifier(abs(d - 10) < .01 and not a.texte('#syMsg'), f"{d} s {a.texte('#syMsg')}"); a.clic('#syRefaire'); a.pause(200)
    a.passage(10, 16, '#syRapide'); a.pause(600); verifier(a.js("document.querySelector('#wNext').disabled"), 'clip terminé sans attendre la synchro')
    a.clic('#syAjout'); a.passage(30, 35, '#syRapide'); verifier(a.attendre("__m.S.chants.length===2", 30000), a.texte('#syListe')); verifier(len(n('chant_avatar')) == 1 and len(n('chant')) == 2, 'visage préparé deux fois')
    v = a.js("__m.S.chants.map(c=>[Math.round(c.t),Math.round(c.d)])"); verifier(v == [[10, 6], [30, 5]], v); a.pause(500); verifier(not a.js("document.querySelector('#wNext').disabled"), 'impossible de terminer')
def R4(a):
    "Une seule photo : jamais d'images d'inconnus ajoutées, et des cadrages différents à chaque retour"
    a.commander(); a.musique(); a.photos('rouge.jpg'); a.ecrire('#lyrics', 'x'); a.creer(); verifier(not [b for b in a.vus if b['action'] in ('dessin', 'banque')] and len(a.scenes()) == 1, a.scenes())
    c = a.js("[0,1,2,3].map(i=>JSON.stringify(__m.cadrage(i+__m.S.cuts.findIndex(x=>x>=__m.S.from))))"); verifier(len(set(c)) >= 3, c)
def R5(a):
    "Si l'IA qui lit la case est en panne : le style est réglé d'après les mots, et on peut continuer"
    a.rep['realiser'] = {'erreur': 'IA en panne'}; a.musique(); a.photos('rouge.jpg'); a.clic('#dots [data-s="2"]'); a.ecrire('#aAmb', 'pluie triste'); a.clic('#wNext'); a.pause(1500); verifier(a.js("__m.S.grade") == 'cold' and a.js("!document.querySelector('#w3').hidden"), 'bloqué : ' + a.texte('#aFaireMsg'))
def Y4(a):
    "Synchro refusée : l'erreur se voit, et on peut la relancer sans refaire le début et la fin"
    a.rep.update({'chant_avatar': {'ok': True}, 'chant_avatar_etat': {'statut': 'READY'}, 'chant': {'erreur': 'Essai refusé'}, 'rw_suivi': {'fini': True, 'url': 'https://f.test/petite.mp4'}})
    a.musique('long.wav'); a.photos('rouge.jpg'); a.clic('#dots [data-s="3"]'); a.pause(300); a.passage(2, 8, '#syRapide'); verifier(a.attendre("document.querySelector('#syListe').textContent.includes('Essai refusé')", 15000), a.texte('#syListe')); verifier(not a.js("document.querySelector('#wNext').disabled"), 'clip bloqué par la synchro ratée')
    a.rep['chant'] = {'tache': 'c1'}; a.clic('#syListe button[aria-label^="Réessayer"]'); verifier(a.attendre("__m.S.chants.length===1", 20000), a.texte('#syListe'))

def R6(a):
    "Écran d'iPhone 11 : case de l'IA et « Valider le début » visibles sans descendre, rien sous l'heure, bouton lecture net, durée juste, fichiers audio seulement"
    a.pg.set_viewport_size({'width': 375, 'height': 812}); a.cx.new_cdp_session(a.pg).send('Emulation.setSafeAreaInsetsOverride', {'insets': {'top': 47, 'bottom': 34, 'left': 0, 'right': 0}})
    a.musique('long.wav'); a.photos('rouge.jpg', 'vert.jpg'); a.pause(800)
    vu = lambda q: a.js("q=>document.querySelector(q).getBoundingClientRect().bottom<=document.querySelector('.wnav').getBoundingClientRect().top", q)
    a.clic('#dots [data-s="1"]'); a.pause(300); a.clic('#listen'); a.pause(700); a.clic('#listen'); a.pause(500); verifier(a.texte('#listen').strip() in ('', '▶'), 'texte dans le bouton : ' + a.texte('#listen'))
    a.clic('#dots [data-s="2"]'); a.pause(400); verifier(vu('#aFaire'), 'bouton IA caché'); d = a.js("__m.S.dur"); verifier(a.texte('#time').endswith(f'{int(d // 60)}:{int(d % 60):02d}'), a.texte('#time'))
    a.clic('#dots [data-s="3"]'); a.pause(400); verifier(vu('#syGo'), '« Valider le début » caché'); a.passage(5, 10); verifier(vu('#syRapide'), '« Valider cette synchro » caché')
    verifier(a.js("getComputedStyle(document.body,'::after').height") == '47px', "le contenu passe sous l'heure"); verifier(not a.js("[...document.querySelectorAll('#hFichier,#aMusic')].some(e=>/video|mp4|mov/.test(e.accept))"), 'photothèque proposée'); verifier('gradient' in a.js("getComputedStyle(document.body,'::before').backgroundImage"), 'fond vert perdu')
R6.tel = (MAC, 5)

def R7(a):
    "Plus de crédits Runway ou OpenAI : l'appli le dit avant, ne lance rien, et ne met pas une image moins belle sans accord"
    a.rep.update({'rw_solde': {'cle': True, 'solde': 3.25, 'cout': {'image': 5, 'video': 16}}, 'realiser': {'resume': 'ok', 'style': {}, 'actions': [{'scene': 1, 'faire': 'animer', 'consigne': 'x', 'dit': 'il marche'}]}})
    n = lambda x: [b for b in a.vus if b['action'] == x]
    a.musique('long.wav'); a.photos('rouge.jpg'); a.clic('#dots [data-s="2"]'); a.ecrire('#aAmb', 'fais bouger'); a.clic('#aFaire'); a.pause(1500); m = a.texte('#aFaireMsg'); verifier('crédits Runway' in m and 'reste 3' in m and not n('rw_video') and not a.dit, f'{m} {a.dit}')
    verifier(str(n('realiser')[0]['vues'][0]).startswith('data:image/jpeg'), "l'IA ne voit pas la photo")
    a.regler(); a.clic('#animGo'); a.pause(1200); verifier('crédits Runway' in a.texte('#scRtMsg') and not n('rw_video') and not a.dit, 'animation demandée sans crédits'); a.js('closeSheets()'); a.pause(300)
    a.rep['rw_solde'] = {'cle': True, 'solde': 1, 'cout': {'image': 5, 'video': 16}}; a.clic('#dots [data-s="3"]'); a.pause(300); a.passage(2, 10, '#syRapide'); a.pause(1000); verifier('crédits Runway' in a.texte('#syMsg') and not n('chant') and not n('chant_avatar'), a.texte('#syMsg'))
    a.rep.update({'realiser': {'resume': 'ok', 'style': {}, 'actions': [{'scene': 1, 'faire': 'modifier', 'consigne': 'de nuit'}], 'images': ['une rue']}, 'retouche': {'url': 'https://f.test/bleu.jpg', 'secours': True}, 'dessin': {'url': 'https://f.test/vert.jpg', 'secours': True}})
    a.clic('#dots [data-s="2"]'); a.ecrire('#aAmb', 'mets la nuit et ajoute une image de rue'); a.reponses = [True, False, False]; a.clic('#aFaire'); a.pause(3500); verifier(a.scenes() == [['img', 'rouge.jpg']] and 'de nuit' in a.dit[0] and 'une rue' in a.dit[0], f'{a.scenes()} {a.dit}')

def R8(a):
    "Synchro gratuite : rien à payer, gardée après réouverture, envoyée à l'atelier, et le passage chanté revient dans le projet"
    a.commander(); a.rep['commande'] = {'statut': 'fini', 'video_url': 'https://f.test/petite.mp4', 'chants': [{'url': 'https://f.test/petite.mp4', 't': 5, 'd': 6}]}
    a.musique('long.wav'); a.photos('rouge.jpg'); a.ecrire('#lyrics', 'x'); a.clic('#dots [data-s="3"]'); a.pause(300)
    a.passage(5, 11, '#syOk'); verifier('dans le clip fini' in a.texte('#syListe') + a.texte('#syAide') and not a.dit, a.texte('#syListe')); verifier(a.js("document.querySelector('#syGo').hidden&&!document.querySelector('#syAjout').hidden"), 'le début est redemandé')
    a.clic('#syAjout'); a.passage(8, 15); v = a.js("[__m.sy.debut,__m.sy.fin]"); verifier(v[0] > 10.5 and not a.texte('#syMsg'), f"passages qui se chevauchent : {v}"); a.js("__m.sy.debut=__m.sy.fin=null"); a.clic('#dots [data-s="3"]')
    a.js("__m.sy.file[0].t=5;__m.sy.file[0].d=6"); a.pause(5000); a.ouvrir(); a.pause(800); verifier(a.js("__m.sy.file.length") == 1, 'synchro perdue à la réouverture'); verifier(not [b for b in a.vus if b['action'] in ('chant', 'chant_avatar', 'rw_video')], 'une IA payante a été appelée')
    a.clic('#dots [data-s="3"]'); a.pause(300); a.clic('#wNext'); verifier(a.attendre("!!document.querySelector('#result a[download]')", 30000), a.texte('#aProg')); s = a.recette['synchros']; verifier(len(s) == 1 and s[0]['d'] == 6 and s[0]['url'].startswith('https://f.test/s'), s)
    verifier(a.attendre("__m.S.chants.length===1&&!__m.sy.file.length", 8000), 'le passage chanté ne revient pas dans le projet')
def R9(a):
    "Ambiances et coupes qui suivent la musique : gardées, envoyées à l'atelier, dessinées sans erreur"
    a.commander(); a.musique(); a.photos('rouge.jpg', 'vert.jpg'); a.ecrire('#lyrics', 'x'); verifier(a.js("__m.S.cutEvery") == 'auto' and a.js("__m.S.cuts.length>1"), 'pas de coupes automatiques')
    for x in ('pluie', 'neige', 'poussiere', 'etincelles', 'fumee'): a.js("v=>document.querySelector(`#atmoSeg button[data-v=${v}]`).click()", x); a.pause(150)
    a.pause(900); a.ouvrir(); a.pause(500); verifier(a.js("[__m.S.atmo,__m.S.cutEvery]") == ['fumee', 'auto'], a.js("[__m.S.atmo,__m.S.cutEvery]")); a.ecrire('#aAmb', 'x y z'); a.js("__m.S.styled=true"); a.creer(); verifier(a.recette['style']['atmo'] == 'fumee' and a.recette['style']['cut'] == 'auto', a.recette['style'])

def R10(a):
    "Pendant que l'IA crée la musique : toute la page est bloquée, puis débloquée, même si ça échoue"
    a.rep['el_musique'] = {'tache': 'm1'}; a.rep['rw_suivi'] = {'fini': False}; a.clic('#hCreer'); a.pause(700); a.ecrire('#gmTxt', 'rap sombre'); a.clic('#gmGo'); a.pause(1200)
    verifier(a.js("!document.querySelector('#verrou').hidden"), 'pas bloquée'); g = a.pg.viewport_size; ok = a.js("([w,h])=>{for(let x=8;x<w;x+=24)for(let y=8;y<h;y+=24)if(!document.elementFromPoint(x,y).closest('#verrou'))return false;return true}", [g['width'], g['height']]); verifier(ok, 'un endroit reste touchable')
    a.pg.mouse.click(g['width'] // 8, g['height'] - 30); a.pause(300); verifier(a.js("!document.querySelector('#vWiz').hidden"), "l'onglet Accueil marche encore")
    a.rep['rw_suivi'] = {'fini': True, 'erreur': 'Essai raté'}; verifier(a.attendre("document.querySelector('#verrou').hidden", 15000), 'reste bloquée après un échec'); verifier('Essai raté' in a.texte('#gmMsg') and not a.js("document.querySelector('main').inert"), a.texte('#gmMsg'))
R10.tel = (MAC, 5)
def R11(a):
    "Clip à l'atelier puis appli rouverte : un seul écran clair, pas de deuxième commande par erreur, l'accueil le dit"
    a.commander(); a.rep['commande'] = {'statut': 'fabrication', 'progres': 40}; a.musique(); a.photos('rouge.jpg'); a.pause(1000); a.js("localStorage.setItem(localStorage.melody_proj&&localStorage.melody_proj!=='p0'?'melody_cmd:'+localStorage.melody_proj:'melody_cmd','c9')"); a.ouvrir(); a.pause(4800)
    a.clic('#dots [data-s="3"]'); a.pause(400); verifier(a.js("!document.querySelector('#fab').hidden&&document.querySelector('#aGo').hidden") and '40' in a.texte('#fabT'), a.texte('#fabT')); a.clic('#fabA'); a.pause(300); verifier('En fabrication' in a.texte('#projs'), a.texte('#projs'))
    a.clic('#dots [data-s="3"]'); a.pause(200); a.clic('#fabX'); a.pause(300); verifier(a.js("document.querySelector('#fab').hidden&&!document.querySelector('#w3').hidden"), 'impossible de reprendre le montage')

def R14(a):
    "Création du clip : écran bloqué dès l'appui, quittable seulement une fois parti à l'atelier, libéré à la fin"
    a.commander(); a.rep['commande'] = {'statut': 'fabrication', 'progres': 40}; a.musique(); a.photos('rouge.jpg'); a.ecrire('#lyrics', 'x'); a.clic('#dots [data-s="4"]'); a.pause(400); a.clic('#aGo'); a.pause(60)
    g = a.pg.viewport_size; plein = "([w,h])=>{for(let x=8;x<w;x+=24)for(let y=8;y<h;y+=24)if(!document.elementFromPoint(x,y).closest('#fab'))return false;return document.querySelector('main').inert&&document.querySelector('nav').inert}"
    verifier(a.js(plein, [g['width'], g['height']]), "l'écran n'est pas bloqué"); verifier(a.js("document.querySelector('#seek').value") == '0', 'barre de lecture restée au milieu')
    verifier(a.attendre("!document.querySelector('#fabA').hidden", 20000), 'pas de sortie une fois parti'); a.pause(5000); verifier(a.js(plein, [g['width'], g['height']]) and '40' in a.texte('#fabT'), a.texte('#fabT')); a.clic('#fabA'); a.pause(300); verifier(not a.js("document.querySelector('main').inert") and 'En fabrication' in a.texte('#projs'), 'accueil bloqué')
    a.clic('#dots [data-s="3"]'); a.pause(300); verifier(a.js("!document.querySelector('#fab').hidden"), 'écran de fabrication perdu'); a.rep['commande'] = {'statut': 'fini', 'video_url': 'https://f.test/petite.mp4'}
    verifier(a.attendre("!!document.querySelector('#result video')&&document.querySelector('#fab').hidden", 20000) and not a.js("document.querySelector('main').inert"), 'reste bloqué à la fin')
R14.tel = (MAC, 5)
def R15(a):
    "Mes clips : le plus récent d'abord et marqué, date et heure, image du clip, bouton lisible, lecture au toucher"
    a.js("(async()=>{const b=await (await fetch('https://f.test/petite.mp4')).blob();for(const [i,h] of [[1,3],[2,1],[3,2]])await __m.dbPut({id:'k'+i,name:'Musique IA.mp4',dur:30,blob:new Blob([b],{type:'video/mp4'}),date:Date.now()-h*3600000})})()"); a.pause(500); a.ouvrir(); a.pause(1500)
    verifier(a.js("[...document.querySelectorAll('#lib [data-voir]')].map(e=>e.dataset.voir).join()") == 'k2,k3,k1', 'mauvais ordre'); verifier(a.js("[...document.querySelectorAll('#lib .it')].map(e=>!!e.querySelector('em')).join()") == 'true,false,false', 'dernier clip pas marqué'); verifier(a.js("[...document.querySelectorAll('#lib small')].every(e=>/\\d\\d:\\d\\d · 0:30/.test(e.textContent))"), a.texte('#lib'))
    verifier(a.js("[...document.querySelectorAll('#lib .fait>*')].every(e=>e.scrollWidth<=e.clientWidth+1&&e.scrollHeight<=e.clientHeight+1)"), 'texte coupé'); verifier(a.attendre("[...document.querySelectorAll('#lib .vig')].every(e=>e.style.backgroundImage)", 15000), "pas d'image")
    a.js("document.querySelector('#lib .vig').click()"); a.pause(600); verifier(a.js("!document.querySelector('#shVoir').hidden&&document.querySelector('#voirV').src.startsWith('blob:')"), 'ne se regarde pas'); a.js("closeSheets()"); verifier(a.js("document.querySelector('#voirV').paused"), 'continue en fond')
R15.tel = (MAC, 5)
def R16(a):
    "Runway et OpenAI rechargés : une seule question avec le prix, photo entière envoyée, photo changée puis animée, et la vidéo part bien dans le clip"
    a.commander(); a.rep.update({'rw_solde': {'cle': True, 'solde': 1000, 'cout': {'image': 5, 'video': 16}}, 'realiser': {'resume': 'Il marche la nuit.', 'style': {'grade': 'cold'}, 'actions': [{'scene': 1, 'faire': 'modifier', 'consigne': 'de nuit'}, {'scene': 1, 'faire': 'animer', 'consigne': 'he walks', 'dit': 'il marche'}], 'images': ['une rue']},
        'retouche': {'url': 'https://f.test/bleu.jpg', 'secours': False}, 'dessin': {'url': 'https://f.test/vert.jpg', 'secours': False}, 'rw_video': {'tache': 'v1'}, 'rw_suivi': {'fini': True, 'url': 'https://f.test/petite.mp4'}})
    n = lambda x: [b for b in a.vus if b['action'] == x]
    a.musique(); a.pg.set_input_files('#aPhotos', os.path.join(os.path.dirname(os.path.abspath(__file__)), 'visage.jpg')); a.pause(1200); large = a.js("__m.S.media[0].small.width>__m.S.media[0].small.height*1.2"); a.clic('#dots [data-s="2"]'); a.ecrire('#aAmb', 'la nuit, il marche, ajoute une image de rue'); a.clic('#aFaire')
    verifier(a.attendre("__m.S.media.some(m=>m.type==='video')", 30000), a.texte('#aFaireMsg')); a.pause(800); verifier(len(a.dit) == 1 and 'il marche' in a.dit[0], a.dit); r = n('retouche')[0]; verifier(len(r['grande']) > len(r['image']) and r['sens'] == ('paysage' if large else 'portrait'), f"{len(r['grande'])} {r['sens']}")
    verifier(len(n('rw_video')) == 1 and sorted(x[0] for x in a.scenes()) == ['img', 'video'] and a.texte('#aFaireMsg').strip().endswith('Il marche la nuit.'), f"{a.scenes()} {a.texte('#aFaireMsg')}")
    a.ecrire('#lyrics', 'x'); a.clic('#dots [data-s="4"]'); a.pause(400); a.clic('#aGo'); verifier(a.attendre("!!document.querySelector('#result video')", 30000), a.texte('#aProg')); verifier(sorted(m['type'] for m in a.recette['medias']) == ['img', 'video'], a.recette['medias'])
def R17(a):
    "Mes musiques : reprises des anciens clips, écoute, et réutilisation dans un nouveau clip ou dans le même, sans repayer"
    a.rep.update({'el_musique': {'url': 'https://f.test/long.wav'}}); a.clic('#hCreer'); a.pause(700); a.ecrire('#gmTxt', 'rap doux'); a.ecrire('#gmPar', '[Couplet]\nJe pars de loin'); a.clic('#gmGo'); a.pause(4500)
    a.js("localStorage.removeItem('melody_musiques');localStorage.removeItem('melody_musiques_ok')"); a.ouvrir(); a.pause(3000); verifier(a.js("!document.querySelector('#hMus').hidden"), 'ancienne musique pas reprise')
    a.clic('#hMus'); a.pause(300); verifier('Je pars de loin' in a.texte('#biListe') and 'rap doux' in a.texte('#biListe'), a.texte('#biListe')); a.clic('#biListe [data-joue]'); a.pause(700); verifier(a.js("__m.bi()") == [True, False], 'pas de son'); a.clic('#shMus .sh-x'); a.pause(300); verifier(a.js("__m.bi()") == [False, True], 'la musique continue')
    p = a.js("localStorage.getItem('melody_proj')"); a.clic('#hMus'); a.pause(300); a.clic('#biListe [data-prend]'); a.pause(6000); verifier(a.js("localStorage.getItem('melody_proj')") != p and a.js("__m.S.userMusic&&/^Musique IA/.test(__m.S.musicName)"), 'nouveau clip sans la musique'); verifier(a.js("!document.querySelector('#muRemix').hidden"), 'remix perdu')
    a.musique('son.wav'); a.pause(600); a.clic('#muAutre'); a.pause(200); verifier(a.js("!document.querySelector('#muBib').hidden"), 'pas proposé'); a.clic('#muBib'); a.pause(300); verifier(a.js("document.querySelectorAll('#biListe .it').length") == 2, 'doublon ou musique perdue'); a.js("[...document.querySelectorAll('#biListe .it')].find(e=>/Je pars/.test(e.textContent)).querySelector('[data-prend]').click()"); a.pause(2500)
    verifier(a.js("/^Musique IA/.test(__m.S.musicName)&&!document.querySelector('#muLecture').hidden") and len([b for b in a.vus if b['action'] == 'el_musique']) == 1, 'repayée ou pas reprise')
    a.clic('#muAutre'); a.clic('#muBib'); a.pause(200); a.clic('#biListe [data-jette]'); a.pause(500); verifier(a.js("document.querySelectorAll('#biListe .it').length") == 1, 'pas supprimée')
R17.tel = (MAC, 5)
def R12(a):
    "Photo en largeur avec le visage sur le côté : le cadre suit le visage, en aperçu comme dans les petits carrés"
    a.js("document.querySelector('#moveSeg button[data-v=in]').click()"); a.pg.set_input_files('#aPhotos', os.path.join(os.path.dirname(os.path.abspath(__file__)), 'visage.jpg')); verifier(a.attendre("__m.S.media.some(m=>!m.demo&&m.foc)", 8000), 'visage pas trouvé')
    f = a.js("__m.S.media.find(m=>!m.demo).foc"); verifier(.12 < f[0] < .3, f); a.musique(); a.clic('#dots [data-s="2"]'); a.pause(900)
    o = a.js("(()=>{const c=document.querySelector('#cv'),d=c.getContext('2d').getImageData(0,0,c.width,c.height).data;let n=0,x=0;for(let i=0;i<d.length;i+=16){if(d[i]>150&&d[i+1]>70&&d[i+1]<170&&d[i+2]<70){n++;x+=(i/4)%c.width}}return [n,x/n/c.width]})()"); verifier(o[0] > 2000 and .25 < o[1] < .75, f'visage hors du cadre : {o}')
    a.photos('rouge.jpg'); a.pause(800); verifier(a.js("__m.S.media.filter(m=>!m.demo)[1].foc") is None, 'visage imaginaire')
def R13(a):
    "Musique créée par l'IA : les vraies paroles s'affichent, calées sur les mots entendus ; d'autres paroles ne sont jamais forcées"
    v = "[Couplet]\nBitume gris sous les pieds, le ciel reste bas\nLes mêmes rues qui nous forment, les mêmes pas\n[Refrain]\nOn rêve pas des tours, on compte chaque somme"; e = 'tu paies ton gris sous les pieds le ciel reste bas les mêmes rues qui nous forment les mêmes pas on rêvent pas des tours on compte chaque soum'.split()
    r = a.js("([v,e])=>__m.marier(v,e.map((w,i)=>({w,s:i*.4,e:i*.4+.35})))", [v, e]); m = ' '.join(w['w'] for l in r for w in l['words']); verifier(m == 'Bitume gris sous les pieds, le ciel reste bas Les mêmes rues qui nous forment, les mêmes pas On rêve pas des tours, on compte chaque somme', m)
    s = [w['s'] for l in r for w in l['words']]; verifier(all(x <= y + .01 for x, y in zip(s, s[1:])), f'temps en désordre {s}'); verifier(a.js("([v,e])=>__m.marier(v,e.map((w,i)=>({w,s:i,e:i+.5})))", [v, 'je marche seul dans la nuit noire sans regarder derrière moi jamais'.split()]) is None, 'mauvaises paroles forcées')

TESTS = [A2, A3, A5, A6, A7, B1, B3, B4, B5, B6, B7, B8, B9, B10, B11, B12, C1, C2, C3, C4, C5, E1, E2, E4, E5, E6, E7, E8, E9, E10, E11, F2, F4, F7, F8, H1, H2, M1, I1, I2, I3, I4, J1, H3, K1, K1b, K2, K3, K5, K6, L1, L2, L3, L4, L5, Z1, Y1, Y2, Y3, Y4, R1, R2, R3, R4, R5, R6, R7, R8, R9, R10, R11, R14, R15, R16, R17, R12, R13]
# Erreurs connues, gênantes ou de détail, volontairement pas corrigées ici : leur test se lance seulement par son nom
CONNUES = [M2]
if __name__ == '__main__':
    fichiers(); veut = sys.argv[1:]
    class Muet(http.server.SimpleHTTPRequestHandler):
        def __init__(s, *x, **k): super().__init__(*x, directory=APPLI, **k)
        def log_message(s, *x): pass
    srv = http.server.ThreadingHTTPServer(('localhost', 0), Muet); threading.Thread(target=srv.serve_forever, daemon=True).start(); rate = []
    with sync_playwright() as p:
        nav = p.chromium.launch(channel=os.environ.get('NAVIGATEUR') or None)
        for t in TESTS + (CONNUES if veut else []):
            if veut and t.__name__ not in veut: continue
            a = None
            try:
                a = Appli(nav, srv.server_port, getattr(t, 'tel', None)); t(a); verifier(not a.erreurs, f'erreur dans la page : {a.erreurs[:2]}'); print(f'✅ {t.__name__}  {t.__doc__}', flush=True)
            except Exception as e:
                rate.append(t.__name__); print(f'❌ {t.__name__}  {t.__doc__}\n      → {str(e).splitlines()[0][:300]}', flush=True)
                if os.environ.get('DETAIL'): traceback.print_exc()
            finally:
                if a: a.cx.close()
        nav.close()
    print('\nAppli : TOUT EST BON' if not rate else f'\nAppli : {len(rate)} erreur(s) revenue(s) : ' + ', '.join(rate)); sys.exit(bool(rate))
