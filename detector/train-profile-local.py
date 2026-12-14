"""Refine the three visible marks with a fully convolutional profile heatmap."""
import sys
import json
import hashlib
from pathlib import Path
import cv2
import numpy as np
import torch
from PIL import Image, ImageOps
from torch import nn

cv2.setNumThreads(1)
torch.set_num_threads(4)
torch.manual_seed(771)
rng=np.random.default_rng(771)
manifest, source, output = map(Path, sys.argv[1:])
data=json.loads(manifest.read_text())
rows=[r for r in data['crops'] if 'pts' in r]
hashes={r['id']:r['sha'] for r in data['images']}


def crop(r):
    path=source / (r['id']+'.jpg')
    assert hashlib.sha256(path.read_bytes()).hexdigest()==hashes[r['id']]
    s=r['s']*1.6
    with Image.open(path) as im:
        im=im.convert('L').transform((256,256),Image.Transform.AFFINE,
            (s/256,0,r['x']-s/2,0,s/256,r['y']-s/2),Image.Resampling.BILINEAR)
    return np.array(ImageOps.mirror(im) if r['flip'] else im)


photos=list(map(crop,rows))
coords=np.array([[p or [0,0] for p in r['pts'][:3]] for r in rows], np.float32)/100
axis=(np.arange(12)*4+.5)/48
grid=np.stack(np.meshgrid(axis,axis),axis=-1)
n=32


def batch():
    image=np.zeros((n,1,48,48),np.float32)
    pts=np.zeros((n,3,2),np.float32)
    weights=np.ones((n,3),np.float32)
    for i,j in enumerate(rng.integers(0,len(rows),size=n)):
        a,b,c,d,e=rng.uniform(-1,1,size=5)
        m=cv2.getRotationMatrix2D((.62,.56),a*32,1.32+.35*b)
        m[:,2]+=[.19*c-.12,.19*d-.06]
        pts[i]=coords[j]@m[:,:2].T+m[:,2]
        weights[i]=coords[j,:,0]>0
        m[:,:2]*=48/160
        m[:,2]=m[:,2]*48-m[:,:2].sum(axis=1)*47.5-.5
        im=cv2.GaussianBlur(photos[j],(9,9),1.50+e*1.25)
        image[i,0]=cv2.warpAffine(im,m,(48,48))
    image+=rng.normal(0,4,image.shape).astype(np.float32)
    image-=image.mean(axis=(2,3),keepdims=True)
    image/=image.std(axis=(2,3),keepdims=True).clip(min=20)
    sq=((grid[None,None]-pts[:,:,None,None])**2).sum(axis=-1)
    target=np.exp(-sq/(2*.056**2)).astype(np.float32)
    target*=weights[:,:,None,None]
    return torch.from_numpy(image), torch.from_numpy(target)


layers=[]
for a,b,s in [(1,10,2),(10,12,1),(12,20,2),(20,28,1),(28,32,1),(32,20,1)]:
    layers.extend([nn.Conv2d(a,b,3,padding=1,stride=s,bias=False),nn.BatchNorm2d(b),nn.ReLU()])
layers.append(nn.Conv2d(20,3,1))
model=nn.Sequential(*layers)
opt=torch.optim.AdamW(model.parameters(),lr=.003)
steps=1450
sched=torch.optim.lr_scheduler.OneCycleLR(opt,.004,total_steps=steps,pct_start=.1)
for i in range(steps):
    x,y=batch()
    logits=model(x)
    loss=((torch.sigmoid(logits)-y).square()*(1+5*y)).mean()
    opt.zero_grad()
    loss.backward()
    opt.step()
    sched.step()
    if i%200==0:
        print(i,loss.item(),flush=True)

model.eval()
with output.open('wb') as out:
    for i in range(0,19,3):
        layer=torch.nn.utils.fusion.fuse_conv_bn_eval(model[i],model[i+1]) if i<18 else model[i]
        out.write(layer.weight.detach().numpy().astype('<f4').tobytes())
        out.write(layer.bias.detach().numpy().astype('<f4').tobytes())
probe = torch.arange(2304).reshape(1,1,48,48)%71 / 20 - 1.75
print('Test vector',model(probe).detach().flatten()[::31].tolist())
