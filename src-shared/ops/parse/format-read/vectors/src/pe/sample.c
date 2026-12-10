#include <windows.h>

__declspec(dllimport) int ord_five(void);

__declspec(thread) int bm_tls_var = 7;

static void NTAPI bm_tls_callback(PVOID h, DWORD reason, PVOID p) {
    (void)h;
    (void)p;
    if (reason == 0xffff) bm_tls_var = 8;
}
#pragma section(".CRT$XLB", read)
__declspec(allocate(".CRT$XLB")) PIMAGE_TLS_CALLBACK bm_tls_entry = bm_tls_callback;

int bm_add(int a, int b) { return a + b + bm_tls_var; }
int bm_tick(void) { return (int)GetTickCount() + ord_five() + MessageBeep(0); }
