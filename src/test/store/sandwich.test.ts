/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

import { storeWithProfile } from '../fixtures/stores';
import { getProfileFromTextSamples } from '../fixtures/profiles/processed-profile';
import { formatTree } from '../fixtures/utils';
import {
  addTransformToStack,
  changeInvertCallstack,
  changeSelectedFunctionIndex,
  updatePreviewSelection,
} from 'firefox-profiler/actions/profile-view';
import { selectedThreadSelectors } from 'firefox-profiler/selectors/per-thread';
import { ensureExists } from 'firefox-profiler/utils/types';

import type { State } from 'firefox-profiler/types';

describe('sandwich view selectors', function () {
  function setup(textSamples: string) {
    const {
      profile,
      funcNamesDictPerThread: [funcNames],
    } = getProfileFromTextSamples(textSamples);
    const store = storeWithProfile(profile);
    return { ...store, funcNames };
  }

  function getCallers(state: State) {
    return selectedThreadSelectors.getCallersGraph(state);
  }

  function getCallees(state: State) {
    return selectedThreadSelectors.getCalleesGraph(state);
  }

  // B is called from A and D, and is also called recursively.
  const RECURSIVE_SAMPLES = `
    A  A  A  D  E
    B  B  B  B
       C  C  C
          B
  `;

  it('splits the running time by caller and by callee', function () {
    const { dispatch, getState, funcNames } = setup(RECURSIVE_SAMPLES);
    dispatch(changeSelectedFunctionIndex(0, funcNames.B));

    expect(formatTree(getCallers(getState()).callTree)).toEqual([
      '- B (total: 4, self: 4)',
      '  - A (total: 3, self: —)',
      '  - D (total: 1, self: —)',
    ]);
    // The recursive call is displayed in its caller, but isn't merged into the root.
    expect(formatTree(getCallees(getState()).callTree)).toEqual([
      '- B (total: 4, self: 1)',
      '  - C (total: 3, self: 2)',
      '    - B (total: 1, self: 1)',
    ]);
  });

  it('matches the total of the function list', function () {
    const { dispatch, getState, funcNames } = setup(RECURSIVE_SAMPLES);
    for (const func of Object.values(funcNames)) {
      dispatch(changeSelectedFunctionIndex(0, func));
      const { funcTotal } =
        selectedThreadSelectors.getFunctionListTimings(getState());
      const callers = getCallers(getState()).callTree;
      const callees = getCallees(getState()).callTree;
      expect(callers.getRoots()).toHaveLength(1);
      expect(callees.getRoots()).toHaveLength(1);
      expect(callers.getNodeData(callers.getRoots()[0]).total).toBe(
        funcTotal[func]
      );
      expect(callees.getNodeData(callees.getRoots()[0]).total).toBe(
        funcTotal[func]
      );
    }
  });

  it('uses the full flame graph width, and percentages relative to all samples', function () {
    const { dispatch, getState, funcNames } = setup(RECURSIVE_SAMPLES);
    dispatch(changeSelectedFunctionIndex(0, funcNames.B));

    for (const { flameGraphTiming } of [
      getCallers(getState()),
      getCallees(getState()),
    ]) {
      const rootRow = flameGraphTiming.getRow(0);
      expect(rootRow.start).toEqual([0]);
      expect(rootRow.end).toEqual([1]);
      expect(flameGraphTiming.getRatioOfRootTotalSummary(0, 0)).toBeCloseTo(
        4 / 5
      );
    }

    const callersTiming = getCallers(getState()).flameGraphTiming;
    // There are only as many rows as there are callers.
    expect(callersTiming.rowCount).toBe(2);
    expect(callersTiming.getRow(1).start).toEqual([0, 0.75]);
    expect(callersTiming.getRow(1).end).toEqual([0.75, 1]);
    expect(getCallees(getState()).flameGraphTiming.rowCount).toBe(3);
  });

  it('maps the samples to the nodes of the graphs', function () {
    const { dispatch, getState, funcNames } = setup(RECURSIVE_SAMPLES);
    const { B, C } = funcNames;
    dispatch(changeSelectedFunctionIndex(0, B));
    const { callNodeInfo, sampleCallNodes } = getCallees(getState());
    expect(
      sampleCallNodes.map((node) => callNodeInfo.getCallNodePathFromIndex(node))
    ).toEqual([[B], [B, C], [B, C, B], [B, C], []]);
  });

  it('does not depend on the inverted state of the call tree', function () {
    const { dispatch, getState, funcNames } = setup(RECURSIVE_SAMPLES);
    dispatch(changeSelectedFunctionIndex(0, funcNames.B));
    const callers = formatTree(getCallers(getState()).callTree);
    const callees = formatTree(getCallees(getState()).callTree);
    dispatch(changeInvertCallstack(true));
    expect(formatTree(getCallers(getState()).callTree)).toEqual(callers);
    expect(formatTree(getCallees(getState()).callTree)).toEqual(callees);
  });

  it('respects transforms', function () {
    const { dispatch, getState, funcNames } = setup(RECURSIVE_SAMPLES);
    dispatch(changeSelectedFunctionIndex(0, funcNames.B));
    dispatch(
      addTransformToStack(0, {
        type: 'merge-function',
        funcIndex: funcNames.C,
      })
    );
    expect(formatTree(getCallees(getState()).callTree)).toEqual([
      '- B (total: 4, self: 3)',
      '  - B (total: 1, self: 1)',
    ]);
  });

  it('respects the preview selection', function () {
    const { dispatch, getState, funcNames } = setup(RECURSIVE_SAMPLES);
    dispatch(changeSelectedFunctionIndex(0, funcNames.B));
    dispatch(
      updatePreviewSelection({
        isModifying: false,
        selectionStart: 3,
        selectionEnd: 4,
      })
    );
    expect(formatTree(getCallers(getState()).callTree)).toEqual([
      '- B (total: 1, self: 1)',
      '  - D (total: 1, self: —)',
    ]);
    expect(
      selectedThreadSelectors.getSelectedFunctionHasSamples(getState())
    ).toBe(true);

    dispatch(
      updatePreviewSelection({
        isModifying: false,
        selectionStart: 4,
        selectionEnd: 5,
      })
    );
    expect(
      selectedThreadSelectors.getSelectedFunctionHasSamples(getState())
    ).toBe(false);
  });

  it('is empty if no function is selected', function () {
    const { dispatch, getState } = setup(RECURSIVE_SAMPLES);
    dispatch(changeSelectedFunctionIndex(0, null));
    expect(
      selectedThreadSelectors.getSelectedFunctionHasSamples(getState())
    ).toBe(false);
    expect(getCallers(getState()).callTree.getRoots()).toEqual([]);
    expect(getCallees(getState()).callTree.getRoots()).toEqual([]);
  });

  it('uses the default category if the merged call nodes have different ones', function () {
    const { dispatch, getState, funcNames } = setup(`
      A              D
      B[cat:Layout]  B[cat:Layout]
      C[cat:Layout]  C[cat:DOM]
    `);
    dispatch(changeSelectedFunctionIndex(0, funcNames.B));
    const { callNodeInfo, callTree } = getCallees(getState());
    const { B, C } = funcNames;
    const getCategoryName = (path: number[]) =>
      callTree.getDisplayData(
        ensureExists(callNodeInfo.getCallNodeIndexFromPath(path))
      ).categoryName;
    expect(getCategoryName([B])).toBe('Layout');
    expect(getCategoryName([B, C])).toBe('Other');
  });
});
