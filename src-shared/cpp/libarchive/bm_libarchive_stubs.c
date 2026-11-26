/*
 * What libarchive's reading core names but the 7z and RAR readers never reach (task 147;
 * README.md): archive_util.c's temporary files (__archive_mktempx, on POSIX) take their random
 * names from archive_random(), which archive_random.c gives by opening /dev/urandom. That file isn't
 * built here: nothing reads a disk. This one refuses, so a call (there is none) would fail, never
 * touch a file.
 */
#include <stddef.h>

int archive_random(void *buf, size_t nbytes);

int archive_random(void *buf, size_t nbytes) {
    (void)buf;
    (void)nbytes;
    return -30; /* ARCHIVE_FATAL */
}
