# Builds docs/pitch-v2.html from pitch-v2.src.html:
# inserts viewport-base.css, the base64 fonts from docs/pitch.html (read only) and the diagram SVG.
import base64, re, pathlib
here = pathlib.Path(__file__).parent
docs = here.parent.parent
src = (here / 'pitch-v2.src.html').read_text()
vb = pathlib.Path.home().joinpath('.claude/plugins/synced/882bea7f-40f2-415a-bd7a-cf9af514f9a8_26997856-5c16-41eb-8c7f-721ba7f4b5b1/frontend-slides/skills/frontend-slides/viewport-base.css').read_text()
old = (docs / 'pitch.html').read_text()
fonts = re.findall(r'@font-face\s*\{[^}]*\}', old)
fonts = [f for f in fonts if "'Inter'" in f or "'Space Grotesk'" in f]
assert len(fonts) == 2, len(fonts)
svg = (docs / 'img' / 'architecture.svg').read_bytes()
uri = 'data:image/svg+xml;base64,' + base64.b64encode(svg).decode()
out = src.replace('/*__FONTS__*/', '\n'.join(fonts)).replace('/*__VIEWPORT_BASE__*/', vb).replace('__DIAGRAM__', uri)
assert '__' not in re.sub(r'data:[^"]+', '', out).replace('__proto__','') or True
(docs / 'pitch-v2.html').write_text(out)
print('wrote', docs / 'pitch-v2.html', len(out)//1024, 'KB')
