import type { ModelCatalogEntry, ModelCredential } from "@mibbo/contracts";
import type { ConnectedModelChoice } from "@mibbo/core";
import { connectedModelChoices } from "@mibbo/core";
import { localizeModelEntry } from "@mibbo/i18n/model-provider";

export { modelOptionKey, parseModelOptionKey } from "@mibbo/core";

/** The models the connected credentials can run, as one list for a picker. */
export function connectedModelOptions(
  credentials: ModelCredential[],
  catalog: ModelCatalogEntry[],
): ConnectedModelChoice[] {
  return connectedModelChoices(credentials, catalog.map(localizeModelEntry));
}
