"""Bake the courtyard's local texture set. Pass the directory of full-size JPEG conversions."""
import json
import math
import random
import sys
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw, ImageOps, ImageFilter
from scipy import ndimage
from shapely.geometry import Polygon
from skimage.measure import find_contours


SOURCE = Path(sys.argv[1])
OUT = Path(__file__).parent / '.build' / 'maps'
OUT.mkdir(parents=True, exist_ok=True)
rand = random.Random(411)
rng = np.random.default_rng(513)
U = rand.uniform
pi = math.pi


def photo(code):
    im = ImageOps.exif_transpose(Image.open(SOURCE / f'20260405_13{code}.jpg'))
    return im.convert('RGB')


def save(name, a, kind='jpg'):
    if not isinstance(a, Image.Image):
        a = Image.fromarray(np.uint8(np.clip(a, 0, 255)))
    # Do not carry EXIF or any original file paths into the game.
    a.info.clear()
    a.save(OUT / f'{name}.{kind}', quality=92, subsampling=0, optimize=True)


def rectify(im, points, w, h):
    return im.transform((w, h), Image.Transform.QUAD, points, Image.Resampling.BICUBIC)


def relief(mask, threshold):
    height, width = mask.shape
    result = []
    for contour in find_contours(ndimage.gaussian_filter(mask.astype(float), .95), threshold):
        if len(contour) < 20:
            continue
        p = Polygon(contour[:, ::-1]).simplify(.9, preserve_topology=True)
        if p.area < 14:
            continue
        result.append([[round(x/width, 5), round(1-y/height, 5)] for x, y in list(p.exterior.coords)[:-1]])
    return result


fascia = rectify(photo('2743'), (1546, 582, 1551, 887, 2537, 860, 2536, 533), 1024, 316)
r, g, b = np.asarray(fascia).astype(float).transpose(2, 0, 1)
blue, red = (b > r+51) & (b > g+21), (r > b+34) & (r > g+36)
sign = np.ones((316, 1024, 3))*[222, 221, 212]
sign[blue] = [11, 103, 166]
sign[red] = [224, 78, 50]
save('lettering', sign, 'png')
marker = rectify(photo('2814'), (532, 247, 574, 3823, 1429, 3823, 1380, 261), 448, 1792)
ink = np.asarray(marker).mean(axis=2) < 94
ink[:240] = False
ink[795:] = False
ink[:, :65] = False
ink[:, -42:] = False
save('memorial', np.asarray(marker)*1.052)
(OUT / 'relief.json').write_text(json.dumps(dict(sign=[relief(blue, .5), relief(red, .5)],
                                                figure=relief(ink, .47))))


def noise(height, width, nx, ny=None):
    ny = ny or nx
    a = rng.normal(size=(ny, nx))
    return ndimage.zoom(a, (height/ny, width/nx), order=2, mode='grid-wrap', grid_mode=True)


def tile(im):
    a = np.array(im, dtype=float)
    for i in (0, 1):
        a = np.swapaxes(a, 0, i)
        h = a.shape[0]
        mask = np.clip(np.cos(np.arange(h)*2*pi/h)*1.65, 0, 1)[:, None, None]
        a = a*(1-mask) + np.roll(a, h//2, axis=0)*mask
        a = np.swapaxes(a, 0, i)
    return a


lawn = tile(photo('2706').crop((716, 1355, 1670, 1690)).resize((1024, 768)))
save('lawn', (lawn-[24, 24, 9])*[.96, .95, .82]+[4, 7, 0])
stone = tile(photo('2756').crop((2700, 1530, 3120, 1635)).resize((768, 288)))
save('kurkar', stone*1.23)
trunk = tile(photo('2756').crop((3438, 1122, 3526, 1550)).resize((384, 1024)))
save('bark', (trunk*.62+37+noise(1024, 384, 92, 9)[:, :, None]*13)*[1.07, .96, .85])


def mineral(name, shade, contrast, scatter, crack=False):
    s = 1024
    layers = [(5, 8), (17, 5), (42, 4), (131, 6), (290, 7)]
    n = sum(noise(s, s, k)*f for k, f in layers) + rng.normal(0, 10, (s, s))
    im = Image.fromarray(np.uint8(np.clip(np.array(shade)+contrast*n[:, :, None], 0, 255)))
    d = ImageDraw.Draw(im, 'RGBA')
    for i in range(scatter):
        x, y = rand.randrange(s), rand.randrange(s)
        v = U(.4, 1.95)
        bright = rand.random() < .48
        d.ellipse((x-v, y-v*.75, x+v, y+v*.75),
                  (245, 235, 217, rand.randint(35, 104)) if bright else (47, 35, 25, rand.randint(38, 128)))
    if crack:
        for _ in range(4):
            a, x, y = U(-pi, pi), U(230, 880), U(210, 756)
            for i in range(rand.randint(16, 54)):
                a += U(-.81, .81)
                x1, y1 = x+math.cos(a)*U(3, 14), y+math.sin(a)*U(3, 14)
                d.line((x, y, x1, y1), (62, 48, 37, 90), 2)
                d.line((x+2, y, x1+2, y1), (255, 242, 219, 54))
                x, y = x1, y1
    save(name, im)


mineral('aggregate', (171, 159, 138), 1.28, 79000, True)
mineral('loam', (126, 96, 70), 1.44, 51000)
mineral('lime', (230, 228, 220), .75, 6600)
mineral('chalk', (211, 180, 134), 1.82, 24500)
grain = noise(768, 768, 6, 237)*14+noise(768, 768, 12, 74)*10+noise(768, 768, 12, 9)*7
save('wood', (grain+153)[:, :, None]*[1., .784, .643])


def paving():
    im = Image.new('RGB', (1024, 1024), '#796E58')
    d = ImageDraw.Draw(im)
    for j in range(16):
        for i in range(-1, 8):
            x, y = i*128+(64 if j % 2 else 0), j*64
            c = np.array(rand.choice([(161, 116, 88), (165, 117, 93), (176, 127, 101),
                                      (189, 148, 124), (149, 111, 92), (174, 141, 111)]))
            d.rounded_rectangle((x+1, y+1, x+126, y+62), radius=4, fill=tuple(c), outline=(191, 157, 134), width=2)
    cloud = noise(1024, 1024, 7)
    moss = np.clip(cloud*.49+noise(1024, 1024, 48)*.12, 0, .78)
    grit = rng.normal(0, 14, moss.shape)+noise(1024, 1024, 43)*5
    save('brick', np.array(im)*(1-moss[:, :, None]) + moss[:, :, None]*[120, 130, 72]+grit[:, :, None])


paving()


def branch_map(name, hedge=False, feathery=False):
    size = 768
    im = Image.new('RGBA', (size, size), (77, 107, 39, 0))
    d = ImageDraw.Draw(im)
    def leaf(x, y, angle, length, width, brightness):
        dx, dy = length*math.cos(angle), length*math.sin(angle)
        hue = U(-8, 8)
        tint = np.array([90+hue, 129+hue, 49+hue]) if not hedge else np.array([69+hue, 105+hue, 52+hue])
        def pt(t, w):
            return (x+dx*t-dy/length*w, y+dy*t+dx/length*w)
        for side in (-1, 1):
            color = np.uint8(np.clip(tint*brightness*(1+.087*side), 0, 255))
            d.polygon([pt(0, 0), pt(.22, side*width*.77), pt(.47, side*width),
                       pt(.75, side*width*.59), pt(1, 0), pt(.51, -side*.5)], tuple(color))
        d.line([pt(.04, 0), pt(.85, 0)], (151, 165, 80), 1)

    def branch(x, y, angle, length, depth):
        tip = (x+math.cos(angle)*length, y+math.sin(angle)*length)
        d.line((x, y, *tip), (91, 87, 45), 1+depth*2)
        if depth:
            for j, t in enumerate((.34, .51, .73, .95)):
                branch(x+(tip[0]-x)*t, y+(tip[1]-y)*t, angle+(-1)**j*U(.38, 1.09),
                       length*U(.42, .65), depth-1)
        else:
            for i in range(8 if feathery else 6):
                t = (i+.4)/8 if feathery else (i+.33)/6
                for side in (-1, 1):
                    leaf(x+(tip[0]-x)*t, y+(tip[1]-y)*t, angle+side*U(.57, 1.5),
                         U(16, 34) if feathery else U(19, 47), U(1.9, 5.1) if feathery else U(5, 13),
                         U(.73, 1.48)*(.79+.35*(1-y/size)))
    for base in ([-1.43, -1.95, -1.03, -2.37, -.81] if hedge else [-1.62, -2.16, -1.03]):
        branch(384, 752, base, U(287, 357), 2)
    arr=np.array(im)
    arr[:, :, :3]=np.uint8(np.clip(arr[:, :, :3].astype(float)+rng.normal(0,5,(size,size,1)),0,255))
    arr[:3, :, 3]=0
    arr[:, :3, 3]=0
    arr[:, -3:, 3]=0
    save(name, Image.fromarray(arr).resize((512, 512), Image.Resampling.LANCZOS), 'png')


branch_map('foliage')
branch_map('shrub', hedge=True)
branch_map('jacaranda', feathery=True)


def palm_leaf():
    im=Image.new('RGBA',(512,1024),(100,120,47,0))
    d=ImageDraw.Draw(im)
    for i in range(50):
        y=35+i*19
        for s in (-1,1):
            l=(1-abs((y-512)/580)**2)**.74*U(181,243)*s
            h=U(14,52)-33
            color=(rand.randint(62,111),rand.randint(105,151),rand.randint(45,69),255)
            d.polygon([(256,y),(256+l*.34,y+h-46),(256+l,y+h-89),
                       (256+l*.49,y+h-28),(256,y+12)],color)
    d.polygon([(250,1024),(256,8),(263,1024)],(161,158,81))
    save('palm',im,'png')


palm_leaf()
grass=Image.new('RGBA',(512,256),(94,135,50,0))
brush=ImageDraw.Draw(grass)
for i in range(305):
    x=U(19,493)
    h=U(32,225)*(1-.49*abs(x-256)/256)
    t=U(-45,45)
    c=U(.71,1.44)
    brush.polygon([(x-3,256),(x+3,256),(x+.47*t,256-.72*h),(x+t,256-h),(x+.47*t-4,256-.71*h)],
                  (int(c*101),int(c*148),int(c*49)))
save('tuft',grass,'png')


def sky():
    h,w=1024,2048
    lat=(.5-np.arange(h)[:,None]/h)*pi
    lon=np.arange(w)[None,:]/w*2*pi
    up=np.broadcast_to(np.sin(lat),(h,w))
    coords=np.array([np.cos(lon)*np.cos(lat),np.sin(lon)*np.cos(lat),up])
    t=np.clip(up**2+.97*up,0,1)**.45
    col=np.array([222,232,238])*(1-t[:,:,None])+np.array([78,143,204])*t[:,:,None]
    cloud=np.zeros_like(t)
    for ix,scale in enumerate((4.5,10,22,47,89,179)):
        cloud+=ndimage.map_coordinates(rng.normal(size=(48,48,48)),coords*scale+22,order=2,mode='grid-wrap')*(.61**ix)
    opacity=np.clip((cloud+.034)*.87,0,1)*np.clip(up/.125,0,1)
    tint=np.array([229,234,240])+np.clip(cloud*12,-30,22)[:,:,None]
    col=col+(tint-col)*opacity[:,:,None]
    haze=np.clip((.03-up)*8,0,1)[:,:,None]
    save('april',col*(1-haze)+np.array([201,209,198])*haze)


sky()
print('Local maps:',len(list(OUT.iterdir())))
