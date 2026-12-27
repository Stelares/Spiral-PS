// Brazilian Portuguese dictionary. Must satisfy the Dictionary type
// (typeof en) exactly — see scripts/test-i18n-coverage.ts.
import type { Dictionary } from "./en";

import { ptBRA } from "./pt-BR-a";
import { ptBRB } from "./pt-BR-b";
import { ptBRC } from "./pt-BR-c";
import { ptBRD } from "./pt-BR-d";

export const ptBR: Dictionary = {
  ...ptBRA,
  ...ptBRB,
  ...ptBRC,
  ...ptBRD,
};