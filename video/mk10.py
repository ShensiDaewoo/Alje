# 영상의 「허가서 한 장」 그림(img/10.jpg): 앱이 그리는 합성 견본 허가서를 책상 빛 바탕 위에 놓는다. 실제 서류가 아니다.
from PIL import Image, ImageFilter, ImageDraw
import os
D = os.path.dirname(os.path.abspath(__file__))
W, H = 1920, 1080
bg = Image.new('RGB', (W, H)); px = bg.load()
for y in range(H):
    for x in range(0, W):
        t = (y / H) * 0.75 + (x / W) * 0.25
        px[x, y] = (int(228 - 34 * t), int(238 - 22 * t), int(240 - 20 * t))
paper = Image.open(D + '/img/permit-sample.png').convert('RGBA')
k = 940 / paper.height; paper = paper.resize((int(paper.width * k), 940), Image.LANCZOS)
pad = 120; lay = Image.new('RGBA', (paper.width + pad * 2, paper.height + pad * 2), (0, 0, 0, 0))
sh = Image.new('RGBA', lay.size, (0, 0, 0, 0)); ImageDraw.Draw(sh).rectangle([pad + 10, pad + 26, pad + paper.width + 10, pad + paper.height + 26], fill=(20, 60, 75, 120))
sh = sh.filter(ImageFilter.GaussianBlur(28)); lay = Image.alpha_composite(lay, sh); lay.paste(paper, (pad, pad), paper)
lay = lay.rotate(4.5, resample=Image.BICUBIC, expand=True)
bg.paste(lay, ((W - lay.width) // 2 + 250, (H - lay.height) // 2 + 30), lay)
bg.save(D + '/img/10.jpg', quality=93); print('img/10.jpg', bg.size)
