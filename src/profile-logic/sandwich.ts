/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

/**
 * The computations behind the sandwich view, i.e. the two flame graphs in the
 * function list panel which show the callers and the callees of one function.
 *
 * A sample can have the function on its stack more than once, if there is
 * recursion. We always use the outermost occurrence, i.e. the one closest to the
 * root of the stack, so that every sample is counted exactly once. This gives
 * both flame graphs the same width, and that width matches the running time
 * in the function list.
 *
 * Example, for the function B:
 *
 * - A (total: 5, self: 0)
 *   - B (total: 3, self: 1)
 *     - C (total: 2, self: 1)
 *       - B (total: 1, self: 1)
 *   - D (total: 2, self: 0)
 *     - B (total: 2, self: 2)
 *
 * Callers:                  Callees:
 * - B (total: 5)            - B (total: 5, self: 3)
 *   - A (total: 3)            - C (total: 2, self: 1)
 *   - D (total: 2)              - B (total: 1, self: 1)
 *     - A (total: 2)
 *
 * - The callers are an inverted tree. We use the thread's regular inverted call
 *   node info, and move the self time of every call node up to the outermost
 *   occurrence of the function. Then the function is the only root with samples.
 * - The callees are a non-inverted tree. The subtrees of all the outermost
 *   occurrences need to be merged, so this needs its own call node table.
 */

import type {
  CallNodeSelfAndSummary,
  CallNodeTable,
  IndexIntoCallNodeTable,
  IndexIntoCategoryList,
  IndexIntoFuncTable,
} from 'firefox-profiler/types';

import { CallNodeInfoNonInverted } from './call-node-info';
import type { CallNodeInfo } from './call-node-info';
import { computeCallNodeTableFromFrameColumns } from './profile-data';

/**
 * Maps the call nodes of a thread to other call nodes. -1 is used for call nodes
 * which don't have the function on their call path.
 */
export type CallNodeMapping = Int32Array; // IndexIntoCallNodeTable -> IndexIntoCallNodeTable | -1

export type OutermostCallNodes = {
  // The outermost call nodes with the function, in ascending order. Their
  // subtrees don't overlap. The functions below only iterate over these subtrees,
  // because they're often much smaller than the entire call node table.
  callNodes: IndexIntoCallNodeTable[];
  // Maps each call node to its ancestor (or itself) in callNodes.
  callNodeToOutermost: CallNodeMapping;
  // The maximum depth of the nodes in callNodes, or -1 if there are none.
  maxDepth: number;
  // The number of call nodes in all the subtrees.
  subtreeCallNodeCount: number;
};

export type CalleeCallNodeInfo = {
  callNodeInfo: CallNodeInfo;
  // Maps the thread's call nodes to the call nodes in callNodeInfo.
  callNodeToCallee: CallNodeMapping;
};

export function computeOutermostCallNodes(
  callNodeTable: CallNodeTable,
  funcIndex: IndexIntoFuncTable | null
): OutermostCallNodes {
  const { func, subtreeRangeEnd, depth, length } = callNodeTable;
  const callNodes: IndexIntoCallNodeTable[] = [];
  const callNodeToOutermost = new Int32Array(length).fill(-1);
  let maxDepth = -1;
  let subtreeCallNodeCount = 0;

  let callNodeIndex = 0;
  while (callNodeIndex < length) {
    if (func[callNodeIndex] !== funcIndex) {
      callNodeIndex++;
      continue;
    }
    const rangeEnd = subtreeRangeEnd[callNodeIndex];
    for (let i = callNodeIndex; i < rangeEnd; i++) {
      callNodeToOutermost[i] = callNodeIndex;
    }
    callNodes.push(callNodeIndex);
    maxDepth = Math.max(maxDepth, depth[callNodeIndex]);
    subtreeCallNodeCount += rangeEnd - callNodeIndex;
    callNodeIndex = rangeEnd;
  }

  return { callNodes, callNodeToOutermost, maxDepth, subtreeCallNodeCount };
}

/**
 * The mapping from stacks to callees is only computed if it's needed, because
 * the stack table can be large.
 */
class CallNodeInfoCallees extends CallNodeInfoNonInverted {
  _threadCallNodeInfo: CallNodeInfo;
  _callNodeToCallee: CallNodeMapping;
  _stackToCallee: Int32Array | null = null;

  constructor(
    calleeCallNodeTable: CallNodeTable,
    threadCallNodeInfo: CallNodeInfo,
    callNodeToCallee: CallNodeMapping
  ) {
    super(calleeCallNodeTable, new Int32Array(0));
    this._threadCallNodeInfo = threadCallNodeInfo;
    this._callNodeToCallee = callNodeToCallee;
  }

  override getStackIndexToNonInvertedCallNodeIndex(): Int32Array {
    if (this._stackToCallee === null) {
      this._stackToCallee = this._threadCallNodeInfo
        .getStackIndexToNonInvertedCallNodeIndex()
        .map((callNodeIndex) => this._callNodeToCallee[callNodeIndex]);
    }
    return this._stackToCallee;
  }
}

/**
 * Create the call node info for the callees. Its call node table has the
 * function as its only root.
 */
export function getCalleeCallNodeInfo(
  callNodeInfo: CallNodeInfo,
  { callNodes, subtreeCallNodeCount }: OutermostCallNodes,
  defaultCategory: IndexIntoCategoryList
): CalleeCallNodeInfo {
  const callNodeTable = callNodeInfo.getCallNodeTable();

  // Merge the subtrees by treating their call nodes as stacks. Every one of these
  // stacks has its own frame.
  const frame = new Int32Array(subtreeCallNodeCount);
  const prefix = new Int32Array(subtreeCallNodeCount);
  const category = new Uint8Array(subtreeCallNodeCount);
  const subcategory = new Uint16Array(subtreeCallNodeCount);
  const func = new Int32Array(subtreeCallNodeCount);
  const innerWindowID = new Float64Array(subtreeCallNodeCount);
  const inlinedIntoSymbol = new Int32Array(subtreeCallNodeCount);

  let stackIndex = 0;
  for (const outermost of callNodes) {
    const rangeEnd = callNodeTable.subtreeRangeEnd[outermost];
    // The stacks of this subtree are contiguous and have the same order.
    const callNodeToStackOffset = stackIndex - outermost;
    for (let i = outermost; i < rangeEnd; i++) {
      frame[stackIndex] = stackIndex;
      prefix[stackIndex] =
        i === outermost ? -1 : callNodeTable.prefix[i] + callNodeToStackOffset;
      category[stackIndex] = callNodeTable.category[i];
      subcategory[stackIndex] = callNodeTable.subcategory[i];
      func[stackIndex] = callNodeTable.func[i];
      innerWindowID[stackIndex] = callNodeTable.innerWindowID[i];
      inlinedIntoSymbol[stackIndex] =
        callNodeTable.sourceFramesInlinedIntoSymbol[i];
      stackIndex++;
    }
  }

  const { callNodeTable: calleeCallNodeTable, stackIndexToCallNodeIndex } =
    computeCallNodeTableFromFrameColumns(
      { frame, prefix, category, subcategory, length: subtreeCallNodeCount },
      { func, innerWindowID, inlinedIntoSymbol },
      defaultCategory
    );

  const callNodeToCallee = new Int32Array(callNodeTable.length).fill(-1);
  stackIndex = 0;
  for (const outermost of callNodes) {
    const rangeEnd = callNodeTable.subtreeRangeEnd[outermost];
    for (let i = outermost; i < rangeEnd; i++) {
      callNodeToCallee[i] = stackIndexToCallNodeIndex[stackIndex++];
    }
  }

  return {
    callNodeInfo: new CallNodeInfoCallees(
      calleeCallNodeTable,
      callNodeInfo,
      callNodeToCallee
    ),
    callNodeToCallee,
  };
}

/**
 * Move the self values of the call nodes in the outermost subtrees to the mapped
 * call nodes, and drop all the other ones.
 */
export function mapCallNodeSelfAndSummary(
  { callNodeSelf, rootTotalSummary }: CallNodeSelfAndSummary,
  { subtreeRangeEnd }: CallNodeTable,
  { callNodes }: OutermostCallNodes,
  callNodeMapping: CallNodeMapping,
  mappedCallNodeCount: number
): CallNodeSelfAndSummary {
  const mappedSelf = new Float64Array(mappedCallNodeCount);
  for (const outermost of callNodes) {
    const rangeEnd = subtreeRangeEnd[outermost];
    for (let i = outermost; i < rangeEnd; i++) {
      mappedSelf[callNodeMapping[i]] += callNodeSelf[i];
    }
  }

  const abs = Math.abs;
  let flameGraphWidthTotal = 0;
  for (let i = 0; i < mappedCallNodeCount; i++) {
    flameGraphWidthTotal += abs(mappedSelf[i]);
  }

  return {
    callNodeSelf: mappedSelf,
    // Keep the percentages relative to all samples, like in the function list.
    rootTotalSummary,
    flameGraphWidthTotal,
  };
}

export function mapSampleCallNodes(
  sampleCallNodes: Array<IndexIntoCallNodeTable | null>,
  callNodeMapping: CallNodeMapping
): Array<IndexIntoCallNodeTable | null> {
  const mappedSampleCallNodes = new Array<IndexIntoCallNodeTable | null>(
    sampleCallNodes.length
  );
  for (let i = 0; i < sampleCallNodes.length; i++) {
    const callNodeIndex = sampleCallNodes[i];
    const mappedCallNode =
      callNodeIndex === null ? -1 : callNodeMapping[callNodeIndex];
    mappedSampleCallNodes[i] = mappedCallNode === -1 ? null : mappedCallNode;
  }
  return mappedSampleCallNodes;
}
