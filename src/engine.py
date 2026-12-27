# -*- coding: utf-8 -*-
"""Рендер-движок: камера, слои, свечение, типографика, пост-эффекты."""
import math, numpy as np
from PIL import Image, ImageDraw, ImageFont, ImageFilter, ImageChops

W, H = 1080, 1920
FPS = 30
SS = 2
SW, SH = W * SS, H * SS
FDIR = 'assets/fonts'

# ─── палитра ──────────────────────────────────────────────────────────────
INK      = (5, 6, 14)
DEEP     = (10, 13, 36)
NAVY     = (18, 26, 62)
CYAN     = (36, 240, 255)
MAGENTA  = (255, 46, 126)
LIME     = (200, 255, 61)
AMBER    = (255, 179, 92)
WHITE    = (242, 246, 255)
GREY     = (120, 138, 175)
VIOLET   = (128, 92, 255)

def C_(col):
    if col is None: return None
    if isinstance(col, (int, float)): return col
    if len(col) == 3: return (int(col[0]), int(col[1]), int(col[2]))
    return (int(col[0]), int(col[1]), int(col[2]), max(0, min(255, int(col[3]))))

def clamp(v, a=0.0, b=1.0): return a if v < a else (b if v > b else v)
def lerp(a, b, t): return a + (b - a) * t
def lerpc(c1, c2, t):
    t = clamp(t); return tuple(int(lerp(c1[i], c2[i], t)) for i in range(3))
def mix3(c1, c2, c3, t):
    return lerpc(c1, c2, t * 2) if t < 0.5 else lerpc(c2, c3, (t - 0.5) * 2)

# ─── easing ───────────────────────────────────────────────────────────────
def smooth(t): t = clamp(t); return t * t * (3 - 2 * t)
def ease_out(t, p=3): t = clamp(t); return 1 - (1 - t) ** p
def ease_in(t, p=3): t = clamp(t); return t ** p
def ease_io(t): t = clamp(t); return t * t * (3 - 2 * t)
def expo(t): t = clamp(t); return 1.0 if t >= 1 else 1 - 2 ** (-10 * t)
def back(t, s=1.9):
    t = clamp(t) - 1
    return 1 + (s + 1) * t ** 3 + s * t ** 2
def elastic(t):
    t = clamp(t)
    if t in (0.0, 1.0): return t
    return 2 ** (-9 * t) * math.sin((t * 10 - 0.75) * (2 * math.pi / 3)) + 1
def pulse(t, f=1.0, d=0.5):  # затухающий импульс 0..1
    if t < 0: return 0.0
    return math.exp(-t * 6.0 * d) * math.sin(t * 30 * f)

_fc = {}
def font(name, size):
    k = (name, max(4, int(round(size))))
    f = _fc.get(k)
    if f is None:
        f = ImageFont.truetype(f'{FDIR}/{name}.ttf', k[1]); _fc[k] = f
    return f

def tw(text, name, size, tracking=0):
    f = font(name, size)
    if not text: return 0
    if tracking == 0: return f.getlength(text)
    return sum(f.getlength(ch) for ch in text) + tracking * (len(text) - 1)

def fit(text, name, size, maxw, tracking=0):
    while size > 8 and tw(text, name, size, tracking) > maxw:
        size *= 0.96
    return size

_rad = {}
def radial(r, soft=0.55):
    """кэш радиального градиента (L)"""
    k = (int(r), round(soft, 2))
    s = _rad.get(k)
    if s is None:
        if len(_rad) > 400: _rad.clear()
        n = max(4, int(r * 2))
        yy, xx = np.mgrid[0:n, 0:n]
        d = np.sqrt((xx - n / 2 + .5) ** 2 + (yy - n / 2 + .5) ** 2) / (n / 2)
        v = np.clip(1 - d, 0, 1) ** (1.0 / max(soft, .05) * 1.6)
        v = (255 * v).astype(np.uint8)
        s = Image.fromarray(v, 'L'); _rad[k] = s
    return s

_tint = {}
def _tinted(r, color, soft):
    k = (int(r), color, round(soft, 2))
    t = _tint.get(k)
    if t is None:
        if len(_tint) > 400: _tint.clear()
        m = np.array(radial(r, soft), np.float32)[..., None]
        c = np.array(color, np.float32)[None, None, :]
        t = Image.fromarray((m * c / 255.0).astype(np.uint8), 'RGB'); _tint[k] = t
    return t

class Cam:
    """мировая система: центр экрана = (0,0), x∈[-540,540], y∈[-960,960]"""
    def __init__(self, zoom=1.0, cx=0.0, cy=0.0, rot=0.0, sx=0.0, sy=0.0):
        self.zoom, self.cx, self.cy, self.rot = zoom, cx, cy, rot
        self.sx, self.sy = sx, sy
        self._c, self._s = math.cos(rot), math.sin(rot)
    def p(self, x, y):
        dx, dy = (x - self.cx) * self.zoom * SS, (y - self.cy) * self.zoom * SS
        return (SW / 2 + dx * self._c - dy * self._s + self.sx * SS,
                SH / 2 + dx * self._s + dy * self._c + self.sy * SS)
    def v(self, val): return val * self.zoom * SS

class Canvas:
    def __init__(self, base=None):
        self.img = Image.new('RGB', (SW, SH), INK) if base is None else base
        self.d = ImageDraw.Draw(self.img, 'RGBA')
        self.glow = Image.new('RGB', (SW // 2, SH // 2), (0, 0, 0))

    # ── свечение (аддитивный буфер в половинном разрешении) ────────────────
    def glow_add(self, x, y, r, color, a=1.0, soft=0.55):
        r = max(3, min(int(r), 1400))      # потолок радиуса
        hs = max(2, int(round(r / 2 / 8) * 8))  # бакетинг — кэш не разрастается
        col = tuple(int(round(c / 16) * 16) for c in color)
        sp = _tinted(hs, tuple(int(c * clamp(a)) for c in col), soft)
        gx, gy = int(x / 2 - hs / 2), int(y / 2 - hs / 2)
        bx0, by0 = max(0, gx), max(0, gy)
        bx1, by1 = min(self.glow.width, gx + sp.width), min(self.glow.height, gy + sp.height)
        if bx1 <= bx0 or by1 <= by0: return
        crop = self.glow.crop((bx0, by0, bx1, by1))
        sub = sp.crop((bx0 - gx, by0 - gy, bx1 - gx, by1 - gy))
        self.glow.paste(ImageChops.add(crop, sub), (bx0, by0))

    # ── примитивы (экранные, в px SS) ─────────────────────────────────────
    def circle(self, cam, x, y, r, fill, glow=None, ga=0.0):
        px, py = cam.p(x, y); pr = cam.v(r)
        if pr < 0.5: return
        self.d.ellipse([px - pr, py - pr, px + pr, py + pr], fill=C_(fill))
        if glow and ga > 0: self.glow_add(px, py, pr * 3.2, glow, ga)

    def ring(self, cam, x, y, r, w, color, glow=None, ga=0.0):
        px, py = cam.p(x, y); pr = max(0.5, cam.v(r)); pw = max(1, cam.v(w))
        self.d.ellipse([px - pr, py - pr, px + pr, py + pr], outline=C_(color), width=int(pw))
        if glow and ga > 0: self.glow_add(px, py, pr * 2.6 + pw, glow, ga, soft=0.3)

    def poly(self, cam, pts, fill, outline=None, w=1):
        p = [cam.p(x, y) for x, y in pts]
        self.d.polygon(p, fill=C_(fill))
        if outline: self.d.line(p + [p[0]], fill=C_(outline), width=max(1, int(cam.v(w))), joint='curve')

    def rrect(self, cam, x, y, w, h, rad, fill, outline=None, lw=1):
        px, py = cam.p(x, y); pw, ph = cam.v(w), cam.v(h); pr = cam.v(rad)
        self.d.rounded_rectangle([px, py, px + pw, py + ph], radius=pr, fill=C_(fill),
                                 outline=C_(outline), width=max(1, int(cam.v(lw))))

    def line(self, cam, pts, color, w=2, cap=True):
        p = [cam.p(x, y) for x, y in pts]
        self.d.line(p, fill=C_(color), width=max(1, int(cam.v(w))), joint='curve')
        if cap:
            for q in (p[0], p[-1]):
                r = max(0.5, cam.v(w) / 2)
                self.d.ellipse([q[0] - r, q[1] - r, q[0] + r, q[1] + r], fill=C_(color))

    # ── текст ─────────────────────────────────────────────────────────────
    def text(self, cam, x, y, s, name, size, fill, anchor='mm', tracking=0, glow=None, ga=0.0,
             stroke_w=0, stroke_fill=None):
        px, py = cam.p(x, y); ps = cam.v(size)
        f = font(name, ps)
        sw = int(cam.v(stroke_w)) if stroke_w else 0
        if tracking == 0:
            self.d.text((px, py), s, font=f, fill=C_(fill), anchor=anchor,
                        stroke_width=sw, stroke_fill=C_(stroke_fill) if stroke_fill else None)
        else:
            total = tw(s, name, ps, cam.v(tracking))
            ax = {'l': 0, 'm': -0.5, 'r': -1}[anchor[0]]
            cy = {'t': 0, 'm': -0.5, 'b': -1, 's': -0.8}[anchor[1]]
            h = ps
            x0 = px + ax * total; y0 = py + cy * h
            cx = x0
            for ch in s:
                self.d.text((cx, y0), ch, font=f, fill=C_(fill), anchor='lt')
                cx += f.getlength(ch) + cam.v(tracking)
        if glow and ga > 0:
            self.glow_add(px, py, tw(s, name, ps) * 0.6 + ps, glow, ga, soft=0.5)

    def glyphs(self, cam, gl, default_anchor='mm'):
        """gl: [(ch, x, y, size, color, alpha, dy)] в мировых координатах"""
        for ch, x, y, size, color, alpha, dy in gl:
            if ch == ' ': continue
            a = clamp(alpha)
            if a <= 0.01: continue
            px, py = cam.p(x, y + dy); ps = max(4, cam.v(size))
            col = C_((color[0], color[1], color[2], int(255 * a)))
            self.d.text((px, py), ch, font=font('Unbounded-Black', ps), fill=col, anchor=default_anchor)

    # ── финал ─────────────────────────────────────────────────────────────
    def finish(self, grain=0.045, vig=0.55, bloom=1.0, ca=0.0, seed=0):
        img = self.img.resize((W, H), Image.LANCZOS)
        g = self.glow.filter(ImageFilter.GaussianBlur(7)).resize((W, H), Image.BILINEAR)
        img = ImageChops.add(img, g)
        a = np.asarray(img, np.float32)
        if bloom != 1.0: a *= bloom
        # хроматическая аберрация
        if abs(ca) > 0.2:
            sh = int(round(ca))
            a[..., 0] = np.roll(a[..., 0], sh, axis=1)
            a[..., 2] = np.roll(a[..., 2], -sh, axis=1)
        # виньетка
        if vig > 0:
            a *= VIGNETTE(vig)
        # зерно
        if grain > 0:
            a += GRAIN(seed) * (grain * 255)
        return np.clip(a, 0, 255).astype(np.uint8)

_vig_cache = {}
def VIGNETTE(strength):
    k = round(strength, 2)
    m = _vig_cache.get(k)
    if m is None:
        yy, xx = np.mgrid[0:H, 0:W].astype(np.float32)
        dx = (xx - W / 2) / (W / 2); dy = (yy - H / 2) / (H / 2)
        d = np.sqrt(dx ** 2 + dy ** 2) / 1.35
        m = (1 - strength * np.clip(d, 0, 1) ** 2)[..., None]
        _vig_cache[k] = m
    return m

_grain = {}
def GRAIN(seed):
    k = int(seed) % 6
    g = _grain.get(k)
    if g is None:
        rng = np.random.default_rng(1234 + k)
        g = (rng.normal(0, 1, (H, W, 1)).astype(np.float32))
        _grain[k] = g
    return g

# ─── фоновые утилиты ──────────────────────────────────────────────────────
def vgrad(c1, c2, y0=0.0, y1=1.0):
    yy = np.linspace(0, 1, SH, dtype=np.float32)[:, None, None]
    t = np.clip((yy - y0) / max(1e-6, (y1 - y0)), 0, 1)
    c1 = np.array(c1, np.float32); c2 = np.array(c2, np.float32)
    a = c1[None, None, :] * (1 - t) + c2[None, None, :] * t
    a = np.repeat(a, SW, axis=1)
    return Image.fromarray(a.astype(np.uint8), 'RGB')

def hgrad(c1, c2):
    xx = np.linspace(0, 1, SW, dtype=np.float32)[None, :, None]
    c1 = np.array(c1, np.float32); c2 = np.array(c2, np.float32)
    a = c1[None, None, :] * (1 - xx) + c2[None, None, :] * xx
    a = np.repeat(a, SH, axis=0)
    return Image.fromarray(a.astype(np.uint8), 'RGB')

def disc(cam, c, x, y, r, color):
    c.circle(cam, x, y, r, color)

def noise_field(seed=0, octaves=3, size=64):
    rng = np.random.default_rng(seed)
    acc = np.zeros((size, size), np.float32)
    amp = 1.0
    for o in range(octaves):
        n = size // (2 ** o)
        g = rng.random((max(2, n), max(2, n))).astype(np.float32)
        img = Image.fromarray((g * 255).astype(np.uint8)).resize((size, size), Image.BICUBIC)
        acc += np.asarray(img, np.float32) / 255 * amp; amp *= 0.5
    acc = (acc - acc.min()) / (acc.ptp() + 1e-6)
    return acc
