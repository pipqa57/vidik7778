# -*- coding: utf-8 -*-
"""Библиотека визуальных элементов: персонаж, карточки ленты, частицы, фоны."""
import math, random
from engine import *

def SC(x, y): return (x - W / 2, y - H / 2)     # экранные px → мировые

def dust(c, cam, t, n=70, seed=1, color=(150, 190, 255), area=(1300, 2400), speed=26, rmax=3.2, alpha=110):
    rng = random.Random(seed)
    for i in range(n):
        x = rng.uniform(-area[0] / 2, area[0] / 2)
        y = rng.uniform(-area[1] / 2, area[1] / 2)
        sp = rng.uniform(0.4, 1.6) * speed
        rr = rng.uniform(0.5, 1.0) * rmax
        yy = ((y - sp * t + area[1] / 2) % area[1]) - area[1] / 2
        xx = x + math.sin(t * 0.4 + i * 1.7) * 14
        a = alpha * rng.uniform(0.25, 1.0) * (0.6 + 0.4 * math.sin(t * 2 + i))
        c.circle(cam, xx, yy, rr, (*color, int(max(0, a))))

def sparks(c, cam, t, n=24, seed=3, color=CYAN, area=(-540, 540, -900, 700)):
    rng = random.Random(seed)
    for i in range(n):
        ph = (t * rng.uniform(0.35, 0.9) + rng.random()) % 1.0
        x = lerp(area[0], area[1], rng.random())
        y = lerp(area[2], area[3], ph)
        a = math.sin(ph * math.pi) * 200
        c.circle(cam, x, y, rng.uniform(1.0, 2.4), (*color, int(max(0, a))))

def glow_orb(c, cam, x, y, r, color, a=0.6, soft=0.55):
    px, py = cam.p(x, y); pr = cam.v(r)
    c.glow_add(px, py, pr * 2.2, color, a, soft=soft)

def wash(c, color, a):
    c.d.rectangle([0, 0, SW, SH], fill=(*color, int(clamp(a) * 255)))

def bars(c, cam, x, y, w, h, n, t, color=CYAN, seed=0, amp=1.0, a=255):
    rng = random.Random(seed)
    for i in range(n):
        bx = x + i * w
        hh = (0.25 + 0.75 * abs(math.sin(t * 9 * rng.uniform(.7, 1.4) + i * 0.9))) * h * amp
        c.rrect(cam, bx, y - hh / 2, w * 0.7, hh, w * 0.35, (*color, a))

# ─── персонаж (силуэт в капюшоне) ─────────────────────────────────────────
def figure(c, cam, x, y, s=1.0, t=0.0, rim=CYAN, rim2=AMBER, rim_a=0.9, phone=True,
           phone_a=1.0, body=(14, 19, 46), flip=False, breathe=1.0):
    f = -1 if flip else 1
    br = (math.sin(t * 1.35) * 3.0 + math.sin(t * 0.62) * 2.2) * breathe
    def P(px, py): return (x + px * s * f, y + (py + br) * s)
    # тень на полу
    x0, y0 = cam.p(x - 210 * s, y - 8 * s); x1, y1 = cam.p(x + 230 * s, y + 30 * s)
    c.d.ellipse([x0, y0, x1, y1], fill=(0, 0, 0, 120))
    # корпус / плечи
    torso = [P(-126, -352), P(-78, -396), P(-16, -412), P(52, -406), P(112, -374),
             P(134, -300), P(128, -170), P(104, -40), P(-104, -40), P(-130, -180)]
    c.poly(cam, torso, (*body, 255))
    # капюшон
    hood = [P(-84, -404), P(-92, -470), P(-56, -520), P(4, -536), P(62, -508),
            P(86, -452), P(76, -398), P(30, -430), P(-34, -428)]
    c.poly(cam, hood, (*body, 255))
    # внутренняя тень капюшона
    hx, hy = cam.p(*P(-8, -462)); hr = cam.v(66 * s)
    c.d.ellipse([hx - hr, hy - hr * 1.06, hx + hr, hy + hr * 1.06], fill=(4, 6, 16, 255))
    # блики: холодный сверху, тёплый от телефона
    c.line(cam, [P(-84, -412), P(-92, -470), P(-56, -518), P(6, -534)], (*rim, int(215 * rim_a)), w=5.5 * s)
    c.line(cam, [P(6, -534), P(62, -506), P(84, -452), P(76, -404)], (*rim, int(90 * rim_a)), w=3.5 * s)
    c.line(cam, [P(-126, -352), P(-130, -200), P(-122, -80)], (int(rim2[0]), int(rim2[1]), int(rim2[2]), int(120 * rim_a)), w=4 * s)
    # глаза-блики
    for ex, ey in ((-30, -470), (22, -468)):
        c.circle(cam, *P(ex, ey), 2.6 * s, (*rim2, int(230 * rim_a)))
    if phone:
        # рука
        c.line(cam, [P(96, -330), P(40, -352), P(-16, -330), P(-40, -300)], (*body, 255), w=30 * s)
        # телефон (наклонный)
        pw, ph = 50 * s, 86 * s
        px, py = P(-64, -352)
        ang = math.radians(14)
        ca, sa = math.cos(ang), math.sin(ang)
        def RP(ox, oy):
            return (px + (ox * ca - oy * sa), py + (ox * sa + oy * ca))
        corners = [RP(-pw / 2, -ph / 2), RP(pw / 2, -ph / 2), RP(pw / 2, ph / 2), RP(-pw / 2, ph / 2)]
        c.d.polygon(corners, fill=(8, 10, 24, 255))
        inner = [RP(-pw / 2 + 5 * s, -ph / 2 + 6 * s), RP(pw / 2 - 5 * s, -ph / 2 + 6 * s),
                 RP(pw / 2 - 5 * s, ph / 2 - 6 * s), RP(-pw / 2 + 5 * s, ph / 2 - 6 * s)]
        cc = (int(210 * phone_a), int(240 * phone_a), 255)
        c.d.polygon(inner, fill=(*cc, 255))
        gx, gy = cam.p(*P(-64, -340))
        c.glow_add(gx, gy, cam.v(300 * s), rim2, 0.42 * phone_a, soft=0.55)
        c.glow_add(gx, gy, cam.v(120 * s), (210, 245, 255), 0.5 * phone_a, soft=0.4)


# ─── бюст в капюшоне (крупный кадр) ───────────────────────────────────────
def bust(c, cam, x, y, s=1.0, t=0.0, rim=CYAN, warm=AMBER, rim_a=1.0, body=(17, 22, 52),
         phone=True, phone_a=1.0, hood=True, breathe=1.0, backlight=0.55):
    br = (math.sin(t * 1.25) * 6.0 + math.sin(t * 0.55) * 4.0) * breathe
    def P(px, py): return (x + px * s, y + (py + br) * s)
    # контровой свет за силуэтом
    c.glow_add(*cam.p(*P(-20, -980)), cam.v(640 * s), VIOLET, backlight * rim_a, soft=0.66)
    c.glow_add(*cam.p(*P(260, -380)), cam.v(360 * s), CYAN, backlight * 0.20 * rim_a, soft=0.76)
    # плечи
    torso = [P(-700, 1000), P(-590, -470), P(-390, -660), P(-190, -782), P(-150, -690),
             P(150, -690), P(196, -782), P(390, -664), P(600, -470), P(700, 1000)]
    c.poly(cam, torso, (*body, 255))
    # затемнение книзу
    c.d.polygon([P(-700, 1000), P(-700, 130), P(-300, 60), P(300, 60), P(700, 130), P(700, 1000)],
                fill=(6, 8, 22, 130))
    # шея
    c.poly(cam, [P(-118, -790), P(118, -790), P(126, -706), P(-126, -706)], (10, 13, 32, 255))
    if hood:
        hood_p = [P(-196, -756), P(-238, -1010), P(-176, -1162), P(-40, -1242),
                  P(120, -1202), P(214, -1072), P(206, -766), P(120, -826), P(-60, -842)]
        c.poly(cam, hood_p, (*body, 255))
        hx, hy = cam.p(*P(-10, -1000)); hr = cam.v(196 * s)
        c.d.ellipse([hx - hr, hy - hr * 1.12, hx + hr, hy + hr * 1.12], fill=(4, 5, 14, 255))
        # контуры капюшона
        c.line(cam, [P(-196, -766), P(-236, -1012), P(-174, -1160), P(-40, -1240)],
               (*rim, int(235 * rim_a)), w=9 * s, cap=False)
        c.line(cam, [P(-40, -1240), P(120, -1200), P(212, -1070), P(206, -770)],
               (*rim, int(150 * rim_a)), w=6 * s, cap=False)
        # тёплый контур от телефона (слева)
        c.line(cam, [P(-196, -770), P(-224, -960), P(-206, -1120)], (*warm, int(120 * rim_a)), w=4 * s, cap=False)
    # контуры плеч
    for w_, a_ in ((11, 22), (6, 55), (3.2, 120)):
        c.line(cam, [P(-190, -782), P(-390, -660), P(-590, -470)], (*rim, int(a_ * rim_a)), w=w_ * s, cap=False)
        c.line(cam, [P(196, -782), P(390, -664), P(600, -470)], (*rim, int(a_ * 0.8 * rim_a)), w=w_ * s, cap=False)
    # лицо
    c.d.ellipse([cam.p(*P(-150, -1120))[0], cam.p(*P(-150, -1120))[1],
                 cam.p(*P(140, -830))[0], cam.p(*P(140, -830))[1]], fill=(7, 9, 22, 255))
    c.line(cam, [P(-134, -1064), P(-148, -1006), P(-138, -956), P(-120, -918)],
           (*warm, int(170 * rim_a)), w=7 * s, cap=False)
    for ex, ey in ((-60, -1000), (52, -998)):
        c.circle(cam, *P(ex, ey), 5.0 * s, (*warm, int(245 * rim_a)))
        c.glow_add(*cam.p(*P(ex, ey)), cam.v(52 * s), warm, 0.55 * rim_a, soft=0.4)
    if phone:
        pw, ph = 92 * s, 158 * s
        px, py = P(-300, -742)
        ang = math.radians(-18)
        ca, sa = math.cos(ang), math.sin(ang)
        def RP(ox, oy):
            return (px + (ox * ca - oy * sa), py + (ox * sa + oy * ca))
        # кисть, держащая телефон
        hxp, hyp = cam.p(px + 6 * s, py + 104 * s)
        hw, hh = cam.v(56 * s), cam.v(86 * s)
        c.d.rounded_rectangle([hxp - hw, hyp - hh, hxp + hw, hyp + hh], radius=cam.v(40 * s),
                              fill=(64, 52, 52, 255))
        c.d.rounded_rectangle([hxp - hw, hyp - hh, hxp + hw, hyp + hh], radius=cam.v(40 * s),
                              outline=(*warm, int(90 * rim_a)), width=max(1, int(cam.v(3 * s))))
        poly = [RP(-pw / 2, -ph / 2), RP(pw / 2, -ph / 2), RP(pw / 2, ph / 2), RP(-pw / 2, ph / 2)]
        c.d.polygon([cam.p(*q) for q in poly], fill=(7, 9, 22, 255))
        cc = (int(215 * phone_a), int(240 * phone_a), 255)
        inner = [RP(-pw / 2 + 9 * s, -ph / 2 + 11 * s), RP(pw / 2 - 9 * s, -ph / 2 + 11 * s),
                 RP(pw / 2 - 9 * s, ph / 2 - 11 * s), RP(-pw / 2 + 9 * s, ph / 2 - 11 * s)]
        c.d.polygon([cam.p(*q) for q in inner], fill=(*cc, 255))
        gx, gy = cam.p(px, py)
        c.glow_add(gx, gy, cam.v(420 * s), warm, 0.40 * phone_a, soft=0.62)
        c.glow_add(gx, gy, cam.v(170 * s), (220, 248, 255), 0.46 * phone_a, soft=0.4)

# ─── карточка ленты ───────────────────────────────────────────────────────
def card(c, cam, x, y, w, h, kind=0, a=255, accent=CYAN, prog=None, glow=0.0, label=None):
    if a <= 3: return
    r = min(w, h) * 0.09
    c.rrect(cam, x, y, w, h, r, (22, 28, 58, a))
    c.rrect(cam, x, y, w, h, r, None, (70, 92, 150, int(a * 0.5)), lw=1.6)
    mh = h * 0.66
    c.rrect(cam, x + w * .045, y + h * .035, w * .91, mh, r * .8, (14, 18, 40, a))
    cx, cy = x + w / 2, y + h * .035 + mh / 2
    if kind == 0:      # абстрактные дуги
        for i in range(3):
            c.d.arc([cam.p(cx - w * .3 + i * w * .04, cy - h * .2)[0], cam.p(cx - w * .3 + i * w * .04, cy - h * .2)[1],
                     cam.p(cx + w * .3 - i * w * .04, cy + h * .18)[0], cam.p(cx + w * .3 - i * w * .04, cy + h * .18)[1]],
                    start=200, end=340, fill=(*accent, int(a * (.5 - .12 * i))), width=int(cam.v(6)))
    elif kind == 1:    # «лицо»
        c.d.ellipse([cam.p(cx - w * .12, cy - h * .2)[0], cam.p(cx - w * .12, cy - h * .2)[1],
                     cam.p(cx + w * .12, cy + h * .04)[0], cam.p(cx + w * .12, cy + h * .04)[1]], fill=(*MAGENTA, int(a * .6)))
        c.d.chord([cam.p(cx - w * .26, cy - h * .02)[0], cam.p(cx - w * .26, cy - h * .02)[1],
                   cam.p(cx + w * .26, cy + h * .34)[0], cam.p(cx + w * .26, cy + h * .34)[1]], 180, 360,
                  fill=(*MAGENTA, int(a * .35)))
    elif kind == 2:    # сетка
        for i in range(3):
            for j in range(2):
                c.rrect(cam, cx - w * .3 + i * w * .22, cy - h * .16 + j * h * .17, w * .17, h * .13, 3,
                        (*accent, int(a * .35)))
    elif kind == 3:    # «текст»
        for i in range(3):
            ww = w * (.55 - .1 * i)
            c.rrect(cam, cx - w * .32, cy - h * .1 + i * h * .09, ww, h * .045, 3, (200, 215, 240, int(a * .55)))
    else:              # глаз
        c.d.ellipse([cam.p(cx - w * .3, cy - h * .09)[0], cam.p(cx - w * .3, cy - h * .09)[1],
                     cam.p(cx + w * .3, cy + h * .09)[0], cam.p(cx + w * .3, cy + h * .09)[1]], fill=(230, 240, 255, int(a * .9)))
        c.d.ellipse([cam.p(cx - w * .07, cy - h * .07)[0], cam.p(cx - w * .07, cy - h * .07)[1],
                     cam.p(cx + w * .07, cy + h * .07)[0], cam.p(cx + w * .07, cy + h * .07)[1]], fill=(*accent, int(a)))
    # аватар + строки
    ay = y + h * .78
    c.d.ellipse([cam.p(x + w * .06, ay - h * .045)[0], cam.p(x + w * .06, ay - h * .045)[1],
                 cam.p(x + w * .06 + h * .09, ay + h * .045)[0], cam.p(x + w * .06 + h * .09, ay + h * .045)[1]],
                fill=(*accent, int(a * .8)))
    c.rrect(cam, x + w * .2, ay - h * .035, w * .42, h * .028, 2, (210, 225, 250, int(a * .7)))
    c.rrect(cam, x + w * .2, ay + h * .012, w * .26, h * .028, 2, (120, 140, 180, int(a * .5)))
    if prog is not None:
        c.rrect(cam, x + w * .045, y + h * .035 + mh - 6, w * .91 * clamp(prog), 5, 2.5, (*accent, int(a * .9)))
    if glow > 0:
        c.glow_add(*cam.p(x + w / 2, y + h / 2), cam.v(max(w, h) * 0.9), accent, glow, soft=0.4)

# ─── глаз-ирис ────────────────────────────────────────────────────────────
def iris(c, cam, x, y, r, t, a=255, hue=CYAN):
    c.d.ellipse([cam.p(x - r, y - r)[0], cam.p(x - r, y - r)[1],
                 cam.p(x + r, y + r)[0], cam.p(x + r, y + r)[1]], fill=(*hue, int(a)))
    for i in range(9):
        ang = t * 0.6 + i * 0.7
        rr = r * (0.35 + 0.55 * ((i * 0.37) % 1.0))
        c.circle(cam, x + math.cos(ang) * rr * .6, y + math.sin(ang) * rr * .6, r * 0.06,
                 (10, 14, 34, int(a * .8)))
    c.d.ellipse([cam.p(x - r * .34, y - r * .34)[0], cam.p(x - r * .34, y - r * .34)[1],
                 cam.p(x + r * .34, y + r * .34)[0], cam.p(x + r * .34, y + r * .34)[1]], fill=(2, 3, 10, int(a)))
    c.glow_add(*cam.p(x, y), cam.v(r * 3.4), hue, 0.55 * a / 255, soft=0.5)

# ─── кинетическая типографика ─────────────────────────────────────────────
def kinetic(c, cam, text, cx, cy, size, t, t0=0.0, stagger=0.035, color=WHITE, color2=None,
            tracking=2, a=255, dx=0.0, glow=0.0, fontname='Unbounded-Black'):
    color2 = color2 or color
    n = len(text)
    total = sum(font(fontname, size).getlength(ch) for ch in text) + tracking * (n - 1)
    x = cx - total / 2 + dx
    for i, ch in enumerate(text):
        wch = font(fontname, size).getlength(ch)
        p = clamp((t - t0 - i * stagger) / 0.42)
        if p > 0:
            e = back(p, 2.4)
            al = clamp(p * 2.2)
            col = lerpc(color, color2, i / max(1, n - 1))
            c.text(cam, x + wch / 2, cy + (1 - e) * 26, ch, fontname, size * (0.72 + 0.28 * e),
                   (*col, int(a * al)), anchor='mm')
            if glow > 0:
                c.glow_add(*cam.p(x + wch / 2, cy), cam.v(size * 1.5), col, glow * al, soft=0.55)
        x += wch + tracking

def label_chip(c, cam, x, y, text, size=22, color=CYAN, a=255, pad=18):
    wdt = tw(text, 'Montserrat-SemiBold', size) + pad * 2
    c.rrect(cam, x - wdt / 2, y - size * 0.85, wdt, size * 1.7, size * 0.85, (*color, int(a * .14)))
    c.rrect(cam, x - wdt / 2, y - size * 0.85, wdt, size * 1.7, size * 0.85, None, (*color, int(a * .55)), lw=2)
    c.text(cam, x, y + 1, text, 'Montserrat-SemiBold', size, (*color, int(a * .95)), anchor='mm')


# ─── палец (капсула с наклоном, ногтем и тенью) ───────────────────────────
def finger(c, cam, x, y, w=112, h=330, ang=-11, tint=(238, 202, 174), a=255):
    ca, sa = math.cos(math.radians(ang)), math.sin(math.radians(ang))
    def R(ox, oy): return (x + ox * ca - oy * sa, y + ox * sa + oy * ca)
    hw = w / 2
    pts = []
    # левая сторона снизу вверх
    for i in range(9):
        t = i / 8
        pts.append(R(-hw, -h * 0.35 + t * (h * 0.35 - hw)))
    # верхняя дуга
    for i in range(13):
        th = math.pi + i * math.pi / 12
        pts.append(R(math.cos(th) * hw, -h * 0.35 + math.sin(th) * hw))
    # правая сторона сверху вниз
    for i in range(9):
        t = i / 8
        pts.append(R(hw, -h * 0.35 + hw + t * (h * 0.35 - hw)))
    # низ
    for i in range(9):
        th = i * math.pi / 8
        pts.append(R(math.cos(th) * hw, h * 0.35 + math.sin(th) * hw * 0.4))
    c.d.polygon([cam.p(*q) for q in pts], fill=(*tint, a))
    c.d.line([cam.p(*q) for q in pts] + [cam.p(*pts[0])], fill=(255, 232, 210, 95),
             width=max(1, int(cam.v(2.5))))
    # ноготь
    nx, ny = R(0, -h * 0.35 + hw * 0.55)
    nw, nh = cam.v(hw * 0.52), cam.v(hw * 0.62)
    px, py = cam.p(nx, ny)
    c.d.ellipse([px - nw, py - nh, px + nw, py + nh], fill=(252, 224, 206, 120))
