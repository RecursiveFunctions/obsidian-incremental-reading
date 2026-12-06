/**
 * Pure cursor-restoration rules for Undo in `IrReviewView`.
 *
 * Handles mid-pass rewinds, 1-card and N-card `Session complete` rewinds, and
 * rewinding out of a just-triggered `Final Drill` transition when the final
 * due/neural card was graded `Again` or `Hard` by mistake.
 */

export interface PreDrillUndoMeta<TPhase extends string = string> {
  readonly lastGradedId: string;
  readonly queueIds: readonly string[];
  readonly indexBeforeAdvance: number;
  readonly sessionPhase: TPhase;
  readonly isNeural: boolean;
}

export type PostUndoCursorDecision<TPhase extends string = string> =
  | { readonly kind: "step-back"; readonly nextIndex: number }
  | {
      readonly kind: "restore-pre-drill";
      readonly nextIndex: number;
      readonly sessionPhase: TPhase;
      readonly isNeural: boolean;
    }
  | { readonly kind: "stay" };

export function resolvePostUndoCursor<TPhase extends string = string>(input: {
  readonly targetId: string;
  readonly queueIds: readonly string[];
  readonly index: number;
  readonly sessionComplete: boolean;
  readonly sessionPhase: TPhase;
  readonly preDrill: PreDrillUndoMeta<TPhase> | null;
}): PostUndoCursorDecision<TPhase> {
  if (input.index > 0 && input.index <= input.queueIds.length) {
    const prevId = input.queueIds[input.index - 1];
    if (prevId === input.targetId) {
      return { kind: "step-back", nextIndex: input.index - 1 };
    }
  }

  if (
    input.sessionPhase === "drill" &&
    input.index === 0 &&
    input.preDrill &&
    input.preDrill.lastGradedId === input.targetId &&
    input.preDrill.indexBeforeAdvance >= 0 &&
    input.preDrill.indexBeforeAdvance < input.preDrill.queueIds.length
  ) {
    return {
      kind: "restore-pre-drill",
      nextIndex: input.preDrill.indexBeforeAdvance,
      sessionPhase: input.preDrill.sessionPhase,
      isNeural: input.preDrill.isNeural,
    };
  }

  return { kind: "stay" };
}
