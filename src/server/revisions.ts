import type { RevisionPolicy } from "../lib/domain";
import { AppError } from "./errors";

type Rule = { revisionPolicy: RevisionPolicy | null; revisionRounds: number | null };

/**
 * Works out the revision rule after a change. A number of rounds goes with
 * "limited" and only with it. Giving just a number means "limited".
 */
export function revisionRule(current: Rule, change: Partial<Rule>): Rule {
  const { revisionPolicy, revisionRounds } = change;
  // Callers may pass a whole record as `current`, so return only the two fields.
  if (revisionPolicy === undefined && revisionRounds === undefined) {
    return { revisionPolicy: current.revisionPolicy, revisionRounds: current.revisionRounds };
  }

  const policy =
    revisionPolicy !== undefined ? revisionPolicy : revisionRounds === null ? null : "limited";

  if (policy !== "limited") {
    if (typeof revisionRounds === "number") {
      throw new AppError(400, "Only a set number of rounds can have a number");
    }
    return { revisionPolicy: policy, revisionRounds: null };
  }
  const rounds = revisionRounds !== undefined ? revisionRounds : current.revisionRounds;
  if (rounds === null) throw new AppError(400, "Enter how many revision rounds are included");
  return { revisionPolicy: policy, revisionRounds: rounds };
}
