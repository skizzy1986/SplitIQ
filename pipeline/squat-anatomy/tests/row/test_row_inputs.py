"""The row's external pins, the checked download and the zip extraction (no network)."""
import hashlib
import io
import re
import subprocess
import sys
import zipfile
from dataclasses import replace
from pathlib import PurePosixPath

import pytest

from row import inputs
from row.fetch import (ArmModelError, RowDataError, download, extract_members, fetch_armmodels, fetch_model,
                       fetch_rowing, require_armmodels, require_model, safe_member)

HEX64 = re.compile(r'^[0-9a-f]{64}$')


def test_pins_are_sha256():
    pins = [*inputs.ENGSTROM_FILES.values(), *inputs.SKIN_MEMBERS.values(), inputs.SKIN_SHA256, inputs.PARTS_SHA256,
            inputs.OSIM_SHA256]
    assert all(HEX64.match(p) for p in pins)
    assert len(inputs.ENGSTROM_FILES) == len(inputs.ENGSTROM_SUBJECTS) * 8 + 2
    assert set(inputs.SKIN_MEMBERS) == {f'{fj}.obj' for fj in [inputs.SKIN_FJ, *inputs.BONE_FJ.values()]}
    assert hashlib.sha256(inputs.ENGSTROM_LICENSE.encode()).hexdigest() == inputs.ENGSTROM_FILES['LICENSE']
    assert re.fullmatch(r'[0-9a-f]{40}', inputs.ENGSTROM_COMMIT)


def test_download_checks_sha(tmp_path):
    src = tmp_path / 'src.txt'
    src.write_bytes(b'hello')
    good = hashlib.sha256(b'hello').hexdigest()
    dest = tmp_path / 'd' / 'f.txt'
    download(src.as_uri(), dest, good, 'rowing')
    assert dest.read_bytes() == b'hello' and not (tmp_path / 'd' / 'f.txt.part').exists()
    bad = tmp_path / 'd' / 'g.txt'
    with pytest.raises(RowDataError) as e:
        download(src.as_uri(), bad, '0' * 64, 'rowing')
    assert e.value.kind == 'rowing' and 'mismatch' in str(e.value)
    assert not bad.exists() and not (tmp_path / 'd' / 'g.txt.part').exists()


def test_download_retries_then_fails(tmp_path):
    calls = []

    def opener(req, timeout):
        calls.append(req.full_url)
        raise OSError('offline')
    with pytest.raises(RowDataError):
        download('https://example.invalid/x', tmp_path / 'x', '0' * 64, 'skin', opener=opener, sleep=lambda s: None)
    assert len(calls) == 3 and not (tmp_path / 'x.part').exists()


def _zip(path, members):
    with zipfile.ZipFile(path, 'w') as z:
        for name, data in members.items():
            z.writestr(name, data)


def test_extract_writes_basenames_only(tmp_path):
    zp = tmp_path / 'a.zip'
    _zip(zp, {'deep/dir/FJ1.obj': 'v 0 0 0\n', 'other/FJ9.obj': 'x'})
    out = extract_members(zp, tmp_path / 'obj', ['FJ1'], {'FJ1.obj': hashlib.sha256(b'v 0 0 0\n').hexdigest()})
    assert out == {'FJ1.obj': tmp_path / 'obj' / 'FJ1.obj'}
    assert sorted(p.name for p in (tmp_path / 'obj').iterdir()) == ['FJ1.obj']
    assert not (tmp_path / 'deep').exists()


@pytest.mark.parametrize('name', ['../FJ1.obj', '/abs/FJ1.obj', 'a/../../FJ1.obj', 'C:\\x\\FJ1.obj'])
def test_extract_rejects_traversal(tmp_path, name):
    zp = tmp_path / 'a.zip'
    _zip(zp, {name: 'v 0 0 0\n'})
    with pytest.raises(RowDataError):
        extract_members(zp, tmp_path / 'obj', ['FJ1'])
    assert not (tmp_path / 'FJ1.obj').exists()


def test_extract_rejects_bad_member_sha(tmp_path):
    zp = tmp_path / 'a.zip'
    _zip(zp, {'FJ1.obj': 'v 0 0 0\n'})
    with pytest.raises(RowDataError):
        extract_members(zp, tmp_path / 'obj', ['FJ1'], {'FJ1.obj': '0' * 64})
    assert not (tmp_path / 'obj' / 'FJ1.obj').exists() and not (tmp_path / 'obj' / 'FJ1.obj.part').exists()


def test_fetch_from_dir_missing_is_data_error(paths, tmp_path):
    from dataclasses import replace
    p = replace(paths, data=tmp_path / 'root')
    with pytest.raises(RowDataError) as e:
        fetch_rowing(p, from_dir=tmp_path / 'empty', log=lambda *a: None)
    assert e.value.kind == 'rowing'
    assert not list((tmp_path / 'root').rglob('*.part'))


def test_gitignore_keeps_the_data_out(paths):
    lines = (paths.project / '.gitignore').read_text(encoding='utf-8').splitlines()
    assert 'pipeline/ext/rowing/' in lines and 'pipeline/ext/skin/' in lines and 'out/' in lines
    assert 'pipeline/ext/osim/' in lines and 'dist/row/' in lines


def test_the_model_pin_names_one_file_at_one_commit():
    assert re.fullmatch(r'[0-9a-f]{40}', inputs.OSIM_COMMIT) and inputs.OSIM_BYTES == 828_728
    assert inputs.OSIM_URL == ('https://raw.githubusercontent.com/stanfordnmbl/opencap-core/'
                               f'{inputs.OSIM_COMMIT}/opensimPipeline/Models/LaiUhlrich2022.osim')
    assert inputs.OSIM_PATH.endswith('/' + inputs.OSIM_FILE)


@pytest.fixture
def toy_model(monkeypatch):
    """A stand-in for the model file, pinned for the test."""
    body = b'<OpenSimDocument Version="40000"/>\n'
    monkeypatch.setattr(inputs, 'OSIM_SHA256', hashlib.sha256(body).hexdigest())
    return body


@pytest.mark.parametrize('where', [inputs.OSIM_PATH, inputs.OSIM_FILE], ids=['repository path', 'bare'])
def test_fetch_model_from_a_mirror(paths, tmp_path, toy_model, where):
    src = tmp_path / 'mirror' / where
    src.parent.mkdir(parents=True)
    src.write_bytes(toy_model)
    p = replace(paths, data=tmp_path / 'root')
    dest = fetch_model(p, from_dir=tmp_path / 'mirror', log=lambda *a: None)
    assert dest == tmp_path / 'root' / 'ext' / 'osim' / inputs.OSIM_FILE and dest.read_bytes() == toy_model
    assert require_model(p) == dest and not list((tmp_path / 'root').rglob('*.part'))
    src.unlink()                                             # already in place and right: nothing is fetched again
    assert fetch_model(p, from_dir=tmp_path / 'mirror', log=lambda *a: None) == dest


def test_fetch_model_downloads_the_pinned_url_and_nothing_identifying(paths, tmp_path, toy_model):
    calls = []

    def opener(req, timeout):
        calls.append((req.full_url, req.header_items()))
        return io.BytesIO(toy_model)
    p = replace(paths, data=tmp_path / 'root')
    dest = fetch_model(p, opener=opener, log=lambda *a: None)
    assert dest.read_bytes() == toy_model
    assert calls == [(inputs.OSIM_URL, [('User-agent', 'pipeline-fetch/1.0')])]


def test_fetch_model_refuses_a_file_that_is_not_the_pin(paths, tmp_path):
    (tmp_path / 'mirror').mkdir()
    (tmp_path / 'mirror' / inputs.OSIM_FILE).write_bytes(b'not the model')
    p = replace(paths, data=tmp_path / 'root')
    with pytest.raises(RowDataError, match='does not match its pin') as e:
        fetch_model(p, from_dir=tmp_path / 'mirror', log=lambda *a: None)
    assert e.value.kind == 'model' and [q for q in (tmp_path / 'root').rglob('*') if q.is_file()] == []
    with pytest.raises(RowDataError, match='not found under'):
        fetch_model(p, from_dir=tmp_path / 'empty', log=lambda *a: None)
    with pytest.raises(RowDataError, match='run python -m row fetch model') as e:
        require_model(p)
    assert e.value.kind == 'model'


def test_require_model_checks_the_pin(paths, tmp_path):
    p = replace(paths, data=tmp_path / 'root')
    dest = tmp_path / 'root' / 'ext' / 'osim' / inputs.OSIM_FILE
    dest.parent.mkdir(parents=True)
    dest.write_bytes(b'something else')
    with pytest.raises(RowDataError, match='does not match its pin — rerun python -m row fetch model'):
        require_model(p)
    assert require_model(p, check_sha=False) == dest


def test_the_arm_model_pins_are_well_formed(paths):
    assert list(inputs.ARM_MODELS) == ['holzbaur', 'seth']
    names = {}
    for model, pin in inputs.ARM_MODELS.items():
        assert pin['archive'].endswith('.zip') and type(pin['bytes']) is int and pin['bytes'] > 0
        assert HEX64.match(pin['sha256'])
        assert all(safe_member(n) and type(size) is int and size > 0 and HEX64.match(sha)
                   for n, (size, sha) in pin['members'].items())
        names[model] = [PurePosixPath(n).name for n in pin['members']]
        assert len(set(names[model])) == len(names[model])          # each is written under its base name
    assert names['holzbaur'] == [inputs.HOLZBAUR_JNT, inputs.HOLZBAUR_MSL]
    assert names['seth'][0] == inputs.SETH_OSIM
    assert sorted(names['seth'][1:]) == sorted(f'{b}.vtp' for b in inputs.SETH_BONES) and len(inputs.SETH_BONES) == 6
    pins = [p['sha256'] for p in inputs.ARM_MODELS.values()] + [sha for p in inputs.ARM_MODELS.values()
                                                                for _, sha in p['members'].values()]
    assert len(set(pins)) == len(pins) == 11
    assert 'pipeline/ext/armmodels/' in (paths.project / '.gitignore').read_text(encoding='utf-8').splitlines()


def _sha(data):
    return hashlib.sha256(data).hexdigest()


ARM_FILES = {'holzbaur': {'In side/a model.jnt': b'joints\r\n', 'In side/a model.msl': b'muscles\r\n'},
             'seth': {'Top/Model/m.osim': b'<OpenSimDocument/>\n', 'Top/Model/Geometry/bone.vtp': b'<VTKFile/>\n'}}


def _arm_archive(files, extra=()):
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, 'w', zipfile.ZIP_DEFLATED) as z:
        for name, data in files.items():
            z.writestr(name, data)
        z.writestr('Top/not-read.txt', 'x' * 4000)
        for info, data in extra:
            z.writestr(info, data)
    return buf.getvalue()


@pytest.fixture
def arm_folder(paths, tmp_path, monkeypatch):
    """Two made-up archives, pinned for the test: (paths rooted in the temporary folder, the folder to fetch from,
    a function that puts the archives there as themselves or inside a made-up download each)."""
    folder = tmp_path / 'folder'
    folder.mkdir()
    raw = {model: _arm_archive(files) for model, files in ARM_FILES.items()}
    monkeypatch.setattr(inputs, 'ARM_MODELS', {
        model: dict(archive=f'{model}-archive.zip', bytes=len(raw[model]), sha256=_sha(raw[model]),
                    members={n: (len(d), _sha(d)) for n, d in files.items()}) for model, files in ARM_FILES.items()})

    def put(wrapped=False, raw=raw):
        for model, data in raw.items():
            if wrapped:
                with zipfile.ZipFile(folder / f'{model}-latest.zip', 'w') as z:
                    z.writestr('readme.txt', 'a download')
                    z.writestr(f'{model}-latest/{model}-archive.zip', data)
            else:
                (folder / f'{model}-archive.zip').write_bytes(data)
    return replace(paths, data=tmp_path / 'root'), folder, put


def _files(root):
    return sorted(str(p.relative_to(root)) for p in root.rglob('*') if p.is_file()) if root.exists() else []


@pytest.mark.parametrize('wrapped', [False, True], ids=['the archive itself', 'inside a download'])
def test_fetch_armmodels_writes_the_pinned_members_and_nothing_else(arm_folder, tmp_path, wrapped):
    p, folder, put = arm_folder
    put(wrapped)
    said = []
    root = fetch_armmodels(p, folder, log=lambda *a: said.append(a))
    assert root == tmp_path / 'root' / 'ext' / 'armmodels' and len(said) == 4
    assert _files(root) == ['holzbaur/a model.jnt', 'holzbaur/a model.msl', 'seth/bone.vtp', 'seth/m.osim']
    assert (root / 'seth' / 'bone.vtp').read_bytes() == b'<VTKFile/>\n'
    assert _files(tmp_path / 'root') == ['ext/armmodels/' + f for f in _files(root)]     # no .part, no archive kept
    got = require_armmodels(p)
    assert got == {'holzbaur': {'a model.jnt': root / 'holzbaur' / 'a model.jnt', 'a model.msl': root / 'holzbaur' / 'a model.msl'},
                   'seth': {'m.osim': root / 'seth' / 'm.osim', 'bone.vtp': root / 'seth' / 'bone.vtp'}}
    for f in folder.iterdir():                               # in place and right: the folder is not read again
        f.unlink()
    assert fetch_armmodels(p, folder, log=said.append) == root and len(said) == 4


@pytest.mark.parametrize('wrapped', [False, True], ids=['the archive itself', 'inside a download'])
@pytest.mark.parametrize('what', ['archive sha256', 'archive bytes', 'member sha256', 'member bytes'])
def test_fetch_armmodels_holds_every_archive_and_member_to_its_pin(arm_folder, tmp_path, what, wrapped):
    p, folder, put = arm_folder
    put(wrapped)
    pin = inputs.ARM_MODELS['seth']
    name = 'Top/Model/Geometry/bone.vtp'
    size, sha = pin['members'][name]
    if what == 'archive sha256':
        pin['sha256'] = '0' * 64
    elif what == 'archive bytes':
        pin['bytes'] -= 1
    elif what == 'member sha256':
        pin['members'][name] = (size, '0' * 64)
    else:
        pin['members'][name] = (size - 1, sha)
    with pytest.raises(ArmModelError, match='does not match its pin') as e:
        fetch_armmodels(p, folder, log=lambda *a: None)
    assert e.value.kind == 'model' and isinstance(e.value, RowDataError) and '\n' not in str(e.value)
    assert ('bone.vtp' if what.startswith('member') else 'seth-archive.zip') in str(e.value)
    left = _files(tmp_path / 'root' / 'ext' / 'armmodels')
    assert not any(f.endswith('.part') for f in left) and 'seth/bone.vtp' not in left
    with pytest.raises(ArmModelError, match='missing arm model file .* run python -m row fetch armmodels --from <folder>'):
        require_armmodels(p)


def test_fetch_armmodels_reads_a_member_by_its_exact_name_only(arm_folder, tmp_path):
    p, folder, put = arm_folder
    put()
    pin = inputs.ARM_MODELS['holzbaur']
    pin['members'] = {n.replace('In side/a model.msl', 'Inside/a model.msl'): v for n, v in pin['members'].items()}
    with pytest.raises(ArmModelError, match=r"does not hold one member 'Inside/a model.msl' \(it holds 'In side/a model.msl'\)"):
        fetch_armmodels(p, folder, log=lambda *a: None)
    with pytest.raises(ArmModelError, match='not found under .* as itself or inside a download'):
        fetch_armmodels(p, tmp_path / 'empty', log=lambda *a: None)
    assert not any(f.endswith('.part') for f in _files(tmp_path / 'root'))


@pytest.mark.parametrize('bad', ['../a model.jnt', '/abs/a model.jnt', 'C:\\x\\a model.jnt', 'a link'])
def test_fetch_armmodels_refuses_a_bad_member_name_or_a_link(arm_folder, tmp_path, monkeypatch, bad):
    p, folder, _ = arm_folder
    data = b'joints\r\n'
    info = zipfile.ZipInfo('In side/a link' if bad == 'a link' else bad)
    if bad == 'a link':
        info.external_attr = 0o120777 << 16
    raw = _arm_archive({}, extra=[(info, data)])
    monkeypatch.setattr(inputs, 'ARM_MODELS', {'holzbaur': dict(
        archive='holzbaur-archive.zip', bytes=len(raw), sha256=_sha(raw), members={info.filename: (len(data), _sha(data))})})
    (folder / 'holzbaur-archive.zip').write_bytes(raw)
    with pytest.raises(ArmModelError, match='refusing unsafe zip member'):
        fetch_armmodels(p, folder, log=lambda *a: None)
    assert _files(tmp_path / 'root') == [] and sorted(f.name for f in tmp_path.iterdir()) == ['folder', 'root']


def test_require_armmodels_checks_each_file_against_its_pin(arm_folder):
    p, folder, put = arm_folder
    put()
    root = fetch_armmodels(p, folder, log=lambda *a: None)
    (root / 'holzbaur' / 'a model.msl').write_bytes(b'something else')
    with pytest.raises(ArmModelError, match='a model.msl does not match its pin — rerun python -m row fetch armmodels'):
        require_armmodels(p)
    assert set(require_armmodels(p, check_sha=False)) == {'holzbaur', 'seth'}
    assert fetch_armmodels(p, folder, log=lambda *a: None) == root          # the fetch puts the right bytes back
    assert require_armmodels(p)['holzbaur']['a model.msl'].read_bytes() == b'muscles\r\n'


def test_no_network_at_import(paths):
    code = ('import socket\n'
            'def no(*a, **k): raise RuntimeError("network at import")\n'
            'socket.socket.connect = no; socket.create_connection = no\n'
            'import row.cli, row.fetch, row.inputs, row.model.osim, row.model.register\n')
    r = subprocess.run([sys.executable, '-c', code], cwd=paths.project, capture_output=True, text=True)
    assert r.returncode == 0, r.stderr


def test_download_http_error_leaves_no_part(tmp_path):
    import http.client

    class Body:
        def __enter__(self):
            return self

        def __exit__(self, *a):
            return False

        def read(self, *a):
            raise http.client.IncompleteRead(b'partial')

    def opener(req, timeout):
        return Body()
    with pytest.raises(RowDataError):
        download('https://example.invalid/x', tmp_path / 'x', '0' * 64, 'rowing', opener=opener, sleep=lambda s: None)
    assert not (tmp_path / 'x.part').exists() and not (tmp_path / 'x').exists()


def test_extract_caps_at_the_member_size(tmp_path, monkeypatch):
    import zipfile
    zp = tmp_path / 'a.zip'
    _zip(zp, {'FJ1.obj': 'v 0 0 0\n' * 100})
    real = zipfile.ZipFile.infolist

    def lying(self):
        out = real(self)
        for i in out:
            i.file_size = 10                        # the header claims less than the member holds
        return out
    monkeypatch.setattr(zipfile.ZipFile, 'infolist', lying)
    with pytest.raises(RowDataError):
        extract_members(zp, tmp_path / 'obj', ['FJ1'])
    assert not (tmp_path / 'obj' / 'FJ1.obj').exists() and not (tmp_path / 'obj' / 'FJ1.obj.part').exists()
