#include <stdio.h>
int counter = 3;
static int bump(int x) { return x + counter; }
int main(int argc, char **argv) { (void)argv; printf("BinEye %d\n", bump(argc)); return 0; }
