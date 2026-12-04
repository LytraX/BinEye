# IERS leap seconds

The public-domain IERS leap-second list was transcribed from the published text on 4 December 2026.
The list's update timestamp is `3992312697` and its expiry timestamp is `4023129600`.
[Published IERS list](https://hpiers.obspm.fr/iers/bul/bulc/ntp/leap-seconds.list)

SHA-256 of `leap-seconds.list` is
`db5a895f16853b03bfc865e8d68f9fc8710ef1740e3400c701cd46a5bbbc34333`.

`gps.inc` keeps the effective UNIX second and the offset from GPS for each positive leap
after the GPS epoch. Subtract 2,208,988,800 from each NTP timestamp and 19 from TAI−UTC.
The date oracle checks these rows against the list.
