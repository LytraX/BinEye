import {
  BigIntFromJSONSchema,
  BitsSheetDocumentRecordSchema,
  BitsSheetDocumentDataSchema,
  WordsDocumentDataSchema,
} from './sheet';

describe('Sheet Schema Validation', () => {
  describe('BigIntFromJSONSchema', () => {
    it('accepts string and converts to bigint', async () => {
      const result = await BigIntFromJSONSchema.parseAsync('42');
      expect(result).toBe(42n);
      expect(typeof result).toBe('bigint');
    });

    it('accepts number and converts to bigint', async () => {
      const result = await BigIntFromJSONSchema.parseAsync(123);
      expect(result).toBe(123n);
    });

    it('rejects invalid string input', async () => {
      await expect(BigIntFromJSONSchema.parseAsync('abc')).rejects.toThrow();
    });
  });

  describe('BitsSheetDocumentRecordSchema', () => {
    const baseData = {
      id: 'rec1',
      displayName: 'Main Record',
      int: '100',
      intResolution: 64,
      signMap: { A: true, B: false },
      numberDefinitions: [
        { type: 'integer', bits: 32, visible: true },
        { type: 'float', bits: 16, visible: false },
      ],
      converters: ['conv1'],
    };

    it('validates a valid record', async () => {
      const result = await BitsSheetDocumentRecordSchema.parseAsync(baseData);
      expect(result.id).toBe('rec1');
      expect(result.int).toBe(100n);
      expect(typeof result.int).toBe('bigint');
    });

    it('rejects missing fields', async () => {
      const bad = { ...baseData };
      // eslint-disable-next-line @typescript-eslint/ban-ts-comment
      // @ts-expect-error
      delete bad.displayName;
      await expect(BitsSheetDocumentRecordSchema.parseAsync(bad)).rejects.toThrow();
    });
  });

  describe('BitsSheetDocumentDataSchema', () => {
    const baseData = {
      id: 'rec1',
      displayName: 'Main Record',
      int: '256',
      intResolution: 64,
      signMap: { X: true, Y: false },
      numberDefinitions: [{ type: 'integer', bits: 8, visible: true }],
      converters: ['convA', 'convB'],
    };

    it('validates signMap as Record<string, boolean>', async () => {
      const result = await BitsSheetDocumentDataSchema.parseAsync(baseData);
      expect(result.signMap).toEqual({ X: true, Y: false });
      expect(result.int).toBe(256n);
    });

    it('rejects invalid signMap types', async () => {
      const bad = { ...baseData, signMap: { A: 'notBool' } };
      await expect(BitsSheetDocumentDataSchema.parseAsync(bad)).rejects.toThrow();
    });
  });

  describe('WordsDocumentDataSchema', () => {
    const validData = {
      version: 1,
      tool: 'words',
      sheets: [
        {
          id: 'sheet1',
          type: 'number',
          displayName: 'Example',
          int: '512',
          intResolution: 64,
          signMap: { Alpha: true, Beta: false },
          numberDefinitions: [{ type: 'integer', bits: 8, visible: true }],
          converters: ['conv1'],
        },
      ],
    };

    it('validates nested document structure', async () => {
      const result = await WordsDocumentDataSchema.parseAsync(validData);
      expect(result.version).toBe(1);
      expect(result.tool).toBe('words');
      expect(result.sheets[0].type).toBe('number');
      if (result.sheets[0].type === 'number') {
        expect(result.sheets[0].int).toBe(512n);
      }
    });

    it('rejects invalid tool type', async () => {
      const bad = { ...validData, tool: 'invalid' };
      await expect(WordsDocumentDataSchema.parseAsync(bad)).rejects.toThrow();
    });
  });
});
