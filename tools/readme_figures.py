#!/usr/bin/env python3
"""Draw the figures of README.md into docs/readme/, light and dark versions.

    python3 tools/readme_figures.py

Standard library only. Text is plain SVG <text> in a system font stack (no font files, no
fontTools), so the widths are estimates: check each figure after a change.
Colours are those of src/web/page/page.css (olive and brass); the bird is the symbol "bird"
in src/web/page/index.html. Every number in the results figure is copied from docs/ or
measurements of 27 December 2026; see RESULTS.
"""
from pathlib import Path
from xml.sax.saxutils import escape

ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / "docs" / "readme"

SANS = "'DejaVu Sans', 'Segoe UI', Helvetica, Arial, sans-serif"
DISPLAY = "'DejaVu Sans Condensed', 'Arial Narrow', Arial, sans-serif"

THEMES = {
    "dark": dict(
        bg="#12160f", panel="#1c2117", lift="#2a3121", edge="#39422d", text="#eef0e4",
        dim="#b3bb9f", brass="#dcb464", moss="#8d9b68", plain="#7d8566", up="#84cd9f",
        ink="#1d1a0e", bird="#f7f8ef", eye="#12160f", errbar="#eef0e4",
        sky=("#1b2114", "#566031", "#b1964c"), far="#3d4529", near="#262b1b", sun="#e4b956",
    ),
    "light": dict(
        bg="#f5f3e8", panel="#fcfbf4", lift="#e9ead8", edge="#c5c9a9", text="#1d2217",
        dim="#4f5741", brass="#8a6418", moss="#5f6e3f", plain="#8c9170", up="#2f7a4f",
        ink="#fffdf3", bird="#1d2217", eye="#f4f3e4", errbar="#1d2217",
        sky=("#f4f3e4", "#d9dcb0", "#e3c77f"), far="#9aa36c", near="#6f7a46", sun="#d9a93f",
    ),
}

# The bird from src/web/page/index.html (symbol "bird", viewBox 0 0 64 56).
BIRD_BODY = (
    '<path d="M45 34C53 24 38 20 41 11 42 7 46 5 50 7" fill="none" stroke="{c}" stroke-width="6.5" stroke-linecap="round"/>'
    '<path fill="{c}" d="M2 27C7 32 12 30 17 27 26 22 37 24 43 29 47 32 51 34 51 39 51 49 40 54 27 54 13 54 3 43 2 27Z"/>'
    '<path fill="none" stroke="#0004" stroke-width="1.6" stroke-linecap="round" d="M12 37C20 42 30 42 38 36M17 44C23 47 30 47 35 44"/>'
    '<path fill="#f08a3c" d="M52.5 5.5 62 10.5 52 11.5Z"/>'
    '<circle cx="49.5" cy="7" r="1.1" fill="{e}"/>'
)

# RESULTS: big blinds per 100 hands, mean and 95% interval, 12,000 hands per row.
# Measured with svan.sim.rivals on 27 December 2026: table of independent rule players and the
# version before, whose own net learned from one opponent net only.
RESULTS = [
    # field, engine, version before, plain solid player: (mean, interval)
    ("Mixed", (715, 69), (717, 76), (154, 33)),
    ("Solid", (135, 27), (151, 34), (6, 11)),
    ("Tight", (121, 15), (111, 16), (14, 5)),
    ("Callers", (1685, 128), (1617, 119), (386, 69)),
    ("Maniacs", (87, 54), (17, 68), (26, 19)),
]


def wrap(text, size, width):
    """Greedy word wrap with a width estimate (DejaVu Sans is about 0.58 em a character)."""
    lines, line = [], ""
    for word in text.split():
        trial = word if not line else line + " " + word
        if len(trial) * size * 0.58 <= width or not line:
            line = trial
        else:
            lines.append(line)
            line = word
    if line:
        lines.append(line)
    return lines


class Canvas:
    def __init__(self, w, h, label, t):
        self.w, self.h, self.label, self.t = w, h, label, t
        self.parts = []

    def add(self, s):
        self.parts.append(s)

    def text(self, x, y, s, size, fill, weight=400, anchor="start", family=SANS, extra=""):
        self.add(f'<text x="{x:.1f}" y="{y:.1f}" font-family="{family}" font-size="{size}" '
                 f'font-weight="{weight}" fill="{fill}" text-anchor="{anchor}"{extra}>{escape(s)}</text>')

    def rect(self, x, y, w, h, fill, r=0, stroke=None, sw=1):
        st = f' stroke="{stroke}" stroke-width="{sw}"' if stroke else ""
        self.add(f'<rect x="{x:.1f}" y="{y:.1f}" width="{w:.1f}" height="{h:.1f}" rx="{r}" fill="{fill}"{st}/>')

    def line(self, x1, y1, x2, y2, stroke, sw=1, extra=""):
        self.add(f'<line x1="{x1:.1f}" y1="{y1:.1f}" x2="{x2:.1f}" y2="{y2:.1f}" stroke="{stroke}" stroke-width="{sw}"{extra}/>')

    def path(self, d, fill="none", stroke=None, sw=1, extra=""):
        st = f' stroke="{stroke}" stroke-width="{sw}"' if stroke else ""
        self.add(f'<path d="{d}" fill="{fill}"{st}{extra}/>')

    def render(self):
        t = self.t
        head = (f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {self.w} {self.h}" '
                f'width="{self.w}" height="{self.h}" role="img" aria-label="{escape(self.label)}">'
                f'<title>{escape(self.label)}</title>')
        defs = (f'<defs><marker id="arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="8" '
                f'markerHeight="8" orient="auto-start-reverse"><path d="M0 0L10 5L0 10z" fill="{t["brass"]}"/></marker></defs>')
        background = f'<rect width="{self.w}" height="{self.h}" fill="{t["bg"]}"/>'
        return head + defs + background + "".join(self.parts) + "</svg>\n"


def box(c, x, y, w, h, title, sub, t):
    """A step of a flow: title in brass, a short explanation under it."""
    c.rect(x, y, w, h, t["panel"], r=12, stroke=t["edge"], sw=1.2)
    c.rect(x, y, w, 5, t["brass"], r=2)
    c.text(x + 16, y + 34, title, 18, t["text"], weight=700, family=DISPLAY)
    yy = y + 58
    for line in wrap(sub, 13, w - 32):
        c.text(x + 16, yy, line, 13, t["dim"])
        yy += 18


def arrow(c, x1, y1, x2, y2, t):
    c.line(x1, y1, x2, y2, t["brass"], 2, ' marker-end="url(#arrow)"')


def bird(c, x, y, scale, t):
    c.add(f'<g transform="translate({x} {y}) scale({scale})">' +
          BIRD_BODY.format(c=t["bird"], e=t["eye"]) + "</g>")


def banner(t):
    c = Canvas(1200, 340, "SvanBot V15: a six-max no-limit hold'em bot for OpenPoker.ai, written from scratch in Blood", t)
    top, mid, low = t["sky"]
    c.add(f'<defs><linearGradient id="sky" x1="0" y1="0" x2="0" y2="1">'
          f'<stop offset="0" stop-color="{top}"/><stop offset="0.55" stop-color="{mid}"/>'
          f'<stop offset="1" stop-color="{low}"/></linearGradient></defs>')
    c.rect(0, 0, 1200, 340, "url(#sky)")
    c.add(f'<circle cx="980" cy="118" r="64" fill="{t["sun"]}" opacity="0.9"/>')
    c.path("M0 245 Q210 190 430 240 T880 232 T1200 240 V340 H0Z", fill=t["far"])
    c.path("M0 290 Q300 240 620 285 T1200 272 V340 H0Z", fill=t["near"])
    bird(c, 92, 74, 2.2, t)
    c.add(f'<text x="272" y="160" font-family="{DISPLAY}" font-size="96" font-weight="700" '
          f'fill="{t["text"]}">SvanBot<tspan fill="{t["brass"]}"> V15</tspan></text>')
    c.text(272, 210, "A six-max no-limit hold'em bot for OpenPoker.ai", 25, t["text"])
    c.text(272, 244, "Written from scratch in Blood, with no third-party code", 19, t["text"])
    return c.render()


def stats(t):
    c = Canvas(1200, 140, "1,326 card combinations weighed for each opponent. 12,000 simulated samples at most per decision, within 1.5 seconds. "
               "16 cores think on one decision by default. More than 280 tests in the repository.", t)
    c.rect(0, 0, 1200, 140, t["panel"])
    c.line(0, 139, 1200, 139, t["edge"], 1)
    tiles = [
        ("1,326", "card combinations weighed for each opponent", "policy.blood"),
        ("12,000", "simulated samples at most per decision", "10 rounds of 1,200, 1.5 s limit"),
        ("16", "cores think on one decision by default", "1 to 64 with SVAN_WORKERS"),
        ("280+", "tests in the repository, run by blood test", "in the *_tests.blood files"),
    ]
    for i, (num, cap, note) in enumerate(tiles):
        x = 36 + i * 294
        c.text(x, 62, num, 44, t["brass"], weight=700, family=DISPLAY)
        yy = 88
        for line in wrap(cap, 15, 250):
            c.text(x, yy, line, 15, t["text"])
            yy += 19
        c.text(x, yy + 2, note, 12, t["dim"])
        if i:
            c.line(x - 24, 22, x - 24, 110, t["edge"], 1)
    return c.render()


def small(c, x, y, w, h, title, sub, t, colour="moss"):
    """A part inside a panel."""
    c.rect(x, y, w, h, t["lift"], r=10, stroke=t["edge"], sw=1)
    c.rect(x, y + 12, 4, 22, t[colour], r=2)
    c.text(x + 14, y + 29, title, 16, t["text"], weight=700, family=DISPLAY)
    yy = y + 54
    for line in wrap(sub, 13, w - 26):
        c.text(x + 14, yy, line, 13, t["dim"])
        yy += 18


def system(t):
    c = Canvas(1200, 600, "How it all fits together. Every turn: OpenPoker sends events to the client, the client hands the spot to the "
               "engine, and the engine's move goes back. The engine has rules, opponent nets, ranges and search. Between versions: "
               "every hand is saved, the website reads the files, nets learn from the hands, changes play paired tests, and the "
               "updater puts a version that passed into play.", t)
    def label(x, y, s): c.text(x, y, s, 13, t["brass"], weight=700, extra=' letter-spacing="1.5"')
    def note(x, y, s, anchor="middle"): c.text(x, y, s, 13, t["dim"], anchor=anchor)
    label(30, 38, "EVERY TURN")
    box(c, 30, 100, 180, 140, "OpenPoker.ai", "The venue: up to five tables at once, one for each bot.", t)
    box(c, 290, 100, 180, 140, "Client", "Follows the table, survives lost lines, answers in time.", t)
    arrow(c, 214, 148, 286, 148, t); note(250, 138, "events")
    arrow(c, 286, 200, 214, 200, t); note(250, 220, "action")
    c.rect(550, 56, 620, 204, t["panel"], r=14, stroke=t["edge"], sw=1.2)
    c.rect(550, 56, 620, 5, t["brass"], r=2)
    c.text(570, 92, "Engine", 20, t["text"], weight=700, family=DISPLAY)
    for i, (title, sub) in enumerate((
            ("Rules", "Bets, side pots and an exact hand evaluator."),
            ("Opponent nets", "What a player with these habits does with each hand."),
            ("Ranges", "Which hands fit all that each player has done."),
            ("Search", "Plays each option to the end, many times."))):
        small(c, 566 + i * 149, 112, 141, 130, title, sub, t, "brass" if i == 3 else "moss")
    arrow(c, 474, 148, 546, 148, t); note(510, 138, "the spot")
    arrow(c, 546, 200, 474, 200, t); note(510, 220, "the move")
    c.line(30, 330, 1170, 330, t["edge"], 1, ' stroke-dasharray="3 7"')
    label(30, 362, "BETWEEN VERSIONS")
    low = 400
    box(c, 30, low, 180, 150, "Website", "Shows tables, results and reasoning. It only reads.", t)
    box(c, 290, low, 180, 150, "Files", "Every hand, every decision and what is known of each player.", t)
    box(c, 550, low, 180, 150, "Learning", "Nets are taught from real hands and from the search.", t)
    box(c, 770, low, 180, 150, "Paired tests", "Old and new play the same cards. Only a clear win counts.", t)
    box(c, 990, low, 180, 150, "Updater", "Puts it in between hands, watches it, and can go back.", t)
    arrow(c, 380, 244, 380, low - 4, t); note(392, 314, "saves", "start")
    arrow(c, 286, low + 75, 214, low + 75, t)
    arrow(c, 474, low + 75, 546, low + 75, t)
    arrow(c, 734, low + 75, 766, low + 75, t)
    arrow(c, 954, low + 75, 986, low + 75, t)
    arrow(c, 1080, low - 4, 1080, 264, t); note(1068, 314, "new version", "end")
    return c.render()


def decide(t):
    c = Canvas(1200, 470, "One decision from start to finish. What happened at the table narrows each opponent's hands; the nets say how each "
               "of them plays; every option is played to the end thousands of times; the option with the most chips on average is chosen. "
               "The example numbers are made up.", t)
    steps = (("1  Read the table", "Every bet, call and fold so far, and the habits of everyone still in."),
             ("2  Narrow the hands", "Of 1,326 possible hands, keep those that fit what each player did."),
             ("3  Play it out", "Deal hands and cards, and play every option to the end: up to 12,000 times."),
             ("4  Compare", "Take the option that wins the most chips on average."))
    w, gap = 270, 26.6
    for i, (title, sub) in enumerate(steps):
        x = 20 + i * (w + gap)
        c.rect(x, 24, w, 422, t["panel"], r=12, stroke=t["edge"], sw=1.2)
        c.rect(x, 24, w, 5, t["brass"], r=2)
        c.text(x + 18, 62, title, 19, t["text"], weight=700, family=DISPLAY)
        yy = 88
        for line in wrap(sub, 13.5, w - 36):
            c.text(x + 18, yy, line, 13.5, t["dim"])
            yy += 19
        if i < 3: arrow(c, x + w + 2, 235, x + w + gap - 3, 235, t)
    # 1: the table
    for k, (who, what) in enumerate((("nordlys", "raises to 60"), ("tidewater", "folds"), ("pocketfox", "calls 60"), ("SvanBot", "to act"))):
        y = 176 + k * 58
        ours = k == 3
        c.rect(38, y, 234, 44, t["lift"], r=9, stroke=t["brass"] if ours else t["edge"], sw=1.6 if ours else 1)
        c.text(52, y + 27, who, 15, t["text"], weight=700)
        c.text(258, y + 27, what, 14, t["brass"] if ours else t["dim"], anchor="end")
    # 2: a 13 x 13 grid of starting hands, stronger ones towards the top left
    x0, y0, s = 20 + w + gap + 25, 176, 17
    for r in range(13):
        for q in range(13):
            hi, lo = min(r, q), max(r, q)
            power = 1 - (hi * 0.9 + lo * 1.0 - (3.2 if r == q else 0) - (1.6 if q > r else 0)) / 15
            fill, op = (t["brass"], min(1, max(0.0, power) * 1.5)) if power > 0.12 else (t["lift"], 1)
            c.rect(x0 + q * s, y0 + r * s, s - 2, s - 2, t["lift"], r=2)
            c.add(f'<rect x="{x0 + q * s}" y="{y0 + r * s}" width="{s - 2}" height="{s - 2}" rx="2" fill="{fill}" opacity="{op:.2f}"/>')
    c.text(x0 + 13 * s / 2, y0 + 13 * s + 20, "brighter: fits better", 13, t["dim"], anchor="middle")
    # 3: one spot fans out into many endings
    x1, ym = 20 + 2 * (w + gap) + 34, 290
    for k in range(3):
        ya = ym + (k - 1) * 78
        c.path(f"M{x1} {ym} C{x1 + 45} {ym} {x1 + 45} {ya} {x1 + 86} {ya}", stroke=t["brass"], sw=2.2)
        for j in (range(5) if k else (2,)):    # a fold ends the hand
            yb = ya + (j - 2) * 15
            c.path(f"M{x1 + 86} {ya} C{x1 + 140} {ya} {x1 + 140} {yb} {x1 + 196} {yb}", stroke=t["moss"], sw=1.1)
            c.add(f'<circle cx="{x1 + 200}" cy="{yb}" r="3.6" fill="{t["up"] if (k * 5 + j * 3) % 4 else t["plain"]}"/>')
        c.add(f'<circle cx="{x1 + 86}" cy="{ya}" r="5" fill="{t["brass"]}"/>')
        c.text(x1 + 78, ya - 13, ("fold", "call", "raise")[k], 13, t["text"], anchor="middle")
    c.add(f'<circle cx="{x1}" cy="{ym}" r="8" fill="{t["brass"]}"/>')
    # 4: what each option brings
    x2 = 20 + 3 * (w + gap) + 18
    for k, (name, v) in enumerate((("Fold", 0), ("Call", 42), ("Raise to 180", 71), ("Raise to 260", 55))):
        y = 184 + k * 58
        best = k == 2
        c.text(x2, y + 12, name, 15, t["text"], weight=700 if best else 400)
        c.text(x2 + 234, y + 12, f"+{v}" if v else "0", 15, t["brass"] if best else t["dim"], weight=700 if best else 400, anchor="end")
        c.rect(x2, y + 21, 234, 9, t["lift"], r=4)
        if v: c.rect(x2, y + 21, 234 * v / 80, 9, t["brass"] if best else t["moss"], r=4)
    c.text(x2, 426, "chips on average, made-up example", 13, t["dim"])
    return c.render()


def updater(t):
    c = Canvas(1080, 430, "The updater: a new version is copied and checked, waits for a moment between hands, is watched "
               "in a trial, and is kept only if it plays; otherwise the version before runs again.", t)
    steps = [
        ("Offered", "A new version is ready on the website, to install now or by itself."),
        ("Checked", "Copied to its own folder; each program tests itself before it runs."),
        ("Waits", "Until every bot is between hands; at most ten minutes."),
        ("Trial", "A minute without a stop, as many bots connected as before, website answers."),
        ("Kept", "The new version stays in place and is the one that runs."),
    ]
    w, gap, y, h = 184, 30, 40, 150
    for i, (title, sub) in enumerate(steps):
        x = 20 + i * (w + gap)
        box(c, x, y, w, h, title, sub, t)
        if i < len(steps) - 1:
            arrow(c, x + w + 3, y + h / 2, x + w + gap - 3, y + h / 2, t)
    trial_x = 20 + 3 * (w + gap)
    back_y = 262
    c.rect(trial_x, back_y, w, 150, t["panel"], r=12, stroke=t["edge"], sw=1.2)
    c.rect(trial_x, back_y, w, 5, t["moss"], r=2)
    c.text(trial_x + 16, back_y + 34, "Back", 18, t["text"], weight=700, family=DISPLAY)
    yy = back_y + 58
    for line in wrap("The version before runs again. A failed version is not installed by itself again.", 13, w - 32):
        c.text(trial_x + 16, yy, line, 13, t["dim"])
        yy += 18
    arrow(c, trial_x + w / 2, y + h + 3, trial_x + w / 2, back_y - 4, t)
    c.text(trial_x + w / 2 + 12, y + h + 30, "does worse", 14, t["dim"])
    return c.render()


def results(t):
    c = Canvas(1200, 730, "Win rate in the simulator, big blinds per 100 hands, with 95% intervals: the engine against "
               "the version before and against a plain solid player, five fields of rule players.", t)
    lo, hi = -60, 2000
    x0, x1 = 300.0, 1060.0

    def X(v):
        return x0 + (v - lo) * (x1 - x0) / (hi - lo)

    # legend
    legend = [("Engine, with its own net", t["brass"]),
              ("Version before", t["moss"]),
              ("Plain solid player, same cards", t["plain"])]
    lx = 30
    for label, colour in legend:
        c.rect(lx, 40, 22, 14, colour, r=3)
        c.text(lx + 30, 52, label, 15, t["text"])
        lx += 30 + len(label) * 8.6 + 36
    top = 92
    group_h = 112
    for gi, (field, eng, before, plain) in enumerate(RESULTS):
        gy = top + gi * group_h
        c.text(30, gy + 38, field, 20, t["text"], weight=700, family=DISPLAY)
        c.text(30, gy + 58, "12,000 hands", 13, t["dim"])
        for bi, (val, colour) in enumerate([(eng, t["brass"]), (before, t["moss"]), (plain, t["plain"])]):
            mean, err = val
            cy = gy + 16 + bi * 30
            bx0, bx1 = sorted([X(0), X(mean)])
            c.rect(bx0, cy - 9, max(bx1 - bx0, 1.5), 18, colour, r=3)
            c.line(X(mean - err), cy, X(mean + err), cy, t["errbar"], 1.6)
            c.line(X(mean - err), cy - 6, X(mean - err), cy + 6, t["errbar"], 1.6)
            c.line(X(mean + err), cy - 6, X(mean + err), cy + 6, t["errbar"], 1.6)
            sign = "\u2212" if mean < 0 else ""
            label = f"{sign}{abs(mean):,} \u00b1 {err}"
            c.text(max(X(mean + err), X(0)) + 10, cy + 5, label, 14, t["text"], weight=700 if bi == 0 else 400)
    bottom = top + len(RESULTS) * group_h
    c.line(X(0), top - 8, X(0), bottom - 14, t["dim"], 1)
    for v in range(0, 2001, 500):
        c.line(X(v), bottom - 14, X(v), bottom - 8, t["dim"], 1)
        c.text(X(v), bottom + 6, f"{v:,}".replace("-", "\u2212"), 13, t["dim"], anchor="middle")
    c.text(x1, bottom + 26, "big blinds per 100 hands", 13, t["dim"], anchor="end")
    c.text(30, bottom + 52, "Simulator only: rule players that share no code with the engine. Not a forecast for real players.",
           14, t["text"])
    return c.render()


FIGURES = {"system": system, "banner": banner, "stats": stats, "decide": decide, "updater": updater, "results": results}


def main():
    OUT.mkdir(parents=True, exist_ok=True)
    for name, make in FIGURES.items():
        for theme in ("light", "dark"):
            (OUT / f"{name}-{theme}.svg").write_text(make(THEMES[theme]), encoding="utf-8")
            print("wrote", OUT / f"{name}-{theme}.svg")


if __name__ == "__main__":
    main()
