"""python -m row evidence and docs/row/REFERENCES.md (#759 AC1; spec-759 §7 V1; errata rows 38 and 39): the evidence
has one row per Gate 1 target with its source and type, its observed figures are the tables stage's own definitions
on the built manifest, only errata row 39's three rows miss, and stroke v2's own targets are reported with their
sources, read from the caches. The committed REFERENCES.md is the generator's output, and every number it cites for
stroke v2's targets is printed by the source it names. #906: the upper body's rows, read from the committed cache.
#956: the muscles the data leaves out and the blend's side, read from the cache and the built folder."""
import json
import re

import pytest

from row import build, evidence, references, targets
from row import paths as rowpaths
from row.cli import main
from row.model import stroke
from row.stages import tables

NUMBER = r'\d+(?:\.\d+)?'


@pytest.fixture(scope='module')
def text(paths, row_build):
    return evidence.table(paths, row_build[0])


def _table(text, heading):
    """The body rows of the first Markdown table under ``heading``, each as its cells."""
    lines = text.split(f'\n{heading}', 1)[1].split('\n\n', 2)[1].splitlines()
    return [[c.strip() for c in re.split(r'(?<!\\)\|', ln)[1:-1]] for ln in lines[2:]]


def test_one_row_per_gate1_target_each_with_its_source_and_type(text):
    rows = _table(text, '## Gate 1')
    assert [r[0] for r in rows] == [t['id'] for t in targets.TARGETS]
    for r, t in zip(rows, targets.TARGETS):
        assert r[1] == targets.GATE1[t['row']][0]
        assert r[3] == ', '.join(t['refs']) and all(k in references.REFS for k in r[3].split(', '))
        assert r[4] == t['type'] and r[4] in targets.TYPES
        assert r[5] == evidence.PREDICTED[t['id']] and r[6] and r[7]


def test_the_observed_figures_are_the_tables_stages_on_the_built_manifest(paths, row_build, stroke_setup):
    """The built manifest's readout, timing and events are tables.json's, so the evidence's figures are the ones
    the stage recorded."""
    zs = tables.load(paths, rowpaths.caches(paths), 'stroke.npz')
    stage = json.loads((rowpaths.caches(paths) / 'tables.json').read_text(encoding='utf-8'))
    rows, figs, reported = evidence.gate1(row_build[1], zs, stroke_setup.epi)
    assert figs == stage['figures'] and reported == stage['reported']
    assert [(t['id'], x) for t, x, _ in rows] == [(t['id'], figs[t['id']]) for t in targets.TARGETS]


def test_only_errata_row_39s_three_rows_miss(text):
    """Stop rule 11 (errata row 39): the drive at 32 spm, the hip range and the layback against Concept2's 5–10°."""
    rows = _table(text, '## Gate 1')
    assert [r[0] for r in rows if r[7] != 'inside' and r[7] != 'reported, not graded'] == list(evidence.ALLOWED_MISSES)
    assert all(r[7] == 'outside: an allowed miss (errata row 39)' for r in rows if r[0] in evidence.ALLOWED_MISSES)
    assert [r[0] for r in rows if r[7] == 'reported, not graded'] == ['elbowRange', 'catchPosition26',
                                                                       'catchPosition32', 'sequence']


def test_the_bands_are_written_as_the_manifest_and_targets_state_them():
    t = {x['id']: x for x in targets.TARGETS}
    assert [evidence.band_text(t[k]) for k in ('trunkCatch', 'trunkCatchFit', 'elbowFinish', 'kneeClearance',
                                               'trunkFinishCeiling', 'catchPosition26', 'ratio20', 'sequence')] == [
        '−36 to −25°', '0 ± 3°', '124.7 ± 24.1°', '≥ 0 mm', '≤ 30°', '≈ 57 %, reported', '1.6 to 1.9', 'described']
    shipped = build._target(t['handleHeight'])
    assert 'tol' not in shipped and evidence.band_text(shipped) == evidence.band_text(t['handleHeight']) == '0 ± 8 cm'


def test_the_rows_reported_beside_gate1_name_their_sources(text):
    rows = {r[0]: r for r in _table(text, '## Reported beside Gate 1')}
    drawn = 'not fitted: Gate 1 reads the drawn chain\'s end, 0.7101 m'
    assert rows['Chain exit at the side cover\'s centre, plus the chain line\'s offset above it (third-party model)'][
        1:] == ['0.6870 to 0.6949 m: the handle +6.16 to +5.37 cm above it', drawn, 'c2Model3d']
    assert rows['Chain exit where the resting chain\'s line meets the housing (third-party model)'][1:] == [
        '0.6545 to 0.6636 m: the handle +9.41 to +8.50 cm above it', drawn, 'c2Model3d']
    assert rows['Chain exit at the forum\'s axle, set on the model\'s rail top (measured by a third party, Models B '
                'and C; the rail: third-party model)'][1:] == [
        '0.5868 m: the handle +16.18 cm above it', drawn, 'c2forum2017, c2Model3d']
    crossing = 'Knee clearance where the handle passes over the knee, in the '
    assert rows[crossing + 'drive'][1] == '369.1 mm at sample 14.13'
    assert rows[crossing + 'recovery'][1] == '365.5 mm at sample 28.45'
    assert rows['Knee clearance, least over the stroke'][1] == ('338.1 mm at sample 19, the handle 0.3825 m behind '
                                                                'the knee centre')
    assert rows['Shin, largest over the stroke'][1:] == ['89.02°', 'never past 90° toward the flywheel',
                                                         'concept2Technique']
    assert rows['Iliac-crest travel, fore and aft'][3] == rows['Shoulder range'][3] == 'engstromData'
    assert rows['Shoulder range'][1] == '160.33° (the arm solve)' and '97.2±20.6°' in rows['Shoulder range'][2]
    assert rows['Handle force, mean over the drive time'][1:] == ['0.4770 of the peak', '0.477, fitted', 'kleshnev2005']
    assert rows['Handle force, mean over travel'][1].startswith('0.5272') and rows['Handle force, mean over travel'][
        2].startswith('0.5775')


def test_stroke_v2s_own_targets_are_reported_with_their_sources_from_the_caches(text):
    """Errata row 38: T13 to T19 and T22 to T25, each with its keys (or "no published source"), not graded, the
    model's figures read from the committed caches."""
    rows = _table(text, '## Stroke v2')
    assert [r[0] for r in rows] == [e['id'] for e in evidence.ALSO] == [f'T{i}' for i in (*range(13, 20), *range(22, 26))]
    for r, e in zip(rows, evidence.ALSO):
        assert r[1:3] == [e['quantity'], e['read']] and r[4] == e['reference']
        assert r[5] == (', '.join(e['refs']) or 'no published source')
        assert all(k in references.REFS for k in e['refs'])
    model = {r[0]: r[3] for r in rows}
    assert model['T13'] == '17.88° (sample 5)' and model['T14'] == '9.64 to 10.48°'
    assert model['T15'] == '−7.8 mm' and model['T16'].startswith('−7.8 to +60.5 mm, the largest at sample 5')
    assert model['T17'] == '10.6° (the amendment\'s reading at the joint model\'s yaw, 20°)'
    assert model['T18'] == '3° external'
    assert model['T19'].startswith('48 of 48 samples past its inner edge, by 0.005 to 0.074 mm; 0 of 48')
    assert model['T22'] == 'trunkOpen, sample 12.16; the trunk there +8.39°, its line +0.00°'
    assert model['T24'] == '27.80° between samples 16 and 17: 492°/s at 22 spm'
    assert 'armsOut 30.40, bodyOver 33.18' in model['T25']


def test_t17_sets_the_amendments_reading_at_the_models_yaw_against_sheehans_rotation(stroke_setup):
    """Errata row 42 (5): like with like. Sheehan's external rotation is set against the hinge read on the tibia-only
    distal line, the stroke v2 amendment's stand-in for Sheehan's tibial z axis, at the joint model's yaw: the
    amendment's own reading, from its quote, as the caches do not hold that line. A yaw the amendment did not read is
    an error, not a figure."""
    assert stroke.ANKLE_YAW_DEG == stroke_setup.model.ank_yaw == 20.0
    quote = dict(references.REFS['strokeV2']['quotes'])['V5, the yaw']
    assert 'measured against the tibia-only distal line, our stand-in for Sheehan\'s tibial z axis' in quote
    assert evidence.hinge_reading(20.0) == 10.6 and evidence.hinge_reading(0.0) == 30.7
    with pytest.raises(ValueError, match='^the stroke v2 amendment records no hinge reading at yaw 15°$'):
        evidence.hinge_reading(15.0)
    t17 = next(e for e in evidence.ALSO if e['id'] == 'T17')
    assert 'strokeV2' in t17['read'] and t17['refs'] == ('sheehan2010', 'fassbind2011')


def test_every_number_in_a_reference_is_printed_by_its_sources():
    """No number from memory: a stroke v2 reference cites only what its sources print (their citation, locator and
    quotes); a row with no source says so."""
    for e in evidence.ALSO:
        if not e['refs']:
            assert e['reference'].endswith('no published source'), e['id']
            continue
        printed = set()
        for key in e['refs']:
            r = references.REFS[key]
            for s in (r['citation'], r['locator'], *(x for q in r['quotes'] for x in q)):
                printed |= set(re.findall(NUMBER, s))
        assert set(re.findall(NUMBER, e['reference'])) <= printed, e['id']


def test_every_number_in_an_arm_limits_reference_is_printed_by_its_sources_and_is_the_codes_limit():
    """#956: a row of the arm's limits cites only what its sources print, its limits are the solve's own constants,
    and a row with no source says so."""
    from row.model import armrow, rowarm
    for e in evidence.ARM:
        if not e['refs']:
            assert e['reference'].endswith('no published source'), e['quantity']
            continue
        printed = set()
        for key in e['refs']:
            r = references.REFS[key]
            for s in (r['citation'], r['locator'], *(x for q in r['quotes'] for x in q)):
                printed |= set(re.findall(NUMBER, s))
        assert set(re.findall(NUMBER, e['reference'])) <= printed, e['quantity']
    def limits(start):
        return next(e['limits'] for e in evidence.ARM if e['quantity'].startswith(start))

    assert limits('Shoulder: the upper arm') == '−131 to 67' and tuple(armrow.AXIAL) == (-131, 67)
    assert limits('Shoulder: elevation') == '0 to 168.8' and armrow.LIMITS['elev'] == (0.0, 168.8)
    assert limits('Shoulder: plane') == '−100 to 110' and armrow.LIMITS['plane'] == armrow.PLANE == (-100, 110)
    assert limits('Elbow: flexion') == '0 to 144.6' and armrow.LIMITS['elbow'] == (0.0, 144.6)
    assert limits('Forearm: its turn') == '−85 to 76.9' and armrow.LIMITS['forearm'] == armrow.FOREARM == (-85.0, 76.9)
    assert limits('Wrist: tilt') == '−28 to 23.9' and armrow.WRIST_TILT == (-28.0, 23.9)
    assert limits('Wrist: bend') == '−62.7 to 70.3' and armrow.WRIST_BEND == (-62.7, 70.3)
    assert limits('Fingers: ').startswith('index 86 and 25.7, 97.2 and 13.7, 81.6 and 6; middle 86.6 and 24.7, ')
    assert limits('Thumb: flexion') == '60 and 8.1, 88 and 0' and rowarm.THUMB == ((60.0, 8.1), (88.0, 0.0))
    assert limits('Thumb base') == '23, 51.5, 47.2' and rowarm.THUMB_BASE == dict(least=23.0, radial=51.5, palmar=47.2)
    assert [e['refs'] for e in evidence.ARM if e['limits'] is None] == [('ertel2023',), ('urbanczyk2021',)]


def test_the_arms_section_prints_every_limit_row_and_every_design_number():
    """#956: docs/row/REFERENCES.md prints one row per limit of evidence.ARM and one per row of armrow.DESIGN, the
    values read from the constants themselves."""
    from row.model import armrow
    doc = evidence.references_md()
    assert '\n## The arm and the hand (#956)\n' in doc and 'row/model/armrow.py and row/model/rowarm.py' in doc
    assert all(f'\n| {e["quantity"]} | {e["limits"] or "not a limit"} | ' in doc for e in evidence.ARM)
    for what, unit, names in armrow.DESIGN:
        held = ', '.join(f'`{n}`' for n in names.split(', ')) if names else '—'
        assert f'\n| {what} | {evidence.design_values(names)} | {unit or "—"} | {held} |' in doc, what
    assert evidence.design_values('armrow.ANCHOR_AT, armrow.ANCHOR_W, armrow.ANCHOR_FADE') == '12, 0.001, 0.12'
    assert evidence.design_values('armrow.PLANE') == '−100 / 110' and evidence.design_values('') == '—'
    assert '| `handle_rise` | 0.0803 | m | modelled | armPose956 |' in doc


def test_the_predicted_column_has_a_cell_for_every_target():
    assert list(evidence.PREDICTED) == [t['id'] for t in targets.TARGETS]


def test_the_committed_references_file_is_the_generators_output(paths):
    assert (paths.repo / evidence.DOC).read_text(encoding='utf-8') == evidence.references_md()


def test_references_names_every_source_target_and_stroke_v2_row_and_the_force_reading():
    doc = evidence.references_md()
    assert doc.startswith(evidence.GENERATED) and build.LABEL in doc and 'never EMG' in doc
    assert all(f'\n### `{k}`\n' in doc for k in references.REFS)
    assert all(f'\n| {t["id"]} | {targets.GATE1[t["row"]][0]} |' in doc for t in targets.TARGETS)
    assert all(f'\n| {e["id"]} | {e["quantity"]} |' in doc for e in evidence.ALSO)
    assert 'The paper does not say what this average is taken over.' in doc and 'The model takes it as a mean over ' \
                                                                                 'the drive time' in doc
    assert '- **Why over time:** ' in doc and 'which the paper does not define' in doc


def test_the_printed_average_sits_under_the_work_equivalent_mean_in_every_column():
    """REFERENCES.md's reason for the time-mean reading, checked on Kleshnev 2005's Table 1 as it is quoted: in all
    six columns the average force is under power × 60 / rate / drive length."""
    quotes = dict(references.REFS['kleshnev2005']['quotes'])
    row = lambda n: [float(x) for x in re.findall(NUMBER, quotes[f'Table 1 row {n}'].split(')', 1)[1])]
    rate, power, length, average = row(1), row(2), row(5), row(7)
    assert len(rate) == len(power) == len(length) == len(average) == 6
    assert all(a < p * 60 / r / d for r, p, d, a in zip(rate, power, length, average))


def test_cli_evidence_prints_the_table(paths, row_build, text, capsys):
    assert main(['evidence', '--data', str(row_build[0])]) == 0
    assert capsys.readouterr().out == text


def test_cli_evidence_without_a_built_folder_exits_3_and_writes_nothing(tmp_path, capsys):
    assert main(['evidence', '--data', str(tmp_path / 'none')]) == 3
    r = capsys.readouterr()
    assert r.out == '' and len(r.err.splitlines()) == 1
    assert r.err.startswith('row: missing file ') and r.err.endswith(' — check the path\n')
    assert list(tmp_path.iterdir()) == []


def test_cli_references_writes_the_committed_file(paths, tmp_path, capsys):
    out = tmp_path / 'docs' / 'REFERENCES.md'
    assert main(['references', '--out', str(out)]) == 0
    assert out.read_bytes() == (paths.repo / evidence.DOC).read_bytes()
    assert len(capsys.readouterr().out.splitlines()) == 1


def test_the_upper_body_rows_are_read_from_the_committed_cache_and_lists(text, upper_cache, shipped):
    """#906's rows 4, 13, 17 and 18: the counts, the trunk blend's three muscles each with the rung it ends on, rectus
    abdominis and iliocostalis thoracis beside them, the muscles held rigid, the pinned list's trunk muscles, the
    thigh rows."""
    from row import thigh_contact, upper_misses
    from row.model import upper
    from row.stages.upper import RUNG
    rows = _table(text, '## The upper body')
    assert [r[0] for r in rows] == ['4', '13', '13', '13', '13', '13', '13', '17'] + ['18'] * len(thigh_contact.THIGH)
    # #956: 28 of the 74 are judged; the 46 of row/withheld.py are not, 45 of them muscles of ATTACH
    assert rows[0][2] == (f'28 judged, 46 left out (row/withheld.py); {len(upper.ATTACH)} in ATTACH, 6 of them judged; '
                          f'{len({m[0] for m in upper_misses.MISSES})} muscles and {len(upper_misses.MISSES)} rows '
                          'pinned')
    assert len(upper.ATTACH) == 51 and len(upper_cache['mids']) == 28 and len(upper_cache['withheld']) == 46
    names = [m['name'] for m in shipped.meta['muscles']]
    assert [r[1] for r in rows[1:4]] == [f'{names[m]}: ends on {RUNG[int(r)]}'
                                         for m, r in zip(upper_cache['blend'], upper_cache['blend_rung'])]
    assert [r[1].split(':')[0] for r in rows[4:6]] == ['Rectus abdominis', 'Iliocostalis thoracis']
    assert rows[6][2].count('(against the squat') == len(upper_cache['rigid'])
    assert [r[1] for r in rows[8:]] == [f'Thigh: {m}, {p}' for m, p, _, _ in thigh_contact.THIGH]
    # the figures themselves, as the committed cache holds them
    assert 'written: depth 2.64 mm at 46 (femur_r:0)' in rows[2][2]
    assert '9.54 at 3 (ΔV −27.86 %, ΔL −18.32 %)' in rows[2][2]
    assert rows[3][2].startswith('with the weights it had: depth 0.31 mm at 3 (pelvisR:0)')
    assert 'no length' in rows[3][2]
    assert rows[8][2] == 'samples 0, 1, 2, 3, 46, 47; worst 15.19 mm'
    assert rows[9][2] == 'samples 0, 1, 47; worst 4.98 mm'


def test_the_rows_on_the_muscles_left_out_are_read_from_the_cache_and_the_built_folder(text):
    """#956: what the data leaves out and what it holds, that no pinned row is a left-out muscle's, and the blend's
    side: no pair of frames the two written sets blend changes side, and with the weights upper.npz keeps for them
    the muscles left out would, three times a stroke. #998: lb as written blends one pair of frames fewer, the
    thorax with the shoulder blade, which no vertex of lb names any more; a row for each muscle of NO_SHARE."""
    rows = dict(_table(text, "## The muscles left out, and the blend's side"))
    fine = 'none changes side; none turns too far in a step to show its side; '
    trunk = 'pelvis_rest, L5, L4, L3, L2, L1, thorax'
    assert rows == {
        'Left out of the data (row/withheld.py): not judged, repaired, pinned or written':
            '46 muscles, 16877 vertices (st 15595, lb 1282)',
        'Judged and written': '28 muscles, 11157 vertices (st 4680, lb 6477)',
        'Pinned (row/upper_misses.py, row/thigh_contact.py)':
            '3 rows and 3 thigh rows, on External oblique, Internal oblique, Quadratus lumborum, Rectus abdominis; of '
            'a muscle left out: 0',
        "The blend's side, st as written":
            f'6 pairs of frames; {fine}the widest, thorax and scapula_r, 17.3° apart at sample 20',
        "The blend's side, lb as written":
            f'22 pairs of frames; {fine}the widest, pelvis_rest and L4, 27.9° apart at sample 3',
        "The blend's side, st of the muscles left out, with the weights upper.npz keeps for them":
            '22 pairs of frames; 2432 of 15595 vertices, in 17 muscles, blend a pair that changes side (between '
            'samples 27 and 28, 29 and 30, 33 and 34); 2432 of 15595 vertices, in 17 muscles, blend a pair that turns '
            'too far in a step to show its side (between samples 11 and 12, 12 and 13, 13 and 14, 26 and 27, 28 and '
            '29, 32 and 33, 34 and 35); the widest, thorax and humerus_r, 179.9° apart half-way from sample 29 to 30',
        "The blend's side, lb of the muscles left out, with the weights upper.npz keeps for them":
            '19 pairs of frames; 434 of 1282 vertices, in 1 muscle, blend a pair that changes side (between samples '
            '27 and 28, 29 and 30, 33 and 34); 434 of 1282 vertices, in 1 muscle, blend a pair that turns too far in '
            'a step to show its side (between samples 11 and 12, 12 and 13, 13 and 14, 26 and 27, 32 and 33, 34 and '
            '35); the widest, L1 and humerus_r, 179.9° apart half-way from sample 29 to 30',
        'Trapezius (transverse part): no weight from humerus_r': '422 vertices, on thorax, clavicle_r, scapula_r',
        'Serratus posterior superior: no weight from scapula_r': '168 vertices, on thorax',
        'Iliocostalis cervicis: no weight from scapula_r': '81 vertices, on thorax',
        'Iliocostalis lumborum: no weight from scapula_r': f'623 vertices, on {trunk}',
        'Longissimus thoracis: no weight from scapula_r': f'968 vertices, on {trunk}',
        'Scalenus anterior: no weight from clavicle_r': '81 vertices, on thorax'}
