"""Shared Blender 4.5 tools for the B612 cardstock props.

Model in metres, Blender Z up and front facing -Y. The glTF exporter converts
this to Y up and front facing +Z for the world.
"""

from math import cos, radians, sin, tau
from pathlib import Path
from tempfile import TemporaryDirectory

import bmesh
import bpy
import numpy as np
from mathutils import Matrix, Vector


ROOT = Path(__file__).resolve().parents[2]
MODELS = ROOT / "assets" / "models" / "props"
WORK = ROOT / "blender-work"
RENDERS = ROOT / "blender-renders"


def reset_scene():
    bpy.ops.wm.read_factory_settings(use_empty=True)
    scene = bpy.context.scene
    scene.render.engine = "CYCLES"
    scene.unit_settings.system = "METRIC"
    bpy.context.preferences.filepaths.save_version = 0
    scene.cycles.device = "CPU"
    try:
        prefs = bpy.context.preferences.addons["cycles"].preferences
        prefs.compute_device_type = "OPTIX"
        prefs.refresh_devices()
        for device in prefs.devices:
            device.use = device.type == "OPTIX"
        if any(device.use for device in prefs.devices):
            scene.cycles.device = "GPU"
    except (RuntimeError, TypeError, ValueError):
        pass
    print(f"Cycles device: {'OptiX' if scene.cycles.device == 'GPU' else 'CPU'}", flush=True)
    return scene


def linear_color(hex_color):
    rgb = tuple(int(hex_color.lstrip("#")[i:i + 2], 16) / 255 for i in (0, 2, 4))
    return tuple(v / 12.92 if v <= .04045 else ((v + .055) / 1.055) ** 2.4 for v in rgb) + (1,)


def color_mix(tree, a, b):
    node = tree.nodes.new("ShaderNodeMix")
    node.data_type = "RGBA"
    for slot, value in zip((6, 7), (a, b)):
        if isinstance(value, bpy.types.NodeSocket):
            tree.links.new(value, node.inputs[slot])
        else:
            node.inputs[slot].default_value = value
    return node


def make_papercraft_material(name, color_a, color_b, roughness=.91):
    material = bpy.data.materials.new(name)
    material.diffuse_color = linear_color(color_b)
    material.use_nodes = True
    tree = material.node_tree
    nodes, links = tree.nodes, tree.links
    finish = nodes.get("Principled BSDF")
    finish.inputs["Roughness"].default_value = roughness
    finish.inputs["Specular IOR Level"].default_value = .24
    coords = nodes.new("ShaderNodeTexCoord").outputs["Object"]
    tide = nodes.new("ShaderNodeTexNoise")
    tide.inputs["Scale"].default_value = 7.4
    tide.inputs["Detail"].default_value = 3.6
    tide.inputs["Roughness"].default_value = .69
    tide.inputs["Distortion"].default_value = .37
    links.new(coords, tide.inputs["Vector"])
    wash = nodes.new("ShaderNodeValToRGB")
    wash.color_ramp.elements[0].position = .23
    wash.color_ramp.elements[0].color = linear_color(color_a)
    wash.color_ramp.elements[1].position = .77
    wash.color_ramp.elements[1].color = linear_color(color_b)
    links.new(tide.outputs["Fac"], wash.inputs["Fac"])

    grain_scale = nodes.new("ShaderNodeVectorMath")
    grain_scale.operation = "MULTIPLY"
    grain_scale.inputs[1].default_value = (88, 312, 151)
    links.new(coords, grain_scale.inputs[0])
    fiber = nodes.new("ShaderNodeTexNoise")
    fiber.inputs["Scale"].default_value = 1.7
    fiber.inputs["Detail"].default_value = 2.4
    links.new(grain_scale.outputs["Vector"], fiber.inputs["Vector"])
    tooth = nodes.new("ShaderNodeBump")
    tooth.inputs["Strength"].default_value = .27
    tooth.inputs["Distance"].default_value = .0028
    links.new(fiber.outputs["Fac"], tooth.inputs["Height"])
    links.new(tooth.outputs["Normal"], finish.inputs["Normal"])

    grain = nodes.new("ShaderNodeMix")
    grain.data_type = "RGBA"
    grain.blend_type = "MULTIPLY"
    grain.inputs[0].default_value = .27
    links.new(wash.outputs["Color"], grain.inputs[6])
    links.new(fiber.outputs["Fac"], grain.inputs[7])
    ao = nodes.new("ShaderNodeAmbientOcclusion")
    ao.samples = 12
    ao.inputs["Distance"].default_value = .17
    tone = color_mix(tree, linear_color("#63432F"), grain.outputs[2])
    softness = nodes.new("ShaderNodeMapRange")
    softness.inputs["To Min"].default_value = .64
    links.new(ao.outputs["AO"], softness.inputs["Value"])
    links.new(softness.outputs["Result"], tone.inputs[0])
    links.new(tone.outputs[2], finish.inputs["Base Color"])
    return material


def mesh(name, vertices, faces, material, position=(0, 0, 0)):
    data = bpy.data.meshes.new(name)
    data.from_pydata(vertices, [], faces)
    data.update()
    obj = bpy.data.objects.new(name, data)
    bpy.context.collection.objects.link(obj)
    obj.location = position
    if material:
        data.materials.append(material)
    return obj


def fix_normals(obj):
    editable = bmesh.new()
    editable.from_mesh(obj.data)
    bmesh.ops.recalc_face_normals(editable, faces=list(editable.faces))
    editable.to_mesh(obj.data)
    editable.free()


def craft(obj, *, edge=.004, paper=0, wobble=0):
    if paper:
        sheet = obj.modifiers.new("Card thickness", "SOLIDIFY")
        sheet.thickness = paper
        sheet.offset = -.15
    if edge:
        bevel = obj.modifiers.new("Hand-burnished edges", "BEVEL")
        bevel.width = edge
        bevel.segments = 1
        bevel.limit_method = "ANGLE"
        bevel.angle_limit = radians(29)
        bevel.affect = "EDGES"
    if wobble:
        texture = bpy.data.textures.get("Kraft wrinkles") or bpy.data.textures.new("Kraft wrinkles", "CLOUDS")
        texture.noise_scale = .148
        texture.noise_depth = 2
        displacement = obj.modifiers.new("Clouds in pressed paper", "DISPLACE")
        displacement.texture = texture
        displacement.texture_coords = "GLOBAL"
        displacement.strength = wobble
    return obj


def block(name, position, size, material, *, angle=(0, 0, 0), edge=.005, wobble=0):
    x, y, z = (axis / 2 for axis in size)
    vertices = [(-x,-y,-z), (x,-y,-z), (x,y,-z), (-x,y,-z),
                (-x,-y,z), (x,-y,z), (x,y,z), (-x,y,z)]
    faces = [(3,2,1,0), (0,1,5,4), (1,2,6,5), (2,3,7,6), (3,0,4,7), (4,5,6,7)]
    obj = mesh(name, vertices, faces, material, position)
    obj.rotation_euler = angle
    return craft(obj, edge=edge, wobble=wobble)


def lathe(name, position, profile, material, *, segments=16, closed=False, warp=0, yaw=0, edge=.003, wobble=0):
    vertices, rows, faces = [], [], []
    for index, (radius, height) in enumerate(profile):
        if radius == 0:
            rows.append([len(vertices)])
            vertices.append((0, 0, height))
            continue
        row = []
        for step in range(segments):
            angle = yaw + step * tau / segments
            r = radius * (1 + warp * (.56 * cos(angle * 5 + index) + .44 * sin(angle * 3)))
            row.append(len(vertices))
            vertices.append((r * cos(angle), r * sin(angle), height))
        rows.append(row)
    pairs = list(zip(rows, rows[1:]))
    if closed:
        pairs.append((rows[-1], rows[0]))
    for previous, current in pairs:
        for i in range(segments):
            j = (i + 1) % segments
            if len(previous) == 1 and len(current) > 1:
                faces.append((previous[0], current[j], current[i]))
            elif len(current) == 1 and len(previous) > 1:
                faces.append((previous[i], previous[j], current[0]))
            elif len(previous) > 1 and len(current) > 1:
                faces.append((previous[i], previous[j], current[j], current[i]))
    return craft(mesh(name, vertices, faces, material, position), edge=edge, wobble=wobble)


def rod(name, start, end, radius, material, *, top=None, segments=7, edge=.002):
    direction = Vector(end) - Vector(start)
    top = radius if top is None else top
    profile = [(0, 0), (radius, 0), (top, direction.length), (0, direction.length)]
    obj = lathe(name, start, profile, material, segments=segments, edge=edge)
    obj.rotation_mode = "QUATERNION"
    obj.rotation_quaternion = Vector((0, 0, 1)).rotation_difference(direction.normalized())
    return obj


def panel(name, rows, material, *, thickness=.008, edge=.003, wobble=0):
    columns = len(rows[0])
    faces = []
    for row in range(len(rows) - 1):
        for col in range(columns - 1):
            a = row * columns + col
            faces.append((a, a + 1, a + 1 + columns, a + columns))
    obj = mesh(name, [point for row in rows for point in row], faces, material)
    return craft(obj, edge=edge, paper=thickness, wobble=wobble)


def choose(objects, active=None):
    bpy.ops.object.select_all(action="DESELECT")
    for obj in objects:
        obj.select_set(True)
    bpy.context.view_layer.objects.active = active if active is not None else objects[0]


def apply_modifiers(obj):
    choose([obj])
    for modifier in list(obj.modifiers):
        bpy.ops.object.modifier_apply(modifier=modifier.name)


def empty(name, position):
    obj = bpy.data.objects.new(name, None)
    obj.location = position
    obj.empty_display_size = .08
    bpy.context.collection.objects.link(obj)
    return obj


def world_bounds(objects):
    bpy.context.view_layer.update()
    points = [obj.matrix_world @ Vector(corner) for obj in objects for corner in obj.bound_box]
    return (Vector(tuple(min(point[axis] for point in points) for axis in range(3))),
            Vector(tuple(max(point[axis] for point in points) for axis in range(3))))


def bake_atlas(atlas, size, name):
    choose([atlas])
    bpy.ops.object.mode_set(mode="EDIT")
    bpy.ops.mesh.select_all(action="SELECT")
    bpy.ops.uv.smart_project(angle_limit=radians(65), margin_method="FRACTION", island_margin=.004)
    bpy.ops.object.mode_set(mode="OBJECT")
    scene = bpy.context.scene
    scene.cycles.samples = 12
    scene.cycles.use_adaptive_sampling = False
    scene.render.bake.margin = 5
    scene.render.bake.use_clear = True
    base = bpy.data.images.new(name + " watercolor", size, size, alpha=False)
    ao = bpy.data.images.new(name + " crease AO", size, size, alpha=False)
    materials = [material for material in atlas.data.materials if material]
    for image, baking in [(base, "DIFFUSE"), (ao, "AO")]:
        for material in materials:
            nodes = material.node_tree.nodes
            target = nodes.get("Bake target") or nodes.new("ShaderNodeTexImage")
            target.name = "Bake target"
            target.image = image
            nodes.active = target
        if baking == "DIFFUSE":
            bpy.ops.object.bake(type=baking, pass_filter={"COLOR"})
        else:
            bpy.ops.object.bake(type=baking)

    rgba = np.empty(size * size * 4, dtype=np.float32)
    shadows = np.empty_like(rgba)
    base.pixels.foreach_get(rgba)
    ao.pixels.foreach_get(shadows)
    rgb = rgba.reshape(-1, 4)[:, :3]
    creases = np.clip(1.0 - shadows[::4], 0, 1)[:, None]
    rgb *= 1.0 - creases * np.array([.16, .23, .28], dtype=np.float32)
    base.pixels.foreach_set(rgba)
    base.update()
    base.pack()

    finish = bpy.data.materials.new(name + " matte watercolor cardstock")
    finish.use_nodes = True
    tree = finish.node_tree
    paint = tree.nodes.new("ShaderNodeTexImage")
    paint.image = base
    shader = tree.nodes.get("Principled BSDF")
    shader.inputs["Roughness"].default_value = .91
    tree.links.new(paint.outputs["Color"], shader.inputs["Base Color"])
    atlas.data.materials.clear()
    atlas.data.materials.append(finish)
    for face in atlas.data.polygons:
        face.material_index = 0
    bpy.data.images.remove(ao, do_unlink=True)


def split_moving_part(atlas, name, origin):
    choose([atlas])
    atlas.vertex_groups.active = atlas.vertex_groups[name]
    bpy.ops.object.mode_set(mode="EDIT")
    bpy.ops.mesh.select_all(action="DESELECT")
    bpy.ops.object.vertex_group_select()
    bpy.ops.mesh.separate(type="SELECTED")
    bpy.ops.object.mode_set(mode="OBJECT")
    moving = next(obj for obj in bpy.context.selected_objects if obj != atlas)
    moving.name = name
    moving.data.transform(Matrix.Translation(-Vector(origin)))
    moving.location = origin
    moving.vertex_groups.clear()
    return moving


def preview_sheet(name, bound, size=448, *, filename=None):
    scene = bpy.context.scene
    low, high = bound
    center = (low + high) / 2
    scale = max(high - low)
    world = bpy.data.worlds.new("Warm paper studio")
    world.use_nodes = True
    world.node_tree.nodes["Background"].inputs["Color"].default_value = (.30, .26, .23, 1)
    world.node_tree.nodes["Background"].inputs["Strength"].default_value = .42
    scene.world = world
    scene.view_settings.view_transform = "AgX"
    scene.render.resolution_x = scene.render.resolution_y = size
    scene.render.resolution_percentage = 100
    scene.render.image_settings.file_format = "PNG"
    scene.render.image_settings.color_mode = "RGB"
    scene.cycles.samples = 24
    scene.cycles.use_denoising = True
    backdrop = bpy.data.materials.new("Tea-stained studio")
    backdrop.use_nodes = True
    backdrop.node_tree.nodes.get("Principled BSDF").inputs["Base Color"].default_value = linear_color("#9B8163")
    block("Preview table", (0, 0, low.z - .026), (scale * 60, scale * 60, .04), backdrop, edge=0)

    for label, position, energy, tint, width in [
        ("Warm softbox", (-2.2, -3.4, 4.2), 720, (1, .87, .73), 2.6),
        ("Window fill", (2.6, -.4, 2.3), 285, (.79, .87, 1), 2.1),
        ("Paper rim", (1.0, 3.3, 3.8), 560, (1, .80, .62), 2.5),
    ]:
        light = bpy.data.lights.new(label, "AREA")
        light.energy = energy * scale * scale
        light.color = tint
        light.shape = "DISK"
        light.size = width * scale
        obj = bpy.data.objects.new(label, light)
        bpy.context.collection.objects.link(obj)
        obj.location = center + Vector(position) * scale
        obj.rotation_euler = (center - obj.location).to_track_quat("-Z", "Y").to_euler()

    lens = bpy.data.cameras.new("Turnaround")
    lens.type = "ORTHO"
    lens.ortho_scale = scale * 1.29
    camera = bpy.data.objects.new("Turnaround", lens)
    bpy.context.collection.objects.link(camera)
    scene.camera = camera
    angles = [(-.36, -1.0, .50), (1.0, -.31, .52), (.72, 1.0, .54), (-.29, -.35, 1.0)]
    pixels = np.empty((size * 2, size * 2, 4), dtype=np.float32)
    with TemporaryDirectory(prefix="b612-views-") as temp:
        for index, direction in enumerate(angles):
            camera.location = center + Vector(direction).normalized() * scale * 3.4
            camera.rotation_euler = (center - camera.location).to_track_quat("-Z", "Y").to_euler()
            scene.render.filepath = str(Path(temp) / f"{index}.png")
            bpy.ops.render.render(write_still=True)
            frame = bpy.data.images.load(scene.render.filepath)
            data = np.empty(size * size * 4, dtype=np.float32)
            frame.pixels.foreach_get(data)
            row, column = (1 - index // 2) * size, (index % 2) * size
            pixels[row:row + size, column:column + size] = data.reshape(size, size, 4)
            bpy.data.images.remove(frame)
    sheet = bpy.data.images.new(name + " turnaround", size * 2, size * 2, alpha=False)
    sheet.pixels.foreach_set(pixels.ravel())
    sheet.file_format = "PNG"
    sheet.filepath_raw = str(RENDERS / (filename or f"{name}_turnaround.png"))
    sheet.save()


def finish_prop(name, texture_size, moving=(), grounded=True):
    for directory in (MODELS, WORK, RENDERS):
        directory.mkdir(parents=True, exist_ok=True)
    bpy.ops.wm.save_as_mainfile(filepath=str(WORK / f"{name}.blend"), copy=True)
    objects = [obj for obj in bpy.context.scene.objects if obj.type == "MESH"]
    for obj in objects:
        apply_modifiers(obj)
    if grounded:
        floor = world_bounds(objects)[0].z
        if abs(floor) > .0002:
            raise ValueError(f"{name} floor is at {floor:.4f}m")
    atlas = mesh(name, [], [], None)
    choose([atlas, *objects], atlas)
    bpy.ops.object.join()
    bake_atlas(atlas, texture_size, name)
    props = [atlas]
    for part_name, origin in moving:
        props.append(split_moving_part(atlas, part_name, origin))
    atlas.vertex_groups.clear()
    count = 0
    for obj in props:
        obj.data.calc_loop_triangles()
        count += len(obj.data.loop_triangles)
    if not 500 <= count <= 12000:
        raise ValueError(f"{name} has {count:,} triangles")
    bounds = world_bounds(props)
    target = MODELS / (name + ".glb")
    choose(props + [obj for obj in bpy.context.scene.objects if obj.type == "EMPTY"])
    bpy.ops.export_scene.gltf(
        filepath=str(target), export_format="GLB", use_selection=True,
        export_image_format="WEBP", export_image_quality=85, export_image_webp_fallback=False,
        export_draco_mesh_compression_enable=False, export_apply=True, export_animations=False,
    )
    if target.stat().st_size > 1_500_000:
        raise ValueError(f"{target.name} exceeds 1.5 MB")
    print(f"{name}: {count:,} tris, {target.stat().st_size:,} bytes, dimensions {tuple(round(v, 3) for v in bounds[1] - bounds[0])}", flush=True)
    preview_sheet(name, bounds)
