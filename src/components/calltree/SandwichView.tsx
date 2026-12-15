/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

import { Localized } from '@fluent/react';

import explicitConnect from 'firefox-profiler/utils/connect';
import { ResizableWithSplitter } from 'firefox-profiler/components/shared/ResizableWithSplitter';
import { selectedThreadSelectors } from 'firefox-profiler/selectors/per-thread';
import { getSelectedThreadsKey } from 'firefox-profiler/selectors/url-state';
import { SandwichGraph } from './SandwichGraph';

import type { IndexIntoFuncTable, ThreadsKey } from 'firefox-profiler/types';
import type { ConnectedProps } from 'firefox-profiler/utils/connect';

import './SandwichView.css';

type StateProps = {
  readonly threadsKey: ThreadsKey;
  readonly selectedFunctionIndex: IndexIntoFuncTable | null;
  readonly selectedFunctionHasSamples: boolean;
};

type Props = ConnectedProps<{}, StateProps, {}>;

/**
 * The callers and the callees of the function which is selected in the function
 * list. This is called "sandwich" because the function is in between the two.
 */
function SandwichViewImpl({
  threadsKey,
  selectedFunctionIndex,
  selectedFunctionHasSamples,
}: Props) {
  if (selectedFunctionIndex === null || !selectedFunctionHasSamples) {
    return (
      <div className="sandwichView sandwichViewEmpty">
        <Localized id="SandwichView--no-samples">
          <p>
            Select a function with samples in the current view to see its
            callers and callees.
          </p>
        </Localized>
      </div>
    );
  }

  const key = `${threadsKey}-${selectedFunctionIndex}`;
  return (
    <div className="sandwichView">
      <ResizableWithSplitter
        className="sandwichViewCallersWrapper"
        splitterPosition="end"
        controlledProperty="height"
        percent={true}
        initialSize="50%"
      >
        <section
          className="sandwichViewSection"
          aria-labelledby="sandwich-view-callers"
        >
          <Localized id="SandwichView--callers">
            <h2 className="sandwichViewHeader" id="sandwich-view-callers">
              Callers
            </h2>
          </Localized>
          <SandwichGraph
            key={key}
            direction="callers"
            funcIndex={selectedFunctionIndex}
          />
        </section>
      </ResizableWithSplitter>
      <section
        className="sandwichViewSection"
        aria-labelledby="sandwich-view-callees"
      >
        <Localized id="SandwichView--callees">
          <h2 className="sandwichViewHeader" id="sandwich-view-callees">
            Callees
          </h2>
        </Localized>
        <SandwichGraph
          key={key}
          direction="callees"
          funcIndex={selectedFunctionIndex}
        />
      </section>
    </div>
  );
}

export const SandwichView = explicitConnect<{}, StateProps, {}>({
  mapStateToProps: (state) => ({
    threadsKey: getSelectedThreadsKey(state),
    selectedFunctionIndex:
      selectedThreadSelectors.getSelectedFunctionIndex(state),
    selectedFunctionHasSamples:
      selectedThreadSelectors.getSelectedFunctionHasSamples(state),
  }),
  component: SandwichViewImpl,
});
