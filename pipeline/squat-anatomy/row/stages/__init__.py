"""The row's stage registry: what each stage reads and writes, what it needs fetched, what it costs, and whether CI
runs it. Each stage's output is a committed cache under pipeline/row/, pinned here by sha256: the committed bytes
are what the gate in CI, the later stages and the built manifest read."""
from dataclasses import dataclass
from typing import Callable

from row.stages import armik, motion, paths, stroke, tables, upper


@dataclass(frozen=True)
class Stage:
    name: str
    fn: Callable
    inputs: tuple
    outputs: tuple
    needs: str
    runtime_s: str
    ci: bool


STAGES = {s.name: s for s in [
    Stage('paths', paths.run, ('the shipped squat', 'frames3', 'deltas3', 'hips3', 'mlen3', 'curve_alpha', 'curve_ends'),
          paths.OUTPUTS, 'the model file', '~2300', False),
    Stage('stroke', stroke.run, ('the shipped squat', 'frames3', 'base', 'Tcur', 'girdle_p', 'armik4_x'), stroke.OUTPUTS,
          'the rowing data', '~30', False),
    Stage('armik', armik.run, ('stroke.npz', 'the shipped squat', 'base', 'Tcur', 'girdle_p', 'armik4_x'), armik.OUTPUTS,
          'the STLs', '~2000', False),
    Stage('upper', upper.run, ('stroke.npz', 'armik.npz', 'the shipped squat', 'base', 'st_W', 'Tcur'), upper.OUTPUTS,
          'the STLs', '~800', False),
    Stage('motion', motion.run, ('pathmodel.json', 'stroke.npz', 'armik.npz', 'the shipped squat'), motion.OUTPUTS,
          'nothing fetched', '~600', False),
    Stage('tables', tables.run, ('stroke.npz', 'armik.npz', 'motion.npz', 'the shipped squat'), tables.OUTPUTS,
          'the STLs', '~10', False),
]}

# sha256 of each committed cache. Regenerate and re-pin only when the change is intended, and say which machine
# wrote it: on another CPU stage paths may write other bytes (docs/ARCHITECTURE.md, section 5), and stage stroke's
# solve may differ in its last bits (its test then compares the numbers, as the squat's stage tests do).
PINS = {
    'pathmodel.json': 'c8281cef7b3cbf323ca7d7fd685c096a06bea1529b3e65c0831d1639d890b43f',
    'stroke.npz': '48c60627f56e48d2840feff0f1bce7b91e98db125b148cec04efcf8a964d6314',
    'armik.npz': '3e0345de04a102cc09e6694f9f1d803d58e0e1b71f96c8e91e5ed2092fe203fa',
    'upper.npz': 'b4d98f641a941a654a403251559c79b95ea71356003a6ce2dc1187efc177236b',
    'motion.npz': '3d21848005bbd4f68dbeecec0586148e396cb6894d648103e82262663fd21fd5',
    'tables.json': '3fbbd44a222295f0eb7170a94642f9a5c80fa0a30d3f55f29a4259b139545077',
}
