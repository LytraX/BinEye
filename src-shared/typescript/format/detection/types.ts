export type FormatStrength = 'weak' | 'strong' | 'definitive';

export interface FormatMatch {
  id: string;
  title: string;
  family: string;
  strength: FormatStrength;
  confirmation: 'passed' | 'unchecked';
  chain: string[];
  offset: number;
  length: number;
  byteOrder?: 'little' | 'big';
  objectType?: string;
}

export interface FormatDetection {
  complete: boolean;
  matches: FormatMatch[];
}
