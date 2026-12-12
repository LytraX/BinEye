int lib_data[4] = {1, 2, 3, 4};
int lib_add(int a, int b) { return a + b + lib_data[a & 3]; }
int lib_call(void) { return lib_add(1, 2); }
