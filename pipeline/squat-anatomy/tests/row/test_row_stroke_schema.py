"""meta.stroke in the built manifest (spec-759 §2.13; #759 AC2): the web runtime's cycle rules C1 to C16 (spec-757
§2.5, anatomy/utils/manifestCycle.js) and the dataset's own: camel-case ids, the finish the only timed event, the six
rates and their arithmetic, the basis words, and every reference resolving in meta.stroke.refs and in
row/references.py. The pose is labelled modelled everywhere; nothing calls the angles measured."""
import re

import pytest

from row import build, references, targets
from row.model import engstrom, stroke

ID = re.compile(r'[a-z][A-Za-z0-9]*')
BASIS = ('measured', 'interpolated', 'extrapolated')


@pytest.fixture(scope='module')
def meta(row_build):
    return row_build[1]['meta']


def test_the_runtimes_cycle_rules(meta):
    s, ns = meta['stroke'], len(meta['S'])
    assert isinstance(s, dict) and ns >= 3                                                  # C1, C2
    assert all(abs(x - i / (ns - 1)) <= 1e-9 for i, x in enumerate(meta['S']))               # C3
    assert isinstance(s['events'], dict) and s['events']                                    # C4
    assert all(isinstance(u, float) and 0 <= u < 1 for u in s['events'].values())           # C5
    assert isinstance(s['rates'], list) and s['rates']                                      # C6
    previous = 0
    for r in s['rates']:
        assert r['spm'] > previous and isinstance(r['at'], dict)                            # C7, C8, C9
        previous = r['spm']
        time = position = 0
        for e, f in sorted(r['at'].items(), key=lambda kv: kv[1]):
            assert e in s['events'] and 0 < f < 1                                           # C10, C11
            assert f > time and s['events'][e] > position                                   # C12
            time, position = f, s['events'][e]
    for m in meta['muscles']:                                                               # C13 to C16
        if m['act'] is not None:
            assert len(m['act']) == 1 and len(m['act'][0]) == ns and m['act'][0][-1] == m['act'][0][0], m['name']
    assert 'sets' in meta


def test_ids_are_camel_case_and_the_events_fall_in_coaching_order(meta):
    s = meta['stroke']
    ids = [*s['events'], *s['eventRules'], *(t['id'] for t in s['targets']), *s['refs']]
    assert all(ID.fullmatch(i) for i in ids)
    assert list(s['events']) == ['catch', 'legsFlat', 'trunkOpen', 'finish', 'armsOut', 'bodyOver']
    assert sorted(s['events'].values()) == list(s['events'].values()) and s['events']['catch'] == 0
    assert s['events']['finish'] == stroke.DRIVE / (stroke.NS - 1)
    assert s['eventRules'] == {e: stroke.RULES[e] for e in s['events']}
    assert (s['version'], s['start']) == (1, 'catch')


def test_the_rates_time_only_the_finish_and_add_up(meta):
    s = meta['stroke']
    lo, hi = (f(r['spm'] for r in s['timing']['measured']) for f in (min, max))
    assert [r['spm'] for r in s['rates']] == list(stroke.RATES) == list(range(16, 37, 4))
    for r in s['rates']:
        assert list(r['at']) == ['finish'], r['spm']
        assert abs(r['drive'] + r['recovery'] - 60 / r['spm']) <= 1e-3, r['spm']
        assert r['ratio'] == pytest.approx(r['recovery'] / r['drive'], rel=1e-12), r['spm']
        assert r['at']['finish'] == pytest.approx(r['drive'] * r['spm'] / 60, rel=1e-12), r['spm']
        assert r['basis'] in BASIS and r['basis'] == ('interpolated' if lo <= r['spm'] <= hi else 'extrapolated')
        assert r['drive'] == pytest.approx(s['timing']['a'] + s['timing']['b'] * r['spm'], rel=1e-12)
    assert s['timing']['model'] == 'drive = a + b * spm' and len(s['timing']['measured']) == 3


def test_every_reference_resolves_and_every_target_of_gate_1_is_there(meta):
    s = meta['stroke']
    keys = [*s['force']['refs'], s['timing']['ref'], s['shape']['ref'],
            *(k for t in s['targets'] for k in t['refs']), *(e['ref'] for e in meta['erg'].values())]
    assert keys and all(k in s['refs'] for k in keys)
    for k, r in s['refs'].items():
        assert r == {f: references.resolve(k)[f] for f in ('citation', 'locator', 'read')}, k
    assert all(t['refs'] for t in s['targets'])
    assert {t['id'] for t in s['targets']} == {t['id'] for t in targets.TARGETS}
    assert all(t['type'] in targets.TYPES for t in s['targets'])
    for k, e in meta['erg'].items():
        assert set(e) == {'value', 'unit', 'status', 'ref'} and isinstance(e['value'], float), k


def test_the_shape_force_and_labels_say_what_is_modelled(meta):
    s = meta['stroke']
    measured = s['timing']['measured'][0]
    assert s['shape'] == dict(trial=engstrom.TRIAL.removesuffix('.c3d'), spm=measured['spm'], n=measured['n'],
                              driveIntervals=stroke.DRIVE, recoveryIntervals=stroke.RECOVERY, ref='engstrom2023',
                              label=build.LABEL, note=s['shape']['note'])
    assert s['shape']['note'].startswith('one shape at every rate')
    assert f'{stroke.KNEE_CATCH_DEG}°' in s['shape']['note']
    assert build.LABEL.startswith('modelled pose: the coaching sequence shaped from measured curves')
    assert s['labels']['angles'] == build.LABEL and 'measured,' not in s['labels']['angles']
    assert all(s['labels'][k] == 'modelled' for k in ('pose', 'kinetics', 'activation'))
    assert s['labels']['handleHeight'] == 'inferred'
    f = s['force']
    assert (f['form'], f['over'], f['refs']) == ('sin^a(pi s^b)', 'drive time', ['cerne2012', 'kleshnev2005'])
