#pragma once
// BitsMixer's engine errors (bitsmixer-nodes.md 3.4) beside BinEye's shared ones (core/errors.h:
// the limits, the cancel, I/O, the number reader): the parameters', the constraints', the graph's,
// the repeat's and the lists'. Their texts are in src-shared/ops/engine.texts.en.json, and the key
// is "engine.errors.<name>". This engine_errors sees the shared ones too (its using-directive), so
// engine_errors::limitMemory and engine_errors::graphCycle both read the same in the engine.
#include "core/errors.h"

namespace bineye::bitsmixer {

namespace engine_errors {
using namespace bineye::engine_errors;

inline constexpr ErrorId constraintLen{"constraintLen", true};
inline constexpr ErrorId constraintMultipleOf{"constraintMultipleOf", true};
inline constexpr ErrorId paramUnknown{"paramUnknown", true};
inline constexpr ErrorId paramType{"paramType", true};
inline constexpr ErrorId paramValue{"paramValue", true};
inline constexpr ErrorId paramRange{"paramRange", true};
// A number wired into an int parameter: a float, or out of the range, with its value
inline constexpr ErrorId wiredFloat{"wiredFloat", true};
inline constexpr ErrorId wiredRange{"wiredRange", true};
inline constexpr ErrorId inputMissing{"inputMissing", true};
// The graph (graph.h): refused on load or on an edit, or a node that gives no value
inline constexpr ErrorId graphCycle{"graphCycle", true};
inline constexpr ErrorId graphTypeMismatch{"graphTypeMismatch", true};
inline constexpr ErrorId graphUnknownNode{"graphUnknownNode", true};
inline constexpr ErrorId graphDuplicateNode{"graphDuplicateNode", true};
inline constexpr ErrorId graphUnknownPort{"graphUnknownPort", true};
inline constexpr ErrorId graphPortTaken{"graphPortTaken", true};
inline constexpr ErrorId bypassNoPair{"bypassNoPair", true};
inline constexpr ErrorId bypassChip{"bypassChip", true};
inline constexpr ErrorId bypassNoValue{"bypassNoValue", true};
inline constexpr ErrorId repeatNoPair{"repeatNoPair", true};
inline constexpr ErrorId repeatChip{"repeatChip", true};
inline constexpr ErrorId repeatNeverFails{"repeatNeverFails", true};
inline constexpr ErrorId opUnknown{"opUnknown", true};
inline constexpr ErrorId limitUnknown{"limitUnknown", true};
// Lists (engine/list.h): a value that isn't a list this build reads; two lists of one
// run with different lengths; a run per item that would give a list, a record or an image per item
// (refused on a wire)
inline constexpr ErrorId listInvalid{"listInvalid", true};
inline constexpr ErrorId listLengths{"listLengths", true};
inline constexpr ErrorId listOfLists{"listOfLists", true};
inline constexpr ErrorId listOfRecords{"listOfRecords", true};
// Chains (engine/chain.h): an instance whose definition contains itself by id, is nested past
// the depth limit, would pass the expanded graph's size limit, or isn't in the graph; repeat or
// bypass on an instance whose definition has no pair; an item or a pass a request names that the
// instance's run doesn't have
inline constexpr ErrorId chainCycle{"chainCycle", true};
inline constexpr ErrorId chainTooDeep{"chainTooDeep", true};
inline constexpr ErrorId chainTooLarge{"chainTooLarge", true};
inline constexpr ErrorId chainDefaultInvalid{"chainDefaultInvalid", true};
inline constexpr ErrorId chainInvalid{"chainInvalid", true};
inline constexpr ErrorId chainUnknown{"chainUnknown", true};
inline constexpr ErrorId chainRepeat{"chainRepeat", true};
inline constexpr ErrorId chainBypass{"chainBypass", true};
inline constexpr ErrorId chainNoItem{"chainNoItem", true};
inline constexpr ErrorId chainNoPass{"chainNoPass", true};
inline constexpr ErrorId reportGrouped{"reportGrouped", true};
// Secrets (engine/cover.h): one without a value, by its name; a value made with one, asked for by
// a request that doesn't name it as shown
inline constexpr ErrorId secretMissing{"secretMissing", true};
inline constexpr ErrorId covered{"covered", true};

// Every engine error, for the check that each has its text
inline constexpr ErrorId all[] = {limitMemory,
                                  limitSpill,
                                  limitSpillOff,
                                  limitOutput,
                                  limitInput,
                                  outOfMemory,
                                  limitNoMemory,
                                  ioError,
                                  cancelled,
                                  constraintLen,
                                  constraintMultipleOf,
                                  paramUnknown,
                                  paramType,
                                  paramValue,
                                  paramRange,
                                  inputMissing,
                                  limitTime,
                                  graphCycle,
                                  graphTypeMismatch,
                                  graphUnknownNode,
                                  graphDuplicateNode,
                                  graphUnknownPort,
                                  graphPortTaken,
                                  bypassNoPair,
                                  bypassChip,
                                  bypassNoValue,
                                  opUnknown,
                                  limitUnknown,
                                  repeatNoPair,
                                  repeatChip,
                                  repeatNeverFails,
                                  limitVisits,
                                  listInvalid,
                                  limitItems,
                                  listLengths,
                                  listOfLists,
                                  listOfRecords,
                                  imageInvalid,
                                  imageIndex,
                                  numberKind,
                                  numberInvalid,
                                  wiredFloat,
                                  wiredRange,
                                  chainCycle,
                                  chainTooDeep,
                                  chainTooLarge,
                                  chainUnknown,
                                  chainRepeat,
                                  chainBypass,
                                  chainInvalid,
                                  chainDefaultInvalid,
                                  chainNoItem,
                                  chainNoPass,
                                  reportGrouped,
                                  integerResultTooWide,
                                  chooseIntegerWidth,
                                  integerWidthRange,
                                  secretMissing,
                                  covered};
} // namespace engine_errors

} // namespace bineye::bitsmixer
