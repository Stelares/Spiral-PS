// Spanish dictionary. Must satisfy the Dictionary type
// (typeof en) exactly — see scripts/test-i18n-coverage.ts.
import type { Dictionary } from "./en";

import { esA } from "./es-a";
import { esB } from "./es-b";
import { esC } from "./es-c";
import { esD } from "./es-d";

export const es: Dictionary = {
  ...esA,
  ...esB,
  ...esC,
  ...esD,
};