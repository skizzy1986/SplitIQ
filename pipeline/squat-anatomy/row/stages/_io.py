"""Reading the row's committed caches and writing stage outputs and reports."""
import json
from pathlib import Path

# which stage writes each cache, for the "missing cache" hint
PRODUCER = {'pathmodel.json': 'paths', 'stroke.npz': 'stroke', 'armik.npz': 'armik', 'upper.npz': 'upper',
            'motion.npz': 'motion', 'tables.json': 'tables'}


def cache(paths, in_dir, name):
    return paths.require(name, 'cache', root=in_dir, hint=f'regenerate it with python -m row stage {PRODUCER[name]}')


def out_path(out_dir, name):
    out_dir = Path(out_dir)
    out_dir.mkdir(parents=True, exist_ok=True)
    return out_dir / name


def write_json(path, obj):
    path.write_text(json.dumps(obj, indent=1, sort_keys=True, ensure_ascii=False) + '\n', encoding='utf-8')
    return path


def quiet(*_args, **_kw):
    pass
