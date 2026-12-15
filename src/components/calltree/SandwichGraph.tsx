/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

import * as React from 'react';

import explicitConnect from 'firefox-profiler/utils/connect';
import { FlameGraph } from 'firefox-profiler/components/flame-graph/FlameGraph';
import {
  getCategories,
  getCommittedRange,
  getInnerWindowIDToPageMap,
  getPreviewSelection,
  getProfileInterval,
  getProfileUsesMultipleStackTypes,
} from 'firefox-profiler/selectors/profile';
import { selectedThreadSelectors } from 'firefox-profiler/selectors/per-thread';
import { getSelectedThreadsKey } from 'firefox-profiler/selectors/url-state';
import {
  changeRightClickedFunctionIndex,
  handleFunctionTransformShortcut,
  updateBottomBoxContentsAndMaybeOpen,
} from 'firefox-profiler/actions/profile-view';

import type {
  CallNodePath,
  CallTreeSummaryStrategy,
  CategoryList,
  IndexIntoCallNodeTable,
  IndexIntoFuncTable,
  InnerWindowID,
  Milliseconds,
  Page,
  PreviewSelection,
  SampleCategoriesAndSubcategories,
  SamplesLikeTable,
  StartEndRange,
  Thread,
  ThreadsKey,
  WeightType,
} from 'firefox-profiler/types';
import type { CallNodeInfo } from 'firefox-profiler/profile-logic/call-node-info';
import type { SandwichGraph as SandwichGraphData } from 'firefox-profiler/selectors/per-thread/stack-sample';
import type { ConnectedProps } from 'firefox-profiler/utils/connect';

type OwnProps = {
  readonly direction: 'callers' | 'callees';
  // This needs to be the selected function of the selected thread. Use it as the
  // key for this component as well, so that the scroll position and the selected
  // box are reset for every function.
  readonly funcIndex: IndexIntoFuncTable;
};

type StateProps = {
  readonly graph: SandwichGraphData;
  readonly threadCallNodeInfo: CallNodeInfo;
  readonly thread: Thread;
  readonly threadsKey: ThreadsKey;
  readonly weightType: WeightType;
  readonly innerWindowIDToPageMap: Map<InnerWindowID, Page> | null;
  readonly timeRange: StartEndRange;
  readonly previewSelection: PreviewSelection | null;
  readonly rightClickedFunctionIndex: IndexIntoFuncTable | null;
  readonly categories: CategoryList;
  readonly interval: Milliseconds;
  readonly callTreeSummaryStrategy: CallTreeSummaryStrategy;
  readonly ctssSamples: SamplesLikeTable;
  readonly ctssSampleCategoriesAndSubcategories: SampleCategoriesAndSubcategories;
  readonly displayStackType: boolean;
};

type DispatchProps = {
  readonly changeRightClickedFunctionIndex: typeof changeRightClickedFunctionIndex;
  readonly handleFunctionTransformShortcut: typeof handleFunctionTransformShortcut;
  readonly updateBottomBoxContentsAndMaybeOpen: typeof updateBottomBoxContentsAndMaybeOpen;
};

type Props = ConnectedProps<OwnProps, StateProps, DispatchProps>;

type State = {
  // These are paths in the tree of this graph, and not in the thread's call tree.
  // That's why they aren't stored as the thread's selected call node.
  readonly selectedPath: CallNodePath;
  readonly rightClickedPath: CallNodePath;
  readonly scrollToSelectionGeneration: number;
};

/**
 * One of the two flame graphs of the sandwich view: The callers of the selected
 * function, growing upwards, or its callees, growing downwards.
 */
class SandwichGraphImpl extends React.PureComponent<Props, State> {
  override state: State = {
    selectedPath: [],
    rightClickedPath: [],
    scrollToSelectionGeneration: 0,
  };

  // If there is no selected box, use the box of the function itself.
  _getSelectedCallNodeIndex(): IndexIntoCallNodeTable | null {
    const {
      graph: { callNodeInfo },
      funcIndex,
    } = this.props;
    return (
      callNodeInfo.getCallNodeIndexFromPath(this.state.selectedPath) ??
      callNodeInfo.getCallNodeIndexFromPath([funcIndex])
    );
  }

  // The right-clicked function in the store is reset when the context menu is
  // closed. The path only tells us which one of its boxes was clicked.
  _getRightClickedCallNodeIndex(): IndexIntoCallNodeTable | null {
    const { graph, rightClickedFunctionIndex } = this.props;
    const { rightClickedPath } = this.state;
    if (
      rightClickedFunctionIndex === null ||
      rightClickedPath[rightClickedPath.length - 1] !==
        rightClickedFunctionIndex
    ) {
      return null;
    }
    return graph.callNodeInfo.getCallNodeIndexFromPath(rightClickedPath);
  }

  _onSelectedCallNodeChange = (
    callNodeIndex: IndexIntoCallNodeTable | null
  ) => {
    const { callNodeInfo } = this.props.graph;
    this.setState((state) => ({
      selectedPath: callNodeInfo.getCallNodePathFromIndex(callNodeIndex),
      scrollToSelectionGeneration: state.scrollToSelectionGeneration + 1,
    }));
  };

  _onRightClickedCallNodeChange = (
    callNodeIndex: IndexIntoCallNodeTable | null
  ) => {
    const {
      graph: { callNodeInfo },
      threadsKey,
      changeRightClickedFunctionIndex,
    } = this.props;
    this.setState({
      rightClickedPath: callNodeInfo.getCallNodePathFromIndex(callNodeIndex),
    });
    changeRightClickedFunctionIndex(
      threadsKey,
      callNodeIndex === null ? null : callNodeInfo.funcForNode(callNodeIndex)
    );
  };

  _onCallNodeEnterOrDoubleClick = (
    callNodeIndex: IndexIntoCallNodeTable | null
  ) => {
    if (callNodeIndex === null) {
      return;
    }
    const {
      graph: { callNodeInfo, callTree },
      updateBottomBoxContentsAndMaybeOpen,
    } = this.props;
    updateBottomBoxContentsAndMaybeOpen(
      'function-list',
      callTree.getBottomBoxInfoForFunction(
        callNodeInfo.funcForNode(callNodeIndex)
      )
    );
  };

  _onKeyboardTransformShortcut = (
    event: React.KeyboardEvent<HTMLElement>,
    callNodeIndex: IndexIntoCallNodeTable
  ) => {
    const {
      graph,
      threadsKey,
      threadCallNodeInfo,
      handleFunctionTransformShortcut,
    } = this.props;
    handleFunctionTransformShortcut(
      event,
      threadsKey,
      threadCallNodeInfo,
      graph.callNodeInfo.funcForNode(callNodeIndex)
    );
  };

  override render() {
    const {
      direction,
      graph,
      thread,
      threadsKey,
      weightType,
      innerWindowIDToPageMap,
      timeRange,
      previewSelection,
      categories,
      interval,
      callTreeSummaryStrategy,
      ctssSamples,
      ctssSampleCategoriesAndSubcategories,
      displayStackType,
    } = this.props;

    return (
      <FlameGraph
        thread={thread}
        weightType={weightType}
        innerWindowIDToPageMap={innerWindowIDToPageMap}
        maxStackDepthPlusOne={graph.flameGraphTiming.rowCount}
        timeRange={timeRange}
        previewSelection={previewSelection}
        flameGraphTiming={graph.flameGraphTiming}
        callTree={graph.callTree}
        callNodeInfo={graph.callNodeInfo}
        threadsKey={threadsKey}
        selectedCallNodeIndex={this._getSelectedCallNodeIndex()}
        rightClickedCallNodeIndex={this._getRightClickedCallNodeIndex()}
        scrollToSelectionGeneration={this.state.scrollToSelectionGeneration}
        categories={categories}
        interval={interval}
        startsAtBottom={direction === 'callers'}
        callTreeSummaryStrategy={callTreeSummaryStrategy}
        ctssSamples={ctssSamples}
        ctssSampleCategoriesAndSubcategories={
          ctssSampleCategoriesAndSubcategories
        }
        ctssSampleCallNodes={graph.sampleCallNodes}
        tracedTiming={graph.tracedTiming}
        displayStackType={displayStackType}
        rootBoxFunctionInfo={graph.rootBoxFunctionInfo}
        contextMenuId="FunctionListContextMenu"
        onSelectedCallNodeChange={this._onSelectedCallNodeChange}
        onRightClickedCallNodeChange={this._onRightClickedCallNodeChange}
        onCallNodeEnterOrDoubleClick={this._onCallNodeEnterOrDoubleClick}
        onKeyboardTransformShortcut={this._onKeyboardTransformShortcut}
      />
    );
  }
}

export const SandwichGraph = explicitConnect<
  OwnProps,
  StateProps,
  DispatchProps
>({
  mapStateToProps: (state, { direction }) => ({
    graph:
      direction === 'callers'
        ? selectedThreadSelectors.getCallersGraph(state)
        : selectedThreadSelectors.getCalleesGraph(state),
    threadCallNodeInfo:
      selectedThreadSelectors.getNonInvertedCallNodeInfo(state),
    thread: selectedThreadSelectors.getFilteredThread(state),
    threadsKey: getSelectedThreadsKey(state),
    weightType: selectedThreadSelectors.getWeightTypeForCallTree(state),
    innerWindowIDToPageMap: getInnerWindowIDToPageMap(state),
    timeRange: getCommittedRange(state),
    previewSelection: getPreviewSelection(state),
    rightClickedFunctionIndex:
      selectedThreadSelectors.getRightClickedFunctionIndex(state),
    categories: getCategories(state),
    interval: getProfileInterval(state),
    callTreeSummaryStrategy:
      selectedThreadSelectors.getCallTreeSummaryStrategy(state),
    ctssSamples: selectedThreadSelectors.getPreviewFilteredCtssSamples(state),
    ctssSampleCategoriesAndSubcategories:
      selectedThreadSelectors.getPreviewFilteredCtssSampleCategoriesAndSubcategories(
        state
      ),
    displayStackType: getProfileUsesMultipleStackTypes(state),
  }),
  mapDispatchToProps: {
    changeRightClickedFunctionIndex,
    handleFunctionTransformShortcut,
    updateBottomBoxContentsAndMaybeOpen,
  },
  component: SandwichGraphImpl,
});
