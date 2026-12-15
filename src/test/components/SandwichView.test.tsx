/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

import { Provider } from 'react-redux';
import { fireEvent, within } from '@testing-library/react';

import {
  render,
  screen,
  act,
} from 'firefox-profiler/test/fixtures/testing-library';
import { ProfileFunctionListView } from '../../components/calltree/ProfileFunctionListView';
import { CallNodeContextMenu } from '../../components/shared/CallNodeContextMenu';
import { FunctionListContextMenu } from '../../components/shared/FunctionListContextMenu';
import {
  changeRightClickedCallNode,
  changeRightClickedFunctionIndex,
  changeSelectedFunctionIndex,
  setContextMenuVisibility,
  updatePreviewSelection,
} from '../../actions/profile-view';
import { changeSelectedTab } from '../../actions/app';
import { selectedThreadSelectors } from '../../selectors/per-thread';
import { getSelectedTab, getShowSandwichView } from '../../selectors/url-state';
import { ensureExists } from '../../utils/types';
import { storeWithProfile } from '../fixtures/stores';
import { getProfileFromTextSamples } from '../fixtures/profiles/processed-profile';
import {
  autoMockCanvasContext,
  flushDrawLog,
} from '../fixtures/mocks/canvas-context';
import { autoMockElementSize } from '../fixtures/mocks/element-size';
import { mockRaf } from '../fixtures/mocks/request-animation-frame';
import {
  addRootOverlayElement,
  removeRootOverlayElement,
  findFillTextPositionFromDrawLog,
  fireFullClick,
  fireFullContextMenu,
  getMouseEvent,
} from '../fixtures/utils';

describe('calltree/SandwichView', function () {
  autoMockCanvasContext();
  autoMockElementSize({ width: 200, height: 300 });
  beforeEach(addRootOverlayElement);
  afterEach(removeRootOverlayElement);

  function setup() {
    const flushRafCalls = mockRaf();
    const {
      profile,
      funcNamesDictPerThread: [funcNames],
    } = getProfileFromTextSamples(`
      root  root    root  other
      main  worker  main
      F     F       F
      leaf  leaf
    `);
    const store = storeWithProfile(profile);
    store.dispatch(changeSelectedTab('function-list'));
    store.dispatch(changeSelectedFunctionIndex(0, funcNames.F));
    render(
      <Provider store={store}>
        <ProfileFunctionListView />
        <FunctionListContextMenu />
      </Provider>
    );
    flushRafCalls();

    const getGraph = (name: 'Callers' | 'Callees') => {
      const section = screen.getByRole('region', { name });
      const canvas = ensureExists(section.querySelector('canvas'));
      const keyTarget = ensureExists(
        section.querySelector<HTMLElement>('.flameGraphContent')
      );
      return { canvas, keyTarget };
    };

    // Find a box by its text. This works for functions which are only displayed
    // in one of the two graphs.
    const drawLog = flushDrawLog();
    const getMouseOptions = (funcName: string) => {
      const { x, y } = findFillTextPositionFromDrawLog(drawLog, funcName);
      return { offsetX: x, offsetY: y, pageX: x, pageY: y };
    };

    const getSelectedFunction = () =>
      selectedThreadSelectors.getSelectedFunctionIndex(store.getState());

    return {
      ...store,
      funcNames,
      flushRafCalls,
      drawLog,
      getGraph,
      getMouseOptions,
      getSelectedFunction,
    };
  }

  it('draws the callers above the function, and the callees below it', function () {
    const { drawLog } = setup();
    const getRows = (funcName: string) =>
      new Set(
        drawLog
          .filter(([cmd, text]) => cmd === 'fillText' && text === funcName)
          .map(([, , , y]) => y)
      );

    // Every row has a height of 16px, and the text is at 11px.
    const firstRow = 11;
    const lastRow = 300 - 16 + 11;
    expect(getRows('F')).toEqual(new Set([lastRow, firstRow]));
    expect(getRows('main')).toEqual(new Set([lastRow - 16]));
    expect(getRows('worker')).toEqual(new Set([lastRow - 16]));
    expect(getRows('leaf')).toEqual(new Set([firstRow + 16]));
    // This isn't related to F.
    expect(getRows('other')).toEqual(new Set());
  });

  it('shows the self time of the function in the tooltip of both graphs', function () {
    const { getGraph, funcNames, getState } = setup();
    expect(selectedThreadSelectors.getSelectedFunctionIndex(getState())).toBe(
      funcNames.F
    );
    for (const [name, offsetY] of [
      ['Callers', 295],
      ['Callees', 5],
    ] as const) {
      const { canvas } = getGraph(name);
      fireEvent(
        canvas,
        getMouseEvent('mousemove', {
          offsetX: 50,
          offsetY,
          pageX: 50,
          pageY: offsetY,
        })
      );
      const tooltip = ensureExists(
        document.querySelector<HTMLElement>('#root-overlay .tooltip')
      );
      expect(within(tooltip).getByText('F')).toBeInTheDocument();
      expect(within(tooltip).getByText('3.0ms (75%)')).toBeInTheDocument();
      // Only the third sample is in F itself.
      expect(
        within(tooltip).getByRole('meter', { name: 'Self samples overall' })
      ).toHaveValue(1);
      fireEvent(canvas, getMouseEvent('mouseout'));
    }
  });

  it('can move to a caller with its context menu', function () {
    const { getGraph, getMouseOptions, getSelectedFunction, funcNames } =
      setup();
    const { canvas } = getGraph('Callers');
    const options = getMouseOptions('worker');
    fireEvent(canvas, getMouseEvent('mousemove', options));
    fireFullContextMenu(canvas, options);
    fireFullClick(
      screen.getByRole('menuitem', { name: 'Show callers and callees' })
    );
    expect(getSelectedFunction()).toBe(funcNames.worker);
    // The keyboard focus moves to the function list.
    expect(document.activeElement).toHaveClass('treeViewBody');
  });

  it('applies transform shortcuts to the box that was selected with the keyboard', function () {
    const { getGraph, getState, funcNames } = setup();
    const { keyTarget } = getGraph('Callers');
    // In this graph the callers are above the function.
    fireEvent.keyDown(keyTarget, { key: 'ArrowUp' });
    fireEvent.keyDown(keyTarget, { key: 'ArrowRight' });
    fireEvent.keyDown(keyTarget, { key: 'm' });
    expect(selectedThreadSelectors.getTransformStack(getState())).toEqual([
      { type: 'merge-function', funcIndex: funcNames.worker },
    ]);
  });

  it('shows a message if the function has no samples in the preview selection', function () {
    const { dispatch } = setup();
    act(() => {
      dispatch(
        updatePreviewSelection({
          isModifying: false,
          selectionStart: 3,
          selectionEnd: 4,
        })
      );
    });
    expect(screen.queryByText('Callers')).not.toBeInTheDocument();
    expect(
      screen.getByText(/Select a function with samples/)
    ).toBeInTheDocument();
  });

  it('can be hidden, and is shown again by the context menu item', function () {
    const { dispatch, getState, funcNames, getSelectedFunction } = setup();
    const checkbox = screen.getByRole('checkbox', {
      name: 'Show callers and callees',
    });
    expect(checkbox).toBeChecked();

    checkbox.focus();
    fireFullClick(checkbox);
    expect(checkbox).not.toBeChecked();
    expect(getShowSandwichView(getState())).toBe(false);
    expect(screen.queryByText('Callers')).not.toBeInTheDocument();
    expect(screen.getByRole('tree')).toBeInTheDocument();
    // The function list is kept, and doesn't take the focus.
    expect(checkbox).toHaveFocus();

    // The item is also available for the selected function while it's hidden.
    act(() => {
      dispatch(changeRightClickedFunctionIndex(0, funcNames.F));
    });
    fireFullClick(
      screen.getByRole('menuitem', { name: 'Show callers and callees' })
    );
    expect(checkbox).toBeChecked();
    expect(screen.getByText('Callers')).toBeInTheDocument();
    expect(getSelectedFunction()).toBe(funcNames.F);
  });

  it('can be reached from the context menu of the other panels', function () {
    const {
      profile,
      funcNamesDictPerThread: [{ A, B }],
    } = getProfileFromTextSamples(`
      A
      B
    `);
    const store = storeWithProfile(profile);
    store.dispatch(changeRightClickedCallNode(0, [A, B]));
    store.dispatch(setContextMenuVisibility(true));
    render(
      <Provider store={store}>
        <CallNodeContextMenu />
      </Provider>
    );
    fireFullClick(screen.getByText('Show callers and callees'));
    expect(getSelectedTab(store.getState())).toBe('function-list');
    expect(
      selectedThreadSelectors.getSelectedFunctionIndex(store.getState())
    ).toBe(B);
  });
});
