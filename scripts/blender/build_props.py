"""Build one or all Phase 6 props in Blender's background session.

blender --background --factory-startup --python scripts/blender/build_props.py -- biplane
"""

import argparse
from math import cos, pi, sin, tau
from pathlib import Path
from random import Random
import sys

import bpy
from mathutils import Matrix, Vector

sys.dont_write_bytecode = True
sys.path.insert(0, str(Path(__file__).resolve().parent))
from papercraft_kit import (apply_modifiers, block, craft, empty, finish_prop,
                           fix_normals, lathe, make_papercraft_material, mesh, panel, reset_scene, rod)


PALETTES = {
    "kraft": ("#9C7146", "#C99D66"), "wood": ("#6A492F", "#AA7947"),
    "edge": ("#4C3629", "#765537"), "cotton": ("#CBB28C", "#EFE0B9"),
    "cream": ("#D9C298", "#F6E7C0"), "brass": ("#876740", "#BA9155"),
    "rust": ("#8D442F", "#C47B55"), "terracotta": ("#8E503D", "#CB8866"),
    "red": ("#8C292D", "#B83B35"), "vermilion": ("#AC3A34", "#D96852"),
    "petal_edge": ("#682632", "#AD3C43"), "moss": ("#3E4D2D", "#657849"),
    "leaf": ("#556B3B", "#809357"), "stone": ("#817367", "#B0A18A"),
    "chalk": ("#A2947E", "#C7B79B"), "slate": ("#534B47", "#7B6B63"),
    "charcoal": ("#342820", "#5E4434"), "soil": ("#4B372C", "#6A5140"),
    "ember": ("#A8442B", "#E48D53"),
}


def paper(key):
    material = bpy.data.materials.get(key)
    return material if material else make_papercraft_material(key, *PALETTES[key])


def moving(objects, name):
    for obj in objects:
        group = obj.vertex_groups.new(name=name)
        group.add(list(range(len(obj.data.vertices))), 1, "REPLACE")


def placed(objects, position, normal=(0, 0, 1), scale=1):
    bpy.context.view_layer.update()
    rotation = Vector((0, 0, 1)).rotation_difference(Vector(normal).normalized())
    mount = Matrix.LocRotScale(Vector(position), rotation, Vector((scale,) * 3))
    for obj in objects:
        obj.matrix_world = mount @ obj.matrix_world


def folded_leaf(center, yaw, size, material, thickness=.006):
    along = Vector((sin(yaw), -cos(yaw), .48)) * size
    across = Vector((cos(yaw), sin(yaw), 0)) * size
    origin = Vector(center)
    rows = []
    for step, width, curl in [(0, .035, 0), (.32, .34, .12), (.70, .27, .06), (1, .014, -.02)]:
        ridge = origin + along * step
        rows.append([ridge - across * width, ridge + Vector((0, 0, size * curl)), ridge + across * width])
    return panel("Folded leaf", rows, material, thickness=thickness, edge=0)


def paper_bloom(position, size, detail=True, shift=0):
    x, y, z = position
    petals = [lathe("Rolled rose heart", position, [(0,0),(.16*size,0),(.24*size,.23*size),
              (.14*size,.43*size),(0,.39*size)], paper("red"), segments=7, edge=0)]
    layers = [(7, .74, .0), (6, .52, .16), (5, .31, .30), (4, .12, .39)] if detail else [(5, .69, 0), (4, .29, .25)]
    for layer, (pieces, spread, rise) in enumerate(layers):
        for index in range(pieces):
            angle = tau * (index / pieces + layer * .072 + shift)
            length = size * (.57 - .047 * layer)
            cup = size * (.35 + .14 * layer)
            rows = []
            for t in ([0, .36, .73, 1] if detail else [0, .58, 1]):
                width = size * (.07 + (.32 if detail else .38) * sin(pi * t * .75)) * (1 - layer * .11)
                row = []
                for u in (-1, 0, 1):
                    radius = size * spread * .44 + length * (t - .21 * t ** 4) - abs(u) * .14 * size * t
                    tangential = u * width + .022 * size * sin(index + t * 9)
                    curl = sin(t * pi * .82) * cup + size * rise + abs(u) * .12 * size * t
                    row.append((x + radius * sin(angle) + tangential * cos(angle),
                                y - radius * cos(angle) + tangential * sin(angle), z + curl))
                rows.append(row)
            shade = ("red", "vermilion", "petal_edge")[(index + layer + (index % 3 == 0)) % 3]
            petals.append(panel("Deckled rose petal", rows, paper(shade),
                                thickness=size * (.07 if detail else .047),
                                edge=.002 if detail else .001 if layer == 0 else 0,
                                wobble=.004 if layer == 0 else 0))
    return petals


def rose_stem(height, size, detail=True):
    knee = (-.035, .018, height * .51)
    blossom = (.013, -.011, height)
    stem = [rod("Cut stem", (0, 0, 0), knee, .014, paper("moss"), top=.012),
            rod("Curving stem", knee, blossom, .012, paper("leaf"), top=.008)]
    stem += [folded_leaf((-.028, .011, height * .39), -1.65, size * 1.03, paper("moss")),
             folded_leaf((-.016, .012, height * .65), 1.20, size * .92, paper("leaf"))]
    return stem + paper_bloom(blossom, size, detail)


def aircraft_wing(name, span, chord, y, z, taper=.21):
    sections = []
    for x in (-1, -.88, -.56, -.26, 0, .26, .56, .88, 1):
        tip = abs(x) ** 5
        length = chord * (1 - tip * taper)
        ridge = z + .039 * abs(x) - .044 * x
        sections.append([(x * span / 2, y + length * u + .024 * tip, ridge + camber * chord)
                         for u, camber in [(-.52, 0), (-.27, .092), (.08, .11), (.35, .058), (.49, .012)]])
    wing = panel(name, sections, paper("cotton"), thickness=.032, edge=.007, wobble=.008)
    wing.data.materials.append(paper("cream"))
    wing.data.materials.append(paper("rust"))
    for face in wing.data.polygons:
        row, chord_row = divmod(face.index, 4)
        face.material_index = 2 if row in (0, 7) else int(chord_row in (0, 2))
    for row in (1, 2, 3, 5, 6, 7):
        first, *_, last = sections[row]
        rib = [[(x + .007 * offset, py, pz + .011) for offset in (-1, 1)] for x, py, pz in sections[row]]
        panel("Raised wing stitching", rib, paper("kraft"), thickness=.006, edge=0)
        if row in (1, 7):
            rod("Wing cap seam", first, last, .008, paper("wood"), segments=5, edge=0)


def biplane():
    stations = [(1.16, .050, .436, .553), (.83, .085, .392, .596), (.42, .125, .392, .679),
                (.09, .185, .405, .775), (-.28, .230, .392, .821), (-.71, .222, .409, .799),
                (-1.02, .172, .454, .732)]
    sides = 12
    vertices = [(width * sin(i * tau / sides), y, (low + high) / 2 + (high - low) / 2 * cos(i * tau / sides))
                for y, width, low, high in stations for i in range(sides)]
    faces = [tuple(range(sides)), tuple(reversed(range(len(vertices) - sides, len(vertices))))]
    for row in range(len(stations) - 1):
        for i in range(sides):
            j = (i + 1) % sides
            if row == 3 and i in (0, 1, 10, 11):
                continue
            faces.append((row*sides+i, row*sides+j, (row+1)*sides+j, (row+1)*sides+i))
    fuselage = mesh("Fold-seamed fuselage", vertices, faces, paper("kraft"))
    fix_normals(fuselage)
    fuselage.data.materials.append(paper("rust"))
    fuselage.data.materials.append(paper("wood"))
    for face in fuselage.data.polygons:
        height = sum(fuselage.data.vertices[v].co.z for v in face.vertices) / len(face.vertices)
        face.material_index = 2 if height < .47 else int(.57 < height < .64)
    craft(fuselage, edge=.009, wobble=.012)
    block("Cockpit seat", (0, -.076, .66), (.26, .24, .063), paper("charcoal"), edge=.019)
    for side in (-1, 1):
        rod("Cockpit rolled hem", (side * .097, .11, .764), (side * .143, -.28, .793), .018, paper("edge"))
        rod("Fuselage fold", (side * .058, 1.06, .48), (side * .194, -.82, .57), .012, paper("wood"), segments=5)
    rod("Copper nose", (0, -.89, .59), (0, -1.114, .592), .208, paper("rust"), top=.169, segments=14)
    rod("Rolled nose rim", (0, -1.070, .59), (0, -1.117, .592), .174, paper("brass"), segments=14)
    rod("Propeller hub", (0, -1.119, .591), (0, -1.203, .591), .073, paper("edge"), top=.058, segments=12)
    pivot = (0, -1.181, .591)
    blade = panel("Bent laminated airscrew", [[(-.22, -1.188, .241), (-.161, -1.202, .214)],
                  [(-.129, -1.169, .412), (-.064, -1.201, .401)], [(-.045, -1.165, .591), (.046, -1.195, .591)],
                  [(.063, -1.176, .773), (.133, -1.213, .764)], [(.164, -1.190, .959), (.218, -1.217, .930)]],
                  paper("wood"), thickness=.027, edge=.006)
    cap = rod("Propeller cap", (0, -1.203, .591), (0, -1.229, .591), .043, paper("brass"), segments=10)
    moving([blade, cap], "Propeller")

    aircraft_wing("Upper card wing", 3.2, .74, -.28, 1.169)
    aircraft_wing("Lower card wing", 2.66, .69, -.17, .495)
    aircraft_wing("Tail wing", 1.0, .36, .91, .565)
    panel("Folded red rudder", [[(0, 1.165, .552), (.018, .69, .59)],
          [(0, 1.143, .789), (.026, .90, .851)], [(0, 1.097, .902), (.009, 1.011, .940)]],
          paper("rust"), thickness=.025, edge=.005, wobble=.005)
    for side in (-1, 1):
        for y in (-.49, -.01):
            rod("Interplane upright", (side * .92, y, .530), (side * 1.103, y - .071, 1.22), .023, paper("wood"))
        rod("Tension wire", (side * .94, -.47, .540), (side * 1.10, -.076, 1.24), .007, paper("edge"), segments=5, edge=0)
        rod("Cabane", (side * .15, -.63, .71), (side * .46, -.53, 1.20), .018, paper("wood"), segments=6)
        rod("Broken-in landing strut", (side * .18, -.36, .436), (side * .54, -.42, .153), .028, paper("brass"))
        rod("Diagonal landing brace", (side * .23, -.79, .448), (side * .54, -.42, .153), .018, paper("wood"))
        rod("Pressed tire", (side * .481, -.42, .153), (side * .598, -.42, .153), .153, paper("charcoal"), segments=16, edge=0)
        rod("Layered hubcap", (side * .595, -.42, .153), (side * .609, -.42, .153), .088, paper("kraft"), segments=12)
        rod("Axle pin", (side * .606, -.42, .153), (side * .628, -.42, .153), .034, paper("brass"), segments=9)
    rod("Tail skid", (0, .95, .454), (0, 1.105, .074), .026, paper("edge"))
    return [("Propeller", pivot)]


def rose_pedestal():
    lathe("Octagonal footprint", (0, 0, 0), [(0,0), (.605,0), (.647,.034), (.638,.087), (.561,.128), (0,.128)],
          paper("stone"), segments=10, yaw=.157, edge=.012)
    lathe("Carved layered pedestal", (0, 0, 0), [(0,.096), (.549,.096), (.511,.166), (.413,.193), (.366,.267),
          (.349,.417), (.405,.479), (.506,.510), (0,.515)], paper("chalk"), segments=10, warp=.018, yaw=.157, edge=.010, wobble=.008)
    for i in range(10):
        angle = tau * i / 10
        rib = block("Incised leaf relief", (.372*cos(angle), .372*sin(angle), .320), (.062, .04, .212),
                    paper("stone"), angle=(0, -.16, angle - pi/2), edge=.006)
        rib.rotation_euler.x = .12
    lathe("Split masonry crown", (0, 0, 0), [(0,.461), (.450,.464), (.484,.506), (.493,.537), (.458,.574), (.42,.581), (0,.581)],
          paper("stone"), segments=12, warp=.022, yaw=.10, edge=.006, wobble=.007)
    lathe("Aged brass tray", (0, 0, 0), [(.36,.564), (.410,.564), (.440,.588), (.434,.612),
          (.422,.630), (.411,.630), (.385,.599), (.36,.599)], paper("brass"), segments=48, closed=True, edge=0)
    lathe("Earth under the dome", (0, 0, 0), [(0,.578), (.394,.581), (.370,.616), (.283,.622), (0,.621)],
          paper("soil"), segments=20, warp=.013, edge=.002)
    placed(rose_stem(.468, .154), (-.025, .018, .620))
    return []


def crater(position, normal, radius, height, yaw):
    volcano = lathe("Open hand-cut crater", (0, 0, 0), [(.87*radius,-.065), (1.02*radius,.012),
                    (.81*radius,.061), (.68*radius,height*.62), (.58*radius,height), (.41*radius,height-.015),
                    (.36*radius,height*.50), (.28*radius,height*.36), (0,height*.33)],
                    paper("terracotta"), segments=12, warp=.13, yaw=yaw, edge=.005, wobble=.006)
    volcano.data.materials.append(paper("charcoal"))
    volcano.data.materials.append(paper("rust"))
    for face in volcano.data.polygons:
        face.material_index = (1 if face.index >= 12*5 else int(face.index % 3 == 0)*2)
    coals = lathe("Crater embers", (0, 0, 0), [(0,height*.34), (.27*radius,height*.35),
                  (.25*radius,height*.38), (0,height*.388)], paper("ember"), segments=9, edge=0)
    placed([volcano, coals], position, normal)
    return Vector(position) + Vector(normal).normalized() * height * .66


def chair_frame():
    pieces = []
    for x in (-.222, .222):
        for y, lean in ((-.184, .026), (.200, -.029)):
            width = .052
            bottom = [(x+a, y+b, 0) for a,b in [(-width,-.044), (width,-.044), (width,.044), (-width,.044)]]
            top = [(px*.93, py+lean, .402) for px,py,_ in bottom]
            leg = mesh("Tapered chair foot", bottom + top,
                       [(3,2,1,0),(0,1,5,4),(1,2,6,5),(2,3,7,6),(3,0,4,7),(4,5,6,7)], paper("wood"))
            pieces.append(craft(leg, edge=.010))
        pieces.append(rod("Back rail", (x, .158, .343), (x * 1.12, .256, .995), .040, paper("wood"), top=.032))
        pieces.append(rod("Underseat stretcher", (x, -.177, .209), (x, .189, .226), .029, paper("edge"), segments=6))
    for index in range(5):
        pieces.append(block("Separate seat slat", (0, -.168 + index * .088, .398 + index*.003),
                            (.536, .082, .047), paper("kraft" if index % 2 else "wood"), angle=(0, .008*(index-2), 0), edge=.008, wobble=.005))
    for index in range(3):
        pieces.append(block("Watercolored back slat", (0, .192 + index * .024, .602 + index * .139),
                            (.552, .045, .099), paper("kraft" if index != 1 else "rust"),
                            angle=(-.13, -.013 + index*.017, .006), edge=.010, wobble=.006))
    pieces.append(panel("Pressed card veneer", [[(-.226,.188,.716),(.231,.190,.715)],
                        [(-.230,.192,.746),(.230,.194,.748)], [(-.222,.195,.772),(.226,.196,.777)]],
                        paper("kraft"), thickness=.007, edge=.003, wobble=.004))
    for x in (-.191, .191):
        for z in (.603, .881):
            pieces.append(rod("Aged tack", (x, .144 + (z-.60)*.17, z), (x, .157 + (z-.60)*.17, z),
                              .017, paper("brass"), segments=7, edge=0))
    return pieces


def planet():
    bpy.ops.mesh.primitive_ico_sphere_add(subdivisions=4, radius=.793)
    body = bpy.context.object
    body.name = "Crumpled terracotta B612"
    rng = Random(612)
    for vertex in body.data.vertices:
        x, y, z = vertex.co
        vertex.co *= 1 + .019 * sin(x*15 + z*11) * cos(y*14) + rng.uniform(-.013, .014)
    for shade in ("terracotta", "rust", "kraft", "slate"):
        body.data.materials.append(paper(shade))
    for face in body.data.polygons:
        if rng.random() < .20:
            face.material_index = rng.choice([1, 1, 2, 3])
    craft(body, edge=0, wobble=.012)
    for i, (normal, radius, height) in enumerate([((-.57,-.39,.72), .215,.248), ((.36,-.48,.80), .170,.201), ((.23,.60,.79), .148,.155)]):
        top = Vector(normal).normalized() * .764
        anchor = crater(top, normal, radius, height, i * .32)
        empty(f"EmberMount{1+i}", anchor)
    normal = Vector((.63, -.60, .49)).normalized()
    placed(rose_stem(.37, .13, False), normal * .769, normal, .49)
    normal = Vector((-.43, .63, .64)).normalized()
    placed(chair_frame(), normal * .766, normal, .174)
    return []


def masonry_block(name, angle, width, inner, outer, low, high, material):
    angles = [angle + width * step / 3 for step in range(4)]
    vertices = [(r * cos(a), r * sin(a), z) for a in angles for r, z in
                [(inner, low), (outer, low), (outer, high), (inner, high)]]
    faces = [(3, 2, 1, 0), (12, 13, 14, 15)]
    for offset in (0, 4, 8):
        for i in range(4):
            j = (i + 1) % 4
            faces.append((offset + i, offset + j, offset + 4 + j, offset + 4 + i))
    stone = mesh(name, vertices, faces, material)
    fix_normals(stone)
    return craft(stone, edge=.012, wobble=.008)


def star_well():
    lathe("Grounded stone collar", (0, 0, 0), [(0,0), (.703,0), (.721,.028), (.682,.109), (.445,.113), (0,.113)],
          paper("slate"), segments=20, edge=.010)
    rng = Random(211)
    rim = .824
    for course, count in enumerate((11, 12, 11, 13)):
        for k in range(count):
            angle = (k + .48*(course % 2)) * tau / count
            low = .089 + course * .166
            shades = ("stone", "chalk", "slate", "stone") if course < 3 else ("chalk", "stone", "chalk")
            masonry_block("Separate paper masonry", angle, tau / count - .018, .48 if course == 3 else .455,
                          (.710 if course == 3 else .654) + rng.uniform(-.017,.019), low,
                          (rim if course == 3 else low + .159) + rng.uniform(-.008,.007), paper(rng.choice(shades)))
    for side in (-1, 1):
        block("Notched windlass post", (side*.565, .107, 1.102), (.156,.184,.673), paper("wood"),
              angle=(.019, side*.026, 0), edge=.012, wobble=.008)
        x = side * .565
        panel("Thin collar of folded kraft", [[(x-.065,.010,.931),(x+.061,.012,.938)],
              [(x-.068,.009,.976),(x+.065,.010,.979)]], paper("kraft"), thickness=.010, edge=.003, wobble=.004)
        block("Rolled cap", (side*.589,.107,1.437), (.211,.228,.057), paper("kraft"), edge=.012)
        rod("Diagonal paper brace", (side*.565,.092,.756), (side*.661,.243,1.147), .045, paper("edge"), segments=6)
        rod("Bearing sleeve", (side*.593, .107, 1.313), (side*.709, .107, 1.313), .073, paper("brass"), segments=10)
    pivot = (0, .107, 1.313)
    windlass = [rod("Windlass axle", (-.699,.107,1.313), (.816,.107,1.313), .047, paper("edge"), segments=10),
                rod("Spool", (-.123,.107,1.313), (.123,.107,1.313), .087, paper("kraft"), segments=12),
                rod("Windlass crank", (.812,.107,1.313), (.818,.078,1.099), .033, paper("brass"), segments=8),
                rod("Crank handle", (.801,.078,1.099), (.998,.078,1.099), .034, paper("wood"), top=.023)]
    for side in (-1,1):
        windlass.append(rod("Spool cheek", (side*.121,.107,1.313), (side*.149,.107,1.313),
                            .112, paper("wood"), segments=12))
    moving(windlass, "Windlass")

    bucket = [lathe("Hollow wood bucket", (0,.107,0), [(0,0), (.119,0), (.160,.027), (.182,.234), (.153,.237),
                   (.129,.043), (0,.037)], paper("kraft"), segments=16, edge=.004),
              lathe("Pressed brass bucket band", (0,.107,0), [(.164,.108), (.176,.109), (.180,.144), (.170,.145)],
                    paper("brass"), segments=16, closed=True, edge=.002),
              lathe("Bucket rim", (0,.107,0), [(.157,.210), (.185,.210), (.185,.239), (.152,.241)],
                    paper("wood"), segments=16, closed=True, edge=.003)]
    for i in range(16):
        a = tau * (i + .07) / 16
        bucket.append(rod("Stave seam", (.158*cos(a),.107+.158*sin(a),.033),
                          (.182*cos(a),.107+.182*sin(a),.206), .0034, paper("edge"), segments=5, edge=0))
    last = (-.155,.107,.219)
    for i in range(1, 9):
        angle = pi * (1 - i/8)
        point = (.155*cos(angle), .107, .219+.139*sin(angle))
        bucket.append(rod("Bucket bail", last, point, .009, paper("brass"), segments=5, edge=0))
        last = point
    placed(bucket, (0,0,.483))
    moving(bucket, "Bucket")
    empty("WaterMount", (0, 0, .666))
    return [("Windlass", pivot), ("Bucket", (0,.107,.483))]


def lamppost():
    lathe("Stacked lamppost footing", (0,0,0), [(0,0),(.30,0),(.323,.044),(.291,.132),(.173,.175),(.15,.243),(0,.244)],
          paper("stone"), segments=10, yaw=.08, edge=.011)
    lathe("Spun matte brass shaft", (0,0,0), [(0,.207),(.141,.207),(.119,.348),(.070,.408),(.059,1.53),
          (.104,1.605),(.104,1.673),(.171,1.711),(.173,1.748),(0,1.748)], paper("edge"), segments=12, edge=.007)
    for height, radius in ((.315,.135), (.418,.081), (1.54,.080), (1.645,.120)):
        lathe("Pressed brass collar", (0,0,0), [(radius*.78,height-.024),(radius,height-.024),
              (radius,height+.022),(radius*.78,height+.024)], paper("brass"), segments=12, closed=True)
    lathe("Hexagonal flame tray", (0,0,0), [(0,1.706),(.181,1.707),(.240,1.77),(.232,1.806),(0,1.806)],
          paper("wood"), segments=6, edge=.005)
    for step in range(6):
        angle = step*tau/6
        point = (cos(angle),sin(angle))
        rod("Open lantern frame", (point[0]*.215,point[1]*.215,1.782), (point[0]*.259,point[1]*.259,2.276),
            .023, paper("brass"), segments=6)
        a = angle+tau/6
        rod("Top lantern saddle", (point[0]*.258,point[1]*.258,2.250), (cos(a)*.258,sin(a)*.258,2.25),
            .017, paper("edge"), segments=6)
    lathe("Folded hexagonal cap", (0,0,0), [(.233,2.254),(.300,2.258),(.310,2.289),(.208,2.393),(.081,2.480),
          (.063,2.486),(.064,2.43),(.222,2.284)], paper("wood"), segments=6, closed=True, edge=.007, wobble=.006)
    for step in range(6):
        angle = step * tau / 6
        radial = Vector((cos(angle), sin(angle), 0))
        tangent = Vector((-sin(angle), cos(angle), 0))
        rows = [[radial * radius + tangent * offset + Vector((0, 0, z)) for offset in (-width, width)]
                for radius,z,width in [(.308,2.292,.012),(.209,2.402,.011),(.078,2.486,.005)]]
        panel("Cardstock cap crease", rows, paper("brass"), thickness=.006, edge=.002)
    lathe("Lantern finial", (0,0,0), [(0,2.456),(.065,2.456),(.057,2.532),(.027,2.574),(0,2.590)],
          paper("brass"), segments=10, edge=.004)
    for x in (.263,.557):
        block("Ladder paper shoe", (x,.395,.0165), (.082,.083,.033), paper("wood"), edge=.004)
        rod("Leaning ladder upright", (x,.395,.029), (x-.136,.073,1.981), .036, paper("kraft"), segments=6)
    for n in range(8):
        t = (n + 1) / 9
        x, y, z = .263 - .136*t, .395 - .322*t, .062 + 1.919*t
        rod("Ladder rung", (x-.019,y,z), (x+.313,y,z+.008), .027, paper("wood"), segments=6)
    empty("FlameMount", (0,0,1.980))
    return []


def sheep_box():
    block("Bottom board", (0,0,.034), (1.08,.695,.068), paper("wood"), edge=.010)
    block("Folded back board", (0,.326,.294), (1.08,.051,.54), paper("kraft"), edge=.010, wobble=.008)
    for side in (-1,1):
        block("Cross-folded end", (side*.518,0,.303), (.061,.65,.552), paper("kraft"), edge=.009, wobble=.008)
        block("Gummed corner bead", (side*.476,-.363,.304), (.049,.016,.506), paper("wood"), edge=.005)
        for index in range(7):
            high = .102 + index*.060
            rod("Waxed corner stitch", (side*.458,-.374,high), (side*.492,-.377,high+.022),
                .0045, paper("cotton"), segments=5, edge=0)
        panel("Drawn corner-fold shadow", [[(side*.523,-.362,.074),(side*.505,-.364,.079)],
              [(side*.531,-.363,.468),(side*.510,-.364,.451)]], paper("wood"), thickness=.003, edge=0)
    front = block("Three round breathing holes", (0,-.331,.308), (1.08,.060,.552), paper("kraft"), edge=0)
    for x, z, radius in [(-.278,.334,.087), (0,.362,.094), (.277,.333,.086)]:
        cutter = rod("Opening tool", (x,-.43,z), (x,-.21,z), radius, paper("soil"), segments=28, edge=0)
        difference = front.modifiers.new("Bored through cardstock", "BOOLEAN")
        difference.object = cutter
        difference.operation = "DIFFERENCE"
        difference.solver = "EXACT"
        apply_modifiers(front)
        bpy.data.objects.remove(cutter, do_unlink=True)
        lathe("Laminated hole edge", (x,-.362,z), [(radius,.003),(radius+.012,.004),(radius+.012,.015),(radius,.015)],
              paper("wood"), segments=28, closed=True, edge=0).rotation_euler.x = pi/2
    craft(front, edge=.008, wobble=.005)
    for y in (-.172,.171):
        block("Creased top flap", (0,y,.588), (1.102,.340,.038), paper("kraft"),
              angle=(.019 if y > 0 else -.023, .007, -.012 if y > 0 else .009), edge=.009, wobble=.009)
    for x in (-.38,.39):
        panel("Gummed wrapping strip", [[(x-.027,-.369,.494),(x+.027,-.369,.499)],
              [(x-.027,-.357,.610),(x+.027,-.357,.613)], [(x-.035,.322,.616),(x+.035,.322,.616)]],
              paper("cotton"), thickness=.008, edge=.003)
    panel("Hand-torn shipping label", [[(-.122,-.365,.098), (.096,-.365,.099)],
          [(-.134,-.365,.221), (.117,-.366,.217)]], paper("cotton"), thickness=.005, edge=.002)
    empty("BreathingMount", (0, -.220, .31))
    return []


def rose_bush():
    rod("Ground stalk", (0,0,0), (0,0,.15), .016, paper("moss"), top=.014, segments=6, edge=0)
    rod("Leaning kraft-paper stalk", (0,0,.147), (-.036,.026,.284), .014, paper("moss"), top=.011, segments=6, edge=0)
    shoots = [((-.167,-.065,.440),.130,.04), ((.117,-.072,.529),.142,.25), ((.045,.158,.389),.109,.52)]
    for index, (end, size, turn) in enumerate(shoots):
        start = Vector((-.036,.026,.17+index*.034))
        rod("Rose branch", start, end, .010, paper("moss"), top=.005, segments=6, edge=0)
        paper_bloom(end, size, detail=False, shift=turn)
        for side in (-1,1):
            yaw = turn*tau + side*1.46
            root = start.lerp(Vector(end), .69 if side > 0 else .34)
            folded_leaf(root, yaw, .119+size*.39, paper("leaf" if side>0 else "moss"), .004)
    return []


def garden_fence():
    for side in (-1,1):
        block("Square fence post", (side*.794,.003,.349), (.121,.138,.698), paper("wood"), edge=.010, wobble=0)
        block("Paper post cap", (side*.794,.004,.704), (.145,.150,.055), paper("kraft"),
              angle=(.023,side*.017,.02), edge=.011)
    for z, angle in ((.221,.023),(.474,-.017)):
        block("Grain along the stringer", (0,.015,z), (1.61,.068,.103), paper("wood"),
              angle=(0,angle,.006), edge=.009, wobble=.008)
    for index, x in enumerate((-.620,-.375,-.126,.128,.372,.618)):
        height = .608 + .054 * sin(index*2.95)
        lean = .027 * sin(index * 1.71 + .64)
        p = [(x-.077,-.054,.056),(x+.072,-.055,.065),(x+.077,-.061,height-.093),
             (x+.004+lean,-.068,height),(x-.072+lean,-.057,height-.076)]
        craft(mesh("Cut picket", p, [tuple(range(5))], paper("kraft" if index % 3 else "cotton")),
              edge=.008, paper=.040, wobble=.006)
        for z in (.228,.472):
            rod("Pressed tack", (x,-.087,z), (x,-.073,z), .0115, paper("brass"), segments=6, edge=0)
    for side in (-1, 1):
        for index in range(5):
            folded_leaf((side*(.747+index*.016), -.075+(index%3)*.076, .015+index*.003),
                        -.8+index*1.30, .059+index*.008, paper("moss" if index%2 else "leaf"), .004)
    return []


def sunset_chair():
    chair_frame()
    cushion = make_papercraft_material('Worn red linen weaving', '#82513C', '#C99365', .94)
    block('Squashed dining cushion', (0, -.026, .448), (.464, .350, .069), cushion,
          angle=(.012,.018,-.025), edge=.025, wobble=.009)
    for y in (-.190, .123):
        rod('Cushion folded welt', (-.194, y, .464), (.196, y+.008, .471),
            .0062, paper('rust'), segments=6, edge=0)
    for side in (-1, 1):
        for y in (-.167, .191):
            rod('Mortise-tenon end pin', (side*.256,y,.351), (side*.269,y,.351),
                .016, paper('edge'), top=.012, segments=8)
    return []


PROPS = {
    "biplane": (biplane, 2048, True),
    "rose-pedestal": (rose_pedestal, 1024, True),
    "b612-planet": (planet, 2048, False),
    "star-well": (star_well, 2048, True),
    "lamppost": (lamppost, 1024, True),
    "sheep-box": (sheep_box, 1024, True),
    "rose-bush": (rose_bush, 1024, True),
    "garden-fence": (garden_fence, 1024, True),
    "sunset-chair": (sunset_chair, 1024, True),
}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("assets", nargs="*", metavar="ASSET", help=", ".join(PROPS))
    arguments = parser.parse_args(sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else [])
    for name in arguments.assets or ('sheep-box', 'sunset-chair', 'garden-fence'):
        if name not in PROPS:
            parser.error(f"Unknown asset {name}")
        builder, size, grounded = PROPS[name]
        reset_scene()
        finish_prop(name, size, builder(), grounded)


if __name__ == "__main__":
    main()
