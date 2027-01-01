// A server on this computer that answers as servers do, and as they mustn't: for the tests
// (run.mjs) and to try requests by hand. It notes all that arrives, so that what came twice shows.
//
//   node src-bin/requests/tests/server.mjs [<port>]   8371 when none is given; Ctrl+C ends it
//
// GET / lists the addresses
import net from 'node:net';
import tls from 'node:tls';
import zlib from 'node:zlib';
import { pathToFileURL } from 'node:url';

const HOST = '127.0.0.1';

/** Until the socket takes more */
const drained = socket =>
  new Promise(done => {
    const end = () => {
      socket.off('drain', end).off('close', end);
      done();
    };
    socket.on('drain', end).on('close', end);
  });

const wait = ms => new Promise(done => setTimeout(done, ms));

/** A reply with its length, whose headers are lines */
function reply(status, reason, headers = [], body = '') {
  const bytes = Buffer.from(body);
  const head = [`HTTP/1.1 ${status} ${reason}`, ...headers, `Content-Length: ${bytes.length}`];
  return Buffer.concat([Buffer.from(`${head.join('\r\n')}\r\n\r\n`, 'latin1'), bytes]);
}

const raw = (...lines) => Buffer.from(lines.join('\r\n'), 'latin1');

const ODD = [
  'HTTP/1.1 103 Early Hints',
  'Link: </a.css>; rel=preload',
  '',
  'HTTP/1.1 200 Fine By Me',
  'X-Zebra: 1',
  'set-cookie: a=1',
  'X-Apple:    spaces before',
  'Set-Cookie: b=2',
  'X-Empty:',
  'X-Latin: caf\xe9',
  'Content-Length: 2',
  'X-Last: z',
  '',
  'ok',
];

const cookies = url => url.searchParams.getAll('set').map(one => `Set-Cookie: ${one}`);

/** What each address does: `[what it's for, what it sends]`; true keeps the connection */
const ANSWERS = {
  '/ok': ['a short text', s => s.write(reply(200, 'OK', ['Content-Type: text/plain'], 'ok'))],
  '/json': [
    'a JSON',
    s =>
      s.write(
        reply(200, 'OK', ['Content-Type: application/json'], '{"items":[{"id":1,"name":"one"}]}')
      ),
  ],
  '/echo': [
    'the request itself, as it arrived',
    (s, { head, body }) =>
      s.write(
        reply(
          200,
          'OK',
          ['Content-Type: text/plain'],
          Buffer.concat([head, Buffer.from('\r\n\r\n'), body])
        )
      ),
  ],
  '/status': [
    'the status of ?code=429, with ?after= as its Retry-After',
    (s, { url }) => {
      const after = url.searchParams.get('after');
      const code = url.searchParams.get('code') ?? '200';
      const signIn = code === '401' ? ['WWW-Authenticate: Bearer realm="here"'] : [];
      s.write(reply(code, '', [...(after ? [`Retry-After: ${after}`] : []), ...signIn], code));
    },
  ],
  '/to': [
    'a redirect to ?at=<address>, ?code=302, each ?set= as a cookie, with=the Authorization',
    (s, { url, headers }) => {
      const at = Buffer.from(url.searchParams.get('at') ?? '/ok').toString('latin1'); // as UTF-8
      const more = url.searchParams.has('with') ? `?${headers.get('authorization')?.slice(7)}` : '';
      const code = url.searchParams.get('code') ?? '302';
      s.write(reply(code, 'Elsewhere', [`Location: ${at}${more}`, ...cookies(url)], 'moved'));
    },
  ],
  '/moved-chunks': [
    'a redirect to ?at=<address> in chunks',
    (s, { url }) =>
      s.write(
        raw(
          'HTTP/1.1 302 ',
          `Location: ${url.searchParams.get('at')}`,
          'Transfer-Encoding: chunked',
          '',
          '3;a',
          'mov',
          '2',
          'ed',
          '0',
          'X-Sum: 5',
          '',
          ''
        )
      ),
  ],
  '/moved-with': [
    'a redirect to ?at=<address> that says the Authorization',
    (s, { url, headers }) =>
      s.write(
        reply(302, 'In', [`Location: ${url.searchParams.get('at')}`], headers.get('authorization'))
      ),
  ],
  '/login': [
    'a redirect to ?at=<address> with a session',
    (s, { url }) => {
      const at = `Location: ${url.searchParams.get('at') ?? '/ok'}`;
      s.write(
        reply(302, 'In', [at, 'Set-Cookie: sid=s%3Aab12cd34ef56gh78.ij90; HttpOnly; Path=/'])
      );
    },
  ],
  '/tells': [
    'a reply that sets ?set= and says ?say= where ?in= wants it, with ?to= a redirect; backwards',
    (s, { url }) => {
      const written = name => url.searchParams.getAll(name).map(one => [...one].reverse().join(''));
      const to = url.searchParams.get('to');
      const where = url.searchParams.get('in') ?? 'body';
      const [text] = written('say');
      const at = (place, line) => (where === place ? [line] : []);
      const sets = written('set').map(one => `Set-Cookie: ${one}`);
      s.write(
        raw(
          to ? 'HTTP/1.1 302 In' : 'HTTP/1.1 200 OK',
          ...(to ? [`Location: ${to}`] : []),
          'Transfer-Encoding: chunked',
          ...(where === 'late' ? [] : sets),
          ...at('header', `X-Session: ${text}`),
          '',
          ...(where === 'body' || where === 'late'
            ? [text.length.toString(16), text]
            : ['2', 'ok']),
          '0',
          ...(where === 'late' ? sets : []),
          ...at('trailer', `X-Session: ${text}`),
          '',
          ''
        )
      );
    },
  ],
  '/early': ['the status of ?code=417, before the body is read', () => undefined],
  '/decoded': [
    'the Cookie, or the Authorization, as JSON and decoded',
    (s, { headers }) => {
      const came = headers.get('cookie') ?? headers.get('authorization') ?? '';
      s.write(reply(200, 'OK', [], JSON.stringify({ came: decodeURIComponent(came) })));
    },
  ],
  '/set': ['each ?set= as a cookie', (s, { url }) => s.write(reply(200, 'OK', cookies(url), 'ok'))],
  '/again-late': [
    'the cookies that came, again, behind the body',
    (s, { headers }) =>
      s.write(
        raw(
          'HTTP/1.1 200 OK',
          'Transfer-Encoding: chunked',
          '',
          '2',
          'ok',
          '0',
          `Set-Cookie: ${headers.get('cookie')}`,
          '',
          ''
        )
      ),
  ],
  '/again': [
    'the cookies that came, again, ?say= in the text',
    (s, { url, headers }) => {
      const came = (headers.get('cookie') ?? '').split('; ').map(one => `Set-Cookie: ${one}`);
      s.write(reply(200, 'OK', came, url.searchParams.get('say') ?? 'ok'));
    },
  ],
  '/round': [
    'a redirect to itself, ?left=3 times',
    (s, { url }) => {
      const left = Number(url.searchParams.get('left') ?? 1e9);
      const to = left > 0 ? `/round?left=${left - 1}` : '/ok';
      s.write(reply(302, 'Found', [`Location: ${to}`]));
    },
  ],
  '/headers': ['headers as they mustn’t be', s => s.write(raw(...ODD))],
  '/trailers': [
    'a header after the body',
    s =>
      s.write(
        raw(
          'HTTP/1.1 200 OK',
          'Transfer-Encoding: chunked',
          '',
          '2',
          'ok',
          '0',
          'X-Sum: 42',
          '',
          ''
        )
      ),
  ],
  '/chunks': [
    'a body of 300 chunks, with something behind each size, cookies after it and in it',
    s => {
      const pieces = Array.from({ length: 300 }, (_, k) =>
        k === 7 ? '\r\nSet-Cookie: late=1\r\n' : 'x'.repeat(((k * 37) % 1000) + 1)
      );
      s.write(
        raw(
          'HTTP/1.1 200 OK',
          'Transfer-Encoding: chunked',
          '',
          ...pieces.flatMap((piece, k) => [`${piece.length.toString(16)};n=${k}`, piece]),
          '0',
          'Set-Cookie:  late=1',
          'X-Sum: late=1',
          'Set-Cookie:  late=1',
          '',
          ''
        )
      );
    },
  ],
  '/crumbs': [
    '300 chunks of one byte, with 4 KB behind each size',
    s =>
      s.write(
        raw(
          'HTTP/1.1 200 OK',
          'Transfer-Encoding: chunked',
          '',
          ...Array.from({ length: 300 }, () => [`1;${'n'.repeat(4096)}`, 'x']).flat(),
          '0',
          '',
          ''
        )
      ),
  ],
  '/chunk-note': [
    'the Authorization, behind a chunk’s size',
    (s, { headers }) =>
      s.write(
        raw(
          'HTTP/1.1 200 OK',
          'Transfer-Encoding: chunked',
          '',
          `2;note="${headers.get('authorization')}"`,
          'ok',
          '0',
          '',
          ''
        )
      ),
  ],
  '/folded': [
    'a header over two lines, and lines that end as they mustn’t',
    s => s.write('HTTP/1.1 200 OK\nX-A: one\r\n   two\r\nX-B:\t3 \nContent-Length: 2\r\n\r\nok'),
  ],
  '/slow': [
    'waits ?read= ms before it reads the body, ?head= before it answers, ?body= within that',
    async (s, { url }) => {
      const ms = name => wait(Number(url.searchParams.get(name) ?? 0));
      await ms('head');
      s.write(raw('HTTP/1.1 200 OK', 'Content-Length: 2', '', 'o'));
      await ms('body');
      s.write('k');
    },
  ],
  '/gzip': [
    'a packed body',
    s => s.write(reply(200, 'OK', ['Content-Encoding: gzip'], zlib.gzipSync('hello'))),
  ],
  '/large': [
    '?size=1000000 bytes',
    async (s, { url }) => {
      const size = Number(url.searchParams.get('size') ?? 1e6);
      s.write(raw('HTTP/1.1 200 OK', `Content-Length: ${size}`, '', ''));
      const piece = Buffer.alloc(1 << 16, 'x');
      for (let left = size; left > 0 && !s.destroyed; left -= piece.length)
        if (!s.write(piece.subarray(0, Math.min(left, piece.length)))) await drained(s);
    },
  ],
  '/endless': [
    'a body without an end',
    async s => {
      s.write(raw('HTTP/1.1 200 OK', 'Transfer-Encoding: chunked', '', ''));
      const piece = Buffer.from(`10000\r\n${'x'.repeat(1 << 16)}\r\n`);
      while (!s.destroyed) if (!s.write(piece)) await drained(s);
    },
  ],
  '/drip': [
    'a byte each 100 ms, ?size=100',
    async (s, { url }) => {
      const size = Number(url.searchParams.get('size') ?? 100);
      s.write(raw('HTTP/1.1 200 OK', `Content-Length: ${size}`, '', ''));
      for (let k = 0; k < size && !s.destroyed; ++k) {
        s.write('x');
        await wait(100);
      }
    },
  ],
  '/stall': ['nothing', () => undefined],
  '/stall-headers': ['stops in the headers', s => s.write(raw('HTTP/1.1 200 OK', 'X-A: 1', 'X-'))],
  '/stall-body': [
    'stops in the body',
    s => s.write(raw('HTTP/1.1 200 OK', 'Content-Length: 100', '', '0123456789')),
  ],
  '/close': ['closes without an answer', s => s.destroy()],
  '/reset': ['resets without an answer', s => s.resetAndDestroy()],
  '/close-headers': ['closes in the headers', s => s.end(raw('HTTP/1.1 200 OK', 'Content-Le'))],
  '/close-line': [
    'closes before the headers’ end',
    s => s.end(raw('HTTP/1.1 200 OK', 'X-A: 1', '')),
  ],
  '/close-body': [
    'closes in the body',
    s => s.end(raw('HTTP/1.1 200 OK', 'Content-Length: 100', '', '0123456789')),
  ],
  '/close-chunked': [
    'closes in a chunked body',
    s => s.end(raw('HTTP/1.1 200 OK', 'Transfer-Encoding: chunked', '', '5', '01234', '')),
  ],
  '/until-close': [
    'a body that ends with the connection',
    s => s.end(raw('HTTP/1.1 200 OK', '', '0123456789')),
  ],
  '/old': ['no HTTP at all', s => s.end('just some text')],
  '/two-lengths': [
    'two lengths',
    s => s.end(raw('HTTP/1.1 200 OK', 'Content-Length: 2', 'Content-Length: 3', '', 'ok')),
  ],
  '/no-colon': [
    'a line that is no header',
    s => s.end(raw('HTTP/1.1 200 OK', 'this is no header', 'Content-Length: 2', '', 'ok')),
  ],
  '/many-headers': [
    '400 KB of headers',
    s =>
      s.end(
        raw(
          'HTTP/1.1 200 OK',
          ...Array.from({ length: 400 }, (_, k) => `X-${k}: ${'m'.repeat(1000)}`),
          'Content-Length: 0',
          '',
          ''
        )
      ),
  ],
  '/say': [
    '?what= back, as=base64, hex, percent or json',
    (s, { url, headers }) => {
      const text = url.searchParams.get('what') ?? headers.get('authorization') ?? '';
      const as = url.searchParams.get('as');
      const said =
        {
          base64: Buffer.from(text).toString('base64'),
          hex: Buffer.from(text).toString('hex').toUpperCase(),
          percent: encodeURIComponent(text),
          json: JSON.stringify(text).replaceAll('e', String.raw`\u0065`),
        }[as] ?? text;
      s.write(reply(200, 'OK', [], `you said ${said}.`));
    },
  ],
};

const list = () =>
  Object.entries(ANSWERS)
    .map(([path, [what]]) => `${path.padEnd(16)} ${what}\n`)
    .join('');

/** Reads the requests of one connection and answers each */
function serve(socket, note) {
  let bytes = Buffer.alloc(0);
  let waiting;
  const more = () =>
    new Promise(done => {
      waiting = done;
    });
  socket.on('data', data => {
    bytes = Buffer.concat([bytes, data]);
    waiting?.(true);
  });
  for (const end of ['end', 'close', 'error']) socket.on(end, () => waiting?.(false));
  (async () => {
    while (!socket.destroyed) {
      let end;
      while ((end = bytes.indexOf('\r\n\r\n')) < 0) {
        // Somebody speaks TLS here
        if (bytes[0] === 0x16) return void socket.end(reply(400, 'Bad Request'));
        if (!(await more())) return;
      }
      const head = bytes.subarray(0, end);
      bytes = bytes.subarray(end + 4);
      const [first, ...lines] = head.toString('latin1').split('\r\n');
      const headers = new Map(
        lines.map(line => [
          line.slice(0, line.indexOf(':')).toLowerCase(),
          line.slice(line.indexOf(':') + 1).trim(),
        ])
      );
      const url = new URL(first.split(' ')[1], 'http://here');
      const size = Number(headers.get('content-length') ?? 0);
      const arrived = { first, head: head.toString('latin1'), size: 0 };
      note(arrived);
      if (url.pathname === '/no-read') return void socket.pause();
      if (url.pathname === '/early') {
        const code = url.searchParams.get('code') ?? '417';
        socket.write(reply(code, '', [], `no ${code}`));
      }
      const pause = Number(url.searchParams.get('read') ?? 0);
      if (pause) {
        socket.pause();
        await wait(pause);
        socket.resume();
      }
      while (bytes.length < size) if (!(await more())) return;
      const body = bytes.subarray(0, size);
      bytes = bytes.subarray(size);
      arrived.size = body.length;
      arrived.body = body.toString('latin1');
      const answer = ANSWERS[url.pathname]?.[1];
      if (answer) await answer(socket, { head, body, url, headers });
      else
        socket.write(
          reply(url.pathname === '/' ? 200 : 404, '', ['Content-Type: text/plain'], list())
        );
    }
  })().catch(error => socket.destroy(error));
}

/**
 * An HTTP proxy for names that don't exist: all lead to this computer. `who.example` signs in, and
 * the way to `slow.example` takes 300 ms
 */
function proxy(socket, note) {
  socket.once('data', async data => {
    const head = data.toString('latin1');
    const [first] = head.split('\r\n');
    note({ first, head, isProxy: true });
    const to = first.split(' ')[1];
    if (to.includes('slow.example')) await wait(300);
    if (to.includes('who.example')) {
      socket.end(reply(407, 'Who', ['Proxy-Authenticate: Basic realm="p"']));
    } else if (first.startsWith('CONNECT')) {
      const there = net.connect(Number(to.split(':').at(-1)), HOST, () => {
        socket.write('HTTP/1.1 200 Yes\r\nX-Proxy: 1\r\n\r\n');
        there.pipe(socket).pipe(there);
      });
      there.on('error', () => socket.destroy());
      socket.on('error', () => there.destroy());
    } else {
      socket.end(reply(200, 'OK', ['X-From: proxy'], 'ok'));
    }
  });
}

/**
 * The servers, each on a port of its own: `a` and `b` are the same one twice. `keys`: a
 * `{ key, cert }` for each that speaks TLS. `onRequest` hears of all that arrives
 */
export async function startServers({ keys = {}, port = 0, onRequest = () => undefined } = {}) {
  const arrived = [];
  const open = new Set();
  let connections = 0;
  const servers = [];
  const note = one => {
    arrived.push(one);
    onRequest(one);
  };
  const listen = async (server, at = 0) => {
    for (const event of ['connection', 'secureConnection'])
      server.on(event, socket => {
        open.add(socket);
        socket.on('close', () => open.delete(socket)).on('error', () => undefined);
      });
    server.on('connection', () => ++connections).on('tlsClientError', () => undefined);
    await new Promise((done, failed) => server.once('error', failed).listen(at, HOST, done));
    servers.push(server);
    return server.address().port;
  };
  const answer = socket => serve(socket, note);
  const ports = {
    a: await listen(net.createServer(answer), port),
    b: await listen(net.createServer(answer)),
    proxy: await listen(net.createServer(socket => proxy(socket, note))),
    silent: await listen(net.createServer(() => undefined)),
    hangUp: await listen(net.createServer(socket => socket.destroy())),
  };
  for (const [name, pair] of Object.entries(keys))
    ports[name] = await listen(tls.createServer(pair, answer));
  // TLS that begins 300 ms late
  ports.late = await listen(
    net.createServer(async socket => {
      await wait(300);
      const there = net.connect(ports.good ?? ports.a, HOST);
      there.on('error', () => socket.destroy());
      socket.on('close', () => there.destroy());
      there.pipe(socket).pipe(there);
    })
  );
  // What arrived since the last time, as JSON
  const control = net.createServer(socket => {
    socket.once('data', () => {
      const said = JSON.stringify({ connections: connections - 1, requests: arrived });
      connections = 0;
      arrived.length = 0;
      socket.end(reply(200, 'OK', [], said));
    });
  });
  ports.control = await listen(control);
  // A port that nobody listens on
  const nobody = net.createServer();
  ports.nobody = await new Promise(done =>
    nobody.listen(0, HOST, () => done(nobody.address().port))
  );
  await new Promise(done => nobody.close(done));
  return {
    ports,
    close() {
      for (const server of servers) server.close();
      for (const socket of open) socket.destroy();
    },
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { ports } = await startServers({
    port: Number(process.argv[2] ?? 8371),
    onRequest: ({ first, head }) =>
      console.log(`${first}\n${head.split('\r\n').slice(1).join('\n')}\n`),
  });
  console.log(
    `http://localhost:${ports.a}/ and, as another one, http://localhost:${ports.b}/\n\n${list()}`
  );
}
