extern int ext_value;
int lib_data[4] = {1, 2, 3, 4};
__thread int lib_tls = 5;
int lib_add(int a, int b) { return a + b + ext_value + lib_data[a & 3]; }
static int lib_hidden(void) { return 7; }
int lib_call(void) { return lib_hidden() + lib_add(1, 2); }
