"""
BLOSSOM CLIENT - app con finestra per la rosa ASCII animata.

Un solo file. All'avvio parte l'animazione (intro); quando finisce si apre l'app
"Blossom Client" con le impostazioni (colore, testo, velocita', effetti...).
Dal pannello "Anteprima" rivede l'animazione con le impostazioni scelte.

Requisiti:   pip install pygame numpy      (il pannello ha anche il pulsante per farlo)
Avvio:       py -3.13 blossom_client.py    (oppure doppio clic sul file)
Consiglio:   rinomina in blossom_client.pyw per non far comparire la finestra nera.

Modalita' --intro-only: un solo giro di rosa e poi Python si chiude (usata da Blossom Client.exe).

Nell'animazione:  ESC/Q/clic = salta l'intro,  SPAZIO = riavvia,  F = schermo intero,  G = glow on/off
"""
import math
import os
import sys

import json
import subprocess

np = None          # caricati solo quando parte l'animazione
pygame = None

# ----------------------------------------------------------------- parametri
WIN_W, WIN_H = 900, 900
FPS = 30
FONT_SIZE = 12
MESSAGE = "let it bloom "
ROSE_SIZE = 0.37
SPIN_SPEED = 0.6                    # rad/s
TILT_BASE = math.radians(34)
BOTTOM_CUT = -0.36

T_DOT = 0.8
T_GROW = 3.8
T_HOLD = 5.0
T_BREAK = 3.0
T_END = 0.9
CYCLE = T_DOT + T_GROW + T_HOLD + T_BREAK + T_END

# palette (deep, mid, light, highlight, soft)
PALETTES = {
    "Rosa":       ((88, 6, 50),   (222, 42, 118), (255, 138, 192), (255, 228, 242), (255, 190, 218)),
    "Rosso":      ((70, 0, 12),   (200, 20, 42),  (255, 110, 122), (255, 226, 226), (255, 170, 172)),
    "Viola":      ((50, 10, 92),  (140, 60, 220), (205, 150, 255), (240, 226, 255), (215, 185, 255)),
    "Azzurro":    ((5, 40, 92),   (40, 140, 230), (130, 205, 255), (226, 246, 255), (170, 220, 255)),
    "Verde":      ((5, 70, 42),   (40, 190, 120), (130, 240, 180), (226, 255, 238), (170, 245, 205)),
    "Oro":        ((92, 50, 0),   (225, 150, 20), (255, 205, 90),  (255, 240, 202), (255, 216, 140)),
    "Bianco":     ((60, 60, 76),  (180, 180, 200), (230, 230, 246), (255, 255, 255), (226, 226, 242)),
}
C_DEEP = C_MID = C_LIGHT = C_HI = C_SOFT = None

# impostazioni modificabili dal pannello
SHOW_SPARKLES = True
SHOW_PETALS = True
GLOW_DEFAULT = True
LOOP = True
FULLSCREEN_START = False
TIME_SPEED = 1.0


def set_palette(name):
    global C_DEEP, C_MID, C_LIGHT, C_HI, C_SOFT
    d, m, l, h, s = PALETTES.get(name, PALETTES["Rosa"])
    C_DEEP, C_MID, C_LIGHT, C_HI, C_SOFT = [np.array(c, float) for c in (d, m, l, h, s)]


def apply_settings(cfg):
    global MESSAGE, ROSE_SIZE, SPIN_SPEED, TILT_BASE, WIN_W, WIN_H
    global SHOW_SPARKLES, SHOW_PETALS, GLOW_DEFAULT, LOOP, FULLSCREEN_START, TIME_SPEED
    set_palette(cfg.get("palette", "Rosa"))
    msg = (cfg.get("message") or "let it bloom").strip() or "let it bloom"
    MESSAGE = msg + " "
    ROSE_SIZE = float(cfg.get("size", 0.37))
    SPIN_SPEED = float(cfg.get("spin", 0.6))
    TILT_BASE = math.radians(float(cfg.get("tilt", 34)))
    TIME_SPEED = float(cfg.get("speed", 1.0))
    SHOW_SPARKLES = bool(cfg.get("sparkles", True))
    SHOW_PETALS = bool(cfg.get("petals", True))
    GLOW_DEFAULT = bool(cfg.get("glow", True))
    LOOP = bool(cfg.get("loop", True))
    win = cfg.get("window", "900x900")
    FULLSCREEN_START = (win == "Schermo intero")
    if not FULLSCREEN_START:
        WIN_W = WIN_H = int(win.split("x")[0])


RAMP = " .:-=+xoO%$#@"


# ------------------------------------------------------------ geometria rosa
def build_rose(n_theta=820, n_u=48):
    # piu' campioni sui petali esterni (raggio grande), meno al centro
    sv = np.linspace(0, 1, n_theta) ** 1.35
    theta = (-2 * np.pi + sv * 17 * np.pi)[:, None]
    u = np.linspace(0, 1, n_u)[None, :]
    phi = (np.pi / 2) * np.exp(-theta / (8 * np.pi))
    x = 1 - 0.5 * ((5 / 4) * (1 - ((3.6 * theta) % (2 * np.pi)) / np.pi) ** 2 - 0.25) ** 2
    y = 1.95653 * u ** 2 * (1.27689 * u - 1) ** 2 * np.sin(phi)
    r = x * (u * np.sin(phi) + y * np.cos(phi))
    X = r * np.sin(theta)
    Y = r * np.cos(theta)
    Z = x * (u * np.cos(phi) - y * np.sin(phi))

    P = np.stack([X, Y, Z], axis=-1)
    dT = np.gradient(P, axis=0)
    dU = np.gradient(P, axis=1)
    N = np.cross(dT, dU)
    N /= np.linalg.norm(N, axis=-1, keepdims=True) + 1e-9

    P = P.reshape(-1, 3)
    P -= np.array([0.0, 0.0, P[:, 2].mean()])
    P /= np.abs(P).max()
    N = N.reshape(-1, 3)

    th = np.broadcast_to(theta, (n_theta, n_u)).reshape(-1)
    uu = np.broadcast_to(u, (n_theta, n_u)).reshape(-1)
    xm = np.broadcast_to(x, (n_theta, n_u)).reshape(-1)
    return P, N, th, uu, xm


# ----------------------------------------------------------------- utilita'
def ease(t):
    t = max(0.0, min(1.0, t))
    return t * t * (3 - 2 * t)


def quant(c, step=16):
    return (int(min(255, round(c[0] / step) * step)),
            int(min(255, round(c[1] / step) * step)),
            int(min(255, round(c[2] / step) * step)))


def box_sum(a, r):
    p = np.pad(a, r)
    out = np.zeros_like(a)
    h, w = a.shape
    for dy in range(2 * r + 1):
        for dx in range(2 * r + 1):
            out += p[dy:dy + h, dx:dx + w]
    return out


def rose_gradient(t, u, spec):
    """t, u, spec: array (N,). Restituisce colori (N,3) tutti nella gamma del rosa."""
    k = np.clip(0.68 * t + 0.32 * u, 0, 1)[:, None]
    lo = C_DEEP + (C_MID - C_DEEP) * np.clip(k / 0.5, 0, 1)
    hi = C_MID + (C_LIGHT - C_MID) * np.clip((k - 0.5) / 0.5, 0, 1)
    col = np.where(k < 0.5, lo, hi)
    h = (np.clip((t - 0.82) / 0.18, 0, 1) ** 2.0 * 0.45 + spec * 0.8)[:, None]
    h = np.clip(h, 0, 1)
    return col + (C_HI - col) * h


class GlyphCache:
    def __init__(self, font):
        self.font = font
        self.cache = {}

    def get(self, ch, color):
        key = (ch, color)
        s = self.cache.get(key)
        if s is None:
            s = self.font.render(ch, True, color)
            self.cache[key] = s
        return s


# --------------------------------------------------------------- applicazione
class Blossom:
    def __init__(self, screen):
        self.screen = screen
        self.w, self.h = screen.get_size()
        self.font = pygame.font.SysFont("couriernew,dejavusansmono,consolas,monospace", FONT_SIZE, bold=True)
        self.cw, self.ch = self.font.size("M")
        self.cols = self.w // self.cw
        self.rows = self.h // self.ch
        self.glyphs = GlyphCache(self.font)
        self.P, self.N, self.theta, self.u, self.petal = build_rose()
        self.rng = np.random.default_rng(11)
        self.glow_on = GLOW_DEFAULT

        L = np.array([-0.40, -0.55, 0.75])
        self.L = L / np.linalg.norm(L)
        V = np.array([0.0, -1.0, 0.0])               # osservatore
        H = self.L + V
        self.H = H / np.linalg.norm(H)

        self.particles = None
        self.last = None

        self.haze = self.make_haze()
        self.make_sparkles()
        self.make_petals()

    # ---- elementi di scena fissi
    def make_haze(self):
        yy, xx = np.mgrid[0:self.h, 0:self.w]
        d = np.hypot((xx - self.w / 2) / (self.w * 0.5), (yy - self.h * 0.52) / (self.h * 0.5))
        a = np.clip(1 - d, 0, 1) ** 2.2
        arr = np.zeros((self.w, self.h, 3), dtype=np.uint8)
        tint = C_MID * 0.27
        arr[..., 0] = (a.T * tint[0]).astype(np.uint8)
        arr[..., 1] = (a.T * tint[1]).astype(np.uint8)
        arr[..., 2] = (a.T * tint[2]).astype(np.uint8)
        return pygame.surfarray.make_surface(arr)

    def make_sparkles(self):
        n = 150
        r = self.rng
        self.sp_x = r.random(n) * self.w
        self.sp_y = r.random(n) * self.h
        self.sp_vx = (r.random(n) - 0.3) * 18
        self.sp_vy = -6 - r.random(n) * 22
        self.sp_ph = r.random(n) * 6.28
        self.sp_f = 1.5 + r.random(n) * 3.5
        self.sp_ch = r.choice(list(".*+'`"), n)

    def make_petals(self):
        n = 26
        r = self.rng
        self.pt_t0 = T_DOT + T_GROW * 0.85 + np.arange(n) * 0.34 + r.random(n) * 0.2
        ang = r.random(n) * 6.28
        rad = r.random(n) ** 0.5 * 0.28 * min(self.w, self.h)
        self.pt_x0 = self.w / 2 + np.cos(ang) * rad
        self.pt_y0 = self.h * 0.5 + np.sin(ang) * rad * 0.6 - 30
        self.pt_vx = (r.random(n) - 0.35) * 40
        self.pt_fall = 55 + r.random(n) * 45
        self.pt_sway = 20 + r.random(n) * 35
        self.pt_swf = 1.2 + r.random(n) * 1.6
        self.pt_rot = r.random(n) * 6.28
        self.pt_spin = (r.random(n) - 0.5) * 3.2
        self.pt_flipf = 1.5 + r.random(n) * 2.5
        self.pt_size = 15 + r.random(n) * 12
        self.pt_ch = r.choice(list("%&@oO"), n)

    # ---- rosa -> celle
    def render_cells(self, angle, scale, theta_min, tilt):
        mask = (self.theta >= theta_min) & (self.P[:, 2] > BOTTOM_CUT)
        if not mask.any():
            return None
        P = self.P[mask]
        N = self.N[mask]
        uu = self.u[mask]
        pet = self.petal[mask]
        th = self.theta[mask]

        ca, sa = math.cos(angle), math.sin(angle)
        ct, st = math.cos(tilt), math.sin(tilt)

        def rot(A):
            x = A[:, 0] * ca - A[:, 1] * sa
            y = A[:, 0] * sa + A[:, 1] * ca
            z = A[:, 2]
            return x, y * ct - z * st, y * st + z * ct

        x, y, z = rot(P)
        nx, ny, nz = rot(N)

        L, H = self.L, self.H
        ndl = nx * L[0] + ny * L[1] + nz * L[2]
        diff = (np.abs(ndl) * 0.5 + 0.5) ** 1.5                      # luce morbida
        ndh = np.abs(nx * H[0] + ny * H[1] + nz * H[2])
        spec = np.clip(ndh, 0, 1) ** 140 * 0.75                              # riflesso lucido
        rim = (1 - np.abs(ny)) ** 2.6                                # controluce sui bordi
        ao = 0.22 + 0.78 * np.clip(uu * 1.1, 0, 1) ** 0.85           # interno dei petali scuro
        fold = 0.5 + 0.5 * np.clip(pet, 0, 1) ** 1.3
        vein = 0.95 + 0.05 * np.sin(uu * 38 + th * 2.0)                # venature sottili
        depth_light = 0.78 + 0.22 * (-y)

        b = (0.04 + 0.96 * diff ** 1.25) * ao * fold * vein * depth_light
        b = np.clip(b * 1.3 + rim * 0.14, 0, 1)

        S = min(self.w, self.h) * ROSE_SIZE * scale
        px = self.w / 2 + x * S
        py = self.h * 0.52 - z * S
        col = (px // self.cw).astype(int)
        row = (py // self.ch).astype(int)
        ok = (col >= 0) & (col < self.cols) & (row >= 0) & (row < self.rows)
        col, row, y, b, uu, spec = col[ok], row[ok], y[ok], b[ok], uu[ok], spec[ok]

        order = np.argsort(-y)
        col, row, y, b, uu, spec = col[order], row[order], y[order], b[order], uu[order], spec[order]

        shape = (self.rows, self.cols)
        gb = np.zeros(shape)
        gu = np.zeros(shape)
        gs = np.zeros(shape)
        gd = np.zeros(shape)
        filled = np.zeros(shape, dtype=bool)
        gb[row, col] = b
        gu[row, col] = uu
        gs[row, col] = spec
        gd[row, col] = y
        filled[row, col] = True

        # ombre tra i petali (occlusione nello spazio-schermo)
        f = filled.astype(float)
        cnt = np.maximum(box_sum(f, 2), 1)
        avg = box_sum(gd * f, 2) / cnt
        diffd = gd - avg
        occl = np.clip(diffd * 8.0, 0, 1)
        cvx = np.clip(-diffd * 8.0, 0, 1)
        gb = np.clip(gb * (1 - 0.6 * occl) * (1 + 0.22 * cvx), 0, 1)

        pad = np.pad(filled, 1)
        edge = filled & ~(pad[:-2, 1:-1] & pad[2:, 1:-1] & pad[1:-1, :-2] & pad[1:-1, 2:])
        gb = np.where(edge, np.maximum(gb, 0.78), gb)

        rr, cc = np.nonzero(filled)
        bb = gb[rr, cc]
        colors = rose_gradient(bb, gu[rr, cc], gs[rr, cc])
        colors = np.where(edge[rr, cc][:, None], colors * 0.85 + C_LIGHT * 0.15, colors)
        colors = np.clip(colors, 0, 255)

        qcols = np.clip(np.rint(colors / 16) * 16, 0, 255).astype(int).tolist()
        rl, cl, bl, el = rr.tolist(), cc.tolist(), bb.tolist(), edge[rr, cc].tolist()
        cells = []
        for i in range(len(rl)):
            r, c = rl[i], cl[i]
            b_i = bl[i]
            if el[i]:
                ch = "#%@x$"[(r * 5 + c * 3) % 5]
            elif b_i > 0.38 and (c * 7 + r * 13) % 4 != 0:
                ch = MESSAGE[(c + r * 3) % len(MESSAGE)]
                if ch == " ":
                    ch = "o"
            else:
                ch = RAMP[min(len(RAMP) - 1, 2 + int(b_i * (len(RAMP) - 3)))]
            cells.append((c * self.cw, r * self.ch, ch, tuple(qcols[i]), b_i))
        return cells

    def draw_cells(self, cells, fade=1.0):
        blit = self.screen.blit
        get = self.glyphs.get
        if fade >= 0.999:
            for px, py, ch, color, _ in cells:
                blit(get(ch, color), (px, py))
        else:
            for px, py, ch, color, _ in cells:
                c = (int(color[0] * fade), int(color[1] * fade), int(color[2] * fade))
                blit(get(ch, quant(c)), (px, py))

    # ---- polline che brilla
    def draw_sparkles(self, t, act):
        if act <= 0.01 or not SHOW_SPARKLES:
            return
        x = (self.sp_x + self.sp_vx * t) % self.w
        y = (self.sp_y + self.sp_vy * t) % self.h
        tw = 0.5 + 0.5 * np.sin(t * self.sp_f + self.sp_ph)
        tw = tw ** 2.2 * act
        for i in range(len(x)):
            k = tw[i]
            if k < 0.06:
                continue
            col = quant(C_SOFT * (0.35 + 0.65 * k) * min(1.0, 0.4 + k) + C_HI * 0.25 * k)
            self.screen.blit(self.glyphs.get(self.sp_ch[i], col), (x[i] // self.cw * self.cw, y[i] // self.ch * self.ch))

    # ---- petali che cadono
    def draw_petals(self, t, act):
        if not SHOW_PETALS:
            return
        for i in range(len(self.pt_t0)):
            age = t - self.pt_t0[i]
            if age < 0 or age > 6.0:
                continue
            x = self.pt_x0[i] + self.pt_vx[i] * age + self.pt_sway[i] * math.sin(age * self.pt_swf[i])
            y = self.pt_y0[i] + self.pt_fall[i] * age + 6 * age * age
            if y > self.h + 20:
                continue
            rot = self.pt_rot[i] + self.pt_spin[i] * age
            flip = math.cos(age * self.pt_flipf[i])
            a = self.pt_size[i]
            bsz = a * (0.18 + 0.5 * abs(flip))
            cr, sr = math.cos(rot), math.sin(rot)
            shade = 0.45 + 0.4 * abs(flip) + 0.15 * math.sin(rot * 2)
            life = 1.0 if age < 4.8 else max(0.0, (6.0 - age) / 1.2)
            base = rose_gradient(np.array([shade]), np.array([0.7]), np.array([0.0]))[0] * life * act
            ch = self.pt_ch[i]
            for dx in range(-3, 4):
                for dy in range(-2, 3):
                    ox, oy = dx * self.cw, dy * self.ch
                    xr = ox * cr + oy * sr
                    yr = -ox * sr + oy * cr
                    if (xr / a) ** 2 + (yr / bsz) ** 2 < 1:
                        gx = int((x + ox) // self.cw) * self.cw
                        gy = int((y + oy) // self.ch) * self.ch
                        edge_k = 1.0 if (xr / a) ** 2 + (yr / bsz) ** 2 < 0.5 else 1.25
                        c = quant(np.clip(base * edge_k, 0, 255))
                        self.screen.blit(self.glyphs.get(ch, c), (gx, gy))

    # ---- dissolvimento in particelle (sempre rosa)
    def start_break(self, cells):
        n = len(cells)
        pos = np.array([[c[0], c[1]] for c in cells], dtype=float)
        center = pos.mean(axis=0)
        rel = pos - center
        xr = rel[:, 0]
        xn = (xr - xr.min()) / (np.ptp(xr) + 1e-9)
        r = self.rng
        self.particles = {
            "pos0": pos,
            "center": center,
            "delay": (1 - xn) * 1.1 + r.random(n) * 0.3,
            "vel": np.stack([
                150 + 140 * r.random(n) + 0.7 * rel[:, 0],
                -30 + 95 * r.standard_normal(n) + 0.45 * rel[:, 1],
            ], axis=1),
            "life": 1.2 + 1.5 * r.random(n),
            "color": np.array([c[3] for c in cells], float),
            "ch": [c[2] for c in cells],
            "wob": r.random(n) * 6.28,
            "curl": 12 + 22 * r.random(n),
        }

    def draw_break(self, t):
        p = self.particles
        age = t - p["delay"]
        get = self.glyphs.get
        blit = self.screen.blit
        for i in range(len(p["ch"])):
            a = age[i]
            if a < 0:
                x, y = p["pos0"][i]
                blit(get(p["ch"][i], quant(p["color"][i])), (x, y))
                continue
            life = 1 - a / p["life"][i]
            if life <= 0:
                continue
            x = p["pos0"][i][0] + p["vel"][i][0] * a + p["curl"][i] * math.sin(a * 5 + p["wob"][i])
            y = p["pos0"][i][1] + p["vel"][i][1] * a + 30 * a * a + p["curl"][i] * 0.6 * math.cos(a * 4 + p["wob"][i])
            soft = ease(a / 1.1) * 0.6                       # schiarisce verso il rosa tenue
            base = p["color"][i] * (1 - soft) + C_SOFT * soft
            color = quant(base * (life ** 0.75))
            ch = p["ch"][i] if life > 0.55 else ".:'`,"[i % 5]
            blit(get(ch, color), (x, y))

    def draw_dot(self, strength=1.0):
        c = quant(C_HI * strength)
        cx = (self.w // 2 // self.cw) * self.cw
        cy = (int(self.h * 0.52) // self.ch) * self.ch
        self.screen.blit(self.glyphs.get(".", c), (cx, cy))
        self.screen.blit(self.glyphs.get("*", quant(C_LIGHT * strength * 0.6)), (cx, cy - self.ch))

    # ---- bagliore
    def add_glow(self, strength):
        if not self.glow_on or strength <= 0.01:
            return
        s = self.screen
        small = pygame.transform.smoothscale(s, (max(2, self.w // 7), max(2, self.h // 7)))
        k = int(255 * min(1.0, strength) * 0.62)
        small.fill((k, k, k), special_flags=pygame.BLEND_RGB_MULT)
        near = pygame.transform.smoothscale(small, (self.w, self.h))
        tiny = pygame.transform.smoothscale(small, (max(2, self.w // 22), max(2, self.h // 22)))
        far = pygame.transform.smoothscale(tiny, (self.w, self.h))
        s.blit(near, (0, 0), special_flags=pygame.BLEND_RGB_ADD)
        s.blit(far, (0, 0), special_flags=pygame.BLEND_RGB_ADD)
        s.blit(far, (0, 0), special_flags=pygame.BLEND_RGB_ADD)

    def add_haze(self, k):
        if k <= 0.01:
            return
        v = int(255 * min(1.0, k))
        self.haze.set_alpha(v)
        self.screen.blit(self.haze, (0, 0), special_flags=pygame.BLEND_RGB_ADD)

    # ---- un fotogramma
    def frame(self, t):
        self.screen.fill((0, 0, 0))
        t = t % CYCLE
        angle = t * SPIN_SPEED
        tilt = TILT_BASE + math.radians(3.5) * math.sin(t * 0.7)     # leggero dondolio di camera
        t1 = t - T_DOT
        t_full = T_GROW
        glow = 0.0
        haze = 0.0
        sparkle = 0.0
        petals = 0.0

        if t < T_DOT:
            self.particles = None
            self.draw_dot(0.4 + 0.6 * ease(t / T_DOT))
            self.add_glow(0.5)
            return

        if t1 < T_GROW + T_HOLD:
            g = ease(t1 / T_GROW)
            breathe = 1.0 + 0.012 * math.sin(t * 2.2) if t1 > T_GROW else 1.0
            scale = (0.06 + 0.94 * g) * breathe
            theta_min = 15 * math.pi - g * (17 * math.pi)
            cells = self.render_cells(angle, scale, theta_min, tilt)
            haze = 0.25 + 0.75 * g
            sparkle = 0.15 + 0.85 * g
            petals = 1.0
            pulse = math.exp(-max(0.0, t1 - t_full) * 1.6) * 0.35 if t1 > t_full else 0.0
            glow = 0.5 + 0.2 * g + pulse
            self.add_haze(haze)
            if cells:
                self.draw_cells(cells)
                self.last = cells
            else:
                self.draw_dot()
            self.draw_sparkles(t, sparkle)
            self.draw_petals(t, petals)
            self.add_glow(glow)
            return

        t2 = t1 - (T_GROW + T_HOLD)
        if t2 < T_BREAK:
            if self.particles is None:
                self.start_break(self.last)
            self.add_haze(max(0.0, 1.0 - t2 / T_BREAK))
            self.draw_break(t2)
            self.draw_sparkles(t, 1.0)
            self.draw_petals(t, max(0.0, 1.0 - t2 / T_BREAK))
            self.add_glow(0.55 * (1 - 0.5 * t2 / T_BREAK))
            return

        self.draw_sparkles(t, max(0.0, 1 - (t2 - T_BREAK) / T_END))
        self.draw_dot(0.4)
        self.add_glow(0.4)


def run_animation(cfg, save_dir=None, intro=False):
    global np, pygame
    if save_dir:
        os.makedirs(save_dir, exist_ok=True)
        os.environ.setdefault("SDL_VIDEODRIVER", "dummy")
    import numpy as _np
    import pygame as _pg
    np, pygame = _np, _pg
    apply_settings(cfg)

    pygame.init()
    pygame.display.set_caption("Blossom")
    flags = pygame.FULLSCREEN if (FULLSCREEN_START and not save_dir) else 0
    screen = pygame.display.set_mode((0, 0) if flags else (WIN_W, WIN_H), flags)
    clock = pygame.time.Clock()
    app = Blossom(screen)

    t = 0.0
    n = 0
    fullscreen = bool(flags)
    running = True
    while running:
        for e in pygame.event.get():
            if e.type == pygame.QUIT:
                running = False
            elif e.type == pygame.MOUSEBUTTONDOWN and intro:
                running = False
            elif e.type == pygame.KEYDOWN:
                if e.key in (pygame.K_ESCAPE, pygame.K_q):
                    running = False
                elif e.key == pygame.K_SPACE:
                    t = 0.0
                    app.particles = None
                elif e.key == pygame.K_g:
                    app.glow_on = not app.glow_on
                elif e.key == pygame.K_f:
                    fullscreen = not fullscreen
                    if fullscreen:
                        screen = pygame.display.set_mode((0, 0), pygame.FULLSCREEN)
                    else:
                        screen = pygame.display.set_mode((WIN_W, WIN_H))
                    glow = app.glow_on
                    app = Blossom(screen)
                    app.glow_on = glow

        app.frame(t)
        pygame.display.flip()

        if save_dir:
            pygame.image.save(screen, os.path.join(save_dir, f"f{n:04d}.png"))
            n += 1
            t += 1 / FPS
            if t >= CYCLE:
                break
        else:
            t += clock.tick(FPS) / 1000.0 * TIME_SPEED
            if not LOOP and t >= CYCLE:
                break

    pygame.quit()


# =====================================================================
#                          PANNELLO (CLIENT)
# =====================================================================
HERE = os.path.dirname(os.path.abspath(__file__))
SETTINGS_FILE = os.path.join(HERE, "blossom_settings.json")

DEFAULTS = {
    "palette": "Rosa", "message": "let it bloom", "spin": 0.6, "size": 0.37,
    "tilt": 34, "speed": 1.0, "window": "900x900",
    "glow": True, "sparkles": True, "petals": True, "loop": True,
    "intro": True,
}


def load_settings():
    cfg = dict(DEFAULTS)
    try:
        with open(SETTINGS_FILE, "r", encoding="utf-8") as f:
            cfg.update(json.load(f))
    except Exception:
        pass
    return cfg


def save_settings(cfg):
    try:
        with open(SETTINGS_FILE, "w", encoding="utf-8") as f:
            json.dump(cfg, f, indent=2, ensure_ascii=False)
        return True
    except Exception:
        return False


def libs_ok():
    import importlib.util
    return all(importlib.util.find_spec(m) is not None for m in ("pygame", "numpy"))


def launcher():
    import tkinter as tk
    from tkinter import ttk, filedialog, messagebox

    BG, PANEL, FG, MUTED = "#12070e", "#1d0d17", "#ffdcec", "#b88aa3"
    cfg = load_settings()

    root = tk.Tk()
    root.title("Blossom Client")
    root.configure(bg=BG)
    root.resizable(False, False)

    style = ttk.Style(root)
    try:
        style.theme_use("clam")
    except tk.TclError:
        pass
    style.configure("TFrame", background=BG)
    style.configure("Panel.TFrame", background=PANEL)
    style.configure("TLabel", background=PANEL, foreground=FG, font=("Segoe UI", 10))
    style.configure("Muted.TLabel", background=PANEL, foreground=MUTED, font=("Segoe UI", 9))
    style.configure("Title.TLabel", background=BG, foreground="#ff7ab8", font=("Segoe UI", 22, "bold"))
    style.configure("Sub.TLabel", background=BG, foreground=MUTED, font=("Segoe UI", 10))
    style.configure("TCheckbutton", background=PANEL, foreground=FG, font=("Segoe UI", 10))
    style.map("TCheckbutton", background=[("active", PANEL)])
    style.configure("Horizontal.TScale", background=PANEL, troughcolor="#3a1a2c")
    style.configure("Go.TButton", font=("Segoe UI", 12, "bold"), padding=10, background="#e0287a", foreground="white")
    style.map("Go.TButton", background=[("active", "#ff4a95")])
    style.configure("TButton", font=("Segoe UI", 10), padding=6)

    ttk.Label(root, text="Blossom Client", style="Title.TLabel").pack(anchor="w", padx=22, pady=(18, 0))
    ttk.Label(root, text="impostazioni - premi Anteprima per rivedere l'animazione", style="Sub.TLabel").pack(anchor="w", padx=24, pady=(0, 12))

    panel = ttk.Frame(root, style="Panel.TFrame")
    panel.pack(fill="x", padx=18, pady=4, ipadx=14, ipady=10)
    panel.columnconfigure(1, weight=1)

    row = [0]

    def label(text, hint=None):
        ttk.Label(panel, text=text).grid(row=row[0], column=0, sticky="w", padx=(14, 10), pady=7)

    # --- colore
    label("Colore")
    pal_var = tk.StringVar(value=cfg["palette"] if cfg["palette"] in PALETTES else "Rosa")
    pal_box = ttk.Combobox(panel, textvariable=pal_var, values=list(PALETTES), state="readonly", width=14)
    pal_box.grid(row=row[0], column=1, sticky="w", pady=7)
    swatch = tk.Canvas(panel, width=150, height=22, bg=PANEL, highlightthickness=0)
    swatch.grid(row=row[0], column=2, padx=14)

    def draw_swatch(*_):
        swatch.delete("all")
        for i, c in enumerate(PALETTES[pal_var.get()]):
            swatch.create_rectangle(i * 30, 0, i * 30 + 30, 22, fill="#%02x%02x%02x" % c, outline="")
    pal_box.bind("<<ComboboxSelected>>", draw_swatch)
    draw_swatch()
    row[0] += 1

    # --- testo
    label("Testo nei petali")
    msg_var = tk.StringVar(value=cfg["message"])
    ttk.Entry(panel, textvariable=msg_var, width=26).grid(row=row[0], column=1, columnspan=2, sticky="we", padx=(0, 14), pady=7)
    row[0] += 1

    # --- slider
    def slider(text, key, lo, hi, fmt):
        label(text)
        var = tk.DoubleVar(value=float(cfg[key]))
        val = ttk.Label(panel, text=fmt % var.get(), style="Muted.TLabel", width=7)
        def on(v):
            val.config(text=fmt % float(v))
        ttk.Scale(panel, from_=lo, to=hi, variable=var, command=on, length=220).grid(row=row[0], column=1, sticky="we", pady=7)
        val.grid(row=row[0], column=2, sticky="w", padx=14)
        row[0] += 1
        return var

    spin_var = slider("Rotazione", "spin", 0.0, 2.0, "%.2f")
    size_var = slider("Grandezza", "size", 0.20, 0.46, "%.2f")
    tilt_var = slider("Inclinazione", "tilt", 15, 60, "%.0f°")
    speed_var = slider("Velocita'", "speed", 0.4, 2.0, "x%.1f")

    # --- finestra
    label("Finestra")
    win_var = tk.StringVar(value=cfg["window"])
    ttk.Combobox(panel, textvariable=win_var, values=["700x700", "800x800", "900x900", "1000x1000", "Schermo intero"],
                 state="readonly", width=14).grid(row=row[0], column=1, sticky="w", pady=7)
    row[0] += 1

    # --- effetti
    label("Effetti")
    fx = ttk.Frame(panel, style="Panel.TFrame")
    fx.grid(row=row[0], column=1, columnspan=2, sticky="w", pady=4)
    glow_var = tk.BooleanVar(value=cfg["glow"])
    sp_var = tk.BooleanVar(value=cfg["sparkles"])
    pt_var = tk.BooleanVar(value=cfg["petals"])
    loop_var = tk.BooleanVar(value=cfg["loop"])
    intro_var = tk.BooleanVar(value=cfg["intro"])
    ttk.Checkbutton(fx, text="Bagliore", variable=glow_var).grid(row=0, column=0, sticky="w", padx=(0, 14))
    ttk.Checkbutton(fx, text="Polline", variable=sp_var).grid(row=0, column=1, sticky="w", padx=(0, 14))
    ttk.Checkbutton(fx, text="Petali che cadono", variable=pt_var).grid(row=1, column=0, sticky="w", padx=(0, 14))
    ttk.Checkbutton(fx, text="Ripeti in loop", variable=loop_var).grid(row=1, column=1, sticky="w")
    ttk.Checkbutton(fx, text="Intro all'avvio", variable=intro_var).grid(row=2, column=0, sticky="w", padx=(0, 14))
    row[0] += 1

    def collect():
        return {
            "palette": pal_var.get(), "message": msg_var.get(),
            "spin": round(spin_var.get(), 3), "size": round(size_var.get(), 3),
            "tilt": round(tilt_var.get(), 1), "speed": round(speed_var.get(), 2),
            "window": win_var.get(), "glow": glow_var.get(), "sparkles": sp_var.get(),
            "petals": pt_var.get(), "loop": loop_var.get(),
            "intro": intro_var.get(),
        }

    status = tk.StringVar(value="")

    def need_libs():
        if libs_ok():
            return False
        if messagebox.askyesno("Librerie mancanti", "Servono pygame e numpy. Le installo ora?"):
            status.set("Installo pygame e numpy... (puo' richiedere un minuto)")
            root.update()
            r = subprocess.run([sys.executable, "-m", "pip", "install", "pygame", "numpy"],
                               capture_output=True, text=True)
            if r.returncode == 0 and libs_ok():
                status.set("Librerie installate.")
                return False
            messagebox.showerror("Errore", "Installazione non riuscita.\n\n" + (r.stderr or r.stdout)[-900:])
            status.set("")
        return True

    def launch(extra=None):
        c = collect()
        save_settings(c)
        if need_libs():
            return
        cmd = [sys.executable, os.path.abspath(__file__), "--run", SETTINGS_FILE]
        if extra:
            cmd += extra
        subprocess.Popen(cmd)
        status.set("Anteprima avviata. ESC per chiuderla.")

    def save_frames():
        folder = filedialog.askdirectory(title="Dove salvo i fotogrammi PNG?")
        if folder:
            status.set("Salvo i fotogrammi... attendi la fine (una ventina di secondi)")
            launch(["--save", folder])

    def reset():
        pal_var.set(DEFAULTS["palette"]); msg_var.set(DEFAULTS["message"])
        spin_var.set(DEFAULTS["spin"]); size_var.set(DEFAULTS["size"])
        tilt_var.set(DEFAULTS["tilt"]); speed_var.set(DEFAULTS["speed"])
        win_var.set(DEFAULTS["window"]); glow_var.set(True); sp_var.set(True)
        pt_var.set(True); loop_var.set(True); intro_var.set(True); draw_swatch()
        status.set("Impostazioni ripristinate.")

    btns = ttk.Frame(root)
    btns.pack(fill="x", padx=18, pady=(10, 18))
    ttk.Button(btns, text="▶  Anteprima", style="Go.TButton", command=launch).pack(side="left")
    ttk.Button(btns, text="Salva fotogrammi", command=save_frames).pack(side="left", padx=10)
    ttk.Button(btns, text="Ripristina", command=reset).pack(side="left")

    root.mainloop()


if __name__ == "__main__":
    if "--run" in sys.argv:
        i = sys.argv.index("--run")
        path = sys.argv[i + 1] if i + 1 < len(sys.argv) else SETTINGS_FILE
        try:
            with open(path, "r", encoding="utf-8") as f:
                cfg = dict(DEFAULTS); cfg.update(json.load(f))
        except Exception:
            cfg = dict(DEFAULTS)
        sd = None
        if "--save" in sys.argv:
            j = sys.argv.index("--save")
            sd = sys.argv[j + 1] if j + 1 < len(sys.argv) else "frames"
        run_animation(cfg, sd)
    elif "--intro-only" in sys.argv:
        _cfg = load_settings()
        if not _cfg.get("intro", True):
            sys.exit(0)
        if not libs_ok():
            sys.exit(3)                       # niente pygame/numpy: l'app usa l'intro di riserva
        try:
            _c = dict(_cfg)
            _c["loop"] = False
            run_animation(_c, intro=True)
        except Exception:
            sys.exit(4)
        sys.exit(0)
    else:
        _cfg = load_settings()
        if _cfg.get("intro", True) and "--no-intro" not in sys.argv and libs_ok():
            try:
                _c = dict(_cfg)
                _c["loop"] = False
                run_animation(_c, intro=True)
            except Exception as _e:          # se l'intro fallisce, si apre comunque il pannello
                print("Intro non riuscita:", _e)
        launcher()
