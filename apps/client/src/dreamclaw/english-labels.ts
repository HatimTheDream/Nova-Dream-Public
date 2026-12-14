type Catalog = { readonly [name: string]: string | Catalog };

// Calendar and Inbox own separate, static catalogs. Only look up literal labels
// so each screen can load without the other catalog or a language subscription.
export function englishLabels(catalog: Catalog) {
  return (key: string, fallback = key): string => {
    let value: string | Catalog = catalog;
    for (const part of key.split('.')) {
      if (typeof value === 'string' || !Object.hasOwn(value, part)) return fallback;
      value = value[part];
    }
    return typeof value === 'string' ? value : fallback;
  };
}
