export type CapturedReviewSelection =
  | {
      readonly ok: true;
      readonly text: string;
      readonly start: number;
      readonly end: number;
      readonly surface?: "main" | "context";
    }
  | {
      readonly ok: false;
      readonly reason: string;
      readonly renderedText?: string;
      readonly surface?: "main" | "context";
      readonly nonHostDom?: string;
    };

export interface PriorityPreviewSummary {
  readonly priority: number;
  readonly label: string;
}

export type StagedPriorityExtractTarget<
  TPdfSel,
  TReviewView,
  TMarkdownView,
  TRange,
> =
  | {
      readonly kind: "pdf";
      readonly selection: TPdfSel | null;
      readonly computed: PriorityPreviewSummary;
    }
  | {
      readonly kind: "review";
      readonly view: TReviewView;
      readonly elementId: string;
      readonly capturedSelection: CapturedReviewSelection;
      readonly computed: PriorityPreviewSummary;
    }
  | {
      readonly kind: "markdown";
      readonly view: TMarkdownView;
      readonly filePath: string;
      readonly capturedRange: TRange | null;
      readonly capturedText?: string;
      readonly hadSelection: boolean;
      readonly computed: PriorityPreviewSummary;
    };

export function cloneDomRange<TRange extends { cloneRange?: () => TRange }>(
  range: TRange | null | undefined,
): TRange | null {
  if (!range) return null;
  return typeof range.cloneRange === "function" ? range.cloneRange() : range;
}

export interface PriorityExtractCommitAdapters<
  TPdfSel,
  TReviewView,
  TMarkdownView,
  TRange,
> {
  extractPdf: (
    selection: TPdfSel | null,
    opts: { readonly priorityOverride: number },
  ) => Promise<unknown>;
  currentReviewElementId: (view: TReviewView) => string | null;
  extractReview: (
    view: TReviewView,
    opts: {
      readonly priorityOverride: number;
      readonly capturedSelection?: CapturedReviewSelection;
    },
  ) => Promise<unknown>;
  markdownCurrentFilePath: (view: TMarkdownView) => string | null;
  markdownHasLiveOrHeldSelection: (view: TMarkdownView) => boolean;
  extractMarkdown: (
    view: TMarkdownView,
    opts: { readonly priorityOverride: number; readonly capturedText?: string },
    capturedRange: TRange | null,
  ) => Promise<unknown>;
  onStaleTarget: (message: string) => void;
}

export async function commitStagedPriorityExtract<
  TPdfSel,
  TReviewView,
  TMarkdownView,
  TRange,
>(
  priority: number,
  staged: StagedPriorityExtractTarget<TPdfSel, TReviewView, TMarkdownView, TRange>,
  adapters: PriorityExtractCommitAdapters<TPdfSel, TReviewView, TMarkdownView, TRange>,
): Promise<boolean> {
  const opts = { priorityOverride: priority } as const;
  switch (staged.kind) {
    case "pdf": {
      await adapters.extractPdf(staged.selection, opts);
      return true;
    }
    case "review": {
      if (adapters.currentReviewElementId(staged.view) !== staged.elementId) {
        adapters.onStaleTarget(
          "Incremental Reading: review card changed before extracting.",
        );
        return false;
      }
      await adapters.extractReview(staged.view, {
        priorityOverride: priority,
        capturedSelection: staged.capturedSelection,
      });
      return true;
    }
    case "markdown": {
      if (adapters.markdownCurrentFilePath(staged.view) !== staged.filePath) {
        adapters.onStaleTarget(
          "Incremental Reading: target note changed or closed before extracting.",
        );
        return false;
      }
      const hasCapturedText = Boolean(staged.capturedText?.trim());
      if (
        !staged.capturedRange &&
        !staged.hadSelection &&
        !hasCapturedText &&
        !adapters.markdownHasLiveOrHeldSelection(staged.view)
      ) {
        adapters.onStaleTarget("Incremental Reading: nothing selected.");
        return false;
      }
      await adapters.extractMarkdown(
        staged.view,
        {
          priorityOverride: priority,
          ...(hasCapturedText ? { capturedText: staged.capturedText } : {}),
        },
        staged.capturedRange,
      );
      return true;
    }
  }
}
