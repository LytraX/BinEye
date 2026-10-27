import { useRef, useMemo } from 'react';
import { Button, Box, Chip, ButtonGroup, ToggleButtonGroup } from '@mui/joy';
import { SxProps } from '@mui/joy/styles/types';
import { useDraggable } from '@dnd-kit/core';
import Color from 'color';
import { useTranslation } from '@i18n';
import { SignMap } from '@shared/data-access/signmap';
import { BitInt } from '@shared/data-access/bitint';
import { themeColor } from '@shared/theme/theme';
import { BitOperations, BitOperation } from '@shared/tools/words/domain/blocks';
import { CalculatorNodeTypes, CalculatorNode } from '@shared/tools/words/domain/nodes';
import { setCalculatorSetting, useWordsSettings } from '@/words/stores/words-settings';
import { useCalculatorStore } from '@/words/stores/calculator-store';
import { useCalculatorEngine } from '@/words/features/calculator/engine/engine-context';
import { saveCalculatorSheetExport } from '@/words/features/calculator/export/export-sheet';
import { FileSystemAdapter } from '@utils/filesystem';
import { showSnack } from '@shared/ui/snack';
import { getOptimalNodePosition, NEW_NODE_SIZES } from './utils';

interface DraggableButtonProps {
  nodeType: string;
  operation?: string;
  onClick: (e: React.MouseEvent<HTMLButtonElement>) => void;
  children: React.ReactNode;
  backgroundColor: string;
  textColor: string;
  borderColor: string;
  sx?: SxProps;
}

function DraggableButton({
  nodeType,
  operation,
  onClick,
  children,
  backgroundColor,
  textColor,
  borderColor,
  sx,
}: DraggableButtonProps) {
  const dragId = useRef(`drag-${nodeType}-${operation || 'node'}-${Math.random()}`).current;
  const { attributes, listeners, setNodeRef, isDragging } = useDraggable({
    id: dragId,
    data: {
      nodeType,
      operation,
    },
  });

  return (
    <Button
      ref={setNodeRef}
      size="sm"
      onClick={onClick}
      sx={{
        backgroundColor,
        color: textColor,
        '&:hover': { backgroundColor, opacity: 0.8 },
        cursor: isDragging ? 'grabbing' : 'grab',
        opacity: isDragging ? 0.3 : 1,
        touchAction: 'none',
        userSelect: 'none',
        borderColor: `${borderColor} !important`,
        ...sx,
      }}
      {...listeners}
      {...attributes}
    >
      {children}
    </Button>
  );
}

export function CalculatorSheetToolbar() {
  const { t } = useTranslation('tools.words');
  const engine = useCalculatorEngine();
  // Persisted zoom (updates once a pan/zoom gesture settles)
  const zoom = useCalculatorStore(state => state.zoom);
  const nodes = useCalculatorStore(state => state.nodes);
  const addNode = useCalculatorStore(state => state.addNode);
  const showNumberLinkMenu = useCalculatorStore(state => state.showNumberLinkMenu);
  const showMapperMenu = useCalculatorStore(state => state.showMapperMenu);
  const showSelectorMenu = useCalculatorStore(state => state.showSelectorMenu);
  const showMonitorMenu = useCalculatorStore(state => state.showMonitorMenu);
  const wordsSettings = useWordsSettings();
  const options = useMemo(() => {
    const opts: string[] = [];

    if (wordsSettings.sheets.calculator.dragLock) {
      opts.push('drag-lock');
    }

    return opts;
  }, [wordsSettings.sheets.calculator.dragLock]);

  // Get node colors from theme
  const colors = useMemo(() => {
    const BG_ALPHA = 0.05;
    const BORDER_ALPHA = 0.3;
    const numberAtomicAccent = themeColor(
      'tools.words.sheets.calculator.nodes.numberAtomic.accent'
    );
    const numberReferenceAccent = themeColor(
      'tools.words.sheets.calculator.nodes.numberReference.accent'
    );
    const operationAccent = themeColor(
      'tools.words.sheets.calculator.nodes.operationBitwise.accent'
    );
    const mapperAccent = themeColor('tools.words.sheets.calculator.nodes.mapper.accent');
    const selectorAccent = themeColor('tools.words.sheets.calculator.nodes.selector.accent');

    return {
      text: '#ccc',
      numberAtomic: {
        accent: numberAtomicAccent,
        border: Color(numberAtomicAccent).alpha(BORDER_ALPHA).string(),
        background: Color(numberAtomicAccent).alpha(BG_ALPHA).string(),
      },
      numberReference: {
        accent: numberReferenceAccent,
        border: Color(numberReferenceAccent).alpha(BORDER_ALPHA).string(),
        background: Color(numberReferenceAccent).alpha(BG_ALPHA).string(),
      },
      operation: {
        accent: operationAccent,
        border: Color(operationAccent).alpha(BORDER_ALPHA).string(),
        background: Color(operationAccent).alpha(BG_ALPHA).string(),
      },
      mapper: {
        accent: mapperAccent,
        border: Color(mapperAccent).alpha(BORDER_ALPHA).string(),
        background: Color(mapperAccent).alpha(BG_ALPHA).string(),
      },
      selector: {
        accent: selectorAccent,
        border: Color(selectorAccent).alpha(BORDER_ALPHA).string(),
        background: Color(selectorAccent).alpha(BG_ALPHA).string(),
      },
      monitor: {
        accent: themeColor('tools.words.sheets.calculator.nodes.monitor.accent'),
        border: Color(themeColor('tools.words.sheets.calculator.nodes.monitor.accent'))
          .alpha(BORDER_ALPHA)
          .string(),
        background: Color(themeColor('tools.words.sheets.calculator.nodes.monitor.accent'))
          .alpha(BG_ALPHA)
          .string(),
      },
    };
  }, []);

  const handleAddNumberNode = () => {
    const { width, height } = NEW_NODE_SIZES.number;
    const position = getOptimalNodePosition(engine, nodes, width, height);
    if (!position) return;

    const newNode: CalculatorNode = {
      id: `node-${Date.now()}`,
      type: CalculatorNodeTypes.Number,
      x: position.x,
      y: position.y,
      refId: null,
      data: {
        int: new BitInt(0n, 8),
        signMap: new SignMap(),
      },
      connections: {
        output: null,
      },
    };
    addNode(newNode);
  };

  const handleNumberLinkClick = (e: React.MouseEvent<HTMLButtonElement>) => {
    showNumberLinkMenu(e.currentTarget);
  };

  const handleAddOperatorNode = (operation: string) => {
    const { width, height } = NEW_NODE_SIZES.operator;
    const position = getOptimalNodePosition(engine, nodes, width, height);
    if (!position) return;

    // Check if this operation supports dynamic inputs
    const supportsDynamicInputs =
      operation === BitOperations.BitwiseAnd ||
      operation === BitOperations.BitwiseOr ||
      operation === BitOperations.BitwiseXor;

    const newNode: CalculatorNode = {
      id: `node-${Date.now()}`,
      type: CalculatorNodeTypes.Operation,
      x: position.x,
      y: position.y,
      operation: operation as BitOperation,
      ...(supportsDynamicInputs && { inputCount: 2 }),
      connections:
        operation === BitOperations.BitwiseNot
          ? {
              'input-a': null,
              output: null,
            }
          : {
              'input-a': null,
              'input-b': null,
              output: null,
            },
    };
    addNode(newNode);
  };

  const handleAddMapperNode = (e: React.MouseEvent<HTMLButtonElement>) => {
    showMapperMenu(e.currentTarget);
  };

  const handleAddSelectorNode = (e: React.MouseEvent<HTMLButtonElement>) => {
    showSelectorMenu(e.currentTarget);
  };

  const handleAddMonitorNode = (e: React.MouseEvent<HTMLButtonElement>) => {
    showMonitorMenu(e.currentTarget);
  };

  const handleViewControlsAction = (_event: React.MouseEvent<HTMLElement>, value: string[]) => {
    if (value.includes('action:center-fit')) {
      engine.fitToContent();
      return;
    }

    if (value.includes('action:reset-zoom')) {
      engine.resetViewport();
      return;
    }

    setCalculatorSetting('dragLock', value.includes('drag-lock'));
  };

  const handleExport = (format: 'svg' | 'png') => async () => {
    try {
      await saveCalculatorSheetExport(engine, format);
    } catch (error) {
      if (FileSystemAdapter.isDialogAbortError(error)) {
        return;
      }
      console.error('Calculator sheet export failed:', error);
      showSnack(`Export failed: ${error instanceof Error ? error.message : String(error)}`, {
        variant: 'error',
      });
    }
  };

  return (
    <Box
      sx={{
        display: 'flex',
        gap: 1.5,
        alignItems: 'center',
        padding: 1,
        backgroundColor: 'background.level1',
        borderBottom: '1px solid',
        borderColor: 'divider',
        flexWrap: 'wrap',
      }}
    >
      {/* Node Buttons Group */}
      <ButtonGroup size="sm" variant="outlined" spacing={0.5}>
        <DraggableButton
          nodeType={CalculatorNodeTypes.Number}
          onClick={handleAddNumberNode}
          backgroundColor={colors.numberAtomic.background}
          textColor={colors.text}
          borderColor={colors.numberAtomic.border}
        >
          {t('nodes.number')}
        </DraggableButton>
        <DraggableButton
          nodeType="number-link"
          onClick={handleNumberLinkClick}
          backgroundColor={colors.numberReference.background}
          textColor={colors.text}
          borderColor={colors.numberReference.border}
        >
          {t('nodes.numberLink')}
        </DraggableButton>
        <DraggableButton
          nodeType={CalculatorNodeTypes.Mapper}
          onClick={handleAddMapperNode}
          backgroundColor={colors.mapper.background}
          textColor={colors.text}
          borderColor={colors.mapper.border}
        >
          {t('nodes.mapper')}
        </DraggableButton>
        <DraggableButton
          nodeType={CalculatorNodeTypes.Selector}
          onClick={handleAddSelectorNode}
          backgroundColor={colors.selector.background}
          textColor={colors.text}
          borderColor={colors.selector.border}
        >
          {t('nodes.selector')}
        </DraggableButton>
        <DraggableButton
          nodeType={CalculatorNodeTypes.Monitor}
          onClick={handleAddMonitorNode}
          backgroundColor={colors.monitor.background}
          textColor={colors.text}
          borderColor={colors.monitor.border}
        >
          {t('nodes.monitor')}
        </DraggableButton>
      </ButtonGroup>

      {/* Operator Buttons Group */}
      <ButtonGroup size="sm" variant="outlined" spacing={0.5}>
        <DraggableButton
          nodeType={CalculatorNodeTypes.Operation}
          operation={BitOperations.BitwiseAnd}
          onClick={() => handleAddOperatorNode(BitOperations.BitwiseAnd)}
          backgroundColor={colors.operation.background}
          textColor={colors.text}
          borderColor={colors.operation.border}
        >
          AND
        </DraggableButton>
        <DraggableButton
          nodeType={CalculatorNodeTypes.Operation}
          operation={BitOperations.BitwiseOr}
          onClick={() => handleAddOperatorNode(BitOperations.BitwiseOr)}
          backgroundColor={colors.operation.background}
          textColor={colors.text}
          borderColor={colors.operation.border}
        >
          OR
        </DraggableButton>
        <DraggableButton
          nodeType={CalculatorNodeTypes.Operation}
          operation={BitOperations.BitwiseXor}
          onClick={() => handleAddOperatorNode(BitOperations.BitwiseXor)}
          backgroundColor={colors.operation.background}
          textColor={colors.text}
          borderColor={colors.operation.border}
        >
          XOR
        </DraggableButton>
        <DraggableButton
          nodeType={CalculatorNodeTypes.Operation}
          operation={BitOperations.BitwiseNot}
          onClick={() => handleAddOperatorNode(BitOperations.BitwiseNot)}
          backgroundColor={colors.operation.background}
          textColor={colors.text}
          borderColor={colors.operation.border}
        >
          NOT
        </DraggableButton>
        <DraggableButton
          nodeType={CalculatorNodeTypes.Operation}
          operation={BitOperations.ShiftLeft}
          onClick={() => handleAddOperatorNode(BitOperations.ShiftLeft)}
          backgroundColor={colors.operation.background}
          textColor={colors.text}
          borderColor={colors.operation.border}
        >
          {'<<'}
        </DraggableButton>
        <DraggableButton
          nodeType={CalculatorNodeTypes.Operation}
          operation={BitOperations.ShiftRight}
          onClick={() => handleAddOperatorNode(BitOperations.ShiftRight)}
          backgroundColor={colors.operation.background}
          textColor={colors.text}
          borderColor={colors.operation.border}
        >
          {'>>'}
        </DraggableButton>
        <DraggableButton
          nodeType={CalculatorNodeTypes.Operation}
          operation={BitOperations.ShiftRightUnsigned}
          onClick={() => handleAddOperatorNode(BitOperations.ShiftRightUnsigned)}
          backgroundColor={colors.operation.background}
          textColor={colors.text}
          borderColor={colors.operation.border}
        >
          {'>>>'}
        </DraggableButton>
      </ButtonGroup>

      {/* View Controls Group */}
      <ToggleButtonGroup
        size="sm"
        variant="outlined"
        color="primary"
        value={options}
        onChange={handleViewControlsAction}
      >
        <Button value="action:reset-zoom">Reset Zoom</Button>
        <Button value="action:center-fit">Center & Fit</Button>
        <Button value="drag-lock">Drag Lock</Button>
      </ToggleButtonGroup>

      {/* Export */}
      <ButtonGroup size="sm" variant="outlined" spacing={0.5}>
        <Button onClick={handleExport('svg')} disabled={nodes.length === 0}>
          Export SVG
        </Button>
        <Button onClick={handleExport('png')} disabled={nodes.length === 0}>
          Export PNG
        </Button>
      </ButtonGroup>

      {/* Zoom indicator */}
      <Chip size="sm" variant="outlined" color="neutral">
        {Math.round(zoom * 100)}%
      </Chip>
    </Box>
  );
}
