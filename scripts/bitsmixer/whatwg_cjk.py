"""The WHATWG Encoding Standard's CJK decoders and encoders, in Python, written from the standard's
text (https://encoding.spec.whatwg.org/, sections 10 to 13, and section 5's index algorithms) and
its index files (src-shared/encodings/data/whatwg/), apart from both engines: the oracle of their
vectors (encoding-oracle.py imports it; cjk-oracle.py writes and checks the generated sets).

Each codec is the standard's handler run over an I/O queue: `decode(data)` gives the code points
and the error units (each unit's [start, end) bytes: the bytes the handler consumed for the error,
not the ones it restored to the queue), `encode(cps)` the bytes and the code points it can't hold
(the encoder's "error with code point"; the bytes written before an error, ISO-2022-JP's switch
back to ASCII, are kept).

Python's standard library only.
"""
import os

_HERE = os.path.dirname(os.path.abspath(__file__))
DATA = os.path.join(_HERE, '..', '..', 'src-shared', 'encodings', 'data', 'whatwg')

_indexes = {}


def index(name):
    """index <name>: pointer -> code point, from index-<name>.txt"""
    if name not in _indexes:
        m = {}
        with open(os.path.join(DATA, 'index-%s.txt' % name), encoding='utf-8') as f:
            for line in f:
                if not line.strip() or line.startswith('#'):
                    continue
                parts = line.split('\t')
                m[int(parts[0])] = int(parts[1], 16)
        _indexes[name] = m
    return _indexes[name]


def _first_pointers(m, skip=lambda p: False):
    """The index pointer: the first pointer for each code point"""
    back = {}
    for p in sorted(m):
        if skip(p):
            continue
        back.setdefault(m[p], p)
    return back


_ranges = None


def _gb_ranges():
    global _ranges
    if _ranges is None:
        _ranges = sorted(index('gb18030-ranges').items())
    return _ranges


def gb_ranges_code_point(pointer):
    """index gb18030 ranges code point"""
    if (39419 < pointer < 189000) or pointer > 1237575:
        return None
    if pointer == 7457:
        return 0xE7C7
    offset, cp_offset = None, None
    for p, c in _gb_ranges():
        if p <= pointer:
            offset, cp_offset = p, c
        else:
            break
    return cp_offset + pointer - offset


def gb_ranges_pointer(cp):
    """index gb18030 ranges pointer"""
    if cp == 0xE7C7:
        return 7457
    offset, p_offset = None, None
    for p, c in _gb_ranges():
        if c <= cp:
            offset, p_offset = c, p
        else:
            break
    return p_offset + cp - offset


def _ascii(b):
    return b < 0x80


class _Out:
    def __init__(self):
        self.cps = []
        self.units = []
        # In order: a code point (int), or an error unit (start, end)
        self.events = []


# ---- the decoders: each consumes `data` with a queue that can take bytes back ---------------------

def _run(handler, data):
    """Runs a handler over data. The handler gets (byte or None, give) and returns a list of code
    points, 'error', 'consumed' (bytes taken, nothing written: ISO-2022-JP's escape sequences), or
    None (continue); `give` is a list of bytes it gives back to the queue (they are read next). The
    error unit is the bytes read since the last output, less those given back."""
    out = _Out()
    queue = list(data)
    pos = 0          # the next byte's offset in data
    pending = []     # offsets of bytes read since the last output
    back = []        # offsets given back, read before the queue
    while True:
        if back:
            at = back.pop(0)
            b = data[at]
        elif pos < len(queue):
            at = pos
            b = data[pos]
            pos += 1
        else:
            at = None
            b = None
        if at is not None:
            pending.append(at)
        give = []
        r = handler(b, give)
        if give:
            # The last len(give) bytes read go back to the queue, in order
            n = len(give)
            returned = pending[len(pending) - n:]
            assert [data[i] for i in returned] == give, (returned, give)
            del pending[len(pending) - n:]
            back = returned + back
        if r == 'error':
            start = pending[0] if pending else (at if at is not None else len(data))
            end = (pending[-1] + 1) if pending else start
            out.units.append([start, end])
            out.cps.append(0xFFFD)
            out.events.append((start, end))
            pending = []
        elif r == 'consumed':
            pending = []
        elif r is not None and r != 'finished':
            out.cps.extend(r)
            out.events.extend(r)
            pending = []
        if b is None and not back:
            # end-of-queue: the handler is called again until it says finished
            if r == 'finished' or r is None:
                break
    return out


class ShiftJis:
    def __init__(self):
        self.jis = index('jis0208')
        self.back = None

    def decode(self, data):
        st = {'lead': 0}
        jis = self.jis

        def h(b, give):
            if b is None:
                if st['lead']:
                    st['lead'] = 0
                    return 'error'
                return 'finished'
            if st['lead']:
                lead = st['lead']
                st['lead'] = 0
                pointer = None
                offset = 0x40 if b < 0x7F else 0x41
                lead_offset = 0x81 if lead < 0xA0 else 0xC1
                if 0x40 <= b <= 0x7E or 0x80 <= b <= 0xFC:
                    pointer = (lead - lead_offset) * 188 + b - offset
                if pointer is not None and 8836 <= pointer <= 10715:
                    return [0xE000 - 8836 + pointer]
                cp = None if pointer is None else jis.get(pointer)
                if cp is not None:
                    return [cp]
                if _ascii(b):
                    give.append(b)
                return 'error'
            if _ascii(b) or b == 0x80:
                return [b]
            if 0xA1 <= b <= 0xDF:
                return [0xFF61 - 0xA1 + b]
            if 0x81 <= b <= 0x9F or 0xE0 <= b <= 0xFC:
                st['lead'] = b
                return None
            return 'error'
        return _run(h, data)

    def encode_cp(self, cp):
        if cp < 0x80 or cp == 0x80:
            return bytes([cp])
        if cp == 0xA5:
            return b'\x5c'
        if cp == 0x203E:
            return b'\x7e'
        if 0xFF61 <= cp <= 0xFF9F:
            return bytes([cp - 0xFF61 + 0xA1])
        if cp == 0x2212:
            cp = 0xFF0D
        if self.back is None:
            self.back = _first_pointers(self.jis, lambda p: 8272 <= p <= 8835)
        pointer = self.back.get(cp)
        if pointer is None:
            return None
        lead = pointer // 188
        lead_offset = 0x81 if lead < 0x1F else 0xC1
        trail = pointer % 188
        offset = 0x40 if trail < 0x3F else 0x41
        return bytes([lead + lead_offset, trail + offset])


class EucJp:
    def __init__(self):
        self.jis = index('jis0208')
        self.jis12 = index('jis0212')
        self.back = None

    def decode(self, data):
        st = {'lead': 0, 'j12': False}

        def h(b, give):
            if b is None:
                if st['lead']:
                    st['lead'] = 0
                    return 'error'
                return 'finished'
            if st['lead'] == 0x8E and 0xA1 <= b <= 0xDF:
                st['lead'] = 0
                return [0xFF61 - 0xA1 + b]
            if st['lead'] == 0x8F and 0xA1 <= b <= 0xFE:
                st['j12'] = True
                st['lead'] = b
                return None
            if st['lead']:
                lead = st['lead']
                st['lead'] = 0
                cp = None
                if 0xA1 <= lead <= 0xFE and 0xA1 <= b <= 0xFE:
                    p = (lead - 0xA1) * 94 + b - 0xA1
                    cp = (self.jis12 if st['j12'] else self.jis).get(p)
                st['j12'] = False
                if cp is not None:
                    return [cp]
                if _ascii(b):
                    give.append(b)
                return 'error'
            if _ascii(b):
                return [b]
            if b in (0x8E, 0x8F) or 0xA1 <= b <= 0xFE:
                st['lead'] = b
                return None
            return 'error'
        return _run(h, data)

    def encode_cp(self, cp):
        if cp < 0x80:
            return bytes([cp])
        if cp == 0xA5:
            return b'\x5c'
        if cp == 0x203E:
            return b'\x7e'
        if 0xFF61 <= cp <= 0xFF9F:
            return bytes([0x8E, cp - 0xFF61 + 0xA1])
        if cp == 0x2212:
            cp = 0xFF0D
        if self.back is None:
            self.back = _first_pointers(self.jis)
        pointer = self.back.get(cp)
        if pointer is None:
            return None
        assert pointer < 8836
        return bytes([pointer // 94 + 0xA1, pointer % 94 + 0xA1])


class Iso2022Jp:
    def __init__(self):
        self.jis = index('jis0208')
        self.kata = index('iso-2022-jp-katakana')
        self.back = None

    def decode(self, data):
        st = {'state': 'ascii', 'out_state': 'ascii', 'lead': 0, 'output': False}
        jis = self.jis

        def h(b, give):
            s = st['state']
            if s in ('ascii', 'roman', 'katakana', 'lead'):
                if b == 0x1B:
                    st['state'] = 'escape start'
                    return None
                if b is None:
                    return 'finished'
                if s == 'ascii' and b <= 0x7F and b not in (0x0E, 0x0F, 0x1B):
                    st['output'] = False
                    return [b]
                if s == 'roman':
                    if b == 0x5C:
                        st['output'] = False
                        return [0xA5]
                    if b == 0x7E:
                        st['output'] = False
                        return [0x203E]
                    if b <= 0x7F and b not in (0x0E, 0x0F, 0x1B, 0x5C, 0x7E):
                        st['output'] = False
                        return [b]
                if s == 'katakana' and 0x21 <= b <= 0x5F:
                    st['output'] = False
                    return [0xFF61 - 0x21 + b]
                if s == 'lead' and 0x21 <= b <= 0x7E:
                    st['output'] = False
                    st['lead'] = b
                    st['state'] = 'trail'
                    return None
                st['output'] = False
                return 'error'
            if s == 'trail':
                if b == 0x1B:
                    # The standard: escape start, and an error. The same, with the unit the lead
                    # alone: the escape is given back and starts its own sequence (from the
                    # leading-byte state an escape goes to escape start, the output flag as it is)
                    st['state'] = 'lead'
                    give.append(b)
                    return 'error'
                if b is not None and 0x21 <= b <= 0x7E:
                    st['state'] = 'lead'
                    p = (st['lead'] - 0x21) * 94 + b - 0x21
                    cp = jis.get(p)
                    if cp is None:
                        return 'error'
                    return [cp]
                st['state'] = 'lead'
                return 'error'
            if s == 'escape start':
                if b in (0x24, 0x28):
                    st['lead'] = b
                    st['state'] = 'escape'
                    return None
                if b is not None:
                    give.append(b)
                st['output'] = False
                st['state'] = st['out_state']
                return 'error'
            if s == 'escape':
                lead = st['lead']
                st['lead'] = 0
                state = None
                if lead == 0x28 and b == 0x42:
                    state = 'ascii'
                elif lead == 0x28 and b == 0x4A:
                    state = 'roman'
                elif lead == 0x28 and b == 0x49:
                    state = 'katakana'
                elif lead == 0x24 and b in (0x40, 0x42):
                    state = 'lead'
                if state is not None:
                    st['state'] = st['out_state'] = state
                    output = st['output']
                    st['output'] = True
                    # Its bytes are taken, with nothing written: 'consumed'
                    return 'error' if output else 'consumed'
                if b is None:
                    give.append(lead)
                else:
                    give.extend([lead, b])
                st['output'] = False
                st['state'] = st['out_state']
                return 'error'
            raise AssertionError(s)
        return _run(h, data)

    def encoder(self):
        return _Iso2022JpEncoder(self)


class _Iso2022JpEncoder:
    """ISO-2022-JP's encoder: its state crosses code points, and the end returns it to ASCII"""

    def __init__(self, codec):
        if codec.back is None:
            codec.back = _first_pointers(codec.jis)
        self.back = codec.back
        self.kata = codec.kata
        self.state = 'ascii'

    def step(self, cp):
        """(bytes, ok, the code point the standard reports): the bytes written before an error are
        kept; 0E, 0F and 1B are reported as U+FFFD (the standard's guard)"""
        out = bytearray()
        while True:
            state = self.state
            if state in ('ascii', 'roman') and cp in (0x0E, 0x0F, 0x1B):
                return bytes(out), False, 0xFFFD
            if state == 'ascii' and cp < 0x80:
                out.append(cp)
                return bytes(out), True, cp
            if state == 'roman' and ((cp < 0x80 and cp not in (0x5C, 0x7E)) or cp in (0xA5, 0x203E)):
                out.append(0x5C if cp == 0xA5 else 0x7E if cp == 0x203E else cp)
                return bytes(out), True, cp
            if cp < 0x80 and state != 'ascii':
                self.state = 'ascii'
                out += b'\x1b\x28\x42'
                continue
            if cp in (0xA5, 0x203E) and state != 'roman':
                self.state = 'roman'
                out += b'\x1b\x28\x4a'
                continue
            c = 0xFF0D if cp == 0x2212 else cp
            if 0xFF61 <= c <= 0xFF9F:
                c = self.kata[c - 0xFF61]
            pointer = self.back.get(c)
            if pointer is None:
                if state == 'jis0208':
                    self.state = 'ascii'
                    out += b'\x1b\x28\x42'
                    continue
                return bytes(out), False, cp
            if state != 'jis0208':
                self.state = 'jis0208'
                out += b'\x1b\x24\x42'
                continue
            out += bytes([pointer // 94 + 0x21, pointer % 94 + 0x21])
            return bytes(out), True, cp

    def finish(self):
        if self.state != 'ascii':
            self.state = 'ascii'
            return b'\x1b\x28\x42'
        return b''


class _StatelessEncoder:
    def __init__(self, codec):
        self.codec = codec

    def step(self, cp):
        b = self.codec.encode_cp(cp)
        return (b, True, cp) if b is not None else (b'', False, cp)

    def finish(self):
        return b''


class Gb18030:
    def __init__(self, gbk=False):
        self.gbk = gbk
        self.idx = index('gb18030')
        self.back = None

    def decode(self, data):
        st = {'first': 0, 'second': 0, 'third': 0}
        idx = self.idx

        def h(b, give):
            if b is None:
                if st['first'] == 0 and st['second'] == 0 and st['third'] == 0:
                    return 'finished'
                st['first'] = st['second'] = st['third'] = 0
                return 'error'
            if st['third']:
                if not 0x30 <= b <= 0x39:
                    give.extend([st['second'], st['third'], b])
                    st['first'] = st['second'] = st['third'] = 0
                    return 'error'
                cp = gb_ranges_code_point((st['first'] - 0x81) * 12600 + (st['second'] - 0x30) * 1260 +
                                          (st['third'] - 0x81) * 10 + b - 0x30)
                st['first'] = st['second'] = st['third'] = 0
                if cp is None:
                    return 'error'
                return [cp]
            if st['second']:
                if 0x81 <= b <= 0xFE:
                    st['third'] = b
                    return None
                give.extend([st['second'], b])
                st['first'] = st['second'] = 0
                return 'error'
            if st['first']:
                if 0x30 <= b <= 0x39:
                    st['second'] = b
                    return None
                lead = st['first']
                st['first'] = 0
                pointer = None
                offset = 0x40 if b < 0x7F else 0x41
                if 0x40 <= b <= 0x7E or 0x80 <= b <= 0xFE:
                    pointer = (lead - 0x81) * 190 + (b - offset)
                cp = None if pointer is None else idx.get(pointer)
                if cp is not None:
                    return [cp]
                if _ascii(b):
                    give.append(b)
                return 'error'
            if _ascii(b):
                return [b]
            if b == 0x80:
                return [0x20AC]
            if 0x81 <= b <= 0xFE:
                st['first'] = b
                return None
            return 'error'
        return _run(h, data)

    SIDE = {0xE78D: b'\xa6\xd9', 0xE78E: b'\xa6\xda', 0xE78F: b'\xa6\xdb', 0xE790: b'\xa6\xdc',
            0xE791: b'\xa6\xdd', 0xE792: b'\xa6\xde', 0xE793: b'\xa6\xdf', 0xE794: b'\xa6\xec',
            0xE795: b'\xa6\xed', 0xE796: b'\xa6\xf3', 0xE81E: b'\xfe\x59', 0xE826: b'\xfe\x61',
            0xE82B: b'\xfe\x66', 0xE82C: b'\xfe\x67', 0xE832: b'\xfe\x6d', 0xE843: b'\xfe\x7e',
            0xE854: b'\xfe\x90', 0xE864: b'\xfe\xa0'}

    def encode_cp(self, cp):
        if cp < 0x80:
            return bytes([cp])
        if cp == 0xE5E5:
            return None
        if self.gbk and cp == 0x20AC:
            return b'\x80'
        if cp in self.SIDE:
            return self.SIDE[cp]
        if self.back is None:
            self.back = _first_pointers(self.idx)
        pointer = self.back.get(cp)
        if pointer is not None:
            lead = pointer // 190 + 0x81
            trail = pointer % 190
            offset = 0x40 if trail < 0x3F else 0x41
            return bytes([lead, trail + offset])
        if self.gbk:
            return None
        pointer = gb_ranges_pointer(cp)
        b1 = pointer // 12600
        pointer %= 12600
        b2 = pointer // 1260
        pointer %= 1260
        b3 = pointer // 10
        b4 = pointer % 10
        return bytes([b1 + 0x81, b2 + 0x30, b3 + 0x81, b4 + 0x30])


class Big5:
    PAIRS = {1133: [0x00CA, 0x0304], 1135: [0x00CA, 0x030C], 1164: [0x00EA, 0x0304],
             1166: [0x00EA, 0x030C]}
    LAST = (0x2550, 0x255E, 0x2561, 0x256A, 0x5341, 0x5345)

    def __init__(self):
        self.idx = index('big5')
        self.back = None

    def decode(self, data):
        st = {'lead': 0}
        idx = self.idx

        def h(b, give):
            if b is None:
                if st['lead']:
                    st['lead'] = 0
                    return 'error'
                return 'finished'
            if st['lead']:
                lead = st['lead']
                st['lead'] = 0
                pointer = None
                offset = 0x40 if b < 0x7F else 0x62
                if 0x40 <= b <= 0x7E or 0xA1 <= b <= 0xFE:
                    pointer = (lead - 0x81) * 157 + (b - offset)
                if pointer in self.PAIRS:
                    return list(self.PAIRS[pointer])
                cp = None if pointer is None else idx.get(pointer)
                if cp is not None:
                    return [cp]
                if _ascii(b):
                    give.append(b)
                return 'error'
            if _ascii(b):
                return [b]
            if 0x81 <= b <= 0xFE:
                st['lead'] = b
                return None
            return 'error'
        return _run(h, data)

    def encode_cp(self, cp):
        if cp < 0x80:
            return bytes([cp])
        if self.back is None:
            low = (0xA1 - 0x81) * 157
            self.back = _first_pointers(self.idx, lambda p: p < low)
            for p in sorted(self.idx):
                if p >= low and self.idx[p] in self.LAST:
                    self.back[self.idx[p]] = p
        pointer = self.back.get(cp)
        if pointer is None:
            return None
        lead = pointer // 157 + 0x81
        trail = pointer % 157
        offset = 0x40 if trail < 0x3F else 0x62
        return bytes([lead, trail + offset])


class EucKr:
    def __init__(self):
        self.idx = index('euc-kr')
        self.back = None

    def decode(self, data):
        st = {'lead': 0}
        idx = self.idx

        def h(b, give):
            if b is None:
                if st['lead']:
                    st['lead'] = 0
                    return 'error'
                return 'finished'
            if st['lead']:
                lead = st['lead']
                st['lead'] = 0
                pointer = None
                if 0x41 <= b <= 0xFE:
                    pointer = (lead - 0x81) * 190 + (b - 0x41)
                cp = None if pointer is None else idx.get(pointer)
                if cp is not None:
                    return [cp]
                if _ascii(b):
                    give.append(b)
                return 'error'
            if _ascii(b):
                return [b]
            if 0x81 <= b <= 0xFE:
                st['lead'] = b
                return None
            return 'error'
        return _run(h, data)

    def encode_cp(self, cp):
        if cp < 0x80:
            return bytes([cp])
        if self.back is None:
            self.back = _first_pointers(self.idx)
        pointer = self.back.get(cp)
        if pointer is None:
            return None
        return bytes([pointer // 190 + 0x81, pointer % 190 + 0x41])


def codec(id_):
    return {
        'shift_jis': ShiftJis, 'euc-jp': EucJp, 'iso-2022-jp': Iso2022Jp,
        'gbk': lambda: Gb18030(gbk=True), 'gb18030': Gb18030, 'big5': Big5, 'euc-kr': EucKr,
    }[id_]()


IDS = ('shift_jis', 'euc-jp', 'iso-2022-jp', 'gbk', 'gb18030', 'big5', 'euc-kr')


def decode(c, data):
    """(code points, error units)"""
    o = c.decode(bytes(data))
    return o.cps, o.units


def encoder(c):
    return c.encoder() if hasattr(c, 'encoder') else _StatelessEncoder(c)


def encode(c, cps):
    """(bytes, the code points it can't hold): the bytes of the ones it holds, as the encoder
    writes them around the others"""
    e = encoder(c)
    out = bytearray()
    bad = []
    for cp in cps:
        b, ok, _ = e.step(cp)
        out += b
        if not ok:
            bad.append(cp)
    out += e.finish()
    return bytes(out), bad


# ---- Python's error handlers on these codecs (the op oracle: replace, backslashreplace,
# xmlcharrefreplace, strict, and encoding-oracle.py's recorder) ------------------------------------

def py_decode(c, name, data, errors):
    """The text, each error unit given to the handler as a UnicodeDecodeError"""
    import codecs
    handler = codecs.lookup_error(errors)
    data = bytes(data)
    parts = []
    for ev in c.decode(data).events:
        if isinstance(ev, tuple):
            rep_, _ = handler(UnicodeDecodeError(name, data, ev[0], ev[1], 'invalid'))
            parts.append(rep_)
        else:
            parts.append(chr(ev))
    return ''.join(parts)


def py_encode(c, name, text, errors):
    """The bytes; a code point the encoder can't hold goes to the handler as a UnicodeEncodeError
    (its object holds the code point the standard reports: ISO-2022-JP's U+FFFD for 0E, 0F, 1B),
    and the handler's text goes through the encoder"""
    import codecs
    handler = codecs.lookup_error(errors)
    e = encoder(c)
    out = bytearray()
    for i, ch in enumerate(text):
        b, ok, reported = e.step(ord(ch))
        out += b
        if ok:
            continue
        obj = text if reported == ord(ch) else text[:i] + chr(reported) + text[i + 1:]
        rep_, _ = handler(UnicodeEncodeError(name, obj, i, i + 1, "the encoding can't hold it"))
        if isinstance(rep_, bytes):
            out += rep_
            continue
        for r in rep_:
            rb, rok, _ = e.step(ord(r))
            assert rok, 'a replacement it cannot hold'
            out += rb
    out += e.finish()
    return bytes(out)
