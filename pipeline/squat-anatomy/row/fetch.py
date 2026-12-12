"""Fetch the row's external data: stdlib download -> .part -> sha256 check -> rename; zip members by name.

Downloaded files are untrusted data. They land in their own git-ignored directories (pipeline/ext/rowing,
pipeline/ext/skin, pipeline/ext/osim, pipeline/ext/armmodels), are parsed as text, OBJ or XML only, and are never
executed.
"""
import hashlib
import http.client
import shutil
import time
import urllib.request
import zipfile
from pathlib import Path, PurePosixPath

from row import inputs
from core.paths import display

UA = 'pipeline-fetch/1.0'


class RowDataError(FileNotFoundError):
    """Missing or bad rowing data, skin or model file (CLI exit 5). kind is 'rowing', 'skin' or 'model'."""

    def __init__(self, msg, kind):
        self.kind = kind
        super().__init__(msg)

    def __reduce__(self):       # a stage's worker process hands it back by pickle, which needs both arguments
        return type(self), (self.args[0], self.kind)


class ArmModelError(RowDataError):
    """A missing or mismatched arm model archive or file (#906): a RowDataError of kind 'model' that the CLI exits 3
    on, as for any other missing fixed input. There is nothing to download, only a folder to point the fetch at."""

    def __init__(self, msg, kind='model'):
        super().__init__(msg, kind)


ARM_FETCH = 'python -m row fetch armmodels --from <folder>'


def rowing_dir(paths):
    return paths.data / 'ext' / 'rowing'


def skin_dir(paths):
    return paths.data / 'ext' / 'skin'


def model_dir(paths):
    return paths.data / 'ext' / 'osim'


def armmodels_dir(paths):
    return paths.data / 'ext' / 'armmodels'


def sha256_file(p):
    h = hashlib.sha256()
    with open(p, 'rb') as fh:
        for b in iter(lambda: fh.read(1 << 20), b''):
            h.update(b)
    return h.hexdigest()


def _check(part, dest, sha, kind):
    got = sha256_file(part)
    if got != sha:
        part.unlink()
        raise RowDataError(f'{display(dest)} does not match its pin (sha256 mismatch: got {got[:12]}…, pinned '
                           f'{sha[:12]}…)', kind)
    part.replace(dest)
    return dest


def download(url, dest, sha, kind, opener=None, tries=3, timeout=60, sleep=time.sleep):
    """Stream url to dest.part, check its sha256, then rename to dest. A mismatch deletes the .part."""
    dest = Path(dest)
    dest.parent.mkdir(parents=True, exist_ok=True)
    part = dest.with_name(dest.name + '.part')
    opener = opener or urllib.request.urlopen
    ok = False
    try:
        for k in range(tries):
            try:
                with opener(urllib.request.Request(url, headers={'User-Agent': UA}), timeout=timeout) as r, \
                        open(part, 'wb') as fh:
                    shutil.copyfileobj(r, fh, 1 << 20)
                break
            except (OSError, http.client.HTTPException) as e:
                if k == tries - 1:
                    raise RowDataError(f'download failed for {url}: {e}', kind) from None
                sleep(2 ** (k + 1))
        out = _check(part, dest, sha, kind)
        ok = True
        return out
    finally:
        if not ok:
            part.unlink(missing_ok=True)


def copy_checked(src, dest, sha, kind):
    dest = Path(dest)
    dest.parent.mkdir(parents=True, exist_ok=True)
    part = dest.with_name(dest.name + '.part')
    shutil.copyfile(src, part)
    return _check(part, dest, sha, kind)


def _mirror_file(from_dir, rel):
    # the research mirror keeps Data/RFPxxx as all/RFPxxx
    for cand in (rel, rel.replace('Data/', 'all/', 1)):
        p = Path(from_dir) / cand
        if p.is_file():
            return p
    return None


def fetch_rowing(paths, from_dir=None, opener=None, log=print):
    root = rowing_dir(paths)
    for rel, sha in inputs.ENGSTROM_FILES.items():
        dest = root / rel
        if dest.is_file() and sha256_file(dest) == sha:
            continue
        src = _mirror_file(from_dir, rel) if from_dir else None
        if from_dir and src is None and rel != 'LICENSE':
            raise RowDataError(f'{rel} not found under {from_dir}', 'rowing')
        if src is not None:
            copy_checked(src, dest, sha, 'rowing')
        elif from_dir and rel == 'LICENSE':
            dest.parent.mkdir(parents=True, exist_ok=True)
            dest.write_text(inputs.ENGSTROM_LICENSE, encoding='utf-8')
            if sha256_file(dest) != sha:
                dest.unlink()
                raise RowDataError('the recorded MIT text does not match the LICENSE pin', 'rowing')
        else:
            download(inputs.ENGSTROM_URL + rel, dest, sha, 'rowing', opener=opener)
        log('ok', display(dest))
    return root


def safe_member(name):
    """A zip member name that is safe to read: relative, no '..', no drive or backslash tricks."""
    p = PurePosixPath(name.replace('\\', '/'))
    return not (p.is_absolute() or '..' in p.parts or ':' in name)


def extract_members(zip_path, out_dir, fj_ids, pins=None, kind='skin'):
    """Write each <FJ>.obj member to out_dir/<FJ>.obj (basename only; never the member path)."""
    out_dir = Path(out_dir)
    out_dir.mkdir(parents=True, exist_ok=True)
    want = {f'{fj}.obj' for fj in fj_ids}
    found = {}
    with zipfile.ZipFile(zip_path) as z:
        for info in z.infolist():
            base = PurePosixPath(info.filename.replace('\\', '/')).name
            if base not in want:
                continue
            is_link = (info.external_attr >> 16) & 0o170000 == 0o120000
            if not safe_member(info.filename) or is_link or info.is_dir():
                raise RowDataError(f'refusing unsafe zip member {info.filename!r}', kind)
            if base in found:
                raise RowDataError(f'zip member {base} appears twice', kind)
            dest = out_dir / base
            part = dest.with_name(base + '.part')
            try:
                with z.open(info) as src, open(part, 'wb') as fh:
                    # never write more than the member claims to hold (a lying header cannot fill the disk)
                    left = info.file_size
                    while left > 0:
                        b = src.read(min(left, 1 << 20))
                        if not b:
                            break
                        fh.write(b)
                        left -= len(b)
                    if src.read(1):
                        raise RowDataError(f'zip member {base} is longer than its header says', kind)
            except (zipfile.BadZipFile, RowDataError) as e:
                part.unlink(missing_ok=True)
                raise RowDataError(f'zip member {base}: {e}', kind) from None
            if pins and base in pins:
                _check(part, dest, pins[base], kind)
            else:
                part.replace(dest)
            found[base] = dest
    missing = sorted(want - set(found))
    if missing:
        raise RowDataError(f'zip has no member {", ".join(missing)}', kind)
    return found


def fetch_skin(paths, from_dir=None, opener=None, log=print):
    root = skin_dir(paths)
    zp = root / inputs.SKIN_ZIP
    pp = root / inputs.PARTS_FILE
    for dest, url, sha in ((zp, inputs.SKIN_URL, inputs.SKIN_SHA256), (pp, inputs.PARTS_URL, inputs.PARTS_SHA256)):
        if dest.is_file() and sha256_file(dest) == sha:
            continue
        src = Path(from_dir) / dest.name if from_dir else None
        if src is not None and src.is_file():
            copy_checked(src, dest, sha, 'skin')
        elif from_dir:
            raise RowDataError(f'{dest.name} not found under {from_dir}', 'skin')
        else:
            download(url, dest, sha, 'skin', opener=opener)
        log('ok', display(dest))
    if zp.stat().st_size != inputs.SKIN_BYTES:
        raise RowDataError(f'{display(zp)} is {zp.stat().st_size} bytes, expected {inputs.SKIN_BYTES}', 'skin')
    out = extract_members(zp, root / 'obj', [inputs.SKIN_FJ, *inputs.BONE_FJ.values()], inputs.SKIN_MEMBERS)
    for p in out.values():
        log('ok', display(p))
    return root


def fetch_model(paths, from_dir=None, opener=None, log=print):
    """The pinned OpenSim model file, to pipeline/ext/osim/. A mirror may hold it at its repository path or bare."""
    dest = model_dir(paths) / inputs.OSIM_FILE
    if dest.is_file() and sha256_file(dest) == inputs.OSIM_SHA256:
        return dest
    if from_dir:
        src = next((p for p in (Path(from_dir) / inputs.OSIM_PATH, Path(from_dir) / inputs.OSIM_FILE)
                    if p.is_file()), None)
        if src is None:
            raise RowDataError(f'{inputs.OSIM_FILE} not found under {from_dir}', 'model')
        copy_checked(src, dest, inputs.OSIM_SHA256, 'model')
    else:
        download(inputs.OSIM_URL, dest, inputs.OSIM_SHA256, 'model', opener=opener)
    log('ok', display(dest))
    return dest


def require_model(paths, check_sha=True, root=None):
    p = (Path(root) if root else model_dir(paths)) / inputs.OSIM_FILE
    if not p.is_file():
        raise RowDataError(f'missing model file {display(p)} — run python -m row fetch model', 'model')
    if check_sha and sha256_file(p) != inputs.OSIM_SHA256:
        raise RowDataError(f'model file {display(p)} does not match its pin — rerun python -m row fetch model',
                           'model')
    return p


def _base(name):
    return PurePosixPath(name.replace('\\', '/')).name


def _take(z, info, part, size, sha, what):
    """Stream one zip member to ``part`` and hold it to its pin: never more bytes than the pin names (a lying header
    cannot fill the disk) and never the whole member in memory. A member that is not the pin leaves no file."""
    is_link = (info.external_attr >> 16) & 0o170000 == 0o120000
    if not safe_member(info.filename) or is_link or info.is_dir():
        raise ArmModelError(f'refusing unsafe zip member {info.filename!r}')
    h, left, ok = hashlib.sha256(), size, False
    try:
        with z.open(info) as src, open(part, 'wb') as fh:
            while left > 0:
                b = src.read(min(left, 1 << 20))
                if not b:
                    break
                fh.write(b)
                h.update(b)
                left -= len(b)
            ok = not left and not src.read(1) and h.hexdigest() == sha
    except zipfile.BadZipFile:
        pass
    if not ok:
        part.unlink(missing_ok=True)
        raise ArmModelError(f'{what} does not match its pin ({size} bytes, sha256 {sha[:12]}…)')
    return part


def _armmodel_archive(from_dir, pin, part):
    """The pinned archive as a file to open: itself under ``from_dir``, else streamed to ``part`` out of the first
    zip there that holds a member of its name (SimTK's download wraps it so)."""
    src = Path(from_dir) / pin['archive']
    if src.is_file():
        if src.stat().st_size != pin['bytes'] or sha256_file(src) != pin['sha256']:
            raise ArmModelError(f'{src} does not match its pin ({pin["bytes"]} bytes, sha256 {pin["sha256"][:12]}…)')
        return src
    for outer in sorted(Path(from_dir).glob('*.zip')):
        try:
            with zipfile.ZipFile(outer) as z:
                inner = [i for i in z.infolist() if _base(i.filename) == pin['archive']]
                if inner:
                    return _take(z, inner[0], part, pin['bytes'], pin['sha256'],
                                 f'{pin["archive"]} inside {outer.name}')
        except zipfile.BadZipFile:
            continue
    raise ArmModelError(f'{pin["archive"]} not found under {from_dir}, as itself or inside a download')


def fetch_armmodels(paths, from_dir, log=print):
    """The pinned files of the two arm models (#906), from a folder holding each archive or SimTK's download of
    it, to pipeline/ext/armmodels/<model>/. Every archive and every member is held to its sha256; a member is read
    by its exact name. An archive taken out of a download is a temporary file there, deleted when it has been read."""
    root = armmodels_dir(paths)
    for model, pin in inputs.ARM_MODELS.items():
        want = {name: root / model / _base(name) for name in pin['members']}
        if all(p.is_file() and sha256_file(p) == pin['members'][name][1] for name, p in want.items()):
            continue
        root.mkdir(parents=True, exist_ok=True)
        part = root / (pin['archive'] + '.part')
        try:
            with zipfile.ZipFile(_armmodel_archive(from_dir, pin, part)) as z:
                names = z.namelist()
                for name, (size, sha) in pin['members'].items():
                    if not safe_member(name):
                        raise ArmModelError(f'refusing unsafe zip member {name!r}')
                    if names.count(name) != 1:
                        near = sorted(n for n in names if _base(n) == _base(name))
                        raise ArmModelError(f'{pin["archive"]} does not hold one member {name!r}'
                                            + (f' (it holds {", ".join(map(repr, near))})' if near else ''))
                    dest = want[name]
                    dest.parent.mkdir(exist_ok=True)
                    _take(z, z.getinfo(name), dest.with_name(dest.name + '.part'), size, sha,
                          f'{name} of {pin["archive"]}').replace(dest)
                    log('ok', display(dest))
        finally:
            part.unlink(missing_ok=True)
    return root


def require_armmodels(paths, check_sha=True, root=None):
    """The fetched arm model files, {model: {base name: path}}; one that is missing or not its pin raises."""
    root = Path(root) if root else armmodels_dir(paths)
    out = {}
    for model, pin in inputs.ARM_MODELS.items():
        out[model] = {}
        for name, (_, sha) in pin['members'].items():
            p = root / model / _base(name)
            if not p.is_file():
                raise ArmModelError(f'missing arm model file {display(p)} — run {ARM_FETCH}')
            if check_sha and sha256_file(p) != sha:
                raise ArmModelError(f'arm model file {display(p)} does not match its pin — rerun {ARM_FETCH}')
            out[model][p.name] = p
    return out


def require_rowing(paths, check_sha=True, root=None):
    root = Path(root) if root else rowing_dir(paths)
    for rel, sha in inputs.ENGSTROM_FILES.items():
        p = root / rel
        if not p.is_file():
            raise RowDataError(f'missing rowing data {display(p)} — run python -m row fetch rowing', 'rowing')
        if check_sha and sha256_file(p) != sha:
            raise RowDataError(f'rowing data {display(p)} does not match its pin — rerun python -m row fetch rowing',
                               'rowing')
    return root


def require_skin(paths, check_sha=True, root=None):
    obj = (Path(root) if root else skin_dir(paths)) / 'obj'
    for fj in [inputs.SKIN_FJ, *inputs.BONE_FJ.values()]:
        p = obj / f'{fj}.obj'
        if not p.is_file():
            raise RowDataError(f'missing skin data {display(p)} — run python -m row fetch skin', 'skin')
        pin = inputs.SKIN_MEMBERS.get(p.name)
        if check_sha and pin and sha256_file(p) != pin:
            raise RowDataError(f'skin data {display(p)} does not match its pin — rerun python -m row fetch skin',
                               'skin')
    return obj
