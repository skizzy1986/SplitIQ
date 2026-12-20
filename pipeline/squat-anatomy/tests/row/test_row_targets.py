"""The Gate 1 table as data and the registry of sources (#759 AC2): every figure carries a source that resolves,
and no figure is in a record that its own Gate 1 row does not print."""
import re

import numpy as np
import pytest

from row import inputs, references, targets
from row.model import engstrom

KEY = r'[a-z][A-Za-z0-9]*'


def test_every_reference_says_what_it_is_where_it_is_and_how_much_was_read():
    assert references.READ == ('FULL TEXT', 'FULL PAGE', 'data', 'ABSTRACT', 'PART')
    for key, ref in references.REFS.items():
        assert re.fullmatch(KEY, key), key
        assert set(ref) == {'citation', 'locator', 'read', 'quotes'}, key
        assert ref['citation'].strip() and ref['locator'].strip() and ref['read'] in references.READ, key
        assert all(len(q) == 2 and q[0].strip() and q[1].strip() for q in ref['quotes']), key


def test_a_key_resolves_or_is_an_error():
    assert references.resolve('rios2024') is references.REFS['rios2024']
    with pytest.raises(KeyError, match="no reference 'memory'"):
        references.resolve('memory')


def test_the_table_is_the_fourteen_rows_of_gate_1():
    assert len(targets.GATE1) == 14 and all(len(row) == 5 and all(c.strip() for c in row) for row in targets.GATE1)
    assert [row[0] for row in targets.GATE1] == [
        'Trunk at the catch', 'Trunk at the finish', 'Shin at the catch', 'Knee flexion at the catch',
        'Knee flexion at the finish', 'Hip flexion range', 'Elbow', 'Handle path and height', 'Knee clearance',
        'Drive and recovery at 20 spm', 'Drive and recovery at 32 spm', 'Catch position in the cycle',
        'Stroke (handle) length', 'Sequence']


def test_every_row_of_the_table_has_a_target_and_every_target_passes_the_check():
    assert targets.check() is targets.TARGETS
    assert {t['row'] for t in targets.TARGETS} == set(range(len(targets.GATE1)))
    ids = [t['id'] for t in targets.TARGETS]
    assert len(ids) == len(set(ids)) == 25
    for t in targets.TARGETS:
        assert t['type'] in targets.TYPES and t['type'].split()[0] in targets.GATE1[t['row']][4], t['id']
        assert t['refs'] and all(key in references.REFS for key in t['refs']), t['id']
        assert isinstance(t['unit'], str) and t['convention'].strip(), t['id']
        assert set(t) <= {'id', 'row', 'low', 'high', 'value', 'sd', 'tol', 'unit', 'type', 'refs', 'convention', 'shown'}
        assert all(set(e) <= {'low', 'high', 'value', 'sd', 'at', 'ref'} and e['ref'] in references.REFS
                   for e in t.get('shown', ())), t['id']


def test_no_figure_is_in_a_record_that_its_row_does_not_print():
    for t in targets.TARGETS:
        printed = targets.row_figures(t['row'])
        assert [x for x in targets.figures(t) if x != 0 and abs(x) not in printed] == [], t['id']
    assert targets.row_figures(9) == {1.05, 1.2, 1.7, 2.0, 1.0, 1.6, 1.9}
    assert {x for t in targets.TARGETS if t['row'] == 9 for x in targets.figures(t)} == {1.05, 1.2, 1.7, 2.0, 1.6, 1.9}


@pytest.mark.parametrize('change, message', [
    (dict(refs=()), 'has no reference'),
    (dict(refs=('memory',)), "no reference 'memory'"),
    (dict(shown=(dict(value=125, ref=None),)), 'no reference None'),
    (dict(high=138), '138 is not a figure of its Gate 1 row'),
    (dict(shown=(dict(value=130.0, sd=9.5, ref='engstromData'),)), '130.0 is not a figure of its Gate 1 row'),
    (dict(type='typical'), "type 'typical' is not one of"),
    (dict(id='knee_catch'), 'is not a unique camel-case name'),
])
def test_the_check_refuses_a_record_without_a_source_or_with_a_figure_from_elsewhere(change, message):
    knee = next(t for t in targets.TARGETS if t['id'] == 'kneeCatch')
    with pytest.raises(ValueError, match=message):
        targets.check(({**knee, **change},))
    with pytest.raises(ValueError, match='is not a unique camel-case name'):
        targets.check((knee, knee))


def test_a_band_is_low_to_high_a_tolerance_or_one_sd_about_the_cited_mean():
    by_id = {t['id']: t for t in targets.TARGETS}
    assert targets.band(by_id['kneeCatch']) == (125, 137)
    assert targets.band(by_id['kneeFinish']) == (None, 10) and targets.band(by_id['kneeClearance']) == (0, None)
    assert targets.band(by_id['shinCatch']) == (87, 93) and targets.band(by_id['handleHeight']) == (-8, 8)
    assert targets.band(by_id['elbowFinish']) == pytest.approx((100.6, 148.8))       # D8: the cited mean ± 1 SD
    assert targets.band(by_id['elbowRange']) == (None, None)                           # no SD is cited for it
    assert targets.band(by_id['trunkCatch']) == (-36, -25)                             # + back: 25 to 36° forward
    assert targets.band(by_id['sequence']) == (None, None)


def test_the_figures_the_table_cites_are_in_the_quotes_of_their_sources():
    """A shown figure is printed in a quote of the reference it names (the sign and the spacing aside)."""
    for t in targets.TARGETS:
        for e in t.get('shown', ()):
            quoted = {float(m) for _, text in references.REFS[e['ref']]['quotes'] for m in re.findall(r'\d+(?:\.\d+)?', text)}
            missing = [e[k] for k in targets.FIGURES if k in e and abs(e[k]) not in quoted]
            assert missing == [], (t['id'], e)


@pytest.mark.rowing_data
def test_the_figures_derived_from_the_engstrom_data_are_what_the_data_give(need_rowing):
    """Five of the table's figures recomputed from the pinned files: each subject's mean stroke, then the mean and
    the SD (n - 1) across the 11 subjects, at 22 strokes a minute."""
    root = need_rowing()
    files = {'knee': 'RightKnee', 'hip': 'RightHip', 'elbow': 'RightElbow'}
    per = {k: np.array([np.nanmean(engstrom.strokes(root / 'Data' / s / f'{f}.txt'), 1)
                        for s in inputs.ENGSTROM_SUBJECTS]) for k, f in files.items()}
    shown = {(t['id'], e.get('at')): e for t in targets.TARGETS for e in t.get('shown', ())}
    by_id = {t['id']: t for t in targets.TARGETS}

    def stat(a):
        return round(float(np.abs(a.mean())), 1), round(float(a.std(ddof=1)), 1)
    knee = shown['kneeFinish', '22 spm']
    assert stat(per['knee'][:, 0]) == (knee['value'], knee['sd'])
    hip = shown['hipRange', '22 spm']
    assert stat(np.ptp(per['hip'], axis=1)) == (hip['value'], hip['sd'])
    assert stat(per['elbow'][:, 0]) == (by_id['elbowFinish']['value'], by_id['elbowFinish']['sd'])
    assert stat(np.ptp(per['elbow'], axis=1))[0] == shown['elbowRange', None]['low']
