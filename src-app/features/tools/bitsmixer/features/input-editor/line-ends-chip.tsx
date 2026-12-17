/**
 * The Input field's line-ends chip (Text mode, after the encoding; UI.md, "Line ends in Text
 * mode"): the text's line ends (LF, CRLF, CR or Mixed) in the bar, and a menu (`ChoiceChip`):
 * - **Enter types** LF, CRLF or CR, the current one checked;
 * - **Convert all to** LF, CRLF or CR: every line end rewritten at once. Greyed when the text has
 *   no line end or is already all of that kind, or when its bytes aren't exactly the text in its
 *   encoding (bytes that aren't valid, or a second byte form of a character: a rewrite would
 *   change them).
 */
import { memo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ChoiceChip, type Choice } from '@/bitsmixer/features/check/choice-chip';
import pickerStyles from '@/bitsmixer/features/encoding-picker/encoding-picker.module.scss';
import { LINE_ENDS, type LineEnd, type LineEndsKind } from '@shared/tools/bitsmixer/line-ends';

export type LineEndsPick = `enter:${LineEnd}` | `convert:${LineEnd}`;

export interface LineEndsChipProps {
  /** The text's line ends ('none': the chip shows what Enter types) */
  kind: LineEndsKind;
  enter: LineEnd;
  /**
   * Every line end can be rewritten (the bytes are exactly the text): asked as the menu opens,
   * since it encodes the whole text again
   */
  isConvertible: () => boolean;
  encodingName: string;
  onEnter: (end: LineEnd) => void;
  onConvert: (end: LineEnd) => void;
}

const NAMES: Record<LineEnd, string> = { lf: 'LF', crlf: 'CRLF', cr: 'CR' };
const BYTES: Record<LineEnd, string> = { lf: '0A', crlf: '0D 0A', cr: '0D' };

function LineEndsChipComponent({
  kind,
  enter,
  isConvertible,
  encodingName,
  onEnter,
  onConvert,
}: LineEndsChipProps) {
  const { t } = useTranslation();
  const [convertible, setConvertible] = useState(true);
  const shown =
    kind === 'mixed'
      ? t('tools.bitsmixer.nodes.input.lineEnds.mixed')
      : NAMES[kind === 'none' ? enter : kind];
  const choices: Choice<LineEndsPick>[] = [
    ...LINE_ENDS.map((end, i) => ({
      value: `enter:${end}` as const,
      label: NAMES[end],
      detail: BYTES[end],
      group: i === 0 ? t('tools.bitsmixer.nodes.input.lineEnds.enter') : undefined,
    })),
    ...LINE_ENDS.map((end, i) => {
      const done = kind === end;
      return {
        value: `convert:${end}` as const,
        label: NAMES[end],
        detail: !convertible
          ? t('tools.bitsmixer.nodes.input.lineEnds.badBytes', { encoding: encodingName })
          : done
            ? t('tools.bitsmixer.nodes.input.lineEnds.already', { end: NAMES[end] })
            : BYTES[end],
        group: i === 0 ? t('tools.bitsmixer.nodes.input.lineEnds.convert') : undefined,
        disabled: !convertible || done || kind === 'none',
      };
    }),
  ];
  return (
    <ChoiceChip<LineEndsPick>
      tone="quiet"
      label={
        <>
          {shown}
          {/* A menu, as the encoding beside it shows */}
          <span className={pickerStyles.caret} aria-hidden>
            ▾
          </span>
        </>
      }
      choices={choices}
      current={`enter:${enter}`}
      data="line-ends"
      onOpen={() => setConvertible(isConvertible())}
      ariaLabel={t('tools.bitsmixer.nodes.input.lineEnds.label', {
        ends: shown,
        enter: NAMES[enter],
      })}
      hint={
        kind === 'none'
          ? t('tools.bitsmixer.nodes.input.lineEnds.noneHint', { enter: NAMES[enter] })
          : t('tools.bitsmixer.nodes.input.lineEnds.hint', { ends: shown, enter: NAMES[enter] })
      }
      onPick={v => {
        const [what, end] = v.split(':') as ['enter' | 'convert', LineEnd];
        if (what === 'enter') onEnter(end);
        else onConvert(end);
      }}
    />
  );
}

export const LineEndsChip = memo(LineEndsChipComponent);
