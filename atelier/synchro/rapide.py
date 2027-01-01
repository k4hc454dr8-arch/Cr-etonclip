# Lance SadTalker plus vite sur un serveur sans carte graphique, sans toucher à ses fichiers :
# 1. la photo est analysée une seule fois au lieu de l'être à chaque image ;
# 2. une image sur deux est calculée, ffmpeg recrée les images intermédiaires (voir chanter.sh).
import sys, os, runpy, time
sys.path.insert(0, os.getcwd())
import torch
import src.facerender.modules.generator as G
import src.generate_facerender_batch as B
import src.facerender.animate as A
torch.set_num_threads(os.cpu_count())
torch.backends.mkldnn.enabled = True

class Memoire(torch.nn.Module):
    def __init__(s, m): super().__init__(); s.m = m; s.x = s.y = None
    def forward(s, x):
        if s.x is not None and s.x.shape == x.shape and torch.equal(s.x, x): return s.y
        s.x, s.y = x.clone(), s.m(x); return s.y

avant = G.OcclusionAwareSPADEGenerator.forward
def forward(self, source_image, kp_driving, kp_source):
    if not hasattr(self, '_enc'):
        self._enc = None
    if self._enc is None or self._enc[0].shape != source_image.shape or not torch.equal(self._enc[0], source_image):
        o = self.first(source_image)
        for b in self.down_blocks: o = b(o)
        o = self.second(o); n, c, h, w = o.shape
        self._enc = (source_image.clone(), self.resblocks_3d(o.view(n, self.reshape_channel, self.reshape_depth, h, w)))
    f = self._enc[1]
    d = self.dense_motion_network(feature=f, kp_driving=kp_driving, kp_source=kp_source)
    o = self.deform_input(f, d['deformation']); n, c, p, h, w = o.shape
    o = self.fourth(self.third(o.view(n, c * p, h, w)))
    m = d.get('occlusion_map')
    if m is not None:
        if o.shape[2:] != m.shape[2:]: m = torch.nn.functional.interpolate(m, size=o.shape[2:], mode='bilinear')
        o = o * m
    return {'prediction': self.decoder(o)}
G.OcclusionAwareSPADEGenerator.forward = forward

PAS = int(os.environ.get('PAS', '2'))
donnees = B.get_facerender_data
def moitie(*a, **k):
    d = donnees(*a, **k); t = d['target_semantics_list']; lot = t.shape[0]
    if PAS > 1:
        import math
        plat = t.reshape(-1, *t.shape[2:])[:d['frame_num']][::PAS]; d['frame_num'] = len(plat)
        while len(plat) % lot: plat = torch.cat([plat, plat[-1:]])
        d['target_semantics_list'] = plat.reshape(lot, -1, *plat.shape[1:])
    return d
B.get_facerender_data = moitie
sys.argv = ['inference.py'] + sys.argv[1:]
runpy.run_path('inference.py', run_name='__main__')
