# -*- coding: utf-8 -*-
import sys, os, math, json, subprocess
from PIL import Image
import numpy as np
from engine import *
from art import *
import scenes as S

TL = json.load(open('build/timeline.json'))
TOTAL = TL['total']
NF = int(round(TOTAL * FPS))
CUTS = [a for a, b, f in S.SCENES[1:]]
BIG = {7.49, 22.70, 28.68, 33.90, 10.01}

def transition(c, gt):
    amp = 0.0
    for cut in CUTS:
        d = gt - cut
        if -0.04 <= d < 0.24:
            amp = max(amp, (1 - clamp(d / 0.24)) ** 1.7)
    if amp > 0:
        wash(c, (255, 255, 255), 0.42 * amp)
    return amp

def ca_at(gt):
    a = 0.0
    for cut in CUTS:
        d = gt - cut
        if -0.05 <= d < 0.30:
            a = max(a, (1 - clamp(d / 0.30)) ** 1.5 * (16 if cut in BIG else 9))
    return a

def render_frame(i):
    gt = i / FPS
    c = Canvas()
    fn, lt, dur = S.scene_at(gt)
    fn(c, lt, gt, dur)
    transition(c, gt)
    arr = c.finish(grain=0.05, vig=0.5, ca=ca_at(gt), seed=i)
    return arr.tobytes()

def preview(times, outdir='build/prev'):
    os.makedirs(outdir, exist_ok=True)
    ims = []
    for t in times:
        i = int(round(t * FPS))
        arr = np.frombuffer(render_frame(i), np.uint8).reshape(H, W, 3)
        im = Image.fromarray(arr); im.save(f'{outdir}/f{t:05.2f}.png'); ims.append(im)
    if ims:
        cols = 6; rows = (len(ims) + cols - 1) // cols
        tw, th = 234, 416
        sheet = Image.new('RGB', (cols * tw, rows * th), (0, 0, 0))
        for k, im in enumerate(ims):
            sheet.paste(im.resize((tw, th), Image.LANCZOS), ((k % cols) * tw, (k // cols) * th))
        sheet.save(f'{outdir}/sheet.png')
    print('done', len(ims))


def render_all(out='out/tiktok_vertical.mp4', workers=0):
    from multiprocessing import Pool
    import subprocess, sys
    cmd = ['.venv/bin/ffmpeg', '-y', '-hide_banner', '-loglevel', 'error',
           '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-s', f'{W}x{H}', '-r', str(FPS), '-i', '-',
           '-i', 'build/mix.wav',
           '-c:v', 'libx264', '-preset', 'fast', '-crf', '20', '-pix_fmt', 'yuv420p',
           '-profile:v', 'high', '-level', '4.1', '-g', '60', '-bf', '2',
           '-c:a', 'aac', '-b:a', '192k', '-ar', '48000', '-ac', '2',
           '-movflags', '+faststart', '-shortest', out]
    p = subprocess.Popen(cmd, stdin=subprocess.PIPE)
    if workers <= 1:
        # последовательный рендер в пайп: память не растёт, рендер и энкод идут параллельно
        for i in range(NF):
            p.stdin.write(render_frame(i))
            if i % 60 == 0:
                print(f'{i}/{NF}', flush=True)
    else:
        with Pool(workers) as pool:
            for i, buf in enumerate(pool.imap(render_frame, range(NF), chunksize=2)):
                p.stdin.write(buf)
                if i % 60 == 0:
                    print(f'{i}/{NF}', flush=True)
    p.stdin.close(); p.wait()
    print('done', out)

if __name__ == '__main__':
    if len(sys.argv) > 1 and sys.argv[1] == 'all':
        render_all(); sys.exit(0)
    if len(sys.argv) > 1 and sys.argv[1] == 'preview':
        times = [float(x) for x in sys.argv[2:]] or [0.4, 1.0, 2.4, 3.6, 5.2, 6.9, 9.0, 11.5, 13.9, 15.6, 19.6, 21.9, 24.2, 27.9, 30.9, 34.9, 37.3, 39.2]
        preview(times)
