# kotúč s nápisom a lúčmi, ktorý sa v podsede točí, s rozmazaním pohybom; video na výšku
import numpy as np, subprocess, math, json, sys
from PIL import Image, ImageDraw, ImageFilter
fps=int(sys.argv[1]); W,H=720,1280; r=110; cx0,cy0=360,1120; scale=0.45/(2*r)
exec(open('e2e/mkvideo.py').read().split('rng=')[0].split('def vy')[1].join(['def vy','']) if False else '')
def vy(t):
    if t<0.2: return 0
    if t<0.65: return 1.15*math.sin(min(1,(t-0.2)/0.3)*math.pi/2)
    if t<0.72: return 1.15-(t-0.65)/0.07*0.12
    if t<0.84: return 1.03+(t-0.72)/0.12*0.82
    if t<1.12: return 1.85-(t-0.84)/0.28*1.85
    if t<1.30: return -0.9*math.sin((t-1.12)/0.18*math.pi)
    if t<2.2: return 0.35*math.sin((t-1.30)/0.9*math.pi)
    return 0
def vx(t):
    if t<0.2: return 0
    if t<0.72: return -0.05/0.52
    if t<0.9: return 0.07/0.18
    if t<1.3: return -0.13/0.4
    return 0
def spin(t):  # uhol kotúča (stupne): pretočenie ~200° v podsede
    return 0 if t<0.9 else min(200,(t-0.9)/0.35*200)
rng=np.random.default_rng(2)
bg=np.zeros((H,W,3),np.uint8); bg[:]= (150,140,120); bg[:700]=(200,200,195)
bg=(bg.astype(int)+rng.integers(-25,25,(H,W,1))).clip(0,255).astype(np.uint8)
plate=Image.new('RGBA',(2*r+2,2*r+2),(0,0,0,0)); d=ImageDraw.Draw(plate)
d.ellipse([1,1,2*r,2*r],fill=(25,25,30,255))
for a in range(0,360,45): d.line([r+1,r+1,r+1+int(0.85*r*math.cos(math.radians(a))),r+1+int(0.85*r*math.sin(math.radians(a)))],fill=(70,70,80,255),width=5)
d.rectangle([r-60,r-95,r+60,r-55],fill=(220,40,40,255))   # logo
d.ellipse([r-28,r-28,r+28,r+28],fill=(190,190,195,255))   # objímka
d.ellipse([r-14,r-14,r+14,r+14],fill=(120,120,125,255))   # koniec osi
p=subprocess.Popen(['ffmpeg','-y','-loglevel','error','-f','rawvideo','-pix_fmt','rgb24','-s',f'{W}x{H}','-r',str(fps),'-i','-','-c:v','libx264','-pix_fmt','yuv420p','-crf','20',f'e2e/hard{fps}.mp4'],stdin=subprocess.PIPE)
x=y=0; dt=1/fps; SUB=8; truth=[]
state=[]  # pozície v jemnom čase
for f in range(int(2.6*fps)):
    t=f*dt; acc=np.zeros((H,W,3),float)
    xs,ys=x,y
    for k in range(SUB):   # rozmazanie pohybom (uzávierka = 1/2 snímky)
        tt=t+k*dt/2/SUB
        X=cx0+xs/scale; Y=cy0-ys/scale
        im=Image.fromarray(bg.copy()); ImageDraw.Draw(im).rectangle([0,Y-8,X,Y+8],fill=(170,170,175))
        pr=plate.rotate(-spin(tt),resample=Image.BILINEAR)
        im.paste(pr,(int(round(X-r-1)),int(round(Y-r-1))),pr)
        acc+=np.asarray(im,float)
        for q in range(5): h=dt/2/SUB/5; ys+=vy(tt+q*h)*h; xs+=vx(tt+q*h)*h
    p.stdin.write((acc/SUB).astype(np.uint8).tobytes()); truth.append({'t':t,'x':cx0+x/scale,'y':cy0-y/scale})
    for q in range(40): h=dt/40; y+=vy(t+q*h)*h; x+=vx(t+q*h)*h
p.stdin.close(); p.wait()
json.dump({'r':r,'cx':cx0,'cy':cy0,'W':W,'H':H,'truth':truth},open(f'e2e/hardmeta{fps}.json','w'))
print('ok')
