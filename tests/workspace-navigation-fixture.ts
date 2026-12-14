import assert from 'node:assert/strict';
import { NavigationRail } from '../apps/client/src/NavigationRail';

type Mounted = {
  find(predicate: (node: any) => boolean): any;
  flush(): Promise<void>;
  update(props: object): Promise<void>;
};

// The hook harness renders one component at a time. Mount the actual rail
// separately, and refresh its Workspace callbacks before every interaction.
export function workspaceNavigation(mount: (component: typeof NavigationRail, props: any) => Mounted) {
  const rails = new WeakMap<Mounted, Mounted>();
  return async (app: Mounted, label: string) => {
    const props = () => app.find(node => node.type === NavigationRail).props;
    let rail = rails.get(app);
    if (rail) await rail.update(props());
    else {
      rail = mount(NavigationRail, props());
      rails.set(app, rail);
      await rail.flush();
    }
    const nav = rail.find(node => node.type === 'nav' && node.props.id === 'main-navigation');
    assert.equal(nav.props.hidden, false);
    const button = rail.find(node => node.type === 'button' && node.props['aria-label'] === label);
    button.props.onClick();
    await app.flush();

    // A writing guard may have refused the move. The rail must still show
    // the route the workspace actually kept.
    await rail.update(props());
    const route = app.find(node => node.props['data-route']).props['data-route'];
    if (route !== 'search') {
      const active = rail.find(node => node.type === 'button' && node.props['aria-current'] === 'page');
      assert.equal(active.props['aria-label'], route === 'settings' ? 'Settings' : props().modules[route].label);
    }
  };
}
