"""Process one Tripo master per Blender process. Run with -- <asset-name>."""

from argparse import ArgumentParser
import ctypes as c
from dataclasses import dataclass
import gc
import json
from math import radians
import mmap
from pathlib import Path
import struct
import sys
from tempfile import TemporaryDirectory

import bpy
import numpy as np

sys.dont_write_bytecode = True
sys.path.insert(0, str(Path(__file__).resolve().parent))
from papercraft_kit import MODELS, RENDERS, ROOT, WORK, choose, empty, preview_sheet, reset_scene, world_bounds


RAW = ROOT / 'tripo-refs' / 'raw-originals'
LANDMARKS = ('biplane', 'rose-pedestal', 'b612-planet', 'star-well', 'lamppost')
PLANTS = {'rose-single': ('rose', 242, 72), 'wheat-stalk': ('wheat', 275, 105)}


@dataclass
class Scan:
    position: np.ndarray
    indices: np.ndarray
    uv: np.ndarray | None


def describe(file):
    size = struct.unpack_from('<I', file, 12)[0]
    return json.loads(file[20:20 + size]), 28 + size


def load_scan(path, texture):
    with path.open('rb') as handle, mmap.mmap(handle.fileno(), 0, access=mmap.ACCESS_READ) as data:
        doc, base = describe(data)
        src = doc['meshes'][0]['primitives'][0]

        def read(index, dtype, width):
            desc = doc['accessors'][index]
            view = doc['bufferViews'][desc['bufferView']]
            offset = base + view.get('byteOffset', 0) + desc.get('byteOffset', 0)
            item = np.dtype(dtype).itemsize
            return np.ndarray((desc['count'], width), dtype=dtype, buffer=data, offset=offset,
                              strides=(view.get('byteStride', width * item), item)).copy()

        position = read(src['attributes']['POSITION'], '<f4', 3)
        uv = read(src['attributes']['TEXCOORD_0'], '<f4', 2)
        component = doc['accessors'][src['indices']]['componentType']
        indices = read(src['indices'], {5125: '<u4', 5123: '<u2'}[component], 1).reshape(-1).astype(np.uint32, copy=False)
        image = doc['images'][0]
        if image['mimeType'] != 'image/jpeg':
            raise ValueError(f'Expected the native JPEG atlas for {path.stem}')
        view = doc['bufferViews'][image['bufferView']]
        offset = base + view.get('byteOffset', 0)
        texture.write_bytes(data[offset:offset + view['byteLength']])
    return Scan(position, indices, uv)


class VertexStream(c.Structure):
    _fields_ = [('data', c.c_void_p), ('size', c.c_size_t), ('stride', c.c_size_t)]


class Simplifier:
    """The build-time library bounds memory use on multi-million face scans."""

    def __init__(self):
        directory = Path(__file__).resolve().parent / 'meshoptimizer'
        native = directory / ('meshoptimizer.dll' if sys.platform == 'win32' else 'libmeshoptimizer.so')
        self.lib = c.CDLL(str(native))
        pointer, size, uint = c.c_void_p, c.c_size_t, c.c_uint
        self.remap = self.lib.meshopt_generateVertexRemapMulti
        self.remap.argtypes = [pointer, pointer, size, size, c.POINTER(VertexStream), size]
        self.remap.restype = size
        self.remap_buffer = self.lib.meshopt_remapVertexBuffer
        self.remap_buffer.argtypes = [pointer, pointer, size, size, pointer]
        self.remap_buffer.restype = None
        self.simplify = self.lib.meshopt_simplify
        self.simplify.argtypes = [pointer, pointer, size, pointer, size, size, size, c.c_float, uint, pointer]
        self.simplify.restype = size
        self.with_uv = self.lib.meshopt_simplifyWithAttributes
        self.with_uv.argtypes = [pointer, pointer, size, pointer, size, size, pointer, size, pointer, size,
                                 pointer, size, c.c_float, uint, pointer]
        self.with_uv.restype = size

    def weld(self, scan, preserve_uv=True):
        positions, indices, uv = scan.position, scan.indices, scan.uv
        layers = [positions] + ([uv] if preserve_uv else [])
        streams = (VertexStream * len(layers))(*(VertexStream(a.ctypes.data, a.shape[1] * 4, a.shape[1] * 4) for a in layers))
        remap = np.empty(len(positions), dtype=np.uint32)
        count = self.remap(remap.ctypes.data, indices.ctypes.data, len(indices), len(positions), streams, len(layers))
        compact = []
        for layer in layers:
            new = np.empty((count, layer.shape[1]), dtype=np.float32)
            self.remap_buffer(new.ctypes.data, layer.ctypes.data, len(positions), layer.shape[1] * 4, remap.ctypes.data)
            compact.append(new)
        return Scan(compact[0], remap[indices], compact[1] if preserve_uv else None)

    def reduce(self, scan, triangles, *, preserve_uv):
        result = np.empty_like(scan.indices)
        indices, position, uv = scan.indices, scan.position, scan.uv
        params = (result.ctypes.data, indices.ctypes.data, len(indices), position.ctypes.data, len(position), 12)
        error = c.c_float()
        target = triangles * 3
        if preserve_uv:
            weights = (c.c_float * 2)(.55, .55)
            # Preserve the UV charts and allow low-area disconnected scan fragments to be pruned.
            count = self.with_uv(*params, uv.ctypes.data, 8, weights, 2, None, target, .12, 8, c.byref(error))
            if count > target * 1.05:
                count = self.with_uv(*params, uv.ctypes.data, 8, weights, 2, None, target, .22, 8 | 32, c.byref(error))
        else:
            count = self.simplify(*params, target, .36, 8, c.byref(error))
        vertices, packed = np.unique(result[:count], return_inverse=True)
        print(f'  Simplified to {count // 3:,} triangles (relative error {error.value:.5f})', flush=True)
        return Scan(np.ascontiguousarray(position[vertices]), packed.astype(np.uint32),
                    np.ascontiguousarray(uv[vertices]) if preserve_uv else None)


def normalized(name, original, low, high):
    coords = original.copy()
    span = high - low
    floor = low[1]
    if name == 'biplane':
        coords[:, 1] -= floor
        coords *= 3.2 / span[2]
    elif name == 'rose-pedestal':
        rim = -.061
        rose_scale, pedestal_scale = 1.36, 2.10
        height = (coords[:, 1] - rim) * rose_scale
        coords[:, 1] = .63 + np.where(height > 0, height, (coords[:, 1] - rim) * (.63 / (rim - floor)))
        # Blend the horizontal fit within the 28 mm soil collar. The stem,
        # leaves and petals above it share one rigid, uniform transform.
        collar = np.clip(height / .028, 0, 1)
        blend = (collar * collar * (3 - 2 * collar))[:, None]
        xz = coords[:, [0, 2]]
        centered_rose = (xz - np.array([.033, -.011], dtype=np.float32)) * rose_scale
        coords[:, [0, 2]] = xz * pedestal_scale * (1 - blend) + centered_rose * blend
    elif name == 'b612-planet':
        coords[:, 1] += .023
        coords *= 1.91
    elif name == 'star-well':
        coords[:, 1] -= floor
        coords[:, 2] += .024
        coords *= 1.50 / span[0]
    elif name == 'lamppost':
        coords -= (.056, floor, -.006)
        coords *= 2.8 / span[1]
    else:
        foot = original[original[:, 1] < floor + .025]
        anchor = np.median(foot, axis=0) if len(foot) else np.array([0, floor, 0])
        coords -= (anchor[0], floor, anchor[2])
        coords *= (.50 if name == 'rose-single' else .78) / span[1]
    if name in ('biplane', 'rose-pedestal', 'star-well', *PLANTS):
        coords[:, [0, 2]] = coords[:, [2, 0]] * [-1, 1]
    return coords


def blender_space(positions):
    return np.ascontiguousarray(positions[..., [0, 2, 1]] * np.array([1, -1, 1], dtype=np.float32))


def make_mesh(name, scan, material, pivot=None):
    positions = blender_space(scan.position)
    if pivot is not None:
        positions -= pivot
    data = bpy.data.meshes.new(name)
    data.vertices.add(len(positions))
    data.vertices.foreach_set('co', positions.ravel())
    data.loops.add(len(scan.indices))
    data.loops.foreach_set('vertex_index', scan.indices.view(np.int32))
    triangles = len(scan.indices) // 3
    data.polygons.add(triangles)
    data.polygons.foreach_set('loop_start', np.arange(0, len(scan.indices), 3, dtype=np.int32))
    data.polygons.foreach_set('use_smooth', np.ones(triangles, dtype=np.bool_))
    if scan.uv is not None:
        layer = data.uv_layers.new(name='Paper Atlas', do_init=False)
        corners = scan.uv[scan.indices]
        corners[:, 1] = 1 - corners[:, 1]
        layer.uv.foreach_set('vector', corners.ravel())
    data.validate(clean_customdata=False)
    data.update(calc_edges=True)
    data.materials.append(material)
    obj = bpy.data.objects.new(name, data)
    bpy.context.collection.objects.link(obj)
    if pivot is not None:
        obj.location = pivot.tolist()
    return obj


def material_for(name, image=None):
    material = bpy.data.materials.new(name)
    material.use_nodes = True
    tree = material.node_tree
    pbr = tree.nodes.get('Principled BSDF')
    pbr.inputs['Roughness'].default_value = .91
    pbr.inputs['Metallic'].default_value = .045
    if image:
        source = tree.nodes.new('ShaderNodeTexImage')
        source.image = image
        tree.links.new(source.outputs['Color'], pbr.inputs['Base Color'])
    return material


def subset(scan, face_mask):
    chosen = scan.indices.reshape(-1, 3)[face_mask].ravel()
    ids, remapped = np.unique(chosen, return_inverse=True)
    return Scan(scan.position[ids], remapped.astype(np.uint32), scan.uv[ids])


def waypoint(name, point, low, high):
    native = blender_space(normalized(name, np.asarray([point], dtype=np.float32), low, high))[0]
    return native


def make_landmark(name, scan, material, low, high):
    if name == 'biplane':
        tris = scan.indices.reshape(-1, 3)
        centers = scan.position[tris].mean(axis=1)
        blades = centers[:, 0] + .20 * (centers[:, 1] - .075) > .422
        body, propeller = subset(scan, ~blades), subset(scan, blades)
        for part in (body, propeller):
            part.position = normalized(name, part.position, low, high)
        pivot = waypoint(name, [.455, .077, .002], low, high)
        return [make_mesh(name, body, material), make_mesh('Propeller', propeller, material, pivot)]
    mesh = Scan(normalized(name, scan.position, low, high), scan.indices, scan.uv)
    objects = [make_mesh(name, mesh, material)]
    if name == 'b612-planet':
        for index, point in enumerate(((.146,.376,-.249),(.233,.378,.222),(-.288,.34,.031)), 1):
            objects.append(empty(f'EmberMount{index}', waypoint(name, point, low, high)))
    elif name == 'star-well':
        objects.append(empty('WaterMount', (0, 0, .62)))
    elif name == 'lamppost':
        objects.append(empty('FlameMount', waypoint(name, (.055,.268,-.010), low, high)))
    return objects


def export_glb(objects, file, image_format, quality, keep_originals=False):
    choose(objects)
    bpy.ops.export_scene.gltf(filepath=str(file), export_format='GLB', use_selection=True,
        export_image_format=image_format, export_image_quality=quality, export_jpeg_quality=92,
        export_keep_originals=keep_originals, export_image_webp_fallback=False,
        export_draco_mesh_compression_enable=False, export_apply=True, export_animations=False)


def remove_objects(objects):
    for obj in objects:
        data = obj.data if obj.type == 'MESH' else None
        bpy.data.objects.remove(obj, do_unlink=True)
        if data is not None and not data.users:
            bpy.data.meshes.remove(data)


def embed_native_atlas(file, atlas):
    # Blender's keep-originals path can leave a URI in a GLB even when it creates
    # a buffer view. Embed the input JPEG bytes directly so offline loading and
    # full-resolution pigment both survive the export.
    raw = file.read_bytes()
    doc, start = describe(raw)
    if len(doc['images']) != 1:
        raise ValueError('Expected one native atlas in the desktop GLB')
    image = doc['images'][0]
    image.pop('uri', None)
    binary = raw[start:]
    jpeg = atlas.read_bytes()
    doc['bufferViews'][image['bufferView']] = {'buffer': 0, 'byteOffset': len(binary), 'byteLength': len(jpeg)}
    binary += jpeg
    binary += b'\0' * (-len(binary) % 4)
    doc['buffers'][0]['byteLength'] = len(binary)
    manifest = json.dumps(doc, ensure_ascii=False, separators=(',', ':')).encode('utf-8')
    manifest += b' ' * (-len(manifest) % 4)
    total = 28 + len(manifest) + len(binary)
    file.write_bytes(struct.pack('<4sIII4s', b'glTF', 2, total, len(manifest), b'JSON')
                     + manifest + struct.pack('<I4s', len(binary), b'BIN\0') + binary)


def write_tier(objects, name, work, format, quality, limit, tris, atlas=None):
    temporary = work / f'{name}.glb'
    export_glb(objects, temporary, format, quality, keep_originals=atlas is not None)
    if atlas is not None:
        embed_native_atlas(temporary, atlas)
    size = temporary.stat().st_size
    if size > limit:
        raise ValueError(f'{name} is {size:,} bytes, limit is {limit:,}')
    print(f'  {name}: {tris:,} triangles, {size:,} bytes', flush=True)
    return temporary


def triangles(scan):
    return len(scan.indices) // 3


def publish(outputs):
    for file in outputs:
        file.replace(MODELS / file.name)


def process_landmark(name, source, image, simplifier, work):
    low, high = source.position.min(axis=0), source.position.max(axis=0)
    scan = simplifier.weld(source)
    del source
    print(f'  Welded to {len(scan.position):,} UV-split vertices', flush=True)
    detail = simplifier.reduce(scan, 107_000, preserve_uv=True)
    del scan
    base = simplifier.reduce(detail, 30_000, preserve_uv=True)
    if not 90_000 <= triangles(detail) <= 120_000 or not 24_000 <= triangles(base) <= 36_000:
        raise ValueError(f'Triangle limits not met for {name}')

    paper = material_for('Matte Tripo cardstock', image)
    objects = make_landmark(name, detail, paper, low, high)
    full = write_tier(objects, name + '-8k', work, 'JPEG', 92, 18_000_000, triangles(detail), Path(image.filepath))
    preview_sheet(name, world_bounds([obj for obj in objects if obj.type == 'MESH']),
                  filename=f'{name}_tripo_processed.png')
    remove_objects(list(bpy.context.scene.objects))
    image.scale(2048, 2048)
    objects = make_landmark(name, base, paper, low, high)
    light = write_tier(objects, name, work, 'WEBP', 88, 1_600_000, triangles(base))
    if name == 'rose-pedestal':
        preview_sheet(name, world_bounds(objects), filename=f'{name}_tripo_2k.png')
    publish((full, light))


def unwrap(obj):
    choose([obj])
    bpy.ops.object.mode_set(mode='EDIT')
    bpy.ops.mesh.select_all(action='SELECT')
    bpy.ops.uv.smart_project(angle_limit=radians(64), margin_method='FRACTION', island_margin=.015)
    bpy.ops.object.mode_set(mode='OBJECT')


def paint_regions(obj, size, rose):
    """Rasterize the target charts for the places where a thin petal misses the scan ray."""
    data = obj.data
    data.calc_loop_triangles()
    corners = data.uv_layers.active.uv
    region = np.zeros((size, size), dtype=np.uint8)
    for face in data.loop_triangles:
        a, b, c = np.array([corners[index].vector for index in face.loops], dtype=np.float32) * size
        lo = np.maximum(0, np.floor(np.minimum(np.minimum(a, b), c))).astype(int)
        hi = np.minimum(size, np.ceil(np.maximum(np.maximum(a, b), c))).astype(int)
        y, x = np.ogrid[lo[1]:hi[1], lo[0]:hi[0]]
        x, y = x + .5, y + .5
        e0 = (b[0]-a[0])*(y-a[1]) - (b[1]-a[1])*(x-a[0])
        e1 = (c[0]-b[0])*(y-b[1]) - (c[1]-b[1])*(x-b[0])
        e2 = (a[0]-c[0])*(y-c[1]) - (a[1]-c[1])*(x-c[0])
        inside = ((e0 >= 0) & (e1 >= 0) & (e2 >= 0)) | ((e0 <= 0) & (e1 <= 0) & (e2 <= 0))
        bloom = rose and sum(data.vertices[vertex].co.z for vertex in face.vertices) / 3 > .251
        region[lo[1]:hi[1], lo[0]:hi[0]][inside] = 2 if bloom else 1
    return region


def heal_missed_rays(image, region, normal=False):
    rgba = np.empty(region.shape + (4,), dtype=np.float32)
    image.pixels.foreach_get(rgba.ravel())
    rgb = rgba[..., :3]
    canvas = region > 0
    covered = rgb.max(axis=2) > .039
    holes = canvas & ~covered
    if normal:
        rgb[holes] = (.5,.5,1.0)
        tangent = rgb[canvas] * 2.0 - 1.0
        tangent[:, 2] = np.maximum(.49, tangent[:, 2])
        tangent /= np.maximum(.001, np.linalg.norm(tangent, axis=1))[:, None]
        rgb[canvas] = tangent * .5 + .5
    else:
        for index in range(8):
            count = np.count_nonzero(holes)
            for dy, dx in ((0,1),(0,-1),(1,0),(-1,0)):
                current = (slice(max(dy, 0), region.shape[0]+min(dy, 0)), slice(max(dx, 0), region.shape[1]+min(dx, 0)))
                source = (slice(max(-dy, 0), region.shape[0]-max(dy, 0)), slice(max(-dx, 0), region.shape[1]-max(dx, 0)))
                grow = holes[current] & covered[source] & (region[current] == region[source])
                rgb[current][grow] = rgb[source][grow]
                holes[current][grow] = False
                covered[current][grow] = True
            if not holes.any() or count == np.count_nonzero(holes):
                break
        for kind in (1, 2):
            valid = (region == kind) & covered
            missing = (region == kind) & holes
            tint = np.median(rgb[valid][::39], axis=0) if valid.any() else (.54,.24,.17)
            if missing.any():
                rgb[missing] = tint
            chart = region == kind
            pigments = rgb[chart]
            intensity = pigments.max(axis=1)
            lift = np.clip((.24-intensity)/.20, 0, .85)[:, None]
            rgb[chart] = pigments * (1-lift) + tint * (.56*lift)
    image.pixels.foreach_set(rgba.ravel())
    image.update()


def bake_plant(high, low, name, rose, detailed):
    scene = bpy.context.scene
    scene.cycles.samples = 8
    scene.cycles.use_adaptive_sampling = False
    tree = low.active_material.node_tree
    target = tree.nodes.new('ShaderNodeTexImage')
    maps = {}
    region = paint_regions(low, 2048, rose)
    kinds = ['DIFFUSE']
    if detailed:
        kinds.append('NORMAL')
        if rose:
            kinds.append('ROUGHNESS')
    for kind in kinds:
        image = bpy.data.images.new(f'{name} {kind.title()}', 2048, 2048, alpha=False)
        image.generated_color = (.5, .5, 1, 1) if kind == 'NORMAL' else (.145, .123, .065, 1)
        if kind != 'DIFFUSE':
            image.colorspace_settings.name = 'Non-Color'
        target.image = image
        tree.nodes.active = target
        choose([high, low], low)
        options = dict(type=kind, use_selected_to_active=True, cage_extrusion=.047,
                       max_ray_distance=.132, margin=12, use_clear=True)
        if kind == 'DIFFUSE':
            options['pass_filter'] = {'COLOR'}
        bpy.ops.object.bake(**options)
        if kind == 'ROUGHNESS':
            bpy.data.images.remove(image, do_unlink=True)
        else:
            heal_missed_rays(image, region, normal=kind == 'NORMAL')
            maps[kind] = image

    pbr = tree.nodes.get('Principled BSDF')
    target.image = maps['DIFFUSE']
    tree.links.new(target.outputs['Color'], pbr.inputs['Base Color'])
    if detailed:
        normal = tree.nodes.new('ShaderNodeTexImage')
        normal.image = maps['NORMAL']
        bump = tree.nodes.new('ShaderNodeNormalMap')
        bump.inputs['Strength'].default_value = .78
        tree.links.new(normal.outputs['Color'], bump.inputs['Color'])
        tree.links.new(bump.outputs['Normal'], pbr.inputs['Normal'])
    else:
        target.image.scale(1024, 1024)
    return maps.values()


def process_plant(name, source, image, simplifier, work, selected_tier):
    plant, front, back = PLANTS[name]
    low, high = source.position.min(axis=0), source.position.max(axis=0)
    bulk = simplifier.weld(source, preserve_uv=False)
    tiers = (0, 1) if selected_tier is None else (selected_tier,)
    targets = [(tier, simplifier.reduce(bulk, (front, back)[tier], preserve_uv=False)) for tier in tiers]
    del bulk
    ranges = ((200, 260), (60, 80)) if plant == 'rose' else ((220, 280), (90, 120))
    for tier, target in targets:
        minimum, maximum = ranges[tier]
        if not minimum <= triangles(target) <= maximum:
            raise ValueError(f'{name} LOD has {triangles(target)} triangles, expected {minimum}–{maximum}')
    source.position = normalized(name, source.position, low, high)
    high_mesh = make_mesh('Original Tripo master', source, material_for('Scan albedo', image))
    del source
    gc.collect()
    outputs = []
    for tier, target in targets:
        asset = f'{plant}-lod{tier}'
        target.position = normalized(name, target.position, low, high)
        obj = make_mesh(asset, target, material_for('Baked watercolor and fibers'))
        unwrap(obj)
        maps = list(bake_plant(high_mesh, obj, asset, rose=plant == 'rose', detailed=tier == 0))
        limit = (550_000, 250_000)[tier]
        for quality in (88, 80, 73, 66, 56, 46, 36, 28, 20):
            temporary = work / f'{asset}.glb'
            export_glb([obj], temporary, 'WEBP', quality)
            if temporary.stat().st_size <= limit:
                break
        else:
            raise ValueError(f'{asset} exceeds {limit:,} bytes')
        print(f'  {asset}: {len(obj.data.polygons)} triangles, {temporary.stat().st_size:,} bytes, WebP quality {quality}', flush=True)
        outputs.append(temporary)
        high_mesh.hide_render = True
        view = 'processed' if tier == 0 else 'lod1'
        preview_sheet(name, world_bounds([obj]), filename=f'{name}_tripo_{view}.png')
        # Studio objects must stay out of the next bake.
        remove_objects([candidate for candidate in bpy.context.scene.objects if candidate not in (high_mesh, obj)])
        high_mesh.hide_render = False
        remove_objects([obj])
        for baked in maps:
            bpy.data.images.remove(baked, do_unlink=True)
    publish(outputs)


def main():
    parser = ArgumentParser(description=__doc__)
    parser.add_argument('asset', choices=(*LANDMARKS, *PLANTS))
    parser.add_argument('--lod', type=int, choices=(0, 1), help='Regenerate just one plant LOD')
    args = parser.parse_args(sys.argv[sys.argv.index('--') + 1:] if '--' in sys.argv else [])
    name = args.asset
    if args.lod is not None and name not in PLANTS:
        parser.error('--lod applies to plant assets only')
    for directory in (MODELS, WORK, RENDERS):
        directory.mkdir(exist_ok=True, parents=True)
    reset_scene()
    with TemporaryDirectory(prefix=f'tripo-{name}-', dir=WORK) as tmp:
        work = Path(tmp)
        texture = work / 'native-8k.jpg'
        source = load_scan(RAW / f'{name}_raw.glb', texture)
        print(f'{name}: {triangles(source):,} source triangles', flush=True)
        image = bpy.data.images.load(str(texture))
        if tuple(image.size) != (8192, 8192):
            raise ValueError(f'{name} does not contain an 8192x8192 atlas')
        simplify = Simplifier()
        if name in LANDMARKS:
            process_landmark(name, source, image, simplify, work)
        else:
            process_plant(name, source, image, simplify, work, args.lod)


if __name__ == '__main__':
    main()
