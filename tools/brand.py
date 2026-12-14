"""Generate the AXIOM brand marks (SVG). Geometry is defined once here.

Construction: cap height 48, stroke 7, butt caps, mitre joins.
  A  - a Λ without a crossbar; the crossbar is a short signal-cyan tick (the instant)
  X  - two strokes; their crossing is a signal-cyan square
  I  - a single bar
  O  - a circle
  M  - two verticals joined by a V
Icon: an X whose upper half is lit (reading as A), crossed by a horizontal
time axis, with the instant marked where the three meet.
"""
import os

OUT = os.path.join(os.path.dirname(__file__), "..", "brand")
os.makedirs(OUT, exist_ok=True)
S, H, GAP = 7, 48, 13


def letters(fg, accent):
    parts, x = [], 0
    # A
    parts.append(f'<path d="M{x} {H} L{x+17} 0 L{x+34} {H}" fill="none" stroke="{fg}" stroke-width="{S}" stroke-linejoin="miter" stroke-miterlimit="10"/>')
    parts.append(f'<rect x="{x+11}" y="{H-17}" width="12" height="5" fill="{accent}"/>')
    x += 34 + GAP
    # X
    parts.append(f'<path d="M{x} 0 L{x+32} {H} M{x+32} 0 L{x} {H}" fill="none" stroke="{fg}" stroke-width="{S}"/>')
    parts.append(f'<rect x="{x+11.5}" y="{H/2-4.5}" width="9" height="9" fill="{accent}"/>')
    x += 32 + GAP
    # I
    parts.append(f'<path d="M{x+3.5} 0 L{x+3.5} {H}" stroke="{fg}" stroke-width="{S}"/>')
    x += 7 + GAP
    # O
    parts.append(f'<circle cx="{x+24}" cy="{H/2}" r="{H/2 - S/2}" fill="none" stroke="{fg}" stroke-width="{S}"/>')
    x += 48 + GAP
    # M
    parts.append(f'<path d="M{x+3.5} {H} L{x+3.5} 2 L{x+21} 30 L{x+38.5} 2 L{x+38.5} {H}" fill="none" stroke="{fg}" stroke-width="{S}" stroke-linejoin="miter" stroke-miterlimit="10"/>')
    x += 42
    return "\n  ".join(parts), x


def wordmark(name, fg, accent, bg=None, pad=16):
    body, w = letters(fg, accent)
    W, Hh = w + 2 * pad, H + 2 * pad
    bgrect = f'<rect width="{W}" height="{Hh}" fill="{bg}"/>\n  ' if bg else ""
    svg = (f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {W} {Hh}" width="{W*2}" height="{Hh*2}" role="img" aria-label="AXIOM">\n'
           f'  <title>AXIOM</title>\n  {bgrect}<g transform="translate({pad} {pad})">\n  {body}\n  </g>\n</svg>\n')
    open(os.path.join(OUT, name), "w").write(svg)


def icon(name, bg="#080B12", lit="#F2F5FA", dim="#3B4B60", accent="#00D9FF", border="#1E2A3A", rounded=True):
    r = 14 if rounded else 0
    bgel = f'<rect x="0.5" y="0.5" width="63" height="63" rx="{r}" fill="{bg}" stroke="{border}"/>' if bg else ""
    # A whose crossbar is a time axis running through it; the instant sits on the axis.
    svg = f'''<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64" width="128" height="128" role="img" aria-label="AXIOM">
  <title>AXIOM</title>
  {bgel}
  <path d="M6 39 H58" stroke="{dim}" stroke-width="2"/>
  <path d="M15 51 L32 13 L49 51" fill="none" stroke="{lit}" stroke-width="5.5" stroke-linejoin="miter" stroke-miterlimit="10"/>
  <path d="M22.5 39 H41.5" stroke="{lit}" stroke-width="2"/>
  <rect x="28" y="35" width="8" height="8" fill="{accent}"/>
</svg>
'''
    open(os.path.join(OUT, name), "w").write(svg)


wordmark("axiom-wordmark.svg", "#F2F5FA", "#00D9FF")                       # primary, transparent, for dark UI
wordmark("axiom-wordmark-dark.svg", "#F2F5FA", "#00D9FF", bg="#080B12")    # dark-background version
wordmark("axiom-wordmark-light.svg", "#080B12", "#007E94", bg="#F2F5FA")   # light-background version
wordmark("axiom-wordmark-mono.svg", "#000000", "#000000")                  # monochrome
icon("axiom-icon.svg")                                                      # compact app icon
icon("axiom-icon-mono.svg", bg=None, lit="#000000", dim="#000000", accent="#000000")
print("brand written to", os.path.abspath(OUT))
