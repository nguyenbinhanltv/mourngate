"""MOURNGATE art toolkit for Blender 5.3 (headless). See tools/blender/README.md.

Space while modelling: Blender Z up, metres, the figure faces -Y, its LEFT is +X. After export: Y up, faces +Z, left is +X.
Every helper returns objects with an identity matrix: the mesh data itself is in world space.
"""
from . import util, noise, scene, sculpt, materials, bake, rig, animate, export, preview  # noqa: F401
from .util import log, run, set_mat, unit, ROOT  # noqa: F401
from .scene import reset  # noqa: F401
from .bake import Parts  # noqa: F401
from .animate import Clip  # noqa: F401
