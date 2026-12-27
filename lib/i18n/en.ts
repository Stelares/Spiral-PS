// English dictionary — the source of truth for every user-visible
// string covered by i18n. pt-BR and es must satisfy this exact shape
// (see scripts/test-i18n-coverage.ts); adding a key here without a
// translation fails the coverage test and the typecheck.
import { enA } from "./en-a";
import { enB } from "./en-b";
import { enC } from "./en-c";
import { enD } from "./en-d";

export const en = {
  ...enA,
  ...enB,
  ...enC,
  ...enD,
};
export type Dictionary = typeof en;
