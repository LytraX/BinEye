#!/usr/bin/env node
// Writes Fake data's lists (src-shared/cpp/bineye/fake/lists.inc) from the data headers of
// faker-cxx 4.4.1 (MIT, scripts/third-party/licenses/faker-cxx.txt): names, places, countries, the
// endings of company names and lorem ipsum. Its data only: none of its code is used or read.
//
//   node scripts/bitsmixer/gen-fake-data.mjs --source <folder> [--check]
//
// <folder> holds the four files below, from src/modules/ and include/ of that release. They aren't
// in the repository; their SHA-256 are here, and another file is refused. word_store.h isn't
// taken: a part of it comes from Wiktionary, under another license.
//
// **What a list holds, and its order, is a part of what a seed gives.** A change of lists.inc
// raises the version of generate.fake.data (check-version-bump.mjs asks for it, once it's released).
//
// What is done to the lists:
// - An entry that is there twice is kept once, at its first place. Men's and women's first names
//   are one list, but where the last names differ too (Czech -ová): there they are two pairs.
// - Two entries that a missing comma made into one string ("Rocky Mount" "Rogers") are two.
// - A first letter in lower case ("žagar") becomes a capital; two capitals at the start of a word
//   ("FLorent") one. Spaces around an entry and a comma after it go.
// - What stands after a name in brackets goes ("Дніпро (місто)"), but in Germany, whose towns are
//   called so ("Halle (Saale)").
// - Taken out, by DROP and by each country's own `drop`:
//   - what isn't an entry: a wiki page of somebody's draft among Ukraine's cities, the heading
//     "שם_ישוב" among Israel's, "Zadanie 02" (a building project) among Poland's streets,
//     "León ato" (two halves of two names) in Mexico, "Dundee" in Norway;
//   - broken letters: "D?enan", "D?enita", and an "Ömer" whose first letter has become a control
//     character;
//   - companies and products: Porsche, Ferrari, Bayer, Nike, Mercedes, Mcdonald, and the streets
//     named after Bayer's founders;
//   - what insults or reads as a word nobody wants in a table: Dick, Dicki, Cum;
//   - parts of names that are none alone: "Allah", "El din", "Abdel".
// - Street words: only those that are streets (Spain's list has flats and schools too), each
//   country's `prefixes` and `suffixes`; misspelt ones are left out with them.
// - Address formats are ours where the source has none that can be read (a street that is only a
//   number, the number twice, a word before the name that stands behind it).
//
// Countries without places (Azerbaijan, Ghana, Kazakhstan, the Maldives, Serbia, South Africa) are
// left out. Brazil has no cities in the source, which makes them from a name and an ending
// ("Silva do Sul"): so it is here too.
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { REPO } from './lib/ops.mjs';
import { parseArgs } from './lib/toolchain.mjs';

const VERSION = '4.4.1';
const FILES = {
  'company_data.h': '9e26265bb34e43a353bf91a35dd118111316541ff1856218411f97ff538d4c0c',
  'location_data.h': '1695214d519870cc525983f44566684a08a0ed5b9ffbb03fac0a463d306eba09',
  'lorem_data.h': '5176a764512fe6b7fe8c313c737e50f69215a13b11034e3930b7be38fe4d06b0',
  'person_data.h': '9e039cc058f26f44d97d30b559ddf3fb3049398fb858870319293c045f965b77',
};
const OUT = path.join(REPO, 'src-shared/cpp/bineye/fake/lists.inc');
const SPEC = path.join(REPO, 'src-shared/ops/generate/fake-data/op.json');

const DROP = new Set(
  (
    'D?enan|D?enita|Porsche|Ferrari|Bayer|Bayerová|Nike|Mercedes|Mcdonald|' +
    'Dick|Dicki|cum|Allah|El din|Abdel'
  ).split('|')
);

/**
 * The countries, by their English names, the first one first. `names` and `places` are the source's
 * prefixes. An address is one of `formats`: $f a first name, $l a last name, $n a street's name, $p
 * and $s the words before and after it, # the number, each # one of `numbers`; anything else stands
 * for itself. A name is `$f $l` where `name` says nothing.
 */
const COUNTRIES = [
  c('us', 'United States', 'english', 'usa', ['#, $l $s', '#, $f $s'], { comma: false }),
  c('al', 'Albania', 'albanian', 'albania', ['$s $f $l #', '$s $l #'], {
    suffixes: ['Rruga', 'Bulevardi', 'Sheshi'],
  }),
  c('ar', 'Argentina', 'argentinian', 'argentina', ['$n #']),
  c('au', 'Australia', 'australian', 'australia', ['# $f $s', '# $l $s'], {
    drop: /^(Estate Dr|Station St|View Rd)$/,
  }),
  c('at', 'Austria', 'austrian', 'austria', ['$n #']),
  c('by', 'Belarus', 'belarusian', 'belarus', ['$n #']),
  c('be', 'Belgium', 'belgian', ['belgium', 'belgiumDutch', 'belgiumFrench'], ['$n #']),
  c('ba', 'Bosnia and Herzegovina', 'bosnian', 'bosnia', ['$n #']),
  c('br', 'Brazil', 'brazilian', 'brazil', ['$s $f $l, #', '$s $l, #'], {
    numbers: ['##', '###', '####'],
    cityFormat: '$l $s',
  }),
  c('bg', 'Bulgaria', 'bulgarian', 'bulgaria', ['# $n']),
  c('ca', 'Canada', 'canadian', ['canadaEn', 'canadaFr'], ['# $n $s', '# $l $s'], {
    streets: 'canadaEn',
    suffixes: words('Street|Avenue|Road|Boulevard|Drive|Court|Lane|Place|Trail'),
    numbers: ['#', '##', '###', '####'],
  }),
  c('cn', 'China', 'chinese', 'china', ['# $n'], { name: '$l$f' }),
  c('hr', 'Croatia', 'croatian', 'croatia', ['$n #'], { drop: /Square$/ }),
  c('cz', 'Czechia', 'czech', 'czech', ['$n #']),
  c('dk', 'Denmark', 'danish', 'denmark', ['$n #']),
  c('ee', 'Estonia', 'estonian', 'estonia', ['$n $s #'], {
    suffixes: words('Allee|Plats|Põik|Tee|Tänav'),
    lower: true,
  }),
  c('fi', 'Finland', 'finnish', 'finland', ['$f$s #', '$l$s #']),
  c('fr', 'France', 'french', 'france', ['# $p $s'], { numbers: ['#', '##', '###'] }),
  c('de', 'Germany', 'german', 'germany', ['$n #'], {
    brackets: true,
    drop: /^(Leverkusen|Carl-Duisberg-.*|Carl-Leverkus-.*)$/,
  }),
  c('gr', 'Greece', 'greek', 'greece', ['$n #']),
  c('hu', 'Hungary', 'hungarian', 'hungary', ['$n $s #'], {
    name: '$l $f',
    drop: /^(Lajos Kossuth|Március 15\.)$/,
  }),
  c('is', 'Iceland', 'icelandic', 'iceland', ['$n #'], { byEnding: [/son$/, /dóttir$/] }),
  c('in', 'India', 'indian', 'india', ['#, $l $s', '#, $f $s'], {
    suffixes: words('Crossing|Gaon|Junction|Nagar|Nagara|Park|Puram|Road|Street|Theru|Wadi'),
    numbers: ['#', '##', '###'],
  }),
  c('ir', 'Iran', 'persian', 'iran', ['$p $n، #']),
  c('ie', 'Ireland', 'irish', 'ireland', ['# $n']),
  c('il', 'Israel', 'israelis', 'israel', ['$p $n #'], { drop: /\(שבט\)|[_+]|^נ'א/ }),
  c('it', 'Italy', 'italian', 'italy', ['$p $f $l, #', '$p $l, #'], {
    prefixes: words('Borgo|Contrada|Piazza|Strada|Via'),
  }),
  // The parts of a Japanese address by numbers: the district's part, the block and the house
  c('jp', 'Japan', 'japanese', 'japan', ['$n #-#-#'], {
    name: '$l $f',
    numbers: ['#', '##'],
    drop: / Street$/,
  }),
  c('lv', 'Latvia', 'latvian', 'latvia', ['$n #']),
  c('lb', 'Lebanon', 'lebanese', 'lebanon', ['# $n']),
  c('lt', 'Lithuania', 'lithuanian', 'lithuanian', ['$n $s #'], {
    suffixes: words('g.|pr.|al.'),
    drop: / Avenue$/,
  }),
  c('mt', 'Malta', 'maltese', 'malta', ['# $n']),
  c('mx', 'Mexico', 'mexican', 'mexico', ['$n #'], { drop: /^León ato$/ }),
  c('md', 'Moldova', 'moldovan', 'moldova', ['$n #']),
  c('mc', 'Monaco', 'monacan', 'monaco', ['# $s $l', '# $s $f $l']),
  c('nl', 'Netherlands', 'dutch', 'netherlands', ['$n #']),
  c('mk', 'North Macedonia', 'macedonian', 'macedonia', ['$n #']),
  c('no', 'Norway', 'norwegian', 'norway', ['$n #'], { drop: /^Dundee$/ }),
  c('ps', 'Palestine', 'palestinian', 'palestine', ['$s $n #'], {
    suffixes: words('Tariq|Jada|Midan|Zuqaq|Darb'),
    drop: /^Al-Mu'askar/,
  }),
  c('pl', 'Poland', 'polish', 'poland', ['$p $n #', '$p $n #/#'], {
    prefixes: ['ulica'],
    drop: /^(Aleja|Aleje|Fort|Zadanie|Batalionu) /,
  }),
  c('pt', 'Portugal', 'portuguese', 'portugal', ['$n, #'], { drop: /Negros$/ }),
  c('ro', 'Romania', 'romanian', 'romania', ['$p $n, #'], {
    prefixes: words('aleea|bulevardul|strada'),
    drop: /^(Aleea .*|CFR|Decembrie 1918)$/,
  }),
  c('ru', 'Russia', 'russian', 'russia', ['$p $n, #'], {
    prefixes: words('аллея|набережная|улица'),
  }),
  c('sk', 'Slovakia', 'slovak', 'slovakia', ['$n #']),
  c('si', 'Slovenia', 'slovenian', 'slovenia', ['$n #']),
  c('kr', 'South Korea', 'korean', 'korea', ['$n #'], { name: '$l$f' }),
  c('es', 'Spain', 'spanish', 'spain', ['$s $f $l, #', '$s $l, #'], {
    suffixes: words(
      'Avenida|Calle|Camino|Carretera|Cuesta|Glorieta|Pasaje|Paseo|Plaza|Rambla|Ronda|Senda|Travesía'
    ),
    numbers: ['#', '##', '###'],
  }),
  c('se', 'Sweden', 'swedish', 'sweden', ['$n #']),
  c('ch', 'Switzerland', 'swiss', 'switzerland', ['$n #']),
  c('sy', 'Syria', 'syrian', 'syria', ['# $n']),
  c('tr', 'Turkey', 'turkish', 'turkey', ['$n No: #']),
  // The names that go with вулиця, a feminine word: not those of a boulevard, a square or a lane
  c('ua', 'Ukraine', 'ukrainian', 'ukraine', ['$p $n, #'], {
    prefixes: ['вулиця'],
    drop: /^(Користувач:.*|Бульвар .*|Майдан .*|Крещатик)$/,
    dropStreets: /ський$/,
  }),
  c('gb', 'United Kingdom', 'english', 'unitedkingdom', ['# $f $s', '# $l $s'], {
    numbers: ['#', '##', '###'],
  }),
  c('vn', 'Vietnam', 'vietnamese', 'vietnam', ['# $n'], { name: '$l $f' }),
];

function words(text) {
  return text.split('|');
}

function c(id, title, names, places, formats, more = {}) {
  // An American address has no comma after its number; India's does
  const written = more.comma === false ? formats.map(f => f.replace('#,', '#')) : formats;
  return { id, title, names, places: [places].flat(), formats: written, ...more };
}

/** Countries under the name people know, for the source's official one; null: not a place to live */
const RENAMED = {
  'Aland Islands': 'Åland Islands',
  Antarctica: null,
  'Bonaire Sint Eustatius and Saba': 'Bonaire, Sint Eustatius and Saba',
  'Bouvet Island': null,
  'British Indian Ocean Territory (Chagos Archipelago)': null,
  'Brunei Darussalam': 'Brunei',
  Curacao: 'Curaçao',
  'Falkland Islands (Malvinas)': 'Falkland Islands',
  'French Southern Territories': null,
  'Heard Island and McDonald Islands': null,
  'Holy See (Vatican City State)': 'Vatican City',
  'Kyrgyz Republic': 'Kyrgyzstan',
  'Libyan Arab Jamahiriya': 'Libya',
  'Republic of Korea': 'South Korea',
  Reunion: 'Réunion',
  'Russian Federation': 'Russia',
  'Saint Barthelemy': 'Saint Barthélemy',
  'Sao Tome and Principe': 'São Tomé and Príncipe',
  'South Georgia and the South Sandwich Islands': null,
  'Svalbard & Jan Mayen Islands': 'Svalbard and Jan Mayen',
  'Syrian Arab Republic': 'Syria',
  'United States Minor Outlying Islands': null,
  'United States of America': 'United States',
  'Virgin Islands British': 'British Virgin Islands',
  'Virgin Islands U.S.': 'U.S. Virgin Islands',
};

// ---- the headers --------------------------------------------------------------------------------

/** The constants of a header, by name: the tokens after it, a string as { text } */
function constants(source) {
  const tokens = [];
  const token = /\/\/[^\n]*|"((?:[^"\\]|\\.)*)"|[A-Za-z_][\w:]*|\d+|[{}()[\],;=<>&.-]/g;
  for (const m of source.matchAll(token)) {
    if (m[0].startsWith('//')) continue;
    tokens.push(m[1] === undefined ? m[0] : { text: m[1].replace(/\\(.)/g, '$1') });
  }
  const found = new Map();
  for (let i = 0; i < tokens.length; i++) {
    if (tokens[i] !== 'const') continue;
    let name = '';
    let at = i + 1;
    for (let angle = 0; angle > 0 || !['=', '{', ';', '('].includes(tokens[at]); at++) {
      if (tokens[at] === '<') angle++;
      else if (tokens[at] === '>') angle--;
      else if (!angle && /^\w+$/.test(tokens[at])) name = tokens[at];
    }
    if (tokens[at] !== '=' && tokens[at] !== '{') continue;
    const body = [];
    for (let depth = 0; depth > 0 || tokens[at] !== ';'; at++) {
      if (tokens[at] === '{') depth++;
      if (tokens[at] === '}') depth--;
      body.push(tokens[at]);
    }
    found.set(name, body);
    i = at;
  }
  return found;
}

function tidy(text, { capital = false, brackets = false } = {}) {
  let t = text.normalize('NFC').trim().replace(/,$/, '');
  if (!brackets)
    t = t
      .replace(/ ?\([^)]*\)/g, '')
      .replace(/ +/g, ' ')
      .trim();
  t = t.replace(/(?<=^|[ -])(\p{Lu})(\p{Lu})(?=\p{Ll})/gu, (_, a, b) => a + b.toLowerCase());
  return capital ? t.replace(/^\p{Ll}/u, x => x.toUpperCase()) : t;
}

const unique = list => [...new Set(list)].filter(Boolean);

function build(folder) {
  const read = name => {
    const bytes = fs.readFileSync(path.join(folder, name));
    const sha = createHash('sha256').update(bytes).digest('hex');
    if (sha !== FILES[name]) throw new Error(`${name} isn't faker-cxx ${VERSION}'s: ${sha}`);
    return constants(bytes.toString('utf8'));
  };
  const person = read('person_data.h');
  const location = read('location_data.h');
  const strings = (from, name) => {
    const body = from.get(name);
    if (!body) throw new Error(`no ${name}`);
    return body.filter(t => t.text !== undefined).map(t => t.text);
  };
  const pick = (from, names, options = {}) => {
    const { drop } = options;
    const all = names.flatMap(n => strings(from, n));
    const kept = all.filter(t => !drop?.test(t)).map(t => tidy(t, options));
    return unique(kept.filter(t => !DROP.has(t) && !/\p{Cc}/u.test(t)));
  };
  const first = (from, candidates) => candidates.filter(n => from.has(n));

  const countries = COUNTRIES.map(country => {
    const { id, names, places, drop } = country;
    // Where a country has two languages, `streets` says whose streets' names go with the words
    const roads = country.streets ? [country.streets] : places;
    const people = (sex, part) => {
      // As the source spells them, which isn't one way; Korea's one list is called the men's
      const own = first(person, [
        `${names}${sex}${part}Names`,
        `${names}${sex}s${part}Names`,
        `${names}_${sex.toLowerCase()}s${part}Names`,
        `${names}${part}Names`,
        `${names}Male${part}Names`,
      ]);
      if (!own.length) throw new Error(`${id}: no ${names} ${sex} ${part}`);
      return pick(person, own.slice(0, 1), { capital: true, drop });
    };
    const men = { first: people('Male', 'First'), last: people('Male', 'Last') };
    const women = { first: people('Female', 'First'), last: people('Female', 'Last') };
    if (country.byEnding) {
      men.last = men.last.filter(n => !country.byEnding[1].test(n));
      women.last = women.last.filter(n => !country.byEnding[0].test(n));
    }
    const pairs =
      men.last.join() === women.last.join()
        ? [{ first: unique([...men.first, ...women.first]), last: men.last }]
        : [men, women];

    const place = (key, from, options) => {
      const own = first(
        location,
        from.map(p => p + key)
      );
      return pick(location, own, { drop, ...options });
    };
    const chosen = (key, wanted) => {
      const all = place(key, roads);
      for (const w of wanted ?? [])
        if (!all.includes(w)) throw new Error(`${id}: ${key} has no ${w}`);
      return (wanted ?? all).map(w => (country.lower ? w.toLowerCase() : w));
    };
    const used = letter => country.formats.some(f => f.includes(letter));
    const cities = place('Cities', places, { capital: true, brackets: country.brackets });
    const result = {
      ...country,
      pairs,
      name: country.name ?? '$f $l',
      cities,
      cityEndings: country.cityFormat ? place('CitySuffixes', places) : [],
      streetNames: used('$n')
        ? place('StreetNames', roads).filter(n => !country.dropStreets?.test(n))
        : [],
      prefixes: used('$p') ? chosen('StreetPrefixes', country.prefixes) : [],
      suffixes: used('$s') ? chosen('StreetSuffixes', country.suffixes) : [],
      numbers: country.numbers ?? place('BuildingNumberFormats', places),
    };
    for (const [letter, list] of [
      ['$n', result.streetNames],
      ['$p', result.prefixes],
      ['$s', result.suffixes],
    ])
      if (used(letter) && !list.length) throw new Error(`${id}: nothing for ${letter}`);
    if (!cities.length && !result.cityEndings.length) throw new Error(`${id}: no cities`);
    return result;
  });
  const titles = countries.slice(1).map(x => x.title);
  if (titles.join() !== [...titles].sort().join()) throw new Error('COUNTRIES: not by their names');

  const all = strings(location, 'allCountries');
  for (const name of Object.keys(RENAMED))
    if (!all.includes(name)) throw new Error(`no country ${name}`);
  return {
    countries,
    allCountries: unique(all.map(n => (n in RENAMED ? RENAMED[n] : n))),
    endings: strings(read('company_data.h'), 'enUScompanySuffixes'),
    lorem: pick(read('lorem_data.h'), ['loremWords']),
  };
}

// ---- the C++ ------------------------------------------------------------------------------------

function cpp({ countries, allCountries, endings, lorem }) {
  const lists = new Map();
  const list = (name, entries) => {
    if (!entries.length) return '""';
    const text = entries.join('\n');
    if (/["\\]/.test(text)) throw new Error(`${name} needs an escape`);
    const known = lists.get(text);
    if (!known) lists.set(text, name);
    return known ?? name;
  };
  const rows = countries.map(x => {
    const n = kind => `k_${x.id}_${kind}`;
    const pairs = [0, 1].map(i => {
      const { first = [], last = [] } = x.pairs[i] ?? {};
      return `{${list(n(`first${i + 1}`), first)}, ${list(n(`last${i + 1}`), last)}}`;
    });
    const cells = [
      list(n('cities'), x.cities),
      list(n('cityEndings'), x.cityEndings),
      list(n('streets'), x.streetNames),
      list(n('prefixes'), x.prefixes),
      list(n('suffixes'), x.suffixes),
      list(n('numbers'), x.numbers),
      list(n('formats'), x.formats),
    ];
    return `    {"${x.id}", "${x.name}", {${pairs.join(', ')}},\n     ${cells.join(', ')}},\n`;
  });
  const shared = [
    ['kCountryNames', allCountries],
    ['kCompanyEndings', endings],
    ['kLorem', lorem],
  ];
  const literal = (name, entries) => {
    // A line a hundred characters long at most, and each a literal of its own: a compiler takes no
    // literal of 16 KB
    const lines = [''];
    entries.forEach((entry, i) => {
      const next = entry + (i + 1 < entries.length ? '\\n' : '');
      if (lines.at(-1) && lines.at(-1).length + next.length > 92) lines.push('');
      lines[lines.length - 1] += next;
    });
    // ""sv knows its length: clang counts a plain literal's as it compiles, and gives up on so many
    return `constexpr std::string_view ${name} =\n${lines.map(l => `    "${l}"`).join('\n')}sv;\n`;
  };
  return [
    `// Generated by scripts/bitsmixer/gen-fake-data.mjs from the data of faker-cxx ${VERSION} (MIT): do not`,
    '// edit. What a list holds, and its order, is a part of what a seed gives: another list raises',
    "// Fake data's version. Included by fake/fake.cpp only.",
    '//',
    '// A list is its entries, a line break between two. A country: its id, how a name is put together,',
    '// its pairs of first and last names (the second empty but where men and women have other last',
    '// names), its cities, their endings (Brazil), its streets, the words before and after a street,',
    '// how a number is written, and its addresses.',
    '',
    ...[...lists].map(([text, name]) => literal(name, text.split('\n'))),
    ...shared.map(([name, entries]) => literal(name, entries)),
    `constexpr Country kCountries[] = {\n${rows.join('')}};\n`,
  ].join('\n');
}

const args = parseArgs(process.argv.slice(2));
if (!args.source) {
  console.error('gen-fake-data.mjs --source <folder with faker-cxx’s data headers> [--check]');
  process.exit(2);
}
const built = build(path.resolve(args.source));
const text = cpp(built);

let ok = true;
if (fs.existsSync(SPEC)) {
  const { params } = JSON.parse(fs.readFileSync(SPEC, 'utf8'));
  const values = params.find(p => p.id === 'country').values;
  if (values.join() !== built.countries.map(x => x.id).join()) {
    console.error(`op.json's countries must be: ${JSON.stringify(built.countries.map(x => x.id))}`);
    ok = false;
  }
}
if (args.check) {
  const same = fs.existsSync(OUT) && fs.readFileSync(OUT, 'utf8') === text;
  console.log(`${path.relative(REPO, OUT)}: ${same ? 'up to date' : 'OUT OF DATE'}`);
  ok &&= same;
} else {
  fs.mkdirSync(path.dirname(OUT), { recursive: true });
  fs.writeFileSync(OUT, text);
  const bytes = Buffer.byteLength(text);
  console.log(`${built.countries.length} countries, ${bytes} bytes: ${path.relative(REPO, OUT)}`);
}
if (args.titles)
  console.log(
    JSON.stringify(Object.fromEntries(built.countries.map(x => [x.id, x.title])), null, 2)
  );
process.exit(ok ? 0 : 1);
