"""The erg table (#759 AC2): every dimension says whether it is published, estimated or inferred and names a source
that resolves; an entry that does not is refused."""
import re

import pytest

from row import references
from row.model import erg


def test_every_entry_has_a_value_a_unit_a_status_and_a_source_that_resolves():
    assert erg.STATUSES == ('published', 'estimated', 'inferred')
    assert erg.check(erg.ERG) is erg.ERG
    for key, e in erg.ERG.items():
        assert set(e) == {'value', 'unit', 'status', 'ref', 'note'}, key
        assert e['status'] in erg.STATUSES and e['ref'] in references.REFS and e['unit'] in ('m', '°'), key
        assert e['note'].strip() and (e['value'] is None or isinstance(e['value'], float)), key
    # no chain exit: its height is not published, and no value is put in its place (#759, decided with part C)
    assert list(erg.ERG) == ['seat_top_y', 'ischial_tissue', 'footplate_deg', 'ankle_x', 'ankle_y', 'handle_r',
                             'handle_len', 'handle_y', 'grip_z', 'rail_len', 'flywheel_dx']


def test_the_two_values_read_from_the_data_are_filled_in_on_a_copy():
    assert [k for k, e in erg.ERG.items() if e['value'] is None] == ['ankle_y', 'handle_y']
    assert all(erg.ERG[k]['status'] == 'inferred' and erg.ERG[k]['ref'] == 'engstromData' for k in ('ankle_y', 'handle_y'))
    table = erg.erg(0.2658, 0.7483)
    assert (erg.v(table, 'ankle_y'), erg.v(table, 'handle_y')) == (0.2658, 0.7483)
    assert erg.ERG['ankle_y']['value'] is None and erg.ERG['handle_y']['value'] is None
    assert erg.check(table) is table and all(e['value'] is not None for e in table.values())


@pytest.mark.parametrize('change, message', [
    (dict(status=None), "erg entry 'seat_top_y': status None is not one of published, estimated, inferred"),
    (dict(status='measured'), "status 'measured' is not one of"),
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


def test_a_published_dimension_is_the_figure_its_source_prints():
    def printed(key):
        return ' '.join(text for _, text in references.REFS[erg.ERG[key]['ref']]['quotes'])
    assert [k for k, e in erg.ERG.items() if e['status'] == 'published'] == ['seat_top_y', 'handle_len', 'rail_len']
    assert erg.ERG['seat_top_y']['value'] == 0.36 and 'seat height standard 14 in (36 cm)' in printed('seat_top_y')
    assert erg.ERG['rail_len']['value'] == 1.37 and 'monorail 54 in (137 cm)' in printed('rail_len')
    assert erg.ERG['handle_len']['value'] == 0.495 == round(19.5 * 0.0254, 3) and '19.5 in long' in printed('handle_len')
    assert erg.ERG['footplate_deg']['value'] == 41.0 and '41°' in printed('footplate_deg')


def test_an_estimate_with_no_published_figure_is_keyed_to_this_projects_own_record():
    assert {k for k, e in erg.ERG.items() if e['ref'] == 'spike754'} == {
        'ischial_tissue', 'ankle_x', 'handle_r', 'grip_z', 'flywheel_dx'}
    assert all(erg.ERG[k]['status'] in ('estimated', 'inferred') for k in erg.ERG if erg.ERG[k]['ref'] == 'spike754')
