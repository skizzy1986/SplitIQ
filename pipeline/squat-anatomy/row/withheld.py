"""The muscles the row's data leaves out (#956): the 46 of the arm and the shoulder, whose skin cannot follow the
stroke's arm until #906 gives them a rig that does.

Their skin is bound in the squat's rest pose, the bar grip, and the stroke carries the upper arm nearly half a turn
from it. A dual-quaternion vertex bound there that blends the upper arm with the trunk, the collarbone or the
shoulder blade is taken on the other side of that bone between one sample and the next, and jumps: with the weights
the squat gives these muscles, 2,866 of their 16,877 vertices do (python -m row evidence counts them). Stage upper's
repair rebuilds a muscle's weights as a hand-over between the bones of its two ends, so across the shoulder it
blends that same pair. So these muscles are not judged, repaired or pinned by stage upper, and python -m row build
writes none of their vertices and refuses any written vertex whose blend changes side (row/build.py:_blend). The
row's files hold the arm's and the shoulder's bones and 72 muscles: the 43 of the hip and the leg, the 28 of the
trunk and the neck that stage upper judges, and the external intercostals. Each muscle left out keeps its entry in
the manifest's muscle table (name, tendon flag, activation), because a vertex names its muscle by its place there.
This is the only list of them.
"""

MUSCLES = (
    'Latissimus dorsi',
    'Trapezius (descending part)',
    'Rhomboid major',
    'Rhomboid minor',
    'Pectoralis minor',
    'Subclavius',
    'Deltoid (acromial part)',
    'Deltoid (clavicular part)',
    'Deltoid (spinal part)',
    'Pectoralis major (clavicular part)',
    'Pectoralis major (sternocostal part)',
    'Pectoralis major (abdominal part)',
    'Teres major',
    'Teres minor',
    'Infraspinatus',
    'Supraspinatus',
    'Subscapularis',
    'Coracobrachialis',
    'Biceps brachii (long head)',
    'Biceps brachii (short head)',
    'Brachialis',
    'Triceps brachii (long head)',
    'Triceps brachii (lateral head)',
    'Triceps brachii (medial head)',
    'Anconeus',
    'Brachioradialis',
    'Extensor carpi radialis longus',
    'Extensor carpi radialis brevis',
    'Extensor digitorum',
    'Extensor carpi ulnaris (humeral head)',
    'Extensor carpi ulnaris (ulnar head)',
    'Flexor carpi radialis',
    'Palmaris longus',
    'Flexor carpi ulnaris (humeral head)',
    'Flexor carpi ulnaris (ulnar head)',
    'Flexor digitorum superficialis (humeroulnar head)',
    'Flexor digitorum superficialis (radial head)',
    'Flexor digitorum profundus',
    'Flexor pollicis longus',
    'Pronator teres (humeral head)',
    'Pronator teres (ulnar head)',
    'Supinator',
    'Abductor pollicis longus',
    'Extensor pollicis longus',
    'Extensor indicis',
    'Pronator quadratus',
)


def ids(names):
    """The withheld muscles' places in the muscle table ``names``, in order."""
    return sorted(names.index(n) for n in MUSCLES)
