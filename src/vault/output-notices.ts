// The sentences that a notice adds to the result of a write (the folder that was created is mentioned in the
// result notice). Pure, so it is unit tested; src/generate.ts puts them after the text of the result notice.
import { strings } from "../core/i18n";
import type { WriteResult } from "./output";
import { OutputError } from "./output-path";

const deepest = (folders: readonly string[]): string | undefined => folders[folders.length - 1];

/**
 * What to say after a success, beyond the file's path: that the folder was created, and that the existing file changed
 * while the planner was drawn so that it was kept and the planner went to another name. `requestedPath` is the path that
 * the plan showed. Empty when there is nothing to add.
 */
export function successExtras(result: WriteResult, requestedPath: string): string[] {
  const text = strings();
  const extras: string[] = [];
  if (result.changedSincePlan) extras.push(text.ui("outputChangedMeanwhile", { path: requestedPath, saved: result.path }));
  const created = deepest(result.createdFolders);
  if (created !== undefined) extras.push(text.ui("outputFolderCreated", { folder: created }));
  return extras;
}

/** The message of a failed write, with a line naming the folder that was created before the failure and left in place. */
export function failureText(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error);
  const left = error instanceof OutputError ? deepest(error.createdFolders) : undefined;
  return left === undefined ? message : `${message} ${strings().ui("outputFolderLeft", { folder: left })}`;
}
