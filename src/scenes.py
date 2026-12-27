# -*- coding: utf-8 -*-
import json, math, random
from engine import *
from art import *
from PIL import Image, ImageDraw

TL = json.load(open('build/timeline.json'))
CLIPS = TL['clips']
TOTAL = TL['total']
FLAT = Cam()

# ─── субтитры ─────────────────────────────────────────────────────────────
def caption(c, gt, y=1332, size=52, maxw=868):
    for cl in CLIPS:
        if gt < cl['t0'] - 0.04 or gt > cl['t1'] + 0.55: continue
        words = cl['words']
        sp = size * 0.28
        lines, cur, curw = [], [], 0.0
        for w in words:
            ww = tw(w['w'], 'Montserrat-Black', size)
            if curw + ww + (sp if cur else 0) > maxw and cur:
                lines.append(cur); cur, curw = [], 0.0
            cur.append((w, ww)); curw += ww + sp
        if cur: lines.append(cur)
        lh = size * 1.30
        block_h = lh * len(lines)
        y0 = (y - H / 2) - block_h / 2 + lh / 2          # мировые координаты
        out_a = clamp(1 - (gt - cl['t1'] - 0.18) / 0.32)
        # мягкая тень под текстом
        c.rrect(FLAT, -maxw / 2 - 10, y0 - lh * 0.55, maxw + 20, block_h + lh * 0.1, 24,
                (2, 3, 10, int(70 * out_a)))
        for li, line in enumerate(lines):
            lw = sum(x[1] for x in line) + sp * (len(line) - 1)
            x = -lw / 2
            yy = y0 + li * lh
            for w, ww in line:
                p = clamp((gt - w['t0']) / 0.14)
                spoken = gt >= w['t0'] - 0.02
                al = (clamp(0.26 + 0.74 * p) if spoken else 0.20) * out_a
                sc = 1.0 + 0.15 * (1 - ease_out(p, 2)) if spoken else 1.0
                col = LIME if w['em'] else WHITE
                c.text(FLAT, x + ww / 2, yy - (1 - ease_out(p, 2)) * 12, w['w'], 'Montserrat-Black',
                       size * sc, (*col, int(255 * al)), anchor='mm', stroke_w=4.5,
                       stroke_fill=(2, 3, 10, int(205 * al)))
                if w['em'] and spoken:
                    c.rrect(FLAT, x + 2, yy + size * 0.56, ww - 4, 5, 2.5, (*LIME, int(210 * al)))
                x += ww + sp
        return

def scene_at(gt):
    for (a, b, fn) in SCENES:
        if a <= gt < b: return fn, gt - a, b - a
    return SCENES[-1][2], gt - SCENES[-1][0], SCENES[-1][1] - SCENES[-1][0]

def grid_tex(c, cam, t, color=(90, 120, 190), step=90, a=16, drift=0.0):
    for i in range(-7, 8):
        x = i * step + (t * drift % step)
        for j in range(-12, 13):
            y = j * step
            c.circle(cam, x, y, 1.6, (*color, a))

# ═══ 1. HOOK ══════════════════════════════════════════════════════════════
def s_hook(c, lt, gt, dur):
    c.img.paste(vgrad((2, 3, 9), (13, 16, 42), 0, 1.1), (0, 0))
    cam = Cam(zoom=1.0 + 0.06 * ease_out(lt / dur), sx=math.sin(lt * 47) * 5 * max(0, 0.3 - lt),
              sy=math.cos(lt * 39) * 5 * max(0, 0.3 - lt))
    glow_orb(c, cam, -60, -260, 460, VIOLET, 0.42 + 0.10 * math.sin(lt * 7), soft=0.75)
    glow_orb(c, cam, 220, 300, 340, MAGENTA, 0.26 + 0.08 * math.sin(lt * 5 + 1), soft=0.75)
    grid_tex(c, cam, gt, a=18)
    dust(c, cam, gt, 60, seed=5, alpha=100)
    for t0, col in ((0.00, CYAN), (0.62, MAGENTA)):
        p = clamp((lt - t0) / 0.8)
        if 0 < p < 1:
            r = 80 + 1020 * expo(p)
            c.ring(cam, 0, -80, r, 12 * (1 - p) + 1.5, (*col, int(240 * (1 - p) ** 1.4)))
            c.ring(cam, 0, -80, r * 0.74, 5 * (1 - p) + 1, (*WHITE, int(160 * (1 - p) ** 2)))
    rng = random.Random(int(lt * 30))
    for i in range(8):
        if rng.random() < 0.6:
            yy = rng.uniform(-900, 820); hh = rng.uniform(2, 10)
            c.d.rectangle([cam.p(-600, yy)[0], cam.p(-600, yy)[1], cam.p(600, yy + hh)[0], cam.p(600, yy + hh)[1]],
                          fill=(*CYAN, rng.randint(18, 60)))
    size1 = 236
    size2 = fit('ЛИСТАЙ.', 'Unbounded-Black', 214, 900, tracking=4)
    glitch = max(0.0, 1 - lt / 0.5) + (0.5 if 0.58 < lt < 0.72 else 0)
    for off, col in ((-10 * glitch, MAGENTA), (10 * glitch, CYAN)):
        if glitch > 0.02:
            kinetic(c, cam, 'НЕ', 0, -352, size1, lt, 0.0, 0.05, col, col, tracking=16, a=int(150 * glitch))
            kinetic(c, cam, 'ЛИСТАЙ.', 0, -105, size2, lt, 0.14, 0.045, col, col, tracking=4, a=int(150 * glitch), dx=off)
    kinetic(c, cam, 'НЕ', 0, -352, size1, lt, 0.0, 0.05, WHITE, WHITE, tracking=16, glow=0.5)
    kinetic(c, cam, 'ЛИСТАЙ.', 0, -105, size2, lt, 0.14, 0.045, CYAN, MAGENTA, tracking=4, glow=0.4)
    if lt > 0.75:
        p = clamp((lt - 0.75) / 0.3)
        label_chip(c, cam, 0, 210, 'ТЫ  ЗДЕСЬ  НЕ  СЛУЧАЙНО', 24, LIME, int(240 * p))
    caption(c, gt)

# ═══ 2. КОМНАТА ═══════════════════════════════════════════════════════════
def s_room(c, lt, gt, dur):
    k = lt / dur
    cam = Cam(zoom=1.05 + 0.11 * ease_io(k), cx=lerp(-30, 35, ease_io(k)), cy=lerp(30, -30, ease_io(k)))
    c.img.paste(vgrad((4, 5, 14), (14, 19, 48), 0, 1.15), (0, 0))
    wx, wy, ww, wh = 250, -800, 330, 440
    c.rrect(cam, wx, wy, ww, wh, 16, (7, 10, 28, 255))
    rng = random.Random(7)
    for i in range(52):
        px = wx + 12 + rng.uniform(0, ww - 24); py = wy + 12 + rng.uniform(0, wh - 24)
        c.circle(cam, px, py, rng.uniform(1.0, 2.3), (255, 205, 140, rng.randint(50, 210)))
    c.rrect(cam, wx, wy, ww, wh, 16, None, (80, 100, 155, 110), lw=2)
    c.d.rectangle([cam.p(wx + ww / 2 - 1, wy)[0], cam.p(wx + ww / 2 - 1, wy)[1],
                   cam.p(wx + ww / 2 + 1, wy + wh)[0], cam.p(wx + ww / 2 + 1, wy + wh)[1]], fill=(7, 10, 28, 255))
    glow_orb(c, cam, 60, -520, 380, VIOLET, 0.26, soft=0.8)
    # «наблюдатель» в глубине кадра
    obx, oby, obr = -170, -470, 230
    c.ring(cam, obx, oby, obr, 2.5, (*CYAN, 34))
    c.ring(cam, obx, oby, obr * 1.22, 1.6, (*CYAN, 20))
    for k in range(10):
        a = gt * 0.5 + k * 0.63
        c.circle(cam, obx + math.cos(a) * obr * 0.62, oby + math.sin(a) * obr * 0.62, 4, (*CYAN, 26))
    c.circle(cam, obx, oby, obr * 0.34, (*CYAN, 30))
    c.circle(cam, obx, oby, obr * 0.13, (*CYAN, 60))
    grid_tex(c, cam, gt, a=11, step=112)
    rng = random.Random(3)
    for i in range(8):
        bx = [-500, -420, 360, 460, -520, 500, -380, 430][i]
        by = rng.uniform(-880, 560); sp = rng.uniform(12, 26); ph = rng.uniform(0, 6)
        y = ((by - sp * gt + 1000) % 1950) - 975
        x = bx + math.sin(gt * 0.5 + ph) * 16
        cw = rng.uniform(92, 126); chh = cw * 1.44
        card(c, cam, x, y, cw, chh, kind=i % 5, a=int(rng.uniform(50, 105)),
             accent=[CYAN, MAGENTA, VIOLET][i % 3], prog=rng.random())
    bust(c, cam, -30, 470, s=0.60, t=gt, rim=CYAN, warm=AMBER, rim_a=1.0)
    dust(c, cam, gt, 55, seed=11, color=(190, 220, 255), alpha=85)
    caption(c, gt)

# ═══ 3. ВЫБОР ═════════════════════════════════════════════════════════════
def _thumb_pos(lt):
    p = ease_io(clamp(lt / 1.7))
    y = lerp(940, 40, p) + math.sin(lt * 3.1) * 10
    x = lerp(250, 30, ease_out(clamp(lt / 2.0))) + math.sin(lt * 2.3) * 26
    if lt > 2.35:
        x = 30 + 180 * ease_io(clamp((lt - 2.35) / 0.5))
    return x, y

def s_choice(c, lt, gt, dur):
    c.img.paste(vgrad((5, 7, 19), (12, 16, 42)), (0, 0))
    cam = Cam(zoom=1.0 + 0.02 * math.sin(lt * 2))
    glow_orb(c, cam, 0, -100, 520, VIOLET, 0.22, soft=0.8)
    grid_tex(c, cam, gt, a=14)
    rng = random.Random(9)
    timer_on = lt > 3.02
    fade_cards = 1 - clamp((lt - 3.02) / 0.35)
    px_, py_ = _thumb_pos(lt)
    for i in range(6):
        seed = rng.random()
        y = -1000 + ((i * 440 + lt * 110) % 2100)
        side = 1 if i % 2 == 0 else -1
        dist = math.hypot(px_ - 0, py_ - y)
        k = clamp(1 - dist / 680)
        dodge = side * 250 * ease_out(k, 2)
        w = 430; h = 580
        card(c, cam, -w / 2 + dodge * 0.42 + math.sin(gt * 1.1 + seed * 6) * 8, y - h / 2, w, h,
             kind=i % 5, a=int((60 + 120 * (1 - k)) * fade_cards),
             accent=[CYAN, LIME, MAGENTA][i % 3], prog=(0.3 + 0.6 * ((lt * 0.22 + seed) % 1)),
             glow=0.16 * k * fade_cards)
    if lt < 3.0:
        tx, ty = _thumb_pos(lt)
        c.glow_add(*cam.p(tx, ty - 60), cam.v(360), AMBER, 0.28, soft=0.62)
        finger(c, cam, tx, ty + 330, w=132, h=980, ang=-9)
    if timer_on:
        p = lt - 3.02
        n = max(1, 3 - int(p / 0.44))
        sub = (p % 0.44) / 0.44
        z = 1.0 + 0.28 * (1 - ease_out(sub, 3))
        col = lerpc(CYAN, MAGENTA, 1 - n / 3)
        c.glow_add(*cam.p(0, -60), cam.v(820), col, 0.5 * (1 - sub * 0.5), soft=0.5)
        c.ring(cam, 0, -60, 320 * (0.92 + 0.08 * sub), 7, (*col, int(120 + 110 * (1 - sub))))
        c.ring(cam, 0, -60, 210 + 260 * ease_out(sub, 2), 4, (*col, int(200 * (1 - sub))))
        c.text(cam, 0, -60, str(n), 'Unbounded-Black', 440 * z, (*col, 255), anchor='mm')
        for i in range(3):
            xx = -130 + i * 130
            on = i >= n - 1
            c.circle(cam, xx, 360, 17, (*col, 255) if on else (80, 96, 140, 170))
            if on: c.glow_add(*cam.p(xx, 360), cam.v(90), col, 0.6, soft=0.4)
        c.text(cam, 0, 430, 'СЕКУНДЫ  ДО  ВЫБОРА', 'Montserrat-Medium', 24, (*GREY, 200), tracking=4)
    caption(c, gt)

# ═══ 4. АЛГОРИТМ РЕШАЕТ ═══════════════════════════════════════════════════
def s_decide(c, lt, gt, dur):
    k = lt / dur
    cam = Cam(zoom=1.0 + 0.05 * ease_out(k), sy=math.sin(lt * 30) * 2 * max(0, 0.2 - lt))
    c.img.paste(vgrad((4, 6, 17), (10, 14, 44)), (0, 0))
    glow_orb(c, cam, 0, -80, 480, VIOLET, 0.34 + 0.10 * math.sin(lt * 3), soft=0.7)
    grid_tex(c, cam, gt, a=13)
    c.text(cam, 0, -740, 'Я РЕШАЮ', 'Unbounded-Black', 96, (130, 155, 215, 30), tracking=8)
    for i in range(24):
        ang = i * math.pi / 12 + lt * 0.2
        r0, r1 = 235, 300 + 40 * math.sin(lt * 3 + i)
        c.line(cam, [(math.cos(ang) * r0, -80 + math.sin(ang) * r0 * 0.85),
                     (math.cos(ang) * r1, -80 + math.sin(ang) * r1 * 0.85)], (110, 200, 255, 55), w=2, cap=False)
    rng = random.Random(4)
    n = 10
    for i in range(n):
        ang = lt * 0.5 + i * (2 * math.pi / n)
        rr = 420 + 120 * math.sin(i * 1.7)
        x = math.cos(ang) * rr * 0.95
        y = -80 + math.sin(ang) * rr * 0.6
        dep = (math.sin(ang) + 1) / 2
        w = 120 + 54 * dep
        card(c, cam, x - w / 2, y - w * 0.72, w, w * 1.44, kind=i % 5, a=int(55 + 130 * dep),
             accent=[CYAN, LIME, MAGENTA][i % 3], prog=0.4)
    iris(c, cam, 0, -80, 128 + 9 * math.sin(lt * 2.4), lt, a=240, hue=CYAN)
    c.ring(cam, 0, -80, 196 + 6 * math.sin(lt * 2), 3, (*CYAN, 90))
    if lt > 1.2:
        p = ease_out(clamp((lt - 1.2) / 1.1), 2)
        w = lerp(150, 760, p); h = w * 1.44
        card(c, cam, -w / 2, -h / 2 - 110 * (1 - p), w, h, kind=1, a=int(120 + 135 * p), accent=MAGENTA,
             prog=min(1, p * 1.15), glow=0.55 * p)
        if p > 0.4:
            c.text(cam, 0, h / 2 + 90, 'ВЫБРАНО  ЗА  ТЕБЯ', 'Montserrat-ExtraBold', 26,
                   (*MAGENTA, int(230 * clamp((p - 0.4) / 0.3))), tracking=5)
    caption(c, gt)

# ═══ 5. ЛЕНТА ═════════════════════════════════════════════════════════════
def s_feed(c, lt, gt, dur):
    k = lt / dur
    cam = Cam(zoom=1.16 - 0.06 * ease_io(k), cx=lerp(-40, 40, ease_io(k)), cy=lerp(-30, 20, ease_io(k)))
    c.img.paste(vgrad((4, 6, 17), (11, 15, 42)), (0, 0))
    glow_orb(c, cam, -300, -460, 400, VIOLET, 0.18, soft=0.75)
    glow_orb(c, cam, 320, 320, 360, CYAN, 0.13, soft=0.75)
    W3, H3 = 268, 380
    scroll = (lt * 30) % (H3 + 24)
    for row in range(5):
        for col in range(3):
            x = (col - 1) * (W3 + 20) - W3 / 2
            y = -620 + (row - 1) * (H3 + 24) - scroll - H3 / 2
            is_t = (row, col) == (1, 1)
            hl = clamp((lt - 0.3) / 0.4) * (1 - clamp((lt - 3.7) / 0.5) * 0.6) if is_t else 0
            card(c, cam, x, y, W3, H3, kind=(row * 3 + col) % 5, a=int(85 + 45 * ((row + col) % 2)),
                 accent=[CYAN, MAGENTA, LIME][(row + col) % 3],
                 prog=0.2 + 0.6 * ((row * 0.3 + col * 0.2) % 1), glow=0.6 * hl)
            if hl > 0.02:
                c.rrect(cam, x - 5, y - 5, W3 + 10, H3 + 10, 26, None, (*CYAN, int(240 * hl)), lw=5)
                c.glow_add(*cam.p(x + W3 / 2, y + H3 / 2), cam.v(W3 * 1.6), CYAN, 0.4 * hl, soft=0.5)
    if lt > 0.85:
        p = ease_out(clamp((lt - 0.85) / 0.3))
        label_chip(c, cam, -110, -600 + (1 - p) * 26, 'ЗАДЕРЖКА  4.8 С', 23, CYAN, int(255 * p))
    if lt > 2.3:
        p = clamp((lt - 2.3) / 0.5)
        cx, cy = 260, 300
        for i in range(30):
            ang = i / 30 * math.pi * 2 - math.pi / 2
            if ang > -math.pi / 2 + p * 6.0: break
            c.circle(cam, cx + math.cos(ang) * 50, cy + math.sin(ang) * 50, 4.4, (*LIME, int(220 * p)))
        c.text(cam, cx, cy, '↺', 'Montserrat-Black', 66, (*LIME, int(235 * p)))
        c.glow_add(*cam.p(cx, cy), cam.v(210), LIME, 0.32 * p, soft=0.5)
        c.text(cam, cx, cy + 96, 'ЕЩЁ РАЗ', 'Montserrat-ExtraBold', 20, (*LIME, int(190 * p)), tracking=4)
    if lt > 4.0:
        p = clamp((lt - 4.0) / 0.20)
        s = 1.0 + 0.6 * (1 - back(p, 3))
        c.text(cam, 0, -280, '×2', 'Unbounded-Black', 320 * s, (*MAGENTA, int(255 * clamp(p * 1.5))), anchor='mm')
        c.glow_add(*cam.p(0, -280), cam.v(700), MAGENTA, 0.55 * clamp(p * 2), soft=0.5)
        if p > 0.85:
            q = clamp((lt - 4.25) / 0.55)
            c.ring(cam, 0, -280, 280 + 280 * q, 6, (*MAGENTA, int(170 * (1 - q))))
    caption(c, gt)

# ═══ 6. ДВА НОЧИ ══════════════════════════════════════════════════════════
def s_night(c, lt, gt, dur):
    k = lt / dur
    cam = Cam(zoom=1.02 + 0.06 * ease_io(k), cy=lerp(30, -20, ease_io(k)))
    c.img.paste(vgrad((3, 4, 12), (8, 13, 38), 0, 1.0), (0, 0))
    rng = random.Random(31)
    for i in range(80):
        x, y = rng.uniform(-540, 540), rng.uniform(-950, 400)
        a = 80 + 100 * math.sin(gt * 2 + i)
        c.circle(cam, x, y, rng.uniform(0.7, 2.0), (255, 255, 255, int(max(0, a))))
    glow_orb(c, cam, 350, -790, 190, (190, 220, 255), 0.42, soft=0.45)
    moon = Image.new('L', (140, 140), 0)
    md = ImageDraw.Draw(moon)
    md.ellipse([14, 14, 126, 126], fill=255)
    md.ellipse([40, -6, 152, 106], fill=0)
    mx, my = cam.p(350, -790)
    mr = cam.v(56)
    moon = moon.resize((int(mr * 2.5), int(mr * 2.5)), Image.LANCZOS)
    c.img.paste((230, 240, 255), (int(mx - mr * 1.25), int(my - mr * 1.25)), moon)
    p = clamp((lt - 0.12) / 0.45)
    if p > 0:
        z = 1.0 + 0.12 * (1 - back(p, 2))
        blink = 0.86 + 0.14 * math.sin(gt * 2.2)
        c.glow_add(*cam.p(0, -560), cam.v(740), CYAN, 0.36 * p * blink, soft=0.55)
        c.text(cam, 0, -560, '02:00', 'Unbounded-Black', 222 * z, (int(185 * blink), 242, 255, int(255 * p)),
               anchor='mm', tracking=6)
        c.text(cam, 0, -410, 'НОЧЬ  ·  ЭКРАННОЕ ВРЕМЯ  3 Ч 12 МИН', 'Montserrat-Medium', 23,
               (*GREY, int(200 * p)), tracking=2)
    if lt > 1.35:
        q = clamp((lt - 1.35) / 0.25)
        yy = -80
        ew, eh = 132, 52
        lid = (2 * eh + 4) * ease_io(clamp((lt - 1.75) / 1.35))
        for side in (-1, 1):
            ex = side * 200
            # миндалевидная склера
            up = [cam.p(ex - ew + 2 * ew * i / 20, yy - eh * math.sin(math.pi * i / 20)) for i in range(21)]
            dn = [cam.p(ex - ew + 2 * ew * i / 20, yy + eh * 0.92 * math.sin(math.pi * i / 20)) for i in range(21)]
            c.d.polygon(up + dn[::-1], fill=(226, 238, 255, int(236 * q)))
            c.circle(cam, ex - side * 12, yy, 32, (14, 22, 54, int(255 * q)))
            c.circle(cam, ex - side * 12, yy - 7, 10, (*CYAN, int(255 * q)))
            c.glow_add(*cam.p(ex - side * 12, yy - 7), cam.v(80), CYAN, 0.30 * q, soft=0.4)
            # верхнее веко (опускается)
            top = yy - eh - 2 + lid
            edge = [cam.p(ex - ew - 8 + (2 * ew + 16) * i / 14,
                          top + 9 * math.sin(math.pi * i / 14)) for i in range(15)]
            roof = [cam.p(ex - ew - 8 + (2 * ew + 16) * i / 14, yy - eh - 16) for i in range(15)]
            c.d.polygon(edge + roof[::-1], fill=(7, 10, 26, int(252 * q)))
            c.line(cam, edge, (150, 175, 218, int(150 * q)), w=3, cap=False)
            # нижнее веко
            bot = yy + eh * 0.92 - lid * 0.5
            edge2 = [cam.p(ex - ew - 8 + (2 * ew + 16) * i / 14,
                           bot - 7 * math.sin(math.pi * i / 14)) for i in range(15)]
            floor = [cam.p(ex - ew - 8 + (2 * ew + 16) * i / 14, yy + eh + 16) for i in range(15)]
            c.d.polygon(edge2 + floor[::-1], fill=(7, 10, 26, int(252 * q)))
            c.line(cam, edge2, (140, 165, 210, int(110 * q)), w=2.5, cap=False)
    bars(c, cam, -260, 690, 19, 150, 28, gt, color=(120, 195, 255), seed=7, a=120, amp=0.8)
    c.text(cam, 0, 820, 'ПУЛЬС 58  ·  ВНИМАНИЕ 4%', 'Montserrat-Medium', 21, (*GREY, 150), tracking=3)
    wash(c, (20, 40, 90), 0.10)
    caption(c, gt)

# ═══ 7. МАРИОНЕТКА ════════════════════════════════════════════════════════
def s_puppet(c, lt, gt, dur):
    k = lt / dur
    cam = Cam(zoom=1.02 + 0.05 * ease_io(k), rot=math.radians(-2.0 + 1.4 * math.sin(lt * 0.7)))
    c.img.paste(vgrad((6, 8, 22), (14, 18, 48)), (0, 0))
    glow_orb(c, cam, 0, 200, 520, VIOLET, 0.24, soft=0.78)
    grid_tex(c, cam, gt, a=11)
    press = clamp((lt - 3.3) / 0.12) * (1 if lt < 3.95 else 0.35)
    by = 190
    c.rrect(cam, -258, by - 72 + press * 14, 516, 144, 72, (23, 31, 62, 255))
    c.rrect(cam, -258, by - 72 + press * 14, 516, 144, 72, None, (*CYAN, 215), lw=4)
    c.text(cam, 0, by + press * 14, 'ДАЛЬШЕ', 'Unbounded-Bold', 58, (*WHITE, 245), tracking=8)
    c.glow_add(*cam.p(0, by), cam.v(470), CYAN, 0.28 + 0.5 * press, soft=0.5)
    if lt > 3.42:
        q = clamp((lt - 3.42) / 0.5)
        c.ring(cam, 0, by, 230 + 470 * q, 7, (*CYAN, int(190 * (1 - q))))
    # рука (снизу, пальцы вверх)
    c.rrect(cam, -262, 860, 524, 460, 120, (218, 182, 154, 255))
    fx = [-186, -62, 62, 186]
    tips = [-40, -80, -74, -30]
    for i, (x_, tip) in enumerate(zip(fx, tips)):
        c.rrect(cam, x_ - 52, 470 + tip * 0.3, 104, 620, 52, (226, 190, 162, 255))
        c.rrect(cam, x_ - 52, 470 + tip * 0.3, 104, 620, 52, None, (255, 226, 200, 70), lw=2.5)
        # ноготь
        c.rrect(cam, x_ - 26, 492 + tip * 0.3, 52, 74, 26, (250, 218, 198, 110))
        # фаланга
        c.line(cam, [(x_ - 46, 700 + tip * 0.3), (x_ + 46, 700 + tip * 0.3)], (205, 165, 138, 120), w=2, cap=False)
    thumb_x = -20 + 62 * ease_io(clamp((lt - 2.5) / 1.0))
    thumb_y = 640 + 40 * ease_io(clamp((lt - 3.0) / 0.5))
    c.rrect(cam, thumb_x - 58, thumb_y, 116, 340, 58, (238, 202, 174, 255))
    c.rrect(cam, thumb_x - 30, thumb_y + 26, 60, 84, 30, (252, 224, 204, 110))
    c.glow_add(*cam.p(thumb_x, thumb_y + 50), cam.v(230), AMBER, 0.18, soft=0.6)
    # нити
    tug = math.sin(lt * 8.5) * 10 + math.sin(lt * 3.1) * 6
    for i, x_ in enumerate(fx):
        tx = x_ + tug * (0.35 + 0.2 * i)
        ty = 470 + tips[i] * 0.3
        c.line(cam, [(x_ * 1.08, -1010), (tx, ty)], (*CYAN, 45), w=2, cap=False)
        c.line(cam, [(x_ * 1.08, -1010), (tx, ty)], (*WHITE, 22 + 44 * abs(math.sin(lt * 4 + i))), w=1, cap=False)
        c.circle(cam, tx, ty, 5, (*CYAN, 200))
    c.line(cam, [(80, -1010), (thumb_x, thumb_y - 6)], (255, 90, 140, 110), w=2, cap=False)
    if lt > 3.1:
        p = clamp((lt - 3.1) / 0.25)
        c.text(cam, 0, -760, 'ТВОЙ  ПАЛЕЦ', 'Unbounded-Black', 84, (*MAGENTA, int(245 * p)), tracking=2)
        c.glow_add(*cam.p(0, -760), cam.v(520), MAGENTA, 0.32 * p, soft=0.5)
    caption(c, gt)

# ═══ 8. ПАУЗЫ ═════════════════════════════════════════════════════════════
def s_pauses(c, lt, gt, dur):
    k = lt / dur
    cam = Cam(zoom=1.06, cx=lerp(-70, 80, ease_io(k)))
    c.img.paste(vgrad((5, 7, 20), (10, 14, 44)), (0, 0))
    glow_orb(c, cam, -340, -240, 420, CYAN, 0.16, soft=0.78)
    glow_orb(c, cam, 340, 280, 400, MAGENTA, 0.14, soft=0.78)
    grid_tex(c, cam, gt, a=10, step=120)
    n, bw = 30, 30
    x0 = -n * bw / 2
    rng = random.Random(15)
    pauses = {9: 1.0, 15: 1.35, 22: 1.9}
    c.line(cam, [(x0 - 20, 60), (x0 + n * bw + 20, 60)], (110, 150, 210, 55), w=2, cap=False)
    c.text(cam, 0, -470, 'ГРАФИК  ВНИМАНИЯ', 'Montserrat-Medium', 25, (*GREY, 180), tracking=5)
    for i in range(n):
        gap = i in pauses
        base = (rng.uniform(0.18, 1.0) if not gap else 0.06) * 300
        hh = base * (1.0 + 0.12 * math.sin(gt * 6 + i * 0.7))
        if gap:
            g = clamp((lt - 0.15) / 0.5)
            for sgn in (-1, 1):
                c.rrect(cam, x0 + i * bw, 60 + sgn * hh - 10, bw * 0.66, 20, 10, (*LIME, int(235 * g)))
                c.glow_add(*cam.p(x0 + i * bw + bw * 0.33, 60 + sgn * hh), cam.v(120), LIME, 0.5 * g, soft=0.45)
        else:
            c.rrect(cam, x0 + i * bw, 60 - hh / 2, bw * 0.66, hh, bw * 0.33, (*CYAN, 235))
    ph_x = x0 - 40 + ((lt * 150) % (n * bw + 80))
    c.line(cam, [(ph_x, -190), (ph_x, 310)], (*WHITE, 120), w=2, cap=False)
    c.glow_add(*cam.p(ph_x, 60), cam.v(170), WHITE, 0.22, soft=0.4)
    for j, (i, d) in enumerate(sorted(pauses.items())):
        p = clamp((lt - 1.65 - j * 0.14) / 0.38)
        if p <= 0: continue
        xx = x0 + i * bw + bw * 0.33
        c.line(cam, [(xx, -260), (xx, 60 - 200 * p)], (*LIME, int(110 * p)), w=1.5, cap=False)
        c.text(cam, xx, -330 - (1 - p) * 18, f'{d:.1f} С', 'Unbounded-Bold', 42, (*LIME, int(240 * p)), anchor='mm')
        c.text(cam, xx, -288 - (1 - p) * 18, 'ПАУЗА', 'Montserrat-Medium', 18, (*LIME, int(165 * p)), tracking=4)
    if lt > 4.55:
        p = clamp((lt - 4.55) / 0.95)
        rng2 = random.Random(77)
        for i in range(80):
            ang = rng2.uniform(0, math.pi * 2); sp = rng2.uniform(220, 980)
            rr = sp * ease_out(p, 2)
            c.circle(cam, math.cos(ang) * rr, 60 + math.sin(ang) * rr * 0.92, rng2.uniform(1.4, 4.4),
                     (*[CYAN, LIME, WHITE][i % 3], int(220 * (1 - p))))
    caption(c, gt)

# ═══ 9. ДАННЫЕ / РАЗОБЛАЧЕНИЕ ═════════════════════════════════════════════
def s_data(c, lt, gt, dur):
    k = lt / dur
    burst = clamp((lt - 1.62) / 0.45)
    cam = Cam(zoom=1.02 + 0.05 * ease_io(k) + 0.22 * burst,
              rot=math.radians(1.0 * math.sin(lt * 1.1) + burst * 1.8 * math.sin(lt * 21)),
              sx=math.sin(lt * 43) * 7 * burst, sy=math.cos(lt * 37) * 7 * burst)
    c.img.paste(vgrad((4, 5, 16), (12, 16, 46)), (0, 0))
    glow_orb(c, cam, 0, -240, 520, VIOLET, 0.26 + 0.3 * burst, soft=0.68)
    grid_tex(c, cam, gt, a=12, step=100)
    for i in range(3):
        r = 300 + i * 105
        sp = 34 + i * 16
        c.d.arc([cam.p(-r, -240 - r * 0.94)[0], cam.p(-r, -240 - r * 0.94)[1],
                 cam.p(r, -240 + r * 0.94)[0], cam.p(r, -240 + r * 0.94)[1]],
                start=(lt * sp) % 360, end=(lt * sp) % 360 + 150 - i * 25,
                fill=(*CYAN, int(120 - i * 28)), width=int(cam.v(3)))
    rng = random.Random(8)
    nodes = [(rng.uniform(-470, 470), rng.uniform(-740, 520)) for _ in range(20)]
    fade = 1 - burst
    for i, (a1, b1) in enumerate(nodes):
        for j, (a2, b2) in enumerate(nodes):
            if j <= i: continue
            if math.hypot(a1 - a2, b1 - b2) < 300:
                c.line(cam, [(a1, b1), (a2, b2)], (*CYAN, int((22 + 32 * math.sin(gt * 3 + i)) * fade)), w=1.4, cap=False)
    for i, (nx, ny) in enumerate(nodes):
        c.circle(cam, nx, ny, 4.5, (*CYAN, int(200 * fade)))
    bust(c, cam, 0, 330, s=0.42, t=gt, rim=CYAN, warm=AMBER,
         rim_a=0.95 * (1 - burst * 0.65), phone_a=max(0, 1 - burst))
    chips = [(-395, -230, 'СВАЙПЫ  412'), (330, -400, 'ПАУЗЫ  17'), (-360, 130, 'ВРЕМЯ  00:47'),
             (350, 190, 'НОЧЬ  02:00')]
    for j, (cx, cy, txt) in enumerate(chips):
        p = clamp((lt - 0.3 - j * 0.08) / 0.35)
        a = int(210 * p * (1 - burst * 1.1))
        if a < 6: continue
        c.text(cam, cx, cy + math.sin(gt * 1.6 + j) * 8, txt, 'Montserrat-SemiBold', 22, (*CYAN, a), anchor='mm', tracking=3)
        c.line(cam, [(cx - 92, cy + 24), (cx + 92, cy + 24)], (*CYAN, int(a * 0.4)), w=1.5, cap=False)
    # карточка профиля — верх, уходит до взрыва
    if lt < 1.55:
        p = clamp((lt - 0.1) / 0.4)
        a = int(235 * p)
        cw, chh = 350, 120
        bx = -cw / 2 + (1 - p) * -370
        c.rrect(cam, bx, -880, cw, chh, 24, (17, 23, 54, a))
        c.rrect(cam, bx, -880, cw, chh, 24, None, (*CYAN, int(150 * p)), lw=2)
        c.text(cam, bx + 26, -834, 'ПРОФИЛЬ  ·  ID 7741', 'Montserrat-SemiBold', 17, (*GREY, a), anchor='lm', tracking=3)
        c.text(cam, bx + 26, -788, 'ВНИМАНИЕ  96%', 'Unbounded-Bold', 32, (*CYAN, a), anchor='lm')
        c.rrect(cam, bx + 26, -756, (cw - 52) * 0.96 * p, 6, 3, (*LIME, a))
    if lt > 1.66:
        p = clamp((lt - 1.66) / 0.26)
        c.text(cam, 0, -720, 'ЭТО  НЕ  ПРИЛОЖЕНИЕ', 'Unbounded-Black', 42, (*MAGENTA, int(240 * p)), tracking=2)
        c.glow_add(*cam.p(0, -720), cam.v(560), MAGENTA, 0.3 * p, soft=0.5)
    if burst > 0:
        rng2 = random.Random(55)
        for i in range(22):
            ang = rng2.uniform(0, math.pi * 2); sp = rng2.uniform(340, 1100)
            rr = sp * ease_out(burst, 2)
            x = math.cos(ang) * rr; y = -240 + math.sin(ang) * rr
            ww = rng2.uniform(26, 74); hh = rng2.uniform(5, 16)
            c.d.rectangle([cam.p(x, y)[0], cam.p(x, y)[1], cam.p(x + ww, y + hh)[0], cam.p(x + ww, y + hh)[1]],
                          fill=(*[CYAN, MAGENTA, VIOLET][i % 3], int(200 * (1 - burst))))
    if lt > 3.3:
        p = clamp((lt - 3.3) / 0.7)
        rng3 = random.Random(91)
        for i in range(120):
            x0 = rng3.uniform(-320, 320); y0 = rng3.uniform(0, 540)
            yy = y0 - 880 * ease_out(p, 1.6) * rng3.uniform(0.5, 1.4)
            c.circle(cam, x0 + math.sin(gt * 2 + i) * 22, yy, rng3.uniform(1.2, 3.4),
                     (*CYAN, int(215 * (1 - p * 0.6))))
    caption(c, gt)

# ═══ 10. ГЛАЗ ═════════════════════════════════════════════════════════════
def s_eye(c, lt, gt, dur):
    k = lt / dur
    cam = Cam(zoom=1.02 + 0.14 * ease_io(k))
    c.img.paste(vgrad((7, 8, 20), (12, 13, 34)), (0, 0))
    c.d.rectangle([0, 0, SW, SH], fill=(11, 12, 32, 255))
    for i in range(11):
        y = -1000 + i * 190
        c.line(cam, [(-620, y), (620, y + 60)], (20, 24, 54, 80), w=2, cap=False)
    ey_w, ey_h = 560, 250
    c.d.ellipse([cam.p(-ey_w, -ey_h)[0], cam.p(-ey_w, -ey_h)[1], cam.p(ey_w, ey_h)[0], cam.p(ey_w, ey_h)[1]],
                fill=(224, 235, 255, 255))
    for i in range(8):
        c.line(cam, [(-500 + i * 143, -ey_h * 0.55), (-545 + i * 143, 0), (-490 + i * 143, ey_h * 0.5)],
               (255, 255, 255, 55), w=2, cap=False)
    pup = 1.0 + 0.08 * math.sin(lt * 5) + 0.14 * clamp((lt - 1.5) / 0.4)
    iris(c, cam, 0, 0, 215 * pup, lt, a=252, hue=CYAN)
    for i in range(3):
        for j in range(3):
            c.rrect(cam, -36 + i * 25, -36 + j * 25, 21, 21, 4, (5, 9, 28, 200))
    c.d.ellipse([cam.p(130, -172)[0], cam.p(130, -172)[1], cam.p(250, -52)[0], cam.p(250, -52)[1]],
                fill=(255, 255, 255, 48))
    shut = clamp((lt - 3.0) / 0.24) * (1 - clamp((lt - 3.28) / 0.34))
    for sgn, lab in ((-1, 'top'), (1, 'bot')):
        edge = []
        for i in range(29):
            t = i / 28
            x = -ey_w - 40 + (2 * ey_w + 80) * t
            base = sgn * (ey_h + 30) * (1 - 0.26 * math.sin(t * math.pi))
            y = base - sgn * shut * (ey_h + 40) * (1 - 0.2 * math.sin(t * math.pi))
            edge.append(cam.p(x, y))
        poly = edge + [cam.p(ey_w + 40, sgn * 1400), cam.p(-ey_w - 40, sgn * 1400)]
        c.d.polygon(poly, fill=(11, 12, 32, 255))
        c.line(cam, edge, (58, 64, 108, 210), w=5, cap=False)
        # складка века
        edge2 = [(x, y - sgn * 46) for (x, y) in edge]
        c.line(cam, edge2, (30, 34, 68, 150), w=3, cap=False)
    dust(c, cam, gt, 45, seed=13, alpha=90, color=(180, 220, 255))
    if lt > 0.2:
        p = clamp((lt - 0.2) / 0.35)
        c.text(cam, 0, -700, 'ТВОЁ', 'Unbounded-Black', 118, (*MAGENTA, int(240 * p)), tracking=8)
        c.glow_add(*cam.p(0, -700), cam.v(780), MAGENTA, 0.26 * p, soft=0.55)
    if lt > 1.5:
        q = clamp((lt - 1.5) / 0.3)
        c.text(cam, 0, -450, 'БОЛЬШЕ  НЕ  ТВОЁ', 'Unbounded-Bold', 44, (*WHITE, int(235 * q)), tracking=3)
    caption(c, gt)

# ═══ 11. ПЕТЛЯ ════════════════════════════════════════════════════════════
def s_loop(c, lt, gt, dur):
    c.img.paste(vgrad((2, 3, 9), (10, 12, 34)), (0, 0))
    cam = Cam()
    p = clamp(lt / 0.5)
    if lt < 0.55:
        r = lerp(240, 4, ease_out(p, 3))
        c.circle(cam, 0, 0, r, (*CYAN, int(255 * (1 - p))))
        c.glow_add(*cam.p(0, 0), cam.v(700 * (1 - p) + 90), CYAN, 0.8 * (1 - p), soft=0.4)
    if 0.3 < lt < 2.05:
        q = clamp((lt - 0.3) / 0.32) * clamp((2.05 - lt) / 0.35)
        c.glow_add(*cam.p(0, 0), cam.v(900), CYAN, 0.22 * q, soft=0.7)
        c.text(cam, 0, -80 + (1 - q) * 22, 'СМОТРИ', 'Unbounded-Black', 148, (*WHITE, int(245 * q)), tracking=5)
        c.text(cam, 0, 78 + (1 - q) * 22, 'ЕЩЁ РАЗ', 'Unbounded-Black', 148, (*CYAN, int(245 * q)), tracking=5)
        label_chip(c, cam, 0, 260, 'ЭТО  НАЧАЛО', 26, LIME, int(220 * q))
        c.text(cam, 0, 400, 'СКОЛЬКО  СЕКУНД  ПРОДЕРЖАЛСЯ?  →  КОММЕНТАРИИ', 'Montserrat-Medium',
               21, (*GREY, int(200 * q)), tracking=2)
    if lt > 1.7:
        z = clamp((lt - 1.7) / 0.65)
        wash(c, (0, 0, 0), z * 0.9)
    dust(c, cam, gt, 40, seed=17, alpha=int(70 * (1 - clamp((lt - 1.75) / 0.4))))

SCENES = [
    (0.00, 1.55, s_hook),
    (1.55, 4.12, s_room),
    (4.12, 7.49, s_choice),
    (7.49, 10.01, s_decide),
    (10.01, 14.95, s_feed),
    (14.95, 17.91, s_night),
    (17.91, 22.70, s_puppet),
    (22.70, 28.68, s_pauses),
    (28.68, 33.90, s_data),
    (33.90, 38.00, s_eye),
    (38.00, 40.40, s_loop),
]
