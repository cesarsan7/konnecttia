import {
  type OperationMode,
  type OperationRules,
  operationRules,
  parseOperationMode,
} from "@konnecttia/domain";
import { CONFIG_KEY } from "./restaurants";

/** `true`/`1`/`si` activan la opción; cualquier otro valor (o ninguno) la deja apagada. */
export function parseFlag(value: string | null | undefined): boolean {
  return value === "true" || value === "1" || value === "si";
}

/** Modo de operación y reglas del local a partir de su configuración. */
export function operationOf(config: ReadonlyMap<string, string>): {
  readonly mode: OperationMode;
  readonly rules: OperationRules;
} {
  const mode = parseOperationMode(config.get(CONFIG_KEY.OperationMode));
  return {
    mode,
    rules: operationRules(mode, parseFlag(config.get(CONFIG_KEY.TableOrdersWithPos))),
  };
}

export const operationRulesOf = (config: ReadonlyMap<string, string>): OperationRules =>
  operationOf(config).rules;
