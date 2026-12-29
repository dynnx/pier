import { childIsOpen } from "./child-open";
import { gatherCatalogAddons, type Addon } from "./addons";

/** The add-ons a search asks, kept between two searches unless one of the lists didn't come. */
export function createSearchAddons() {
  let kept: { key: string | null; child: boolean; addons: Addon[] } | null = null;
  let changes = 0;
  return {
    async get(authKey: string | null): Promise<Addon[]> {
      const child = childIsOpen();
      if (kept && kept.key === authKey && kept.child === child) return kept.addons;
      const now = changes;
      let whole = true;
      const addons = await gatherCatalogAddons(authKey, () => {
        whole = false;
      }).catch(() => {
        whole = false;
        return [] as Addon[];
      });
      if (whole && now === changes) kept = { key: authKey, child, addons };
      return addons;
    },
    drop(): void {
      changes += 1;
      kept = null;
    },
  };
}
