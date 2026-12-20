"""The upper body's misses of D11 that this slice accepts (spec-759 errata rows 21 and 22, Scott 2026-12-01; re-pinned
on stroke v2, errata row 34, Scott 2026-12-03; re-pinned for #906's trunk blend, Scott 2026-12-11): after D10's
repair, run in full on
the stroke rowed overhand (errata row 23) in the coaching sequence (errata row 29) and guarded so that no muscle's
surface grows more than with the squat's own weights, two of the muscles stage upper judges still miss a rule at some
of the stroke's samples (3 rows: one misses both).
Each is pinned with its figure as measured (the parietal bone judged on its stricter normal side, collide.py):
(muscle, rule, worst, sample), the rule 'depth' (its deepest judged vertex inside bone, mm;
the limit is 3.0) or 'volume' (|volume change - length change|, points; the limit is 10). The stage upper passes
only when every miss is on this list and its worst, rounded to 2 dp as the judge compares, is no higher than the
figure here; a new miss, or a worse one, refuses. A follow-up issue carries the real fix.
#906: the thigh's contacts with the front trunk muscles at the catch are not misses here but rows of
row/thigh_contact.py; a muscle the row holds rigid is judged against its own rest volume (iliocostalis thoracis's row
has gone); the trunk blend carries the internal oblique, and the external oblique and quadratus lumborum, which it
could not carry, keep the weights they had and their rows.
#956: the 46 muscles of the arm and the shoulder are not judged (row/withheld.py), so the 53 rows this list held for
40 of them have gone with them and none of those muscles is pinned anywhere. The three rows that stay are each at the
figure this list held before the stroke's arm changed; no row was added and none raised.
"""

# Every pin is under the caps stroke v2 set for this list (11.28 mm, 104.06 points).
MISSES = (
    ('External oblique', 'depth', 5.39, 37),
    ('External oblique', 'volume', 14.46, 3),
    ('Quadratus lumborum', 'volume', 22.21, 3),
)
