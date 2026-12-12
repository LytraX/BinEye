#include <stdio.h>
int counter = 3;
static int bump(int x) { return x + counter; }
int helper(int x) { return x * 2; }
int main(int argc, char **argv) { (void)argv; printf("BinEye %d\n", bump(helper(argc))); return 0; }
