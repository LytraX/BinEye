import { BitIntResolution, BlockType, NumberDefinition } from '@shared/tools/words/domain/blocks';

export class NumberDefinitions implements Iterable<NumberDefinition> {
  public definitions: NumberDefinition[];

  constructor(
    public resolution: BitIntResolution,
    definitions?: NumberDefinition[]
  ) {
    this.definitions = definitions ?? [];
    this.createDefinitionsTemplate(resolution);
  }

  [Symbol.iterator](): Iterator<NumberDefinition> {
    return this.definitions[Symbol.iterator]();
  }

  public changeResolution(newResolution: BitIntResolution): void {
    this.resolution = newResolution;
    this.createDefinitionsTemplate(newResolution);
  }

  public reset(newResolution: BitIntResolution, definitions?: NumberDefinition[]): void {
    this.resolution = newResolution;
    this.definitions = definitions ?? [];
    this.createDefinitionsTemplate(newResolution);
  }

  public setVisibility(type: BlockType, bits: BitIntResolution, visible: boolean): void {
    const def = this.definitions.find(d => d.type === type && d.bits === bits);

    if (def) {
      def.visible = visible;
    }
  }

  public toggleVisibility(type: BlockType, bits: BitIntResolution): void {
    const def = this.definitions.find(d => d.type === type && d.bits === bits);

    if (def) {
      def.visible = !def.visible;
    }
  }

  private createDefinitionsTemplate(resolution: BitIntResolution): void {
    this.definitions = NumberDefinitions.createDefinitions(resolution, this.definitions);
  }

  public get definitionsBaseExcluded(): NumberDefinition[] {
    return this.definitions.slice(1);
  }

  public static createDefinitions(
    resolution: BitIntResolution,
    existing: NumberDefinition[] = []
  ): NumberDefinition[] {
    const definitions: NumberDefinition[] = [];

    for (let res = resolution; res >= 8; res /= 2) {
      let def = existing.find(d => d.type === 'integer' && d.bits === res);

      if (!def) {
        def = { type: 'integer', bits: res, visible: true };
      }

      definitions.push(def);
    }

    const def = existing.find(d => d.type === 'color32' && d.bits === 32);

    if (def) {
      definitions.push(def);
    } else {
      definitions.push({ type: 'color32', bits: 32, visible: true });
    }

    return definitions;
  }
}
