"""Draws media/icon.woff: the graph of our icon in one color, for the bottom bar and buttons, which only take icons from a font.
Needs: fonttools, shapely.
  python docs/icon-font.py media/icon.woff
"""
import sys

from fontTools.fontBuilder import FontBuilder
from fontTools.pens.ttGlyphPen import TTGlyphPen
from shapely.geometry import LineString, Point
from shapely.geometry.polygon import orient
from shapely.ops import unary_union

SIZE, UNIT = 16, 64  # drawn on 16 x 16, y down, like the other icons


def curve(a, b, c, d, steps=24):
    at = [i / steps for i in range(steps + 1)]
    return [tuple((1 - t) ** 3 * a[i] + 3 * (1 - t) ** 2 * t * b[i] + 3 * (1 - t) * t * t * c[i] + t ** 3 * d[i] for i in (0, 1)) for t in at]


def ring(x, y):
    return Point(x, y).buffer(2.3).difference(Point(x, y).buffer(1.1))


graph = unary_union([
    ring(4.4, 3.2), ring(4.4, 12.8), Point(11.9, 7).buffer(2.4),
    LineString([(4.4, 5.2), (4.4, 10.8)]).buffer(.6, cap_style='flat'),
    LineString(curve((4.4, 10.6), (4.4, 8.9), (11.9, 12), (11.9, 8.6))).buffer(.6, cap_style='flat'),
])
pen = TTGlyphPen(None)
for shape in getattr(graph, 'geoms', [graph]):
    shape = orient(shape, 1)  # clockwise once y points up
    for line in (shape.exterior, *shape.interiors):
        points = [(round(x * UNIT), round((SIZE - y) * UNIT)) for x, y in line.coords[:-1]]
        pen.moveTo(points[0])
        for point in points[1:]:
            pen.lineTo(point)
        pen.closePath()

em = SIZE * UNIT
font = FontBuilder(em, isTTF=True)
font.setupGlyphOrder(['.notdef', 'graph'])
font.setupCharacterMap({0xE001: 'graph'})
font.setupGlyf({'.notdef': TTGlyphPen(None).glyph(), 'graph': pen.glyph()})
font.setupHorizontalMetrics({'.notdef': (em, 0), 'graph': (em, 0)})
font.setupHorizontalHeader(ascent=em, descent=0)
font.setupNameTable({'familyName': 'my-commit-graph', 'styleName': 'Regular'})
font.setupOS2(sTypoAscender=em, sTypoDescender=0, usWinAscent=em, usWinDescent=0)
font.setupPost()
font.font.flavor = 'woff'
font.save(sys.argv[1])
