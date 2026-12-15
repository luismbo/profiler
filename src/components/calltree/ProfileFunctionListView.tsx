/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

import classNames from 'classnames';

import { FunctionList } from './FunctionList';
import { SandwichView } from './SandwichView';
import { ResizableWithSplitter } from 'firefox-profiler/components/shared/ResizableWithSplitter';
import { StackSettings } from 'firefox-profiler/components/shared/StackSettings';
import { TransformNavigator } from 'firefox-profiler/components/shared/TransformNavigator';
import { getShowSandwichView } from 'firefox-profiler/selectors/url-state';
import explicitConnect from 'firefox-profiler/utils/connect';

import type { ConnectedProps } from 'firefox-profiler/utils/connect';

type StateProps = {
  readonly showSandwichView: boolean;
};

type Props = ConnectedProps<{}, StateProps, {}>;

const ProfileFunctionListViewImpl = ({ showSandwichView }: Props) => (
  <div
    className="treeAndSidebarWrapper"
    id="function-list-tab"
    role="tabpanel"
    aria-labelledby="function-list-tab-button"
  >
    <StackSettings hideInvertCallstack />
    <TransformNavigator />
    <div
      className={classNames('functionListAndSandwich', {
        sandwichHidden: !showSandwichView,
      })}
    >
      <ResizableWithSplitter
        className="functionListWrapper"
        splitterPosition="end"
        controlledProperty="width"
        percent={true}
        initialSize="50%"
      >
        <FunctionList />
      </ResizableWithSplitter>
      {showSandwichView ? <SandwichView /> : null}
    </div>
  </div>
);

export const ProfileFunctionListView = explicitConnect<{}, StateProps, {}>({
  mapStateToProps: (state) => ({
    showSandwichView: getShowSandwichView(state),
  }),
  component: ProfileFunctionListViewImpl,
});
