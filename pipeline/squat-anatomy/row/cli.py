"""python -m row stage <name> | gate [--out DIR] | list | fetch {rowing|skin|model} | fixture [--out DIR] | spike <step>

Exit codes: 0 ok (a spike NO-GO verdict included: the report is the product); 2 usage; 3 a missing fixed input or
cache, or a shipped squat bin that is not the golden data; 4 a missing STL; 5 missing or bad rowing data, skin
or model file; 6 a gate, threshold or self-check failed (the report is written first); 7 a solve did not converge.
"""
import argparse
import sys
from pathlib import Path

from row.fetch import RowDataError
from row.model.armrow import IkNotConverged
from row.model.engstrom import EngstromDataError
from row.model.gate import GateError
from row.model.kinetics import KineticsError
from row.model.motion import MotionRefused
from row.model.pathfit import PlacementError
from row.model.pathmodel import PathModelError
from row.model.squatdata import ShippedDataError
from row.model.stroke import PoseSolveError, StrokeRefused
from row.model.upper import UpperRefused
from core.paths import MissingInputError, display
from squat.paths import Paths

EXIT_MISSING, EXIT_STL, EXIT_DATA, EXIT_REFUSED, EXIT_SOLVE = 3, 4, 5, 6, 7
STEPS = ('all', 'fk', 'rig', 'upper', 'poses', 'skin', 'render', 'report')
FIXTURE_DIR = 'web/src/anatomy/utils/__tests__/fixtures/cycle'


def _parser():
    p = argparse.ArgumentParser(prog='python -m row', description=__doc__.split('\n\n')[0])
    sub = p.add_subparsers(dest='cmd', required=True)
    g = sub.add_parser('stage', help='regenerate one stage output (a committed cache)')
    g.add_argument('name')
    g.add_argument('--in-dir', type=Path, help='where to read caches (default: pipeline/row)')
    g.add_argument('--out-dir', type=Path, help='where to write outputs (default: pipeline/row)')
    g.add_argument('--workers', type=int, default=1, help='processes for a stage that can run curves side by side '
                   '(default 1; the output is the same)')
    q = sub.add_parser('gate', help='regenerate the squat from the committed path model and judge it')
    q.add_argument('--out', type=Path, help='where to write gate.json (default: out/row)')
    sub.add_parser('list', help='list stages, caches and pinned inputs')
    s = sub.add_parser('spike', help='run one step of the #754 feasibility spike (or all of it)')
    s.add_argument('step', choices=STEPS)
    s.add_argument('--out', type=Path, help='default: out/spike')
    s.add_argument('--rowing-dir', type=Path, help='default: pipeline/ext/rowing')
    s.add_argument('--skin-dir', type=Path, help='default: pipeline/ext/skin')
    s.add_argument('--no-renders', action='store_true', help='skip the PNG and GLB renders')
    f = sub.add_parser('fetch', help='download and pin-check the external data')
    f.add_argument('what', choices=('rowing', 'skin', 'model'))
    f.add_argument('--from-dir', type=Path, help='copy from a local mirror instead of the network (same sha checks)')
    x = sub.add_parser('fixture', help='write the skinning fixture the web runtime is tested against (#757)')
    x.add_argument('--out', type=Path, help=f'default: {FIXTURE_DIR}')
    r = sub.add_parser('renders', help='draw the stroke from the committed caches: PNGs, GLBs and renders.json')
    r.add_argument('--out', type=Path, help='default: out/row/renders')
    return p


def _stage(args, paths, parser):
    from row import paths as rowpaths
    from row.stages import STAGES
    if args.name not in STAGES:
        parser.error(f'unknown stage {args.name!r}; choose from {", ".join(STAGES)}')
    if args.workers < 1:
        parser.error('--workers must be 1 or more')
    out = STAGES[args.name].fn(paths, args.in_dir or rowpaths.caches(paths), args.out_dir or rowpaths.caches(paths),
                               workers=args.workers)
    for p in out.values():
        print('wrote', display(p))
    return 0


def _gate(args, paths):
    from row import paths as rowpaths
    from row.model import gate, pathmodel
    from row.model.squatdata import load_shipped
    from row.stages._io import cache, out_path, write_json
    path = cache(paths, rowpaths.caches(paths), 'pathmodel.json')
    sh = load_shipped(paths)
    report = gate.run(pathmodel.load(path, sh.cv), sh)
    write_json(out_path(args.out or rowpaths.out(paths), 'gate.json'), report)
    print('\n'.join(gate.lines(report)))
    if not report['ok']:
        raise gate.GateError(report)
    return 0


def _renders(args, paths):
    import numpy as np

    from row import paths as rowpaths
    from row.model import renders
    from row.model.squatdata import load_shipped
    from row.stages._io import cache
    from squat.context import Context
    try:
        renders.require_matplotlib()
    except renders.RendersUnavailable as e:
        print(f'row: {e}', file=sys.stderr)
        return EXIT_MISSING
    z = {}
    for name in ('stroke.npz', 'motion.npz', 'upper.npz'):
        with np.load(cache(paths, rowpaths.caches(paths), name)) as f:
            z[name] = {k: f[k] for k in f.files}
    out = args.out or rowpaths.out(paths) / 'renders'
    entries = renders.run(load_shipped(paths), Context(paths), z['stroke.npz'], z['motion.npz'], z['upper.npz'], out)
    print(f'{len(entries)} files and {renders.JSON} in {display(out)}')
    return 0


def _list(paths):
    from row import inputs
    from row import paths as rowpaths
    from row.stages import PINS, STAGES
    rows = [('stage', 'inputs', 'outputs', 'needs', 'runtime_s', 'ci')]
    for s in STAGES.values():
        rows.append((s.name, ', '.join(s.inputs), ', '.join(s.outputs), s.needs, s.runtime_s, 'yes' if s.ci else 'no'))
    w = [max(len(r[i]) for r in rows) for i in range(len(rows[0]))]
    for r in rows:
        print('  '.join(c.ljust(w[i]) for i, c in enumerate(r)).rstrip())
    print('\ncaches (committed under', display(rowpaths.caches(paths)) + '):')
    for s in STAGES.values():
        for name in s.outputs:
            print(f'  {name:22} sha256 {PINS[name][:12]}…  written by stage {s.name}')
    print('\nfetched inputs (pinned in row/inputs.py, never committed):')
    print(f'  model file   {inputs.OSIM_REPO}@{inputs.OSIM_COMMIT[:12]} {inputs.OSIM_PATH}  '
          f'{inputs.OSIM_BYTES} bytes  sha256 {inputs.OSIM_SHA256[:12]}…  (python -m row fetch model)')
    print(f'  rowing data  {inputs.ENGSTROM_REPO}@{inputs.ENGSTROM_COMMIT[:12]}  {len(inputs.ENGSTROM_FILES)} files  '
          '(python -m row fetch rowing)')
    print(f'  skin         {inputs.SKIN_ZIP}  {inputs.SKIN_BYTES} bytes  sha256 {inputs.SKIN_SHA256[:12]}…  '
          '(python -m row fetch skin)')
    return 0


def _run(args, paths, parser):
    if args.cmd == 'stage':
        return _stage(args, paths, parser)
    if args.cmd == 'gate':
        return _gate(args, paths)
    if args.cmd == 'list':
        return _list(paths)
    if args.cmd == 'renders':
        return _renders(args, paths)
    if args.cmd == 'fixture':
        from row.skinfixture import write_fixture
        for f in write_fixture(args.out or paths.repo / FIXTURE_DIR):
            print(f'{display(f)}  {f.stat().st_size} bytes')
        return 0
    if args.cmd == 'fetch':
        from row import fetch
        {'rowing': fetch.fetch_rowing, 'skin': fetch.fetch_skin, 'model': fetch.fetch_model}[args.what](
            paths, from_dir=args.from_dir)
        return 0
    from row.spike.run import run
    run(paths, args.step, out=args.out or paths.project / 'out' / 'spike', rowing_dir=args.rowing_dir,
        skin_dir=args.skin_dir, renders=not args.no_renders)
    return 0


def main(argv=None):
    parser = _parser()
    args = parser.parse_args(argv)
    paths = Paths.from_env()
    try:
        return _run(args, paths, parser)
    except (RowDataError, EngstromDataError) as e:
        print(f'row: {e}', file=sys.stderr)
        return EXIT_DATA
    except MissingInputError as e:
        print(f'row: {e}', file=sys.stderr)
        return EXIT_STL if e.kind == 'stl' else EXIT_MISSING
    except (ShippedDataError, PathModelError) as e:
        print(f'row: {e}', file=sys.stderr)
        return EXIT_MISSING
    except (PlacementError, GateError, StrokeRefused, UpperRefused, MotionRefused, KineticsError) as e:
        print(f'row: {e}', file=sys.stderr)
        return EXIT_REFUSED
    except (PoseSolveError, IkNotConverged) as e:
        print(f'row: {e}', file=sys.stderr)
        return EXIT_SOLVE
