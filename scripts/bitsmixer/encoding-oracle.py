#!/usr/bin/env python3
# The shared codec vectors (src-shared/encodings/vectors.json), from Python's codecs, run apart from
# both engines: the C++ codec test (tests/text_tests.cpp) and the Jest test (encodings/vectors.test.ts)
# run the same file.
#
#   python -I scripts/bitsmixer/encoding-oracle.py [--write]
#
# Without --write it checks that the committed file is what Python gives now.
#
# - The UTF encodings: Python's utf-8, utf-16-le/be and utf-32-le/be codecs.
# - The single-byte encodings: Python's charmap codec (codecs.charmap_decode/charmap_encode) with the
#   table read here, on its own, from the standard's data file (src-shared/encodings/data: the WHATWG
#   index or Unicode.org's mapping, as encodings.json names it). Python's own named codec for the
#   same encoding is compared byte by byte, and where it disagrees with the standard, the standard
#   wins (the brief's table): the differences are listed in the file's "python" field and printed.
#   The Jest test also checks the WHATWG encodings against Node's TextDecoder.
# - Error units come from the codecs' own errors (an error handler records each start and end):
#   one U+FFFD per unit, as WHATWG's decoders and Python's agree (UTF-8's maximal subparts).
import codecs
import json
import os
import re
import sys

REPO = os.path.abspath(os.path.join(os.path.dirname(__file__), '..', '..'))
ENC = os.path.join(REPO, 'src-shared', 'encodings')
OUT = os.path.join(ENC, 'vectors.json')

PY_NAMES = {
    'iso-8859-1': 'latin_1', 'iso-8859-2': 'iso8859_2', 'iso-8859-3': 'iso8859_3',
    'iso-8859-4': 'iso8859_4', 'iso-8859-5': 'iso8859_5', 'iso-8859-6': 'iso8859_6',
    'iso-8859-7': 'iso8859_7', 'iso-8859-8': 'iso8859_8', 'iso-8859-9': 'iso8859_9',
    'iso-8859-10': 'iso8859_10', 'iso-8859-11': 'iso8859_11', 'iso-8859-13': 'iso8859_13',
    'iso-8859-14': 'iso8859_14', 'iso-8859-15': 'iso8859_15', 'iso-8859-16': 'iso8859_16',
    'windows-1250': 'cp1250', 'windows-1251': 'cp1251', 'windows-1252': 'cp1252',
    'windows-1253': 'cp1253', 'windows-1254': 'cp1254', 'windows-1255': 'cp1255',
    'windows-1256': 'cp1256', 'windows-1257': 'cp1257', 'windows-1258': 'cp1258',
    'macintosh': 'mac_roman', 'x-mac-greek': 'mac_greek', 'x-mac-cyrillic': 'mac_cyrillic',
    'ibm437': 'cp437', 'ibm737': 'cp737', 'ibm850': 'cp850', 'ibm852': 'cp852',
    'ibm866': 'cp866', 'ibm869': 'cp869', 'koi8-r': 'koi8_r', 'koi8-u': 'koi8_u',
}
UTF = {'utf-8': 'utf-8', 'utf-16le': 'utf-16-le', 'utf-16be': 'utf-16-be',
       'utf-32le': 'utf-32-le', 'utf-32be': 'utf-32-be'}

_units = []


def _record(e):
    _units.append([e.start, e.end])
    if isinstance(e, UnicodeDecodeError):
        return ('�', e.end)
    return ('', e.end)


codecs.register_error('bm-record', _record)


class Rng:
    """xorshift64*: the same numbers on every Python"""

    def __init__(self, seed):
        self.s = (seed * 0x9E3779B97F4A7C15 + 1) & 0xFFFFFFFFFFFFFFFF

    def next(self):
        s = self.s
        s ^= s >> 12
        s ^= (s << 25) & 0xFFFFFFFFFFFFFFFF
        s ^= s >> 27
        self.s = s
        return (s * 0x2545F4914F6CDD1D) >> 32 & 0xFFFFFFFF

    def below(self, n):
        return self.next() % n


def read_table(entry):
    """The 256 code points of a single-byte encoding, None where undefined, from its data file"""
    if entry.get('identity'):
        return list(range(256))
    rel = entry['table']
    text = open(os.path.join(ENC, 'data', rel), 'rb').read().decode('latin-1')
    cps = [None] * 256
    for b in range(128):
        cps[b] = b
    if rel.startswith('whatwg/'):
        for line in text.splitlines():
            m = re.match(r'^\s*(\d+)\s+0x([0-9A-Fa-f]+)', line)
            if m:
                cps[0x80 + int(m.group(1))] = int(m.group(2), 16)
    else:
        upper = [None] * 128
        for line in text.splitlines():
            body = re.sub(r'#.*$', '', line).replace('\x1a', '').strip()
            m = re.match(r'^0x([0-9A-Fa-f]{2})\s+0x([0-9A-Fa-f]+)$', body)
            if m and int(m.group(1), 16) >= 0x80:
                upper[int(m.group(1), 16) - 0x80] = int(m.group(2), 16)
        cps[0x80:] = upper
    return cps


class Codec:
    def __init__(self, entry):
        self.id = entry['id']
        self.utf = self.id in UTF
        if not self.utf:
            self.cps = read_table(entry)
            table = ''.join(chr(c) if c is not None else '￾' for c in self.cps)
            self.dec_table = table
            # The first byte wins where two bytes map to one code point (WHATWG's index pointer)
            self.enc_map = {}
            for b, c in enumerate(self.cps):
                if c is not None and c not in self.enc_map:
                    self.enc_map[c] = b

    def decode(self, data):
        _units.clear()
        if self.utf:
            text = data.decode(UTF[self.id], 'bm-record')
        else:
            text, _ = codecs.charmap_decode(data, 'bm-record', self.dec_table)
        return text, [list(u) for u in _units]

    def encode(self, text):
        """The bytes of the characters it holds, and the code points it can't"""
        _units.clear()
        if self.utf:
            data = text.encode(UTF[self.id], 'bm-record')
        else:
            data, _ = codecs.charmap_encode(text, 'bm-record', self.enc_map)
        bad = []
        for s, e in _units:
            bad += ['%04x' % ord(ch) for ch in text[s:e]]
        return data, bad

    def valid_bytes(self):
        return [b for b in range(256) if self.cps[b] is not None]


def compare_python(entry, codec):
    """Where Python's own codec disagrees with the standard's table: a list of 'byte: python vs table'"""
    name = PY_NAMES[entry['id']]
    out = []
    for b in range(256):
        try:
            p = ord(bytes([b]).decode(name))
        except UnicodeDecodeError:
            p = None
        t = codec.cps[b]
        if p != t:
            f = lambda c: 'none' if c is None else 'U+%04X' % c
            out.append('%02x: python %s, standard %s' % (b, f(p), f(t)))
    return out


def mixed_single(codec, rng, n):
    valid = codec.valid_bytes()
    upper = [b for b in valid if b >= 0x80]
    letters = b'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789 .,;'
    out = bytearray()
    while len(out) < n:
        r = rng.below(100)
        if r < 3:
            out += b'\r\n' if rng.below(2) else b'\n'
        elif r < 50 and upper:
            out.append(upper[rng.below(len(upper))])
        else:
            out.append(letters[rng.below(len(letters))])
    return bytes(out[:n])


# Code points for the Unicode encodings' mixed text: several scripts, emoji, the edges
SCRIPTS = [(0x20, 0x7E), (0xA0, 0x24F), (0x370, 0x3FF), (0x400, 0x4FF), (0x590, 0x5FF),
           (0x600, 0x6FF), (0x4E00, 0x4FFF), (0xAC00, 0xACFF), (0x1F300, 0x1F64F),
           (0x10000, 0x1007F), (0xE000, 0xE0FF), (0xFFF0, 0xFFFD), (0x10FF00, 0x10FFFF)]


def mixed_unicode(rng, n):
    out = []
    for i in range(n):
        if rng.below(40) == 0:
            out.append('\n')
            continue
        lo, hi = SCRIPTS[rng.below(len(SCRIPTS))]
        out.append(chr(lo + rng.below(hi - lo + 1)))
    return ''.join(out)


def case_decode(cases, codec, name, data):
    text, bad = codec.decode(data)
    cases.append({'encoding': codec.id, 'name': name,
                  'decode': {'hex': data.hex(), 'text': text, 'bad': bad}})


def case_encode(cases, codec, name, text):
    data, bad = codec.encode(text)
    c = {'text': text, 'hex': data.hex()}
    if bad:
        c['unencodable'] = bad
    cases.append({'encoding': codec.id, 'name': name, 'encode': c})


def utf_cases(cases, codec, rng):
    e = codec.id
    case_decode(cases, codec, 'every byte value, in order', bytes(range(256)))
    if e == 'utf-8':
        edges = ''.join(chr(c) for c in [0, 0x7F, 0x80, 0x7FF, 0x800, 0xD7FF, 0xE000, 0xFFFD,
                                         0xFFFF, 0x10000, 0x10FFFF])
        case_decode(cases, codec, 'the edges of each length', edges.encode('utf-8'))
        for name, h in [
            ('every lead byte alone, then a letter', ''.join('%02x41' % b for b in range(0x80, 0x100))),
            ('a 2-, 3- and 4-byte sequence cut short', 'c341' + 'e28241' + 'f09f9841' + 'f09f'),
            ('overlong forms', 'c080' + 'c1bf' + 'e08080' + 'e09fbf' + 'f0808080' + 'f08fbfbf'),
            ('surrogates as UTF-8', 'eda080' + 'edbfbf' + 'edb080'),
            ('past U+10FFFF', 'f4908080' + 'f5808080' + 'f8888080' + 'fe' + 'ff'),
            ('continuation bytes alone', '80bf8080'),
        ]:
            case_decode(cases, codec, name, bytes.fromhex(h))
    elif e.startswith('utf-16'):
        le = e.endswith('le')
        u = lambda v: v.to_bytes(2, 'little' if le else 'big')
        case_decode(cases, codec, 'a pair, then a lone high, a lone low and a high at the end',
                    u(0xD83D) + u(0xDE00) + u(0xD800) + u(0x41) + u(0xDC00) + u(0x42) + u(0xDBFF))
        case_decode(cases, codec, 'two highs, then a low', u(0xD800) + u(0xD800) + u(0xDC00))
        for n in (1, 3, 5):
            case_decode(cases, codec, 'an odd length of %d' % n, (u(0x41) * 3)[:n])
        case_decode(cases, codec, 'a high surrogate and an odd byte at the end', u(0xD800) + b'\x41')
        case_decode(cases, codec, 'a BOM is a character to the codec',
                    u(0xFEFF) + u(0x41) + u(0xFFFE) + u(0xFEFF))
    else:
        le = e.endswith('le')
        u = lambda v: v.to_bytes(4, 'little' if le else 'big')
        case_decode(cases, codec, 'the edges, surrogates and past U+10FFFF',
                    u(0) + u(0xD7FF) + u(0xD800) + u(0xDFFF) + u(0xE000) + u(0xFFFF) + u(0x10000)
                    + u(0x10FFFF) + u(0x110000) + u(0xFFFFFFFF) + u(0x41))
        for n in (1, 2, 3, 5, 7):
            case_decode(cases, codec, 'a length of %d' % n, (u(0x41) * 2)[:n])
        case_decode(cases, codec, 'a BOM is a character to the codec', u(0xFEFF) + u(0x41) + u(0xFFFE))
    text = mixed_unicode(rng, 1200)
    case_encode(cases, codec, 'a long mixed text', text)
    case_decode(cases, codec, 'a long mixed text', text.encode(UTF[e]))
    case_encode(cases, codec, 'every script edge',
                ''.join(chr(c) for c in [0, 0x7F, 0x80, 0x7FF, 0x800, 0xFFFD, 0x10000, 0x10FFFF]))


def single_cases(cases, codec, rng):
    every = bytes(range(256))
    case_decode(cases, codec, 'every byte value, in order', every)
    valid = bytes(codec.valid_bytes())
    case_encode(cases, codec, 'every byte value it defines', codec.decode(valid)[0])
    undefined = [b for b in range(256) if codec.cps[b] is None]
    if undefined:
        data = b''.join(b'A' + bytes([b]) + bytes([b]) + b'B' for b in undefined)
        case_decode(cases, codec, 'the bytes it leaves undefined, two at a time', data)
    data = mixed_single(codec, rng, 1500)
    case_decode(cases, codec, 'a long mixed text', data)
    case_encode(cases, codec, 'a long mixed text', codec.decode(data)[0])
    # Characters it can't hold: CJK, an emoji, U+FFFD, and one from another script
    other = 'א' if codec.enc_map.get(0x5D0) is None else 'Ж'
    if codec.enc_map.get(ord(other)) is not None:
        other = 'ก'
    case_encode(cases, codec, "characters it can't hold",
                'A中B\U0001F600C�D' + other + 'E')


def build():
    lst = json.load(open(os.path.join(ENC, 'encodings.json'), encoding='utf-8'))['encodings']
    cases = []
    python = {}
    for i, entry in enumerate(lst):
        codec = Codec(entry)
        rng = Rng(1000 + i)
        if codec.utf:
            python[codec.id] = "Python's %s codec" % UTF[codec.id]
            utf_cases(cases, codec, rng)
        else:
            diffs = compare_python(entry, codec)
            what = "Python's charmap codec with the table of %s" % (entry.get('table') or 'identity (bytes are code points)')
            if diffs:
                python[codec.id] = what + "; Python's own %s codec differs, the standard wins: %s" % (
                    PY_NAMES[codec.id], '; '.join(diffs))
            else:
                python[codec.id] = what + "; Python's own %s codec agrees on every byte" % PY_NAMES[codec.id]
            single_cases(cases, codec, rng)
    return {
        'source': ('Made from the standards: the WHATWG Encoding Standard and the Unicode Standard (UTF-8, '
                   'UTF-16 and UTF-32), the WHATWG index files and Unicode.org mapping files in '
                   'src-shared/encodings/data. Every expected output is from Python ' + sys.version.split()[0] +
                   "'s codecs (scripts/bitsmixer/encoding-oracle.py), never from an engine; each "
                   "encoding's oracle is in \"python\". A decode's text has one U+FFFD per error "
                   "unit (\"bad\": [start, end) byte ranges); an encode's bytes leave out the code "
                   "points it can't hold (\"unencodable\")."),
        'made': True,
        'python': python,
        'cases': cases,
    }


def main():
    data = build()
    text = json.dumps(data, ensure_ascii=False, indent=1) + '\n'
    for id_, what in data['python'].items():
        if 'differs' in what:
            print('%s: %s' % (id_, what.split('; ', 1)[1]))
    if '--write' in sys.argv:
        with open(OUT, 'w', encoding='utf-8', newline='\n') as f:
            f.write(text)
        print('wrote %s: %d cases, %d bytes' % (os.path.relpath(OUT, REPO), len(data['cases']), len(text.encode('utf-8'))))
        return 0
    same = os.path.exists(OUT) and open(OUT, encoding='utf-8').read() == text
    print('vectors.json: %s (%d cases)' % ('same as Python gives' if same else 'DIFFERENT', len(data['cases'])))
    return 0 if same else 1


if __name__ == '__main__':
    sys.exit(main())
