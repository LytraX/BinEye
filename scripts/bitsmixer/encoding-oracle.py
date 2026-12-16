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
#   index, Unicode.org's mapping or a table of ours, as encodings.json names it). Python's own named codec for the
#   same encoding is compared byte by byte, and where it disagrees with the standard, the standard
#   wins (the brief's table): the differences are listed in the file's "python" field and printed.
#   The Jest test also checks the WHATWG encodings against Node's TextDecoder.
# - Error units come from the codecs' own errors (an error handler records each start and end):
#   one U+FFFD per unit, as WHATWG's decoders and Python's agree (UTF-8's maximal subparts).
# - The CJK encodings: an own Python implementation of WHATWG's decoders and encoders,
#   written from the standard's text and its index files (whatwg_cjk.py), never from an engine's
#   code; Python's error handlers run on it as on Python's codecs. Python's own codecs for them
#   (shift_jis and cp932, euc_jp, iso2022_jp, gbk, gb18030, big5 and big5hkscs, euc_kr and cp949)
#   aren't WHATWG's: each is compared over every byte pair and every code point, and the
#   differences are counted in "python" (the standard wins).
# - The generated sets: every byte pair, EUC-JP's triples, gb18030's four-byte range,
#   ISO-2022-JP's escapes, and every code point encoded: their inputs are made from a small spec
#   ("gen") by each test (the C++ runner, Jest) and here; only the SHA-256 of what this oracle
#   gives is committed (the generated vectors rule: over about 1 MB, generated at test time).
import codecs
import hashlib
import importlib.util
import json
import os
import re
import sys

REPO = os.path.abspath(os.path.join(os.path.dirname(__file__), '..', '..'))
# No __pycache__ beside the scripts
sys.dont_write_bytecode = True
_spec = importlib.util.spec_from_file_location(
    'whatwg_cjk', os.path.join(os.path.dirname(os.path.abspath(__file__)), 'whatwg_cjk.py'))
CJK = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(CJK)
# Python's own codecs for the CJK encodings, compared with the standard
CJK_PY = {'shift_jis': ['shift_jis', 'cp932'], 'euc-jp': ['euc_jp'], 'iso-2022-jp': ['iso2022_jp'],
          'gbk': ['gbk'], 'gb18030': ['gb18030'], 'big5': ['big5', 'big5hkscs'],
          'euc-kr': ['euc_kr', 'cp949']}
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
    'windows-874': 'cp874',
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
    elif rel.startswith('tables/'):
        for line in text.splitlines():
            byte, code = line.split()
            cps[int(byte, 16)] = int(code, 16)
    else:
        upper = [None] * 128
        for line in text.splitlines():
            body = re.sub(r'#.*$', '', line).strip()
            m = re.match(r'^0x([0-9A-Fa-f]{2})\s+0x([0-9A-Fa-f]+)$', body)
            if m and int(m.group(1), 16) >= 0x80:
                upper[int(m.group(1), 16) - 0x80] = int(m.group(2), 16)
        cps[0x80:] = upper
    return cps


class Codec:
    def __init__(self, entry):
        self.id = entry['id']
        self.utf = self.id in UTF
        self.cjk = CJK.codec(self.id) if self.id in CJK.IDS else None
        if self.cjk:
            return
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
        if self.cjk:
            text = CJK.py_decode(self.cjk, self.id, data, 'bm-record')
        elif self.utf:
            text = data.decode(UTF[self.id], 'bm-record')
        else:
            text, _ = codecs.charmap_decode(data, 'bm-record', self.dec_table)
        return text, [list(u) for u in _units]

    def encode(self, text):
        """The bytes of the characters it holds, and the code points it can't"""
        _units.clear()
        if self.cjk:
            data = CJK.py_encode(self.cjk, self.id, text, 'bm-record')
        elif self.utf:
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


# ---- the CJK encodings --------------------------------------------------------------------------

def _repertoire(codec):
    """The code points above ASCII the encoder holds and gives back, in order (a sample source)"""
    out = []
    for cp in list(range(0x80, 0xD800)) + list(range(0xE000, 0x10000)) + list(range(0x20000, 0x2FFFF)):
        data, bad = CJK.encode(codec.cjk, [cp])
        if not bad and CJK.decode(codec.cjk, data)[0] == [cp]:
            out.append(cp)
    return out


_REP = {}


def repertoire(codec):
    if codec.id not in _REP:
        _REP[codec.id] = _repertoire(codec)
    return _REP[codec.id]


def mixed_cjk(codec, rng, n):
    """A text of the encoding's characters, ASCII and newlines, about n characters"""
    rep_ = repertoire(codec)
    letters = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789 .,;'
    out = []
    for _ in range(n):
        r = rng.below(100)
        if r < 3:
            out.append('\n')
        elif r < 60:
            out.append(chr(rep_[rng.below(len(rep_))]))
        else:
            out.append(letters[rng.below(len(letters))])
    return ''.join(out)


# Byte strings each decoder takes in its own ways (WHATWG's edges)
CJK_DECODE_EDGES = {
    'shift_jis': [('a lead at the end', '41 81'), ('a lead then ASCII', '81 20 41'),
                  ('a lead then a byte past the trails', '81 fd 41'), ('80, A0 and FD to FF', '80 a0 fd fe ff'),
                  ('EUDC (Private Use)', 'f0 40 f9 fc'), ('NEC and IBM rows', '87 40 ed 40 fa 40 fc 4b'),
                  ('halfwidth katakana', 'a1 b1 df'), ('5C and 7E are ASCII', '5c 7e'),
                  ('a lead then 7F', '81 7f')],
    'euc-jp': [('8E alone and at the end', '8e 41 8e'), ('8E then a byte past katakana', '8e e0 8e a0'),
               ('8F at the end, and 8F A1 at the end', '8f 41 8f a1'), ('jis0212', '8f a2 af 8f b0 a1'),
               ('jis0212, a pointer it lacks', '8f a1 a1'), ('8F then ASCII', '8f 20 41'),
               ('8F A1 then ASCII', '8f a1 20'), ('a lead then ASCII', 'a1 20'), ('A1 FF and FF', 'a1 ff ff'),
               ('halfwidth katakana', '8e a1 8e df'), ('jis0208', 'a4 a2 b0 a1 f4 a6')],
    'iso-2022-jp': [('an escape at the end', '41 1b'), ('half an escape', '41 1b 24'),
                    ('an unknown escape', '1b 28 41 42'), ('jis0208 then back', '1b 24 42 24 22 30 6c 1b 28 42 41'),
                    ('jis0208 by @', '1b 24 40 24 22 1b 28 42'), ('Roman', '1b 28 4a 5c 7e 41 1b 28 42'),
                    ('katakana', '1b 28 49 21 5f 60 1b 28 42'), ('two escapes in a row', '1b 28 42 1b 28 42 41'),
                    ('0E, 0F and 1B alone', '0e 0f 41'), ('a lead at the end', '1b 24 42 24'),
                    ('an escape after a lead', '1b 24 42 24 1b 28 42 41'),
                    ('a newline in jis0208', '1b 24 42 24 22 0a 24 22 1b 28 42'),
                    ('80 and FF', '80 ff 41'), ('an escape then the end, in jis0208', '1b 24 42 1b 28')],
    'gbk': [('80 is the euro', '80'), ('a lead at the end', '41 81'), ('two of four bytes', '81 30'),
            ('three of four bytes', '81 30 81'), ('four bytes', '81 30 81 30 a2 e3'),
            ('four bytes cut by ASCII', '81 30 20 81 30 81 20'), ('A3 A0 and A6 D9', 'a3 a0 a6 d9'),
            ('FF', 'ff 41'), ('a lead then 7F', '81 7f')],
    'gb18030': [('80 is the euro', '80'), ('a lead at the end', '41 81'), ('two of four bytes at the end', '81 30'),
                ('three of four bytes at the end', '81 30 81'), ('four bytes: U+0080 and U+00A5', '81 30 81 30 81 30 84 36'),
                ('four bytes cut by ASCII', '81 30 20 81 30 81 20'), ('U+FFFF and U+E7C7', '84 31 a4 39 81 35 f4 37'),
                ('past the BMP and the last', '90 30 81 30 e3 32 9a 35'), ('past the last pointer', 'e3 32 9a 36'),
                ('between the ranges', '84 31 a5 30 8f 39 fe 39'), ('A3 A0 and the 2022 changes', 'a3 a0 a6 d9 fe 59'),
                ('FF', 'ff 41'), ('a lead then 7F', '81 7f')],
    'big5': [('a lead at the end', '41 81'), ('a lead then ASCII', '81 20'), ('HKSCS', '87 40 88 40'),
             ('two code points', '88 62 88 64 88 a3 88 a5'), ('A1 40 and F9 F9', 'a1 40 f9 f9'),
             ('a lead then 7F and A0', '81 7f a1 a0'), ('80 and FF', '80 ff 41'), ('FE FE', 'fe fe')],
    'euc-kr': [('a lead at the end', '41 81'), ('a lead then ASCII', '81 20'), ('UHC', '81 41 c6 52 c6 a1'),
               ('a pointer it lacks', 'c9 a1 fe fe'), ('a lead then 40', 'a1 40'), ('80 and FF', '80 ff 41'),
               ('KS X 1001', 'b0 a1 c8 fe a1 a1')],
}

CJK_ENCODE_EDGES = {
    'shift_jis': ('the encoder\'s own cases', '\x80¥‾−ｱﾟ①\ue000'),
    'euc-jp': ('the encoder\'s own cases', '¥‾−ｱﾟ①\ue000'),
    'iso-2022-jp': ('the encoder\'s state', 'A¥¥B‾ｱﾟ−あ\x0eC\x0f\x1bあ'),
    'gbk': ('the encoder\'s own cases', '€\ue5e5\ue78d\ue7c7\x80¥'),
    'gb18030': ('the encoder\'s own cases', '€\ue5e5\ue78d\ue864\ue7c7\x80\U00010000\U0010FFFF\uffff'),
    'big5': ('the encoder\'s own cases', '═╞╡╪十卅\u43f0\u00ca\u00ea'),
    'euc-kr': ('the encoder\'s own cases', '가갂힣\uac01\ue000'),
}


def cjk_cases(cases, codec, rng):
    case_decode(cases, codec, 'every byte value, each then 0A', b''.join(bytes([b, 0x0A]) for b in range(256)))
    for name, h in CJK_DECODE_EDGES[codec.id]:
        case_decode(cases, codec, name, bytes.fromhex(h.replace(' ', '')))
    text = mixed_cjk(codec, rng, 600)
    case_encode(cases, codec, 'a long mixed text', text)
    case_decode(cases, codec, 'a long mixed text', codec.encode(text)[0])
    name, t = CJK_ENCODE_EDGES[codec.id]
    case_encode(cases, codec, name, t)
    case_encode(cases, codec, "characters it can't hold", 'A\U0001F600B�Cก\u0E01D')


def _h(b):
    return hashlib.sha256(b).hexdigest()


def gen_bytes(spec):
    """A generated input: prefix, then every tuple of the positions' ranges (the first position
    slowest), each followed by sep"""
    import itertools
    out = bytearray(bytes.fromhex(spec.get('prefix', '')))
    sep = bytes.fromhex(spec.get('sep', ''))
    positions = [[b for lo, hi in pos for b in range(lo, hi + 1)] for pos in spec['seq']]
    for t in itertools.product(*positions):
        out += bytes(t)
        out += sep
    return bytes(out)


def gen_text(spec):
    return ''.join(chr(c) for lo, hi in spec['codePoints'] for c in range(lo, hi + 1))


def gen_decode(cases, codec, name, spec):
    data = gen_bytes(spec)
    text, bad = codec.decode(data)
    cases.append({'encoding': codec.id, 'name': name, 'decode': {
        'gen': spec, 'bytes': len(data), 'sha256': _h(text.encode('utf-8')), 'units': len(bad),
        'unitsSha256': _h(''.join('%d-%d,' % (s, e) for s, e in bad).encode('ascii'))}})


def gen_encode(cases, codec, name, spec):
    text = gen_text(spec)
    data, bad = codec.encode(text)
    # The code points it holds that decode to another (WHATWG's one-way mappings): each alone
    one_way = []
    held = set(bad)
    for ch in text:
        if '%04x' % ord(ch) in held:
            continue
        b, _ = codec.encode(ch)
        if codec.decode(b)[0] != ch:
            one_way.append('%04x' % ord(ch))
    cases.append({'encoding': codec.id, 'name': name, 'encode': {
        'gen': spec, 'sha256': _h(data), 'bytes': len(data), 'unencodable': len(bad),
        'unencodableSha256': _h(''.join('%s,' % b for b in bad).encode('ascii')),
        'oneWay': one_way}})


EVERY = {'codePoints': [[0, 0xD7FF], [0xE000, 0x10FFFF]]}


def cjk_generated(cases, codec):
    e = codec.id
    gen_decode(cases, codec, 'every pair of a byte 80 to FF and a byte, each then 0A',
               {'seq': [[[0x80, 0xFF]], [[0x00, 0xFF]]], 'sep': '0a'})
    if e == 'euc-jp':
        gen_decode(cases, codec, 'every 8F, A1 to FE and a byte, each then 0A',
                   {'seq': [[[0x8F, 0x8F]], [[0xA1, 0xFE]], [[0x00, 0xFF]]], 'sep': '0a'})
    if e in ('gbk', 'gb18030'):
        gen_decode(cases, codec, 'every four-byte sequence of the ranges',
                   {'seq': [[[0x81, 0xFE]], [[0x30, 0x39]], [[0x81, 0xFE]], [[0x30, 0x39]]]})
        gen_decode(cases, codec, 'four bytes cut at the third and fourth byte, each then 0A',
                   {'seq': [[[0x81, 0x81], [0xE3, 0xE3], [0xFE, 0xFE]], [[0x30, 0x30], [0x39, 0x39]],
                            [[0x00, 0xFF]], [[0x00, 0xFF]]], 'sep': '0a'})
    if e == 'iso-2022-jp':
        for mode, esc in (('ASCII', '1b2842'), ('Roman', '1b284a'), ('katakana', '1b2849'),
                          ('jis0208', '1b2442')):
            gen_decode(cases, codec, 'in %s: every pair of bytes, each then 0A' % mode,
                       {'prefix': esc, 'seq': [[[0x00, 0xFF]], [[0x00, 0xFF]]], 'sep': '0a'})
        gen_decode(cases, codec, 'every escape of two bytes, each then 41',
                   {'seq': [[[0x1B, 0x1B]], [[0x00, 0xFF]], [[0x00, 0xFF]]], 'sep': '41'})
    gen_encode(cases, codec, 'every code point', EVERY)


def compare_python_cjk(codec):
    """Python's own codecs for a CJK encoding against the standard: byte pairs decoded and code
    points encoded differently"""
    pairs = [bytes([a, b]) for a in range(0x80, 0x100) for b in range(0x40, 0x100)]
    std_pairs = {}
    for p in pairs:
        std_pairs[p] = CJK.py_decode(codec.cjk, codec.id, p, 'replace')
    cps = [c for c in range(0x80, 0x10000) if not 0xD800 <= c <= 0xDFFF] + list(range(0x20000, 0x2A6E0))
    std_cps = {}
    for c in cps:
        data, bad = CJK.encode(codec.cjk, [c])
        std_cps[c] = None if bad else data
    out = []
    for name in CJK_PY[codec.id]:
        dpairs = 0
        for p in pairs:
            try:
                got = p.decode(name, 'replace')
            except Exception:
                got = None
            if got != std_pairs[p]:
                dpairs += 1
        dcps = 0
        for c in cps:
            try:
                got = chr(c).encode(name)
            except UnicodeEncodeError:
                got = None
            if got != std_cps[c]:
                dcps += 1
        out.append("Python's %s: %d of %d byte pairs (80-FF, 40-FF) decode differently, %d of %d code "
                   "points encode differently" % (name, dpairs, len(pairs), dcps, len(cps)))
    return out


def build():
    lst = json.load(open(os.path.join(ENC, 'encodings.json'), encoding='utf-8'))['encodings']
    cases = []
    python = {}
    for i, entry in enumerate(lst):
        codec = Codec(entry)
        rng = Rng(1000 + i)
        if codec.cjk:
            diffs = compare_python_cjk(codec)
            python[codec.id] = ("whatwg_cjk.py, written from the standard; the standard wins: " +
                                '; '.join(diffs))
            cjk_cases(cases, codec, rng)
            cjk_generated(cases, codec)
        elif codec.utf:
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
                   'UTF-16 and UTF-32), the WHATWG index files, Unicode.org mapping files and own tables in '
                   'src-shared/encodings/data. Every expected output is from Python ' + sys.version.split()[0] +
                   "'s codecs (scripts/bitsmixer/encoding-oracle.py), never from an engine; each "
                   "encoding's oracle is in \"python\". A decode's text has one U+FFFD per error "
                   "unit (\"bad\": [start, end) byte ranges); an encode's bytes leave out the code "
                   "points it can't hold (\"unencodable\"). A generated case's input is made from "
                   "its \"gen\" (bytes: prefix, then every tuple of seq's ranges, the first "
                   "slowest, each followed by sep; text: the codePoints' ranges in order), and its "
                   "expected values are SHA-256 of the text's UTF-8 and of the units as "
                   "\"start-end,\" (decode), or of the bytes and of the code points it can't hold "
                   "as \"hex,\" (encode)."),
        'made': True,
        'python': python,
        'cases': cases,
    }


# ---- the ops: Decode text and Encode text -------------------------------------------------------
# op-oracle.py checks the ops' vectors with decode_op and encode_op; --ops writes the vector files
# (src-shared/ops/text/{decode,encode}/vectors/made.json and their input files) from them.

_ENTRIES = None
_CODECS = {}


def codec_of(id_):
    global _ENTRIES
    if _ENTRIES is None:
        lst = json.load(open(os.path.join(ENC, 'encodings.json'), encoding='utf-8'))['encodings']
        _ENTRIES = {e['id']: e for e in lst}
    if id_ not in _CODECS:
        _CODECS[id_] = Codec(_ENTRIES[id_])
    return _CODECS[id_]


def sniff(data, utf32):
    """WHATWG's BOM sniff (and UTF-32's, when the encoding set is UTF-32): (length, encoding)"""
    if utf32 and data[:4] == b'\x00\x00\xfe\xff':
        return 4, 'utf-32be'
    if utf32 and data[:4] == b'\xff\xfe\x00\x00':
        return 4, 'utf-32le'
    if data[:3] == b'\xef\xbb\xbf':
        return 3, 'utf-8'
    if data[:2] == b'\xfe\xff':
        return 2, 'utf-16be'
    if data[:2] == b'\xff\xfe':
        return 2, 'utf-16le'
    return 0, None


def _bom_choice(params, data):
    """The encoding Decode text reads with, and the bytes it drops first"""
    enc = params['encoding']
    utf32 = enc.startswith('utf-32')
    n, named = sniff(data, utf32)
    if params['bom'] == 'use' and named:
        return named, n
    if params['bom'] == 'ignore' and named == enc:
        return enc, n
    return enc, 0


def _py_decode(codec, data, errors):
    if codec.cjk:
        return CJK.py_decode(codec.cjk, codec.id, data, errors)
    if codec.utf:
        return data.decode(UTF[codec.id], errors)
    return codecs.charmap_decode(data, errors, codec.dec_table)[0]


_MADE_IN = None


def made_in(data):
    """Detect's samples (detect-vectors.py) by their bytes: the encoding each was made in"""
    global _MADE_IN
    if _MADE_IN is None:
        spec = importlib.util.spec_from_file_location(
            'detect_vectors',
            os.path.join(os.path.dirname(os.path.abspath(__file__)), 'detect-vectors.py'))
        dv = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(dv)
        _MADE_IN = {bytes(d): id_ for _name, d, id_ in dv.samples()}
    return _MADE_IN[bytes(data)]


def decode_op(p, ins):
    """text.encoding.decode: the text's UTF-8, or raises UnicodeDecodeError (mode error). On
    Detect, a sample of detect-vectors.py read as the encoding it was made in"""
    if p.get('encoding') == 'detect':
        p = dict(p, encoding=made_in(ins['in']))
    use, drop = _bom_choice(p, ins['in'])
    errors = {'replace': 'replace', 'escape': 'backslashreplace', 'error': 'strict'}[p['invalid']]
    return _py_decode(codec_of(use), ins['in'][drop:], errors).encode('utf-8')


def decode_error(p, data):
    """The error values Decode text gives in mode error, or None"""
    use, drop = _bom_choice(p, data)
    try:
        _py_decode(codec_of(use), data[drop:], 'strict')
        return None
    except UnicodeDecodeError as e:
        bad = e.object[e.start:e.end]
        return {'encoding': _ENTRIES[use]['name'], 'bytes': ' '.join('%02x' % b for b in bad),
                'offset': str(drop + e.start), 'count': str(len(bad))}


def _text_of(data):
    """A text value's characters (Python's UTF-8 decode, U+FFFD per error unit as WHATWG's) and
    each character's offset in the bytes"""
    _units.clear()
    text = data.decode('utf-8', 'bm-record')
    units = list(_units)
    offsets, pos, u = [], 0, 0
    for ch in text:
        offsets.append(pos)
        if u < len(units) and units[u][0] == pos:
            pos = units[u][1]
            u += 1
        else:
            pos += len(ch.encode('utf-8'))
    return text, offsets


def _py_encode(codec, text, errors):
    if codec.cjk:
        return CJK.py_encode(codec.cjk, codec.id, text, errors)
    if codec.utf:
        return text.encode(UTF[codec.id], errors)
    return codecs.charmap_encode(text, errors, codec.enc_map)[0]


def encode_op(p, ins):
    """text.encoding.encode: the bytes, or raises UnicodeEncodeError (mode error)"""
    codec = codec_of(p['encoding'])
    text, _ = _text_of(ins['in'])
    errors = {'replace': 'replace', 'escape': 'xmlcharrefreplace', 'error': 'strict'}[p['unencodable']]
    head = _py_encode(codec, '﻿', 'strict') if p['bom'] and codec.utf else b''
    return head + _py_encode(codec, text, errors)


def encode_error(p, data):
    codec = codec_of(p['encoding'])
    text, offsets = _text_of(data)
    try:
        _py_encode(codec, text, 'strict')
        return None
    except UnicodeEncodeError as e:
        ch = text[e.start]
        return {'encoding': _ENTRIES[codec.id]['name'], 'char': ch, 'codePoint': 'U+%04X' % ord(ch),
                'offset': str(offsets[e.start])}


OPS_DIR = os.path.join(REPO, 'src-shared', 'ops', 'text')


def _defaults(op):
    spec = json.load(open(os.path.join(OPS_DIR, op, 'op.json'), encoding='utf-8'))
    return {q['id']: q['default'] for q in spec['params']}


def _value(data, files, name):
    """A vector value: inline hex for short bytes, else a file beside the vectors"""
    if len(data) <= 8192:
        return {'hex': data.hex()}
    if not name:
        name = 'input-%d.bin' % (len(files) + 1)
    files[name] = data
    return {'file': name}


def _out(data):
    if len(data) > 4096:
        import hashlib
        return {'sha256': hashlib.sha256(data).hexdigest()}
    try:
        t = data.decode('utf-8')
        if all(c >= ' ' or c in '\n\t' for c in t):
            return {'text': t}
    except UnicodeDecodeError:
        pass
    return {'hex': data.hex()}


def ops_vectors():
    files_d, files_e = {}, {}
    dec, enc = [], []
    lst = json.load(open(os.path.join(ENC, 'encodings.json'), encoding='utf-8'))['encodings']
    d0, e0 = _defaults('decode'), _defaults('encode')

    def dcase(name, data, params=None, fname=None):
        p = dict(d0, **(params or {}))
        c = {'name': name, 'params': params or {}, 'in': {'in': _value(data, files_d, fname or '')}}
        if p['invalid'] == 'error':
            err = decode_error(p, data)
            if err:
                c['error'] = {'key': 'text.encoding.decode.errors.invalid', 'values': err}
                dec.append(c)
                return
        c['out'] = {'out': _out(decode_op(p, {'in': data}))}
        dec.append(c)

    def ecase(name, data, params=None, fname=None):
        p = dict(e0, **(params or {}))
        c = {'name': name, 'params': params or {}, 'in': {'in': _value(data, files_e, fname or '')}}
        if p['unencodable'] == 'error':
            err = encode_error(p, data)
            if err:
                c['error'] = {'key': 'text.encoding.encode.errors.unencodable', 'values': err}
                enc.append(c)
                return
        c['out'] = {'out': _out(encode_op(p, {'in': data}))}
        enc.append(c)

    every = bytes(range(256))
    for i, entry in enumerate(lst):
        codec = codec_of(entry['id'])
        rng = Rng(5000 + i)
        e = {'encoding': entry['id']}
        # every byte value, read with the BOM kept (00 01 02 03 is no BOM anyway)
        dcase('%s: every byte value' % entry['id'], every, e)
        if codec.cjk:
            text = mixed_cjk(codec, rng, 500)
            data = codec.encode(text)[0]
            ecase('%s: a mixed text' % entry['id'], text.encode('utf-8'), e)
        elif codec.utf:
            text = mixed_unicode(rng, 1000)
            data = text.encode(UTF[entry['id']])
            ecase('%s: a mixed text of several scripts' % entry['id'], text.encode('utf-8'), e)
        else:
            data = mixed_single(codec, rng, 1000)
            ecase('%s: every character it defines' % entry['id'],
                  codec.decode(bytes(codec.valid_bytes()))[0].encode('utf-8'), e)
            ecase('%s: a mixed text' % entry['id'], codec.decode(data)[0].encode('utf-8'), e)
        dcase('%s: a mixed text' % entry['id'], data, e)

    # Invalid bytes: each mode over several units, for the kinds of codec
    bad = {
        'utf-8': bytes.fromhex('41e2828241' + 'f09f98' + '42c0af43' + 'eda080' + 'ff' + 'e282ac' + 'f0'),
        'utf-16le': bytes.fromhex('4100' + '3dd8' + '4200' + '00dc' + '3dd800de' + '00d8'),
        'utf-16be': bytes.fromhex('0041' + 'd83d' + '0042' + 'dc00' + 'd83dde00' + 'd8'),
        'utf-32le': bytes.fromhex('41000000' + '00d80000' + '00001100' + '42000000' + '4300'),
        'utf-32be': bytes.fromhex('00000041' + '0000d800' + '00110000' + '00000042' + '0043'),
        'windows-1253': bytes.fromhex('c1aac2d2c3ff41aa'),
        'ibm869': bytes.fromhex('41808142938494b5'),
    }
    for id_, data in bad.items():
        for mode in ('replace', 'escape', 'error'):
            dcase('%s: invalid bytes, %s' % (id_, mode), data, {'encoding': id_, 'invalid': mode})
    # The CJK encodings: each mode over units of each decoder's kinds (given back bytes
    # included), and the encoders' modes, ISO-2022-JP's state with them
    cjk_bad = {
        'shift_jis': '41 81 20 82 a0 fd 81 ff 42 81',
        'euc-jp': '41 8f a1 20 8e e0 a4 a2 8f a2 af 8f',
        'iso-2022-jp': '41 1b 24 42 24 22 0a 1b 28 41 1b 28 42 1b 28 42 0e 1b 24',
        'gbk': '41 81 30 20 a3 a0 ff 81 7f 81',
        'gb18030': '41 81 30 81 20 e3 32 9a 36 81 30 81 30 ff 81 30',
        'big5': '41 88 62 81 20 80 fe fe 81',
        'euc-kr': '41 c9 a1 81 41 81 20 ff 81',
    }
    for id_, h in cjk_bad.items():
        for mode in ('replace', 'escape', 'error'):
            dcase('%s: invalid bytes, %s' % (id_, mode), bytes.fromhex(h.replace(' ', '')),
                  {'encoding': id_, 'invalid': mode})
    for id_ in cjk_bad:
        text = 'A\u3042\U0001F600B\u00a5C\x1bD\uac00\u4e2d'
        for mode in ('replace', 'escape', 'error'):
            ecase('%s: characters it can\'t hold, %s' % (id_, mode), text.encode('utf-8'),
                  {'encoding': id_, 'unencodable': mode})
    # Encoding: Detect: the samples detect-vectors.py makes, each read as the encoding
    # it was made in
    spec = importlib.util.spec_from_file_location(
        'detect_vectors', os.path.join(os.path.dirname(os.path.abspath(__file__)), 'detect-vectors.py'))
    dv = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(dv)
    for name, data, id_ in dv.samples():
        want = decode_op(dict(d0, encoding=id_), {'in': data})
        dec.append({'name': 'detect: %s' % name, 'params': {'encoding': 'detect'},
                    'in': {'in': _value(data, files_d, '')}, 'out': {'out': _out(want)}})
    # A CJK file with a BOM: the BOM decides (WHATWG's decode)
    dcase('a UTF-8 BOM, set to Shift_JIS, use', bytes.fromhex('efbbbfe38182'), {'encoding': 'shift_jis'})
    dcase('ISO-2022-JP over 10 KB of Japanese, in jis0208 across every piece',
          codec_of('iso-2022-jp').encode(mixed_cjk(codec_of('iso-2022-jp'), Rng(79), 5000))[0][:10007],
          {'encoding': 'iso-2022-jp'}, 'iso-2022-jp.bin')
    dcase('gb18030 over 10 KB of four-byte characters',
          codec_of('gb18030').encode(''.join(chr([0x80, 0x1F600, 0x20AC, 0x4E2D, 0xFFFF][i % 5] + i % 7)
                                             for i in range(3000)))[0][:10007],
          {'encoding': 'gb18030'}, 'gb18030.bin')
    # Pieces: characters of 2, 3 and 4 bytes, and surrogate pairs, across every piece's edge
    rng = Rng(77)
    big = ''.join(chr([0x3B1, 0x20AC, 0x1F600, 0x4E2D, 0x41][rng.below(5)] + rng.below(16))
                  for _ in range(4000))
    dcase('utf-8: 2-, 3- and 4-byte characters over 10 KB', big.encode('utf-8')[:10007],
          {'invalid': 'escape'}, 'utf8-mixed.bin')
    u16 = ('A' + big).encode('utf-16le')[:10006]
    dcase('utf-16le: surrogate pairs over 10 KB, one unit in first', u16, {'encoding': 'utf-16le'},
          'utf16le-pairs.bin')
    dcase('utf-16be: surrogate pairs over 10 KB, one unit in first', ('A' + big).encode('utf-16be')[:10006],
          {'encoding': 'utf-16be', 'invalid': 'escape'}, 'utf16be-pairs.bin')
    dcase('utf-32be: 10 KB', big.encode('utf-32-be')[:10007], {'encoding': 'utf-32be'}, 'utf32be.bin')
    greek = codec_of('windows-1253').decode(mixed_single(codec_of('windows-1253'), Rng(78), 10007))[0]
    dcase('windows-1253: 10 KB of Greek', codec_of('windows-1253').encode(greek)[0],
          {'encoding': 'windows-1253'}, 'windows-1253.bin')
    # The BOM: use, keep, ignore
    boms = [
        ('utf-8', 'efbbbf41e282ac'), ('utf-16le', 'fffe41003dd800de'), ('utf-16be', 'feff0041d83dde00'),
        ('utf-32le', 'fffe000041000000'), ('utf-32be', '0000feff00000041'),
    ]
    for set_, h in boms:
        for mode in ('use', 'keep', 'ignore'):
            dcase('a %s BOM, set to %s, %s' % (set_, set_, mode), bytes.fromhex(h), {'encoding': set_, 'bom': mode})
    for set_, h, why in [
        ('windows-1252', 'efbbbfcebae1', 'a UTF-8 BOM, set to Windows-1252'),
        ('utf-8', 'fffe41004200', 'a UTF-16 LE BOM, set to UTF-8'),
        ('utf-16le', 'fffe000041000000', 'FF FE 00 00, set to UTF-16 LE (its BOM and U+0000)'),
        ('utf-32le', 'feff0041', 'a UTF-16 BE BOM, set to UTF-32 LE'),
        ('utf-8', 'efbb', 'half a UTF-8 BOM, then the end'),
        ('utf-8', 'ef', 'one byte of a BOM'),
        ('utf-16be', 'fe', 'one byte, set to UTF-16 BE'),
        ('utf-8', '', 'nothing'),
    ]:
        for mode in ('use', 'keep', 'ignore'):
            dcase('%s, %s' % (why, mode), bytes.fromhex(h), {'encoding': set_, 'bom': mode})
    # An error past a dropped BOM: the offset is in the input
    dcase('an error after a UTF-8 BOM: its offset counts the BOM', bytes.fromhex('efbbbf414280'),
          {'invalid': 'error'})
    dcase('an error after a UTF-16 BE BOM, set to UTF-8', bytes.fromhex('feff0041d800'),
          {'invalid': 'error'})
    # Large: random bytes, past the store's chunks
    for id_, mode, seed in [('utf-8', 'escape', 7), ('utf-16le', 'replace', 8), ('windows-1253', 'replace', 9),
                            ('ibm737', 'replace', 10), ('utf-32be', 'escape', 11)]:
        size = 3 * 1048576 + 1
        data = random_bytes_gen(size, seed)
        p = dict(d0, encoding=id_, invalid=mode, bom='keep')
        import hashlib
        dec.append({'name': '%s: 3 MiB + 1 of random bytes, %s' % (id_, mode),
                    'params': {'encoding': id_, 'invalid': mode, 'bom': 'keep'},
                    'in': {'in': {'generate': {'pattern': 'random', 'size': size, 'seed': seed}}},
                    'out': {'out': {'sha256': hashlib.sha256(decode_op(p, {'in': data})).hexdigest()}}})

    # Encode: what can't be held, each mode; the BOM; invalid UTF-8 in the text
    hard = 'Καλημέρα, 中文 😀 € Ж!'.encode('utf-8')
    for id_ in ('iso-8859-1', 'windows-1253', 'iso-8859-7', 'ibm737', 'x-mac-greek', 'koi8-r', 'ibm437'):
        for mode in ('error', 'replace', 'escape'):
            ecase("%s: characters it can't hold, %s" % (id_, mode), hard, {'encoding': id_, 'unencodable': mode})
    for id_ in ('utf-8', 'utf-16le', 'utf-16be', 'utf-32le', 'utf-32be', 'windows-1253'):
        ecase('%s: with a BOM' % id_, 'A€😀'.encode('utf-8'), {'encoding': id_, 'bom': True})
        ecase('%s: an empty text with a BOM' % id_, b'', {'encoding': id_, 'bom': True})
    for id_, mode in [('utf-16le', 'error'), ('windows-1252', 'replace'), ('windows-1252', 'escape'),
                      ('windows-1252', 'error')]:
        ecase('%s: bytes that are not UTF-8 read as U+FFFD, %s' % (id_, mode),
              bytes.fromhex('41e28242ff43f09f98'), {'encoding': id_, 'unencodable': mode})
    ecase("windows-1253: an error after 10 KB, its offset", greek.encode('utf-8')[:12000] + '中'.encode('utf-8'),
          {'encoding': 'windows-1253'}, 'greek-then-cjk.txt')
    ecase('utf-16be: 2-, 3- and 4-byte characters over 10 KB', big.encode('utf-8')[:10007].decode('utf-8', 'ignore').encode('utf-8'),
          {'encoding': 'utf-16be'}, 'utf8-mixed.txt')
    ecase('utf-32le: the same', big.encode('utf-8')[:10007].decode('utf-8', 'ignore').encode('utf-8'),
          {'encoding': 'utf-32le', 'bom': True}, 'utf8-mixed.txt')
    ecase('windows-1253: 10 KB of Greek, escaping what it lacks', (greek + big[:300]).encode('utf-8'),
          {'encoding': 'windows-1253', 'unencodable': 'escape'}, 'greek-and-more.txt')
    for id_, seed in [('utf-16le', 12), ('ibm866', 13)]:
        size = 3 * 1048576 + 1
        import hashlib
        p = dict(e0, encoding=id_, unencodable='replace')
        data = base64_lines(size, seed)
        enc.append({'name': '%s: 3 MiB + 1 of Base64 text' % id_,
                    'params': {'encoding': id_, 'unencodable': 'replace'},
                    'in': {'in': {'generate': {'pattern': 'base64', 'size': size, 'seed': seed}}},
                    'out': {'out': {'sha256': hashlib.sha256(encode_op(p, {'in': data})).hexdigest()}}})
    return dec, enc, files_d, files_e


def random_bytes_gen(size, seed):
    """op-oracle.py's and the runner's `random` pattern (xorshift64* from the seed)"""
    mask = (1 << 64) - 1
    out = bytearray(size)
    x = (seed * 0x9E3779B97F4A7C15 + 1) & mask
    for i in range(0, size, 8):
        x ^= x >> 12
        x ^= (x << 25) & mask
        x ^= x >> 27
        v = (x * 0x2545F4914F6CDD1D) & mask
        out[i:i + 8] = v.to_bytes(8, 'little')[:min(8, size - i)]
    return bytes(out)


def base64_lines(size, seed):
    import base64
    return base64.b64encode(random_bytes_gen(size, seed))


def write_ops():
    dec, enc, files_d, files_e = ops_vectors()
    source = ('Made from the WHATWG Encoding Standard (its decoders, the BOM sniff of "decode", the '
              'html error mode) and the Unicode Standard (UTF-32); every output is from Python ' +
              sys.version.split()[0] + "'s codecs, with the standard's tables for the single-byte "
              "encodings (scripts/bitsmixer/encoding-oracle.py --ops, which op-oracle.py checks): "
              "replace is Python's 'replace', escape its 'backslashreplace' (decode) and "
              "'xmlcharrefreplace' (encode), error the first UnicodeError's unit")
    for op, cases, files in (('decode', dec, files_d), ('encode', enc, files_e)):
        vdir = os.path.join(OPS_DIR, op, 'vectors')
        os.makedirs(vdir, exist_ok=True)
        for name, data in files.items():
            with open(os.path.join(vdir, name), 'wb') as f:
                f.write(data)
        doc = {'source': source, 'made': True, 'cases': cases}
        with open(os.path.join(vdir, 'made.json'), 'w', encoding='utf-8', newline='\n') as f:
            f.write(json.dumps(doc, ensure_ascii=False, indent=2) + '\n')
        print('wrote text/%s/vectors: %d cases, %d files' % (op, len(cases), len(files)))


def main():
    if '--ops' in sys.argv:
        write_ops()
        return 0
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
