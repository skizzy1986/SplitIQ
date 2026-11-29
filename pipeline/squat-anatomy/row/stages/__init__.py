"""The row's stage registry: what each stage reads and writes, what it needs fetched, what it costs, and whether CI
runs it. Each stage's output is a committed cache under pipeline/row/."""
from dataclasses import dataclass
from typing import Callable

from row.stages import paths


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
          paths.OUTPUTS, 'the model file', '~2700', False),
]}
