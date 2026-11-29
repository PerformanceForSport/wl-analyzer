import numpy as np, subprocess, math, json, sys
from PIL import Image, ImageDraw
fps=int(sys.argv[1]); W,H=1280,720; r=60; cx0,cy0=640,600; scale=0.45/(2*r)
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
rng=np.random.default_rng(1)
bg=(rng.random((H,W))*40+90).astype(np.uint8)
bg=np.stack([bg,bg,bg],-1)
p=subprocess.Popen(['ffmpeg','-y','-loglevel','error','-f','rawvideo','-pix_fmt','rgb24','-s',f'{W}x{H}','-r',str(fps),'-i','-','-c:v','libx264','-pix_fmt','yuv420p','-crf','18',f'e2e/snatch{fps}.mp4'],stdin=subprocess.PIPE)
x=y=0; t=0; dt=1/fps; truth=[]
for f in range(int(2.6*fps)):
    t=f*dt
    X=cx0+x/scale; Y=cy0-y/scale
    im=Image.fromarray(bg.copy()); d=ImageDraw.Draw(im)
    d.rectangle([0,Y-6,X,Y+6],fill=(170,170,175))            # os
    d.ellipse([X-r,Y-r,X+r,Y+r],fill=(30,60,160))             # modrý kotúč
    d.ellipse([X-r*0.55,Y-r*0.55,X+r*0.55,Y+r*0.55],outline=(220,220,220),width=4)
    d.ellipse([X-14,Y-14,X+14,Y+14],fill=(200,200,205))       # koniec osi
    d.text((X-r+8,Y-8),"20",fill=(255,255,255))
    p.stdin.write(im.tobytes()); truth.append((t,X,Y))
    for k in range(40):
        h=dt/40; y+=vy(t+k*h)*h; x+=vx(t+k*h)*h
p.stdin.close(); p.wait()
json.dump({'r':r,'cx':cx0,'cy':cy0},open(f'e2e/meta{fps}.json','w'))
print('ok',fps)
