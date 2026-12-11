"""The upper body's misses of D11 that this slice accepts (spec-759 errata rows 21 and 22, Scott 2026-12-01; re-pinned
on stroke v2, errata row 34, Scott 2026-12-03; re-pinned for #906's trunk blend, Scott 2026-12-11): after D10's
repair, run in full on
the stroke rowed overhand (errata row 23) in the coaching sequence (errata row 29) and guarded so that no muscle's
surface grows more than with the squat's own weights, these 42 muscles still miss a rule at some of the stroke's
samples (56 rows: 14 miss both); 26 of them keep the squat's weights, every (a, b) of the grid growing their surface
more.
Each is pinned with its figure as measured (the parietal bone judged on its stricter normal side, collide.py):
(muscle, rule, worst, sample), the rule 'depth' (its deepest judged vertex inside bone, mm;
the limit is 3.0) or 'volume' (|volume change - length change|, points; the limit is 10). The stage upper passes
only when every miss is on this list and its worst, rounded to 2 dp as the judge compares, is no higher than the
figure here; a new miss, or a worse one, refuses. A follow-up issue carries the real fix.
#906: the thigh's contacts with the front trunk muscles at the catch are not misses here but rows of
row/thigh_contact.py; a muscle the row holds rigid is judged against its own rest volume (iliocostalis thoracis's row
has gone); the trunk blend carries the internal oblique, and the external oblique and quadratus lumborum, which it
could not carry, keep the weights they had and their rows.
"""

# One depth pin passes the caps the other misses keep (11.28 mm, 104.06 points), marked below. The three that errata
# row 34 accepted past them were the thigh at the catch, which #906 moved to row/thigh_contact.py.
MISSES = (
    ('Anconeus', 'depth', 3.18, 2),
    ('Anconeus', 'volume', 10.80, 25),
    ('Biceps brachii (long head)', 'depth', 4.72, 46),
    ('Biceps brachii (short head)', 'depth', 9.04, 29),
    ('Brachialis', 'depth', 3.04, 13),
    ('Brachioradialis', 'depth', 9.13, 2),
    ('Coracobrachialis', 'depth', 7.96, 29),
    ('Coracobrachialis', 'volume', 38.66, 32),
    ('Deltoid (acromial part)', 'depth', 7.42, 2),
    ('Deltoid (clavicular part)', 'depth', 4.90, 2),
    ('Extensor carpi radialis brevis', 'depth', 7.45, 2),
    ('Extensor carpi radialis longus', 'depth', 5.47, 20),
    ('Extensor carpi ulnaris (humeral head)', 'depth', 5.19, 2),
    ('Extensor indicis', 'depth', 4.04, 4),
    ('External oblique', 'depth', 5.39, 37),
    ('External oblique', 'volume', 14.46, 3),
    ('Flexor carpi radialis', 'depth', 7.05, 2),
    ('Flexor carpi radialis', 'volume', 57.31, 2),
    ('Flexor carpi ulnaris (humeral head)', 'depth', 6.04, 24),
    ('Flexor carpi ulnaris (ulnar head)', 'depth', 8.40, 28),
    ('Flexor digitorum profundus', 'depth', 6.92, 21),
    ('Flexor digitorum superficialis (humeroulnar head)', 'depth', 7.31, 24),
    ('Flexor digitorum superficialis (radial head)', 'depth', 6.52, 22),
    ('Flexor digitorum superficialis (radial head)', 'volume', 51.91, 24),
    ('Flexor pollicis longus', 'depth', 4.70, 24),
    ('Infraspinatus', 'depth', 4.85, 8),
    ('Infraspinatus', 'volume', 25.18, 2),
    ('Latissimus dorsi', 'depth', 10.96, 16),
    ('Palmaris longus', 'depth', 5.29, 24),
    ('Pectoralis major (abdominal part)', 'depth', 4.40, 17),
    ('Pectoralis major (clavicular part)', 'depth', 10.67, 2),
    # past V7's cap, accepted by Scott 2026-12-11: main's own figure, hidden by the thigh's 16.29 mm while that was in
    # the row; #906's curve rig is to bring it under
    ('Pectoralis major (sternocostal part)', 'depth', 11.31, 35),
    ('Pectoralis minor', 'depth', 3.08, 41),
    ('Pronator quadratus', 'depth', 7.16, 23),
    ('Pronator teres (humeral head)', 'depth', 7.28, 19),
    ('Pronator teres (humeral head)', 'volume', 33.61, 2),
    ('Pronator teres (ulnar head)', 'depth', 6.12, 18),
    ('Pronator teres (ulnar head)', 'volume', 55.07, 2),
    ('Quadratus lumborum', 'volume', 22.21, 3),
    ('Rhomboid major', 'volume', 104.06, 3),
    ('Rhomboid minor', 'volume', 46.15, 34),
    ('Subclavius', 'volume', 22.00, 1),
    ('Subscapularis', 'depth', 3.44, 46),
    ('Supinator', 'depth', 4.19, 2),
    ('Supinator', 'volume', 16.62, 24),
    ('Supraspinatus', 'depth', 5.45, 21),
    ('Supraspinatus', 'volume', 30.91, 2),
    ('Teres major', 'depth', 4.65, 23),
    ('Teres major', 'volume', 46.36, 34),
    ('Teres minor', 'depth', 8.30, 17),
    ('Teres minor', 'volume', 84.04, 39),
    ('Trapezius (descending part)', 'volume', 25.63, 3),
    ('Triceps brachii (long head)', 'depth', 5.02, 2),
    ('Triceps brachii (long head)', 'volume', 29.40, 2),
    ('Triceps brachii (medial head)', 'depth', 6.00, 2),
    ('Triceps brachii (medial head)', 'volume', 12.95, 2),
)
