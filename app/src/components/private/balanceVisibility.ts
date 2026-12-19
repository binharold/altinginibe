/**
 * Pure state transitions and listener lifecycle for displaying STRK20 private balances.
 * Keeps no wallet addresses or account references; only explicit clicks may trigger reads.
 */
import type { PrivateBalances } from "@/lib/strk20/privateTools";

export interface BalanceVisibilityState {
  balances: PrivateBalances | null;
  generation: number;
  activeReadId: number | null;
  panelOpen: boolean;
  pageHidden: boolean;
}

export function createBalanceVisibilityState(init?: {
  panelOpen?: boolean;
  pageHidden?: boolean;
}): BalanceVisibilityState {
  return {
    balances: null,
    generation: 0,
    activeReadId: null,
    panelOpen: init?.panelOpen ?? false,
    pageHidden: init?.pageHidden ?? false,
  };
}

export function beginBalanceRead(state: BalanceVisibilityState): {
  state: BalanceVisibilityState;
  readId: number;
} {
  const readId = state.generation + 1;
  return {
    readId,
    state: {
      ...state,
      balances: null,
      generation: readId,
      activeReadId: readId,
    },
  };
}

export function resolveBalanceRead(
  state: BalanceVisibilityState,
  readId: number,
  balances: PrivateBalances | null
): BalanceVisibilityState {
  if (
    balances === null ||
    state.activeReadId !== readId ||
    state.generation !== readId ||
    !state.panelOpen ||
    state.pageHidden
  ) {
    if (state.activeReadId === readId) {
      return {
        ...state,
        activeReadId: null,
      };
    }
    return state;
  }
  return {
    ...state,
    balances,
    activeReadId: null,
  };
}

export function failBalanceRead(
  state: BalanceVisibilityState,
  readId: number
): BalanceVisibilityState {
  if (state.activeReadId !== readId && state.generation !== readId) {
    return state;
  }
  return {
    ...state,
    balances: null,
    activeReadId: null,
    generation: state.generation + 1,
  };
}

export function invalidateBalanceDisplay(
  state: BalanceVisibilityState,
  patch?: Partial<Pick<BalanceVisibilityState, "panelOpen" | "pageHidden">>
): BalanceVisibilityState {
  return {
    balances: null,
    activeReadId: null,
    generation: state.generation + 1,
    panelOpen: patch?.panelOpen ?? state.panelOpen,
    pageHidden: patch?.pageHidden ?? state.pageHidden,
  };
}

export function setPanelVisibility(
  state: BalanceVisibilityState,
  open: boolean
): BalanceVisibilityState {
  if (!open) {
    if (!state.panelOpen && state.balances === null && state.activeReadId === null) {
      return state;
    }
    return invalidateBalanceDisplay(state, { panelOpen: false });
  }
  if (state.panelOpen) {
    return state;
  }
  // Reopening never restores prior balances or initiates a wallet read; bump generation
  // so any request started before a close/reopen cycle can never populate this view.
  return invalidateBalanceDisplay(state, { panelOpen: true });
}

export function setPageVisibilityHidden(
  state: BalanceVisibilityState,
  hidden: boolean
): BalanceVisibilityState {
  if (hidden) {
    if (state.pageHidden && state.balances === null && state.activeReadId === null) {
      return state;
    }
    return invalidateBalanceDisplay(state, { pageHidden: true });
  }
  if (!state.pageHidden) {
    return state;
  }
  return {
    ...state,
    pageHidden: false,
  };
}

export interface BalanceVisibilityController {
  getState: () => BalanceVisibilityState;
  subscribe: (listener: () => void) => () => void;
  setPanelOpen: (open: boolean) => void;
  setPageHidden: (hidden: boolean) => void;
  onSessionChanged: () => void;
  onShieldStarted: () => void;
  onUnmount: () => void;
  requestRead: () => Promise<void>;
}

export function createBalanceVisibilityController(deps: {
  readBalances: () => Promise<PrivateBalances | null>;
  getSessionToken: () => number | null;
  initialPanelOpen?: boolean;
  initialPageHidden?: boolean;
}): BalanceVisibilityController {
  let state = createBalanceVisibilityState({
    panelOpen: deps.initialPanelOpen,
    pageHidden: deps.initialPageHidden,
  });
  const listeners = new Set<() => void>();

  const emit = () => {
    for (const listener of [...listeners]) {
      listener();
    }
  };

  const commit = (next: BalanceVisibilityState) => {
    if (next === state) return;
    state = next;
    emit();
  };

  const onSessionChanged = () => {
    commit(invalidateBalanceDisplay(state));
  };

  return {
    getState: () => state,
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    setPanelOpen(open) {
      commit(setPanelVisibility(state, open));
    },
    setPageHidden(hidden) {
      commit(setPageVisibilityHidden(state, hidden));
    },
    onSessionChanged,
    onShieldStarted() {
      commit(invalidateBalanceDisplay(state));
    },
    onUnmount() {
      state = invalidateBalanceDisplay(state);
    },
    async requestRead() {
      const startToken = deps.getSessionToken();
      if (startToken === null) {
        onSessionChanged();
        return;
      }
      const begun = beginBalanceRead(state);
      const { readId } = begun;
      commit(begun.state);
      try {
        const result = await deps.readBalances();
        if (deps.getSessionToken() !== startToken) {
          commit(failBalanceRead(state, readId));
          return;
        }
        commit(resolveBalanceRead(state, readId, result));
      } catch (err) {
        const wasCurrent = state.activeReadId === readId || state.generation === readId;
        const sameSession = deps.getSessionToken() === startToken;
        commit(failBalanceRead(state, readId));
        if (wasCurrent && sameSession) {
          throw err;
        }
      }
    },
  };
}

type DocumentLike = Pick<
  Document,
  "hidden" | "visibilityState" | "addEventListener" | "removeEventListener"
>;
type WindowLike = Pick<Window, "addEventListener" | "removeEventListener">;

function isDocumentHidden(doc?: DocumentLike): boolean {
  if (!doc) return false;
  return Boolean(doc.hidden) || doc.visibilityState === "hidden";
}

/**
 * Binds session, visibilitychange, pagehide, and pageshow listeners for a mounted panel.
 * Deliberately does NOT subscribe to focus/blur so wallet extension popups do not wipe
 * active reads and returning focus never auto-requests private balances.
 */
export function attachBalanceVisibilityListeners(
  controller: BalanceVisibilityController,
  env: {
    document?: DocumentLike;
    window?: WindowLike;
    isPanelOpen?: () => boolean;
    subscribeSession: (listener: () => void) => () => void;
  }
): () => void {
  const { document: doc, window: win } = env;
  controller.setPanelOpen(env.isPanelOpen?.() ?? false);
  controller.setPageHidden(isDocumentHidden(doc));

  const unsubscribeSession = env.subscribeSession(() => {
    controller.onSessionChanged();
  });

  const handleVisibilityChange = () => {
    controller.setPageHidden(isDocumentHidden(doc));
  };
  const handlePageHide = () => {
    controller.setPageHidden(true);
  };
  const handlePageShow = () => {
    controller.setPageHidden(isDocumentHidden(doc));
  };

  doc?.addEventListener("visibilitychange", handleVisibilityChange);
  win?.addEventListener("pagehide", handlePageHide);
  win?.addEventListener("pageshow", handlePageShow);

  let cleaned = false;
  return () => {
    if (cleaned) return;
    cleaned = true;
    doc?.removeEventListener("visibilitychange", handleVisibilityChange);
    win?.removeEventListener("pagehide", handlePageHide);
    win?.removeEventListener("pageshow", handlePageShow);
    unsubscribeSession();
    controller.onUnmount();
  };
}
