#!/usr/bin/env python3
"""Reproduce the UUID vectors and scenarios with Python 3.11's standard library."""

import argparse
from datetime import datetime, timedelta, timezone
import hashlib
import json
from pathlib import Path
import struct
import uuid


ROOT = Path(__file__).resolve().parents[2] / "src-shared" / "ops"
SOURCE = "scripts/bitsmixer/uuid-oracle.py"
MAKE = "generate.uuid.make"
READ = "analyse.uuid.read"
NOW = "date.clock.now"
PIN = "record.path.text"
HEX = "encode.hex.encode"
DECODE = "text.encoding.decode"
ENCODE = "text.encoding.encode"
SEED = bytes(range(16)).hex()
CLOCK = "2022-02-22T14:22:22-05:00"
UTC = "2022-02-22T19:22:22Z"
REGISTRY = uuid.UUID("{FDD39AD0-238F-46AF-ADB4-6C85480369C7}")
NAME = "www.example.com"
GREGORIAN = datetime(1582, 10, 15, tzinfo=timezone.utc)
UNIX = datetime(1970, 1, 1, tzinfo=timezone.utc)
LOW62 = (1 << 62) - 1

# RFC 9562 Appendix A.1–A.6 and Appendix B.1–B.2. The Nil and Max definitions are in §5.9–5.10.
RFC = [
    ("A.1", "c232ab00-9414-11ec-b3c8-9f6bdeced846"),
    ("A.2", "5df41881-3aed-3515-88a7-2f4a814cf09e"),
    ("A.3", "919108f7-52d1-4320-9bac-f847db4148a8"),
    ("A.4", "2ed6657d-e927-568b-95e1-2665a8aea6a2"),
    ("A.5", "1ec9414c-232a-6b00-b3c8-9f6bdeced846"),
    ("A.6", "017f22e2-79b0-7cc3-98c4-dc0c0c07398f"),
    ("B.1", "2489e9ad-2ee2-8e00-8ec9-32d5f69181c0"),
    ("B.2", "5c146b14-3c52-8afd-938a-375d0df1fbf6"),
    ("5.9", "00000000-0000-0000-0000-000000000000"),
    ("5.10", "ffffffff-ffff-ffff-ffff-ffffffffffff"),
]

XOF = ROOT / "hash/blake3/vectors/uuid-seed.json"
IV = [0x6A09E667, 0xBB67AE85, 0x3C6EF372, 0xA54FF53A,
      0x510E527F, 0x9B05688C, 0x1F83D9AB, 0x5BE0CD19]
PERMUTE = (2, 6, 3, 10, 7, 0, 4, 13, 1, 11, 12, 5, 9, 14, 15, 8)
LANES = ((0, 4, 8, 12), (1, 5, 9, 13), (2, 6, 10, 14), (3, 7, 11, 15),
         (0, 5, 10, 15), (1, 6, 11, 12), (2, 7, 8, 13), (3, 4, 9, 14))
WORD = 0xFFFFFFFF
CHUNK_START_END, ROOT_FLAG, KEYED, DERIVE_CONTEXT, DERIVE_MATERIAL = 3, 8, 16, 32, 64

# BLAKE3-team/BLAKE3 test_vectors/test_vectors.json, 131 output bytes for every input up to 64.
PUBLISHED_XOF = {
    (0, "hash"): (
        "af1349b9f5f9a1a6a0404dea36dcc9499bcb25c9adc112b7cc9a93cae41f3262e00f03e7b69a"
        "f26b7faaf09fcd333050338ddfe085b8cc869ca98b206c08243a26f5487789e8f660afe6c99e"
        "f9e0c52b92e7393024a80459cf91f476f9ffdbda7001c22e159b402631f277ca96f2defdf107"
        "8282314e763699a31c5363165421cce14d"
    ),
    (0, "keyed"): (
        "92b2b75604ed3c761f9d6f62392c8a9227ad0ea3f09573e783f1498a4ed60d26b18171a2f22a"
        "4b94822c701f107153dba24918c4bae4d2945c20ece13387627d3b73cbf97b797d5e59948c7e"
        "f788f54372df45e45e4293c7dc18c1d41144a9758be58960856be1eabbe22c2653190de560ca"
        "3b2ac4aa692a9210694254c371e851bc8f"
    ),
    (0, "derive"): (
        "2cc39783c223154fea8dfb7c1b1660f2ac2dcbd1c1de8277b0b0dd39b7e50d7d905630c8be29"
        "0dfcf3e6842f13bddd573c098c3f17361f1f206b8cad9d088aa4a3f746752c6b0ce6a83b0da8"
        "1d59649257cdf8eb3e9f7d4998e41021fac119deefb896224ac99f860011f73609e6e0e4540f"
        "93b273e56547dfd3aa1a035ba6689d89a0"
    ),
    (1, "hash"): (
        "2d3adedff11b61f14c886e35afa036736dcd87a74d27b5c1510225d0f592e213c3a6cb8bf623"
        "e20cdb535f8d1a5ffb86342d9c0b64aca3bce1d31f60adfa137b358ad4d79f97b47c3d5e79f1"
        "79df87a3b9776ef8325f8329886ba42f07fb138bb502f4081cbcec3195c5871e6c23e2cc97d3"
        "c69a613eba131e5f1351f3f1da786545e5"
    ),
    (1, "keyed"): (
        "6d7878dfff2f485635d39013278ae14f1454b8c0a3a2d34bc1ab38228a80c95b6568c0490609"
        "413006fbd428eb3fd14e7756d90f73a4725fad147f7bf70fd61c4e0cf7074885e92b0e3f1259"
        "78b4154986d4fb202a3f331a3fb6cf349a3a70e49990f98fe4289761c8602c4e6ab1138d31d3"
        "b62218078b2f3ba9a88e1d08d0dd4cea11"
    ),
    (1, "derive"): (
        "b3e2e340a117a499c6cf2398a19ee0d29cca2bb7404c73063382693bf66cb06c5827b91bf889"
        "b6b97c5477f535361caefca0b5d8c4746441c57617111933158950670f9aa8a05d791daae10a"
        "c683cbef8faf897c84e6114a59d2173c3f417023a35d6983f2c7dfa57e7fc559ad751dbfb9ff"
        "ab39c2ef8c4aafebc9ae973a64f0c76551"
    ),
    (2, "hash"): (
        "7b7015bb92cf0b318037702a6cdd81dee41224f734684c2c122cd6359cb1ee63d8386b22e2dd"
        "c05836b7c1bb693d92af006deb5ffbc4c70fb44d0195d0c6f252faac61659ef86523aa16517f"
        "87cb5f1340e723756ab65efb2f91964e14391de2a432263a6faf1d146937b35a33621c12d00b"
        "e8223a7f1919cec0acd12097ff3ab00ab1"
    ),
    (2, "keyed"): (
        "5392ddae0e0a69d5f40160462cbd9bd889375082ff224ac9c758802b7a6fd20a9ffbf7efd13e"
        "989a6c246f96d3a96b9d279f2c4e63fb0bdff633957acf50ee1a5f658be144bab0f6f16500de"
        "e4aa5967fc2c586d85a04caddec90fffb7633f46a60786024353b9e5cebe277fcd9514217fee"
        "2267dcda8f7b31697b7c54fab6a939bf8f"
    ),
    (2, "derive"): (
        "1f166565a7df0098ee65922d7fea425fb18b9943f19d6161e2d17939356168e6daa59cae1989"
        "2b2d54f6fc9f475d26031fd1c22ae0a3e8ef7bdb23f452a15e0027629d2e867b1bb1e6ab21c7"
        "1297377750826c404dfccc2406bd57a83775f89e0b075e59a7732326715ef912078e213944f4"
        "90ad68037557518b79c0086de6d6f6cdd2"
    ),
    (3, "hash"): (
        "e1be4d7a8ab5560aa4199eea339849ba8e293d55ca0a81006726d184519e647f5b49b82f805a"
        "538c68915c1ae8035c900fd1d4b13902920fd05e1450822f36de9454b7e9996de4900c8e7235"
        "12883f93f4345f8a58bfe64ee38d3ad71ab027765d25cdd0e448328a8e7a683b9a6af8b0af94"
        "fa09010d9186890b096a08471e4230a134"
    ),
    (3, "keyed"): (
        "39e67b76b5a007d4921969779fe666da67b5213b096084ab674742f0d5ec62b9b9142d0fab08"
        "e1b161efdbb28d18afc64d8f72160c958e53a950cdecf91c1a1bbab1a9c0f01def762a77e2e8"
        "545d4dec241e98a89b6db2e9a5b070fc110caae2622690bd7b76c02ab60750a3ea75426a6bb8"
        "803c370ffe465f07fb57def95df772c39f"
    ),
    (3, "derive"): (
        "440aba35cb006b61fc17c0529255de438efc06a8c9ebf3f2ddac3b5a86705797f27e2e914574"
        "f4d87ec04c379e12789eccbfbc15892626042707802dbe4e97c3ff59dca80c1e54246b6d0551"
        "54f7348a39b7d098b2b4824ebe90e104e763b2a447512132cede16243484a55a4e40a8579003"
        "8bb0dcf762e8c053cabae41bbe22a5bff7"
    ),
    (4, "hash"): (
        "f30f5ab28fe047904037f77b6da4fea1e27241c5d132638d8bedce9d40494f328f603ba45644"
        "53e06cdcee6cbe728a4519bbe6f0d41e8a14b5b225174a566dbfa61b56afb1e452dc08c804f8"
        "c3143c9e2cc4a31bb738bf8c1917b55830c6e65797211701dc0b98daa1faeaa6ee9e56ab606c"
        "e03a1a881e8f14e87a4acf4646272cfd12"
    ),
    (4, "keyed"): (
        "7671dde590c95d5ac9616651ff5aa0a27bee5913a348e053b8aa9108917fe070116c0acff3f0"
        "d1fa97ab38d813fd46506089118147d83393019b068a55d646251ecf81105f798d76a10ae413"
        "f3d925787d6216a7eb444e510fd56916f1d753a5544ecf0072134a146b2615b42f50c179f56b"
        "8fae0788008e3e27c67482349e249cb86a"
    ),
    (4, "derive"): (
        "f46085c8190d69022369ce1a18880e9b369c135eb93f3c63550d3e7630e91060fbd7d8f4258b"
        "ec9da4e05044f88b91944f7cab317a2f0c18279629a3867fad0662c9ad4d42c6f27e5b124da1"
        "7c8c4f3a94a025ba5d1b623686c6099d202a7317a82e3d95dae46a87de0555d727a5df55de44"
        "dab799a20dffe239594d6e99ed17950910"
    ),
    (5, "hash"): (
        "b40b44dfd97e7a84a996a91af8b85188c66c126940ba7aad2e7ae6b385402aa2ebcfdac6c5d3"
        "2c31209e1f81a454751280db64942ce395104e1e4eaca62607de1c2ca748251754ea5bbe8c20"
        "150e7f47efd57012c63b3c6a6632dc1c7cd15f3e1c999904037d60fac2eb9397f2adbe458d7f"
        "264e64f1e73aa927b30988e2aed2f03620"
    ),
    (5, "keyed"): (
        "73ac69eecf286894d8102018a6fc729f4b1f4247d3703f69bdc6a5fe3e0c84616ab199d1f2f3"
        "e53bffb17f0a2209fe8b4f7d4c7bae59c2bc7d01f1ff94c67588cc6b38fa6024886f2c078bfe"
        "09b5d9e6584cd6c521c3bb52f4de7687b37117a2dbbec0d59e92fa9a8cc3240d4432f91757aa"
        "bcae03e87431dac003e7d73574bfdd8218"
    ),
    (5, "derive"): (
        "1f24eda69dbcb752847ec3ebb5dd42836d86e58500c7c98d906ecd82ed9ae47f6f48a3f67e4e"
        "43329c9a89b1ca526b9b35cbf7d25c1e353baffb590fd79be58ddb6c711f1a6b60e98620b851"
        "c688670412fcb0435657ba6b638d21f0f2a04f2f6b0bd8834837b10e438d5f4c7c2c71299cf7"
        "586ea9144ed09253d51f8f54dd6bff719d"
    ),
    (6, "hash"): (
        "06c4e8ffb6872fad96f9aaca5eee1553eb62aed0ad7198cef42e87f6a616c844611a30c4e4f3"
        "7fe2fe23c0883cde5cf7059d88b657c7ed2087e3d210925ede716435d6d5d82597a1e52b9553"
        "919e804f5656278bd739880692c94bff2824d8e0b48cac1d24682699e4883389dc4f2faa2eb3"
        "b4db6e39debd5061ff3609916f3e07529a"
    ),
    (6, "keyed"): (
        "82d3199d0013035682cc7f2a399d4c212544376a839aa863a0f4c91220ca7a6dc2ffb3aa05f2"
        "631f0fa9ac19b6e97eb7e6669e5ec254799350c8b8d189e8807800842a5383c4d907c932f344"
        "90aaf00064de8cdb157357bde37c1504d2960034930887603abc5ccb9f5247f79224baff6120"
        "a3c622a46d7b1bcaee02c5025460941256"
    ),
    (6, "derive"): (
        "be96b30b37919fe4379dfbe752ae77b4f7e2ab92f7ff27435f76f2f065f6a5f435ae01a1d14b"
        "d5a6b3b69d8cbd35f0b01ef2173ff6f9b640ca0bd4748efa398bf9a9c0acd6a66d9332fdc9b4"
        "7ffe28ba7ab6090c26747b85f4fab22f936b71eb3f64613d8bd9dfabe9bb68da19de78321b48"
        "1e5297df9e40ec8a3d662f3e1479c65de0"
    ),
    (7, "hash"): (
        "3f8770f387faad08faa9d8414e9f449ac68e6ff0417f673f602a646a891419fe66036ef6e6d1"
        "a8f54baa9fed1fc11c77cfb9cff65bae915045027046ebe0c01bf5a941f3bb0f73791d3fc0b8"
        "4370f9f30af0cd5b0fc334dd61f70feb60dad785f070fef1f343ed933b49a5ca0d16a503f599"
        "a365a4296739248b28d1a20b0e2cc8975c"
    ),
    (7, "keyed"): (
        "af0a7ec382aedc0cfd626e49e7628bc7a353a4cb108855541a5651bf64fbb28a7c5035ba0f48"
        "a9c73dabb2be0533d02e8fd5d0d5639a18b2803ba6bf527e1d145d5fd6406c437b79bcaad6c7"
        "bdf1cf4bd56a893c3eb9510335a7a798548c6753f74617bede88bef924ba4b334f8852476d90"
        "b26c5dc4c3668a2519266a562c6c8034a6"
    ),
    (7, "derive"): (
        "dc3b6485f9d94935329442916b0d059685ba815a1fa2a14107217453a7fc9f0e66266db2ea7c"
        "96843f9d8208e600a73f7f45b2f55b9e6d6a7ccf05daae63a3fdd10b25ac0bd2e224ce8291f8"
        "8c05976d575df998477db86fb2cfbbf91725d62cb57acfeb3c2d973b89b503c2b60dde85a780"
        "2b69dc1ac2007d5623cbea8cbfb6b181f5"
    ),
    (8, "hash"): (
        "2351207d04fc16ade43ccab08600939c7c1fa70a5c0aaca76063d04c3228eaeb725d6d46ceed"
        "8f785ab9f2f9b06acfe398c6699c6129da084cb531177445a682894f9685eaf836999221d17c"
        "9a64a3a057000524cd2823986db378b074290a1a9b93a22e135ed2c14c7e20c6d045cd00b903"
        "400374126676ea78874d79f2dd7883cf5c"
    ),
    (8, "keyed"): (
        "be2f5495c61cba1bb348a34948c004045e3bd4dae8f0fe82bf44d0da245a060048eb5e68ce6d"
        "ea1eb0229e144f578b3aa7e9f4f85febd135df8525e6fe40c6f0340d13dd09b255ccd5112a94"
        "238f2be3c0b5b7ecde06580426a93e0708555a265305abf86d874e34b4995b788e37a823491f"
        "25127a502fe0704baa6bfdf04e76c13276"
    ),
    (8, "derive"): (
        "2b166978cef14d9d438046c720519d8b1cad707e199746f1562d0c87fbd32940f0e2545a9669"
        "3a66654225ebbaac76d093bfa9cd8f525a53acb92a861a98c42e7d1c4ae82e68ab691d510012"
        "edd2a728f98cd4794ef757e94d6546961b4f280a51aac339cc95b64a92b83cc3f26d8af8dfb4"
        "c091c240acdb4d47728d23e7148720ef04"
    ),
    (63, "hash"): (
        "e9bc37a594daad83be9470df7f7b3798297c3d834ce80ba85d6e207627b7db7b1197012b1e7d"
        "9af4d7cb7bdd1f3bb49a90a9b5dec3ea2bbc6eaebce77f4e470cbf4687093b5352f04e4a4570"
        "fba233164e6acc36900e35d185886a827f7ea9bdc1e5c3ce88b095a200e62c10c043b3e9bc6c"
        "b9b6ac4dfa51794b02ace9f98779040755"
    ),
    (63, "keyed"): (
        "bb1eb5d4afa793c1ebdd9fb08def6c36d10096986ae0cfe148cd101170ce37aea05a63d74a84"
        "0aecd514f654f080e51ac50fd617d22610d91780fe6b07a26b0847abb38291058c97474ef6dd"
        "d190d30fc318185c09ca1589d2024f0a6f16d45f11678377483fa5c005b2a107cb9943e5da63"
        "4e7046855eaa888663de55d6471371d55d"
    ),
    (63, "derive"): (
        "b6451e30b953c206e34644c6803724e9d2725e0893039cfc49584f991f451af3b89e8ff572d3"
        "da4f4022199b9563b9d70ebb616efff0763e9abec71b550f1371e233319c4c4e74da936ba8e5"
        "bbb29a598e007a0bbfa929c99738ca2cc098d59134d11ff300c39f82e2fce9f7f0fa26645950"
        "3f64ab9913befc65fddc474f6dc1c67669"
    ),
    (64, "hash"): (
        "4eed7141ea4a5cd4b788606bd23f46e212af9cacebacdc7d1f4c6dc7f2511b98fc9cc56cb831"
        "ffe33ea8e7e1d1df09b26efd2767670066aa82d023b1dfe8ab1b2b7fbb5b97592d46ffe3e05a"
        "6a9b592e2949c74160e4674301bc3f97e04903f8c6cf95b863174c33228924cdef7ae47559b1"
        "0b294acd660666c4538833582b43f82d74"
    ),
    (64, "keyed"): (
        "ba8ced36f327700d213f120b1a207a3b8c04330528586f414d09f2f7d9ccb7e68244c26010af"
        "c3f762615bbac552a1ca909e67c83e2fd5478cf46b9e811efccc93f77a21b17a152ebaca1695"
        "733fdb086e23cd0eb48c41c034d52523fc21236e5d8c9255306e48d52ba40b4dac24256460d5"
        "6573d1312319afcf3ed39d72d0bfc69acb"
    ),
    (64, "derive"): (
        "a5c4a7053fa86b64746d4bb688d06ad1f02a18fce9afd3e818fefaa7126bf73e9b9493a9befe"
        "be0bf0c9509fb3105cfa0e262cde141aa8e3f2c2f77890bb64a4cca96922a21ead111f6338ad"
        "5244f2c15c44cb595443ac2ac294231e31be4a4307d0a91e874d36fc9852aeb1265c09b6e0cd"
        "a7c37ef686fbbcab97e8ff66718be048bb"
    ),
}


def rotate_right(word, shift):
    return ((word >> shift) | (word << (32 - shift))) & WORD


def compress_block(key, message, counter, length, flags):
    state = list(key) + IV[:4] + [counter & WORD, counter >> 32, length, flags]
    for _ in range(7):
        for i, (a, b, c, d) in enumerate(LANES):
            state[a] = (state[a] + state[b] + message[2 * i]) & WORD
            state[d] = rotate_right(state[d] ^ state[a], 16)
            state[c] = (state[c] + state[d]) & WORD
            state[b] = rotate_right(state[b] ^ state[c], 12)
            state[a] = (state[a] + state[b] + message[2 * i + 1]) & WORD
            state[d] = rotate_right(state[d] ^ state[a], 8)
            state[c] = (state[c] + state[d]) & WORD
            state[b] = rotate_right(state[b] ^ state[c], 7)
        message = [message[i] for i in PERMUTE]
    words = [state[i] ^ state[i + 8] for i in range(8)]
    words.extend(state[i + 8] ^ key[i] for i in range(8))
    return struct.pack("<16I", *words)


def blake3_xof(source, length, key=IV, flags=0):
    """Hash a single input block and expand the root to the requested byte length."""
    assert len(source) <= 64
    block = struct.unpack("<16I", source.ljust(64, b"\0"))
    flags |= CHUNK_START_END | ROOT_FLAG
    return b"".join(compress_block(key, block, counter, len(source), flags)
                    for counter in range((length + 63) // 64))[:length]


def stream():
    key = struct.unpack("<8I", b"whats the Elvish word for friend")
    context = b"BLAKE3 2019-12-27 16:29:52 test vectors context"
    derived = struct.unpack("<8I", blake3_xof(context, 32, flags=DERIVE_CONTEXT))
    modes = {"hash": (IV, 0), "keyed": (key, KEYED), "derive": (derived, DERIVE_MATERIAL)}
    for (length, mode), want in PUBLISHED_XOF.items():
        got = blake3_xof(bytes(range(length)), 131, *modes[mode])
        assert got.hex() == want, (length, mode)
    fixture, = json.loads(XOF.read_bytes())["cases"]
    assert fixture["in"]["in"]["hex"] == SEED
    assert fixture["params"]["length"] == 128
    raw = blake3_xof(bytes.fromhex(SEED), 128)
    assert raw.hex() == fixture["out"]["out"]["hex"]
    return raw


def v1(ticks, seq, node):
    return uuid.UUID(fields=(ticks & 0xFFFFFFFF, (ticks >> 32) & 0xFFFF, ticks >> 48,
                             seq >> 8, seq & 0xFF, node), version=1)


def v6(ticks, seq, node):
    return uuid.UUID(int=((ticks >> 12) << 80) | (6 << 76) | ((ticks & 0xFFF) << 64)
                     | (2 << 62) | (seq << 48) | node)


def v7(ms, random):
    return uuid.UUID(int=(ms << 80) | (7 << 76) | ((random >> 62) << 64)
                     | (2 << 62) | (random & LOW62))


def payload(u, time=False):
    high = 0 if time else (u.int >> 80) << 12
    return ((high | ((u.int >> 64) & 0xFFF)) << 62) | (u.int & LOW62)


def at(value, epoch, units):
    seconds, fraction = divmod(value, units)
    stamp = (epoch + timedelta(seconds=seconds)).isoformat()[:-6]
    suffix = f".{fraction:0{len(str(units)) - 1}d}".rstrip("0") if fraction else ""
    return stamp + suffix + "Z"


def analyse(raw, microsoft=False):
    parsed = uuid.UUID(raw.strip().lower())
    u = uuid.UUID(bytes_le=parsed.bytes) if microsoft else parsed
    kind = {uuid.RESERVED_NCS: "NCS", uuid.RFC_4122: "RFC 9562",
            uuid.RESERVED_MICROSOFT: "Microsoft", uuid.RESERVED_FUTURE: "reserved"}[u.variant]
    version = "Nil" if u.int == 0 else "Max" if u.int == (1 << 128) - 1 else u.version
    fields = {"canonical": str(u), "variant": kind, "bytes": u.hex, "version": version}
    if version in (1, 6):
        ticks = u.time if version == 1 else (u.int >> 80) << 12 | ((u.int >> 64) & 0xFFF)
        node = u.node.to_bytes(6, "big")
        fields.update(time=at(ticks, GREGORIAN, 10_000_000), clockSequence=u.clock_seq,
                      node=node.hex(":"), randomNode=bool(node[0] & 1))
    elif version in (3, 5):
        fields.update(hash="MD5" if version == 3 else "SHA-1",
                      name="The name cannot be recovered from the UUID")
    elif version == 4:
        fields["randomBits"] = f"{payload(u):031x}"
    elif version == 7:
        fields.update(time=at(u.int >> 80, UNIX, 1_000), randomBits=f"{payload(u, True):019x}")
    elif version == 8:
        fields["customBits"] = f"{payload(u):031x}"
    return fields


def tree(fields):
    return {"tree": {"object": [[k, {"number": str(v)} if type(v) is int else v]
                                for k, v in fields.items()]}}


def text(value):
    return {"text": value}


def accepted(name, out, params=None, inputs=None):
    return dict(name=name, params=params or {}, **{"in": inputs or {}}, out={"out": out})


def refused(name, op, key, *, params=None, raw=None, values=None):
    error = {"key": f"{op}.errors.{key}"}
    if values:
        error["values"] = values
    return dict(name=name, params=params or {}, **{"in": {"in": text(raw)} if raw is not None else {}},
                error=error)


def verify_rfc():
    for (section, canonical), expected in zip(RFC, [
        v1(0x1EC9414C232AB00, 0x33C8, 0x9F6BDECED846),
        uuid.uuid3(uuid.NAMESPACE_DNS, NAME),
        uuid.UUID(hex="919108f752d133205bacf847db4148a8", version=4),
        uuid.uuid5(uuid.NAMESPACE_DNS, NAME),
        v6(0x1EC9414C232AB00, 0x33C8, 0x9F6BDECED846),
        v7(0x017F22E279B0, (0xCC3 << 62) | 0x18C4DC0C0C07398F),
        uuid.UUID(int=(0x2489E9AD2EE2 << 80) | (8 << 76) | (0xE00 << 64)
                      | (2 << 62) | 0x0EC932D5F69181C0),
        uuid.UUID(int=(0x5C146B143C52 << 80) | (8 << 76) | (0xAFD << 64)
                      | (2 << 62) | 0x138A375D0DF1FBF6),
        uuid.UUID(int=0), uuid.UUID(int=(1 << 128) - 1),
    ]):
        assert str(expected) == canonical, section


def generation(xof):
    seq = int.from_bytes(xof[:2], "big") & 0x3FFF
    node = int.from_bytes(xof[2:8], "big") | (1 << 40)
    ticks = uuid.UUID(RFC[0][1]).time
    window = 0x017F22E279B0
    random = payload(uuid.UUID(bytes=xof[:16]), True)
    cases = []

    def add(title, value, raw=None, **params):
        case = accepted(title, text(str(value)), params)
        if raw is not None:
            case["out"]["bytes"] = {"hex": raw.hex()}
        cases.append(case)

    def fail(name, key, **params):
        cases.append(refused(name, MAKE, key, params=params))

    for version, constructor in ((1, v1), (6, v6)):
        add(f"Version {version} steps in 100 ns ticks at the RFC instant",
            "\n".join(str(constructor(ticks + i, seq, node)) for i in range(3)),
            version=f"v{version}", seed=SEED, time=CLOCK, count=3)
        last_tick = (1 << 60) - 1
        last_time = at(last_tick, GREGORIAN, 10_000_000)
        add(f"Version {version} at its last tick", constructor(last_tick, seq, node),
            version=f"v{version}", seed=SEED, time=last_time)
        fail(f"Version {version} count exceeds the timestamp field", "timeRange",
             version=f"v{version}", seed=SEED, time=last_time, count=2)
    for version, section, constructor in (("v3", "A.2", uuid.uuid3), ("v5", "A.4", uuid.uuid5)):
        add(f"RFC 9562 {section} DNS name", constructor(uuid.NAMESPACE_DNS, NAME),
            version=version, name={"text": NAME})
        for label, ns in [("URL", uuid.NAMESPACE_URL), ("OID", uuid.NAMESPACE_OID),
                          ("X.500", uuid.NAMESPACE_X500), (str(REGISTRY), REGISTRY)]:
            add(f"{version} namespace {label}", constructor(ns, "café"), version=version,
                namespaceId=label, name={"text": "café"})
    raw_name = bytes.fromhex("ff002e")
    add("A name can contain arbitrary bytes",
        uuid.UUID(bytes=hashlib.sha1(REGISTRY.bytes + raw_name).digest()[:16], version=5),
        version="v5", namespaceId=str(REGISTRY), name={"hex": raw_name.hex()})
    first4 = uuid.UUID(bytes=xof[:16], version=4)
    first_three = [uuid.UUID(bytes=xof[i:i + 16], version=4) for i in (0, 16, 32)]
    rfc_v5 = uuid.uuid5(uuid.NAMESPACE_DNS, NAME)
    for order, attr in (("rfc", "bytes"), ("microsoft", "bytes_le")):
        add(f"Three version 4 UUIDs as {order} bytes", "\n".join(map(str, first_three)),
            b"".join(getattr(u, attr) for u in first_three), seed=SEED, count=3, byteOrder=order)
        add(f"RFC 9562 A.4 in {order} byte order", "\n".join([str(rfc_v5)] * 3),
            getattr(rfc_v5, attr) * 3, version="v5", name={"text": NAME}, count=3, byteOrder=order)
    for form, spelling in (("canonical", str(first4)), ("uppercase", str(first4).upper()),
                           ("braced", "{" + str(first4) + "}"), ("urn", first4.urn), ("hex", first4.hex)):
        add(f"Version 4 in {form} form", spelling, form=form, seed=SEED.upper())
    # Eight UUIDs traverse two XOF output blocks. Python 3.11 only sets version bits for 1–5.
    for version in (4, 8):
        blocks = [uuid.UUID(bytes=xof[i:i + 16], version=4) for i in range(0, len(xof), 16)]
        if version == 8:
            blocks = [uuid.UUID(int=u.int ^ (12 << 76)) for u in blocks]
        add(f"Version {version} traverses two XOF blocks", "\n".join(map(str, blocks)),
            version=f"v{version}", count=len(blocks), seed=SEED)
    batch = [str(v7(window, random + i)) for i in range(1000)]
    assert all(a < b for a, b in zip(batch, batch[1:]))
    assert {uuid.UUID(item).int >> 80 for item in batch} == {window}
    digest = hashlib.sha256("\n".join(batch).encode()).hexdigest()
    cases.append(accepted("One thousand strictly increasing UUIDs in one millisecond",
                          {"sha256": digest}, dict(version="v7", seed=SEED, time=CLOCK, count=1000)))
    add("First UUID in the RFC millisecond", v7(window, random), version="v7", seed=SEED, time=CLOCK)
    add("Nil has all bits clear", RFC[-2][1], version="nil")
    add("Max has all bits set", RFC[-1][1], version="max")
    length_limit = "\n".join(["urn:uuid:" + RFC[-1][1]] * 100_000)
    cases.append(accepted("One hundred thousand URNs fit the output budget",
                          {"sha256": hashlib.sha256(length_limit.encode()).hexdigest()},
                          dict(version="max", count=100_000, form="urn")))

    fail("The default seed is empty", "emptySeed")
    fail("A short seed is refused", "seedLength", seed="00")
    fail("A seed is hexadecimal", "seedCharacter", seed="g" + SEED[1:])
    fail("A time-based UUID needs a time", "emptyTime", version="v7", seed=SEED)
    fail("A civil time lacks the required offset", "timeOffset", version="v1", time=UTC[:-1], seed=SEED)
    fail("Gregorian timestamps require 100 ns alignment", "timePrecision",
         version="v6", time="2022-02-22T19:22:22.000000001Z", seed=SEED)
    fail("UNIX timestamps require millisecond alignment", "v7Precision",
         version="v7", time="2022-02-22T19:22:22.0001Z", seed=SEED)
    fail("Subnanosecond input exceeds the UUID field resolution", "v7Precision",
         version="v7", time="2022-02-22T19:22:22.0000000001Z", seed=SEED)
    fail("A date before the Gregorian epoch is refused", "timeRange",
         version="v1", time="1582-10-14T23:59:59.9999999Z", seed=SEED)
    fail("A date before the UNIX epoch is refused", "timeRange",
         version="v7", time="1969-12-31T23:59:59.999Z", seed=SEED)
    fail("A date after the unsigned millisecond field is refused", "timeRange",
         version="v7", time="+011000-01-01T00:00:00Z", seed=SEED)
    fail("Malformed date text is refused", "wire", version="v7", time="yesterday", seed=SEED)
    fail("A date outside the civil calendar range is refused", "range",
         version="v7", time="+300000000001-01-01T00:00:00Z", seed=SEED)
    cases.append(refused("An out-of-range calendar field is named", MAKE, "field",
                         params={"version": "v7", "seed": SEED, "time": "2022-13-01T00:00:00Z"},
                         values={"detail": "month"}))
    fail("A leap second is refused", "leapSecond", version="v7",
         time="2016-12-31T23:59:60Z", seed=SEED)
    fail("An unknown namespace is refused", "namespaceInvalid", version="v3", namespaceId="IP")
    for count in (0, 100_001):
        cases.append(refused(f"Count {count} is out of range", "engine", "paramRange",
                             params={"count": count}, values={"name": "count", "min": "1", "max": "100000"}))
    return cases


def analysis():
    cases = []
    for section, raw in RFC:
        cases.append(accepted(f"RFC 9562 {section}", tree(analyse(raw)), inputs={"in": text(raw.upper())}))
    u = uuid.UUID(RFC[5][1])
    for name, raw in [("Braced", "{" + str(u) + "}"), ("URN", u.urn.upper()),
                      ("Compact", u.hex.upper()), ("Final CRLF", str(u) + "\r\n")]:
        cases.append(accepted(name, tree(analyse(raw)), inputs={"in": text(raw)}))
    little = REGISTRY.bytes_le.hex()
    cases.append(accepted("Windows registry FolderDescriptions Personal GUID", tree(analyse(little, True)),
                          {"byteOrder": "microsoft"}, {"in": text(little)}))
    for name, raw in [("NCS", "00000000-0000-1000-0000-000000000001"),
                      ("Microsoft", "00000000-0000-4000-c000-000000000001"),
                      ("Reserved", "00000000-0000-8000-e000-000000000001"),
                      ("DCE Security version", "00000000-0000-2000-8000-000000000001"),
                      ("100 ns in Gregorian time", "00000001-0000-1000-8000-000000000001")]:
        cases.append(accepted(name, tree(analyse(raw)), inputs={"in": text(raw)}))
    for name, raw, key in [
        ("Short UUID", "0123", "length"), ("Non-hex character", u.hex[:-1] + "g", "character"),
        ("Misplaced dash", "-0" + str(u)[2:], "character"), ("Missing closing brace", "{" + str(u), "brace"),
        ("Missing opening brace", str(u) + "}", "brace"), ("Two line breaks", str(u) + "\n\n", "length"),
    ]:
        cases.append(refused(name, READ, key, raw=raw))
    return cases


def op(id_, **params):
    version = {PIN: 7, DECODE: 3, ENCODE: 2}.get(id_, 1)
    return dict(type="op", op=id_, opVersion=version, **({"params": params} if params else {}))


def input_(**value):
    return dict(type="input", value=value)


def graph(nodes, *wires):
    return dict(nodes=nodes, wires=[{"from": src, "to": dst} for src, dst in wires])


def step(name, node, value):
    return dict(name=name, request={"node": node}, expect={"outcome": "value", "out": text(value)})


def example(id_, graph_, steps):
    return dict(id=id_, source=SOURCE, graph=graph_, steps=steps)


def scenarios(xof):
    time_uuid = str(v7(0x017F22E279B0, payload(uuid.UUID(bytes=xof[:16]), True)))
    timed = graph({
        "now": op(NOW, time=UTC), "make": op(MAKE, version="v7", seed=SEED),
        "analyse": op(READ), "time": op(PIN, path="$.time"),
    }, ("now.out", "make.time"), ("make.out", "analyse.in"), ("analyse.out", "time.in"))
    timed_steps = [step("Now supplies the stored instant", "now", UTC),
                   step("Generate uses the wired instant", "make", time_uuid),
                   step("Read the same instant from the record", "time", UTC)]
    guid = graph({
        "bytes": input_(hex=REGISTRY.bytes_le.hex()), "hex": op(HEX), "text": op(DECODE),
        "analyse": op(READ, byteOrder="microsoft"), "canonical": op(PIN, path="$.canonical"),
    }, ("bytes.out", "hex.in"), ("hex.out", "text.in"), ("text.out", "analyse.in"),
        ("analyse.out", "canonical.in"))
    guid_steps = [step("Show the registry byte order as hex", "text", REGISTRY.bytes_le.hex()),
                  step("Recover the canonical GUID", "canonical", str(REGISTRY))]
    named = graph({"name": input_(text=NAME, valueType="text"), "encode": op(ENCODE),
                   "make": op(MAKE, version="v5")}, ("name.out", "encode.in"), ("encode.out", "make.name"))
    seeded = graph({"make": op(MAKE, seed=SEED, count=2)})
    rfc = graph({"uuid": input_(text=RFC[5][1], valueType="text"), "analyse": op(READ),
                 "time": op(PIN, path="$.time"), "bits": op(PIN, path="$.randomBits")},
                ("uuid.out", "analyse.in"), ("analyse.out", "time.in"), ("analyse.out", "bits.in"))
    return {
        "graphs/uuid-now.json": dict(source=SOURCE, graph=timed, steps=timed_steps),
        "graphs/uuid-registry.json": dict(source=SOURCE, graph=guid, steps=guid_steps),
        "generate/uuid/examples.json": {"$schema": "../../examples.schema.json", "examples": [
            example("dns-name", named, [step("Hash the DNS name", "make", RFC[3][1])]),
            example("seeded", seeded, [step("Read two UUIDs from the XOF", "make", "\n".join(
                str(uuid.UUID(bytes=xof[i:i + 16], version=4)) for i in (0, 16)))]),
        ]},
        "analyse/uuid/examples.json": {"$schema": "../../examples.schema.json", "examples": [
            example("version-seven", rfc, [step("Read the instant in UTC", "time", UTC),
                step("Read the 74 random bits", "bits", analyse(RFC[5][1])["randomBits"])]),
            example("guid-byte-order", guid, guid_steps),
        ]},
    }


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    mode = parser.add_mutually_exclusive_group(required=True)
    mode.add_argument("--check", action="store_true")
    mode.add_argument("--write", action="store_true")
    args = parser.parse_args()
    verify_rfc()
    xof = stream()
    generate, read = generation(xof), analysis()
    docs = scenarios(xof)
    for kind, cases in (("generate", generate), ("analyse", read)):
        docs[f"{kind}/uuid/vectors/uuid.json"] = {
            "source": f"RFC 9562 and the standard-library reference in {SOURCE}",
            "made": f"python -I -B {SOURCE} --write",
            "cases": cases,
        }
    for name, want in docs.items():
        path = ROOT / name
        if args.write:
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_text(json.dumps(want, ensure_ascii=False, indent=2) + "\n",
                            encoding="utf-8", newline="\n")
        else:
            assert json.loads(path.read_bytes()) == want, name
    print(f"{len(generate)} Generate and {len(read)} Analyse vectors, 4 examples, 2 graph scenarios")
    print(f"RFC 9562 layouts, {len(PUBLISHED_XOF)} full published BLAKE3 XOF cases, "
          "the UUID seed's 128 XOF bytes, and 1,000 monotonic UUIDs checked")


if __name__ == "__main__":
    main()
