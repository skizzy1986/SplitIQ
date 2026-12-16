"""The erg table (#759 AC2; spec-759 errata row 23): the machine the model rows on, every dimension saying how its
value was reached (published, third-party model, modelled or inferred) and naming a source that resolves; an entry
that does not is refused."""
import re

import numpy as np
import pytest

from row import references
from row.model import erg, stroke


def test_every_entry_has_a_value_a_unit_a_status_and_a_source_that_resolves():
    assert erg.STATUSES == ('published', 'third-party model', 'modelled', 'inferred')
    assert erg.check(erg.ERG) is erg.ERG
    for key, e in erg.ERG.items():
        assert set(e) == {'value', 'unit', 'status', 'ref', 'note'}, key
        assert e['status'] in erg.STATUSES and e['ref'] in references.REFS and e['unit'] in ('m', '°'), key
        assert e['note'].strip() and (e['value'] is None or isinstance(e['value'], float)), key
    # no chain exit here: it is not published; it is read from the third-party model and kept in erg.CHAIN, beside
    # this table (errata row 40), because stroke.npz stores this table's values by position
    assert list(erg.ERG) == ['seat_top_y', 'ischial_tissue', 'footplate_deg', 'footrest_spacing', 'footrest_width',
                             'footrest_splay', 'footrest_len', 'ankle_x', 'ankle_y', 'handle_r', 'handle_len',
                             'handle_bend', 'handle_y', 'grip_tissue', 'rail_len', 'flywheel_dx']
    # nor the handle's line (#956), for the same reason: beside the table, each entry held to the same rule
    assert erg.check(erg.HANDLE_LINE) is erg.HANDLE_LINE and list(erg.HANDLE_LINE) == ['handle_rise', 'handle_catch_x']
    assert all(set(e) == {'value', 'unit', 'status', 'ref', 'note'} and e['unit'] == 'm' for e in erg.HANDLE_LINE.values())


def test_the_two_values_read_from_the_data_are_filled_in_on_a_copy():
    assert [k for k, e in erg.ERG.items() if e['value'] is None] == ['ankle_y', 'handle_y']
    assert all(erg.ERG[k]['status'] == 'inferred' and erg.ERG[k]['ref'] == 'engstromData' for k in ('ankle_y', 'handle_y'))
    table = erg.erg(0.2658, 0.7483)
    assert (erg.v(table, 'ankle_y'), erg.v(table, 'handle_y')) == (0.2658, 0.7483)
    assert erg.ERG['ankle_y']['value'] is None and erg.ERG['handle_y']['value'] is None
    assert erg.check(table) is table and all(e['value'] is not None for e in table.values())


@pytest.mark.parametrize('change, message', [
    (dict(status=None), "erg entry 'seat_top_y': status None is not one of published, third-party model, modelled, "
                        "inferred"),
    (dict(status='estimated'), "status 'estimated' is not one of"),
    (dict(ref=None), "erg entry 'seat_top_y': no reference None"),
    (dict(ref='Concept2 RowErg seat height'), "no reference 'Concept2 RowErg seat height'"),
])
def test_an_entry_without_a_status_or_a_source_that_resolves_is_refused(change, message):
    table = {**erg.ERG, 'seat_top_y': {**erg.ERG['seat_top_y'], **change}}
    with pytest.raises(ValueError, match=re.escape(message)):
        erg.check(table)
    missing = {k: v for k, v in erg.ERG['seat_top_y'].items() if k not in change}
    with pytest.raises(ValueError, match="erg entry 'seat_top_y'"):
        erg.check({'seat_top_y': missing})


def _printed(key):
    return ' '.join(text for _, text in references.REFS[erg.ERG[key]['ref']]['quotes'])


def test_a_published_dimension_is_the_figure_its_source_prints():
    assert [k for k, e in erg.ERG.items() if e['status'] == 'published'] == ['seat_top_y', 'handle_len', 'handle_bend',
                                                                              'rail_len']
    assert erg.ERG['seat_top_y']['value'] == 0.36 and 'seat height standard 14 in (36 cm)' in _printed('seat_top_y')
    assert erg.ERG['rail_len']['value'] == 1.37 and 'monorail 54 in (137 cm)' in _printed('rail_len')
    assert erg.ERG['handle_len']['value'] == 0.495 == round(19.5 * 0.0254, 3) and '19.5" long' in _printed('handle_len')
    assert erg.ERG['handle_bend']['value'] == 10.0 and 'ergonomic 10-degree bend' in _printed('handle_bend')
    assert erg.ERG['footplate_deg']['value'] == 41.0 and '41°' in _printed('footplate_deg')


def test_the_footrests_are_the_third_party_models_and_its_scale_is_checked():
    """Errata rows 23 and 24: two parallel footrests 0.240 m apart, each 0.133 m wide, from the 3D Warehouse model,
    whose overall length is within 2 % of Concept2's published 2.44 m."""
    assert [k for k, e in erg.ERG.items() if e['status'] == 'third-party model'] == [
        'footrest_spacing', 'footrest_width', 'footrest_splay']
    assert (erg.ERG['footrest_spacing']['value'], erg.ERG['footrest_width']['value'],
            erg.ERG['footrest_splay']['value']) == (0.240, 0.133, 0.0)
    assert all(erg.ERG[k]['ref'] == 'c2Model3d' for k in ('footrest_spacing', 'footrest_width', 'footrest_splay'))
    printed = _printed('footrest_spacing')
    assert 'centres 0.240 m apart, each 0.133 m wide' in printed and 'no splay' in printed
    length = float(re.search(r'overall length ([\d.]+) m', printed).group(1))
    assert abs(length / 2.44 - 1) < 0.02 and '3dwarehouse.sketchup.com' in references.REFS['c2Model3d']['locator']


def test_the_chain_exit_is_the_third_party_models_drawn_chain_end_beside_the_table(shipped, stroke_setup):
    """Errata row 40: the chain's exit is the model's drawn chain end, its frontmost link, kept in CHAIN beside ERG.
    Its height is the link's, as the model's quote gives it. Fore and aft, the model's footrest boards' centre is put
    on the stroke's footplate centre, found as row/model/renders.py places the boards (on the plane the solve laid the
    sole on, mid-length about the foot), and the drawn end is the quote's distance ahead of it."""
    assert erg.check(erg.CHAIN) is erg.CHAIN and list(erg.CHAIN) == ['chain_exit_x', 'chain_exit_y']
    assert not set(erg.CHAIN) & set(erg.ERG)
    for key, e in erg.CHAIN.items():
        assert set(e) == {'value', 'unit', 'status', 'ref', 'note'} and e['note'].strip(), key
        assert (e['status'], e['ref'], e['unit']) == ('third-party model', 'c2Model3d', 'm'), key
        assert isinstance(e['value'], float), key
    q = dict(references.REFS['c2Model3d']['quotes'])
    assert erg.CHAIN['chain_exit_y']['value'] == float(re.search(r'([\d.]+) m$', q['chain exit, height']).group(1))
    ahead = float(re.search(r'the drawn end ([\d.]+) m ahead', q['chain exit, fore and aft']).group(1))
    H = stroke_setup.foot['calcn'] @ np.linalg.inv(shipped.static['calcn_r'])
    n = H[:3, :3] @ [0.0, 1.0, 0.0]
    d = np.cross([0.0, 0.0, 1.0], n)
    s = (stroke.foot_bones(shipped, H) - H[:3, 3]) @ d
    centre = H[:3, 3] + 0.5 * (s.min() + s.max()) * d
    assert erg.CHAIN['chain_exit_x']['value'] == round(float(centre[0]) + ahead, 4)


def test_the_chain_exits_other_readings_are_kept_beside_it_as_their_quotes_give_them(row_build):
    """Errata rows 40 and 42: the cover-centre reading, where the resting chain's line meets the housing, and the
    model's rail top the forum's axle is set on, kept in CHAIN_BESIDE: reported beside Gate 1, never fitted, not in the
    manifest's erg table. The cover-centre range is the quote's to its 3 dp, and the rail top plus the forum's 29.2 cm
    is the quote's axle on the model's rail."""
    assert erg.check(erg.CHAIN_BESIDE) is erg.CHAIN_BESIDE
    assert list(erg.CHAIN_BESIDE) == ['cover_centre_y', 'housing_entry_y', 'rail_top_y']
    assert not set(erg.CHAIN_BESIDE) & {*erg.ERG, *erg.CHAIN, *row_build[1]['meta']['erg']}
    for key, e in erg.CHAIN_BESIDE.items():
        assert set(e) == {'value', 'unit', 'status', 'ref', 'note'} and e['note'].strip(), key
        assert (e['status'], e['ref'], e['unit']) == ('third-party model', 'c2Model3d', 'm'), key
    for key in ('cover_centre_y', 'housing_entry_y'):
        lo, hi = erg.CHAIN_BESIDE[key]['value']
        assert lo < hi < erg.CHAIN['chain_exit_y']['value'], key
    q = dict(references.REFS['c2Model3d']['quotes'])['beside the chain exit, not fitted']
    cover = re.search(r'the cover-centre reading \(([\d.]+)–([\d.]+) m\)', q).groups()
    assert tuple(round(x, 3) for x in erg.CHAIN_BESIDE['cover_centre_y']['value']) == tuple(float(x) for x in cover)
    forum = re.search(r'\(([\d.]+) cm\) above monorail top', dict(references.REFS['c2forum2017']['quotes'])[
        'axle height']).group(1)
    on_rail = re.search(r'([\d.]+) m on the model\'s rail', q).group(1)
    assert round(erg.CHAIN_BESIDE['rail_top_y']['value'] + float(forum) / 100, 4) == float(on_rail)


def test_a_modelled_value_is_keyed_to_this_projects_own_record():
    assert {k for k, e in erg.ERG.items() if e['ref'] == 'spike754'} == {
        'ischial_tissue', 'footrest_len', 'ankle_x', 'handle_r', 'flywheel_dx'}
    assert all(erg.ERG[k]['status'] in ('modelled', 'inferred') for k in erg.ERG if erg.ERG[k]['ref'] == 'spike754')
    assert erg.ERG['grip_tissue'] == dict(erg.ERG['grip_tissue'], value=0.010, status='modelled', ref='errata759')
