// The texts of the crafted controls every tool shares (src-app/ui/controls/)
export default {
  // AmountStepper: − and + around an amount
  amountStepper: {
    clamped: 'Clamped from {{amount}}',
    decrease: 'Decrease the amount',
    increase: 'Increase the amount',
  },
  // BitRangeSelector: ranges of bits as offset and length
  bitRange: {
    start: 'Start',
    length: 'Length',
    addRange: 'Add range',
    removeRange: 'Remove range',
    noInput: 'No input connected',
  },
  bitsCanvasLabel: 'Bits ({{bits}} bits)',
  bitsMapperLabel: 'Bit mapper ({{bits}} bits)',
  compactBitsLabel: 'Compact bit field ({{bits}} bits)',
  // A word read as a float, shown exactly (the compact number view, Words' bits sheet)
  float: {
    exact: 'Exact: {{value}}',
    exactCut: 'Exact: {{value}} ({{digits}} digits)',
  },
  signed: 'Signed',
  unsigned: 'Unsigned',
};
