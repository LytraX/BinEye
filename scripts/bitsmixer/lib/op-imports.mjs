// What a pure op may not import (bitsmixer-nodes.md 3.6), for check-op-imports.mjs: each pattern
// is matched against an undefined symbol's name as the tool lists it (demangled where it can), and
// against its plain name. A C name is written with an optional leading underscore (`_?time`): the
// plain name has lost it, the raw one may have it.

export const REFUSED = [
  [
    'files',
    /\b(_?w?fopen|freopen|fdopen|_?w?open(at)?|creat|CreateFile[AW2]?|_wsopen|fstream|filebuf|unlink|remove|rename|mkdir|opendir|readdir|FindFirstFile[AW]?)\b/,
  ],
  [
    'the clock',
    // MSVC's std::chrono clocks are inline and import _Query_perf_counter or _Xtime_get_ticks
    // (through __imp_ with the DLL runtime)
    /\b(_?time(64)?|_time32|clock|gettimeofday|clock_gettime|mach_absolute_time|QueryPerformanceCounter|_?Query_perf_(counter|frequency)|_?Xtime_get_ticks|GetSystemTime\w*|GetTickCount\w*|timespec_get)\b|chrono::\w+_clock::now/,
  ],
  [
    'randomness',
    /\b(s?rand|random|srandom|arc4random\w*|getrandom|getentropy|BCryptGenRandom|RtlGenRandom|RAND_\w+)\b|random_device/,
  ],
  [
    'sockets',
    /\b(socket|connect|bind|listen|accept|send(to)?|recv(from)?|getaddrinfo|gethostbyname|WSAStartup|closesocket)\b/,
  ],
  [
    'threads',
    /\b(pthread_create|_beginthread(ex)?|CreateThread|_Thrd_start|_Thrd_create)\b|std::thread|std::jthread|std::async/,
  ],
  [
    'the environment and processes',
    /\b(getenv|_wgetenv|putenv|setenv|system|popen|_popen|fork|exec[lv]p?e?|CreateProcess[AW]?|ShellExecute\w*)\b/,
  ],
];

// A C symbol's plain name: without Windows' DLL import prefix (__imp_) and without the leading
// underscores of macOS and of the CRT's own names (_time64, _wfopen)
export const plain = s => s.replace(/^__imp_/, '').replace(/^_+/, '');

/** What a symbol is refused as (the first kind whose pattern finds it), or null */
export function refusal(symbol) {
  for (const [what, re] of REFUSED) if (re.test(symbol) || re.test(plain(symbol))) return what;
  return null;
}
