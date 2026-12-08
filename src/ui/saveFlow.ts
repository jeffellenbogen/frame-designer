import type { Project } from '../model/types';
import type { SaveResult } from '../model/store';
import { q } from './folderNotices';

export const SAVE_MS = 500;
export const QUOTA_MSG = "Couldn't save to this browser (storage full). Export the project to keep a copy.";
export const SAVE_FAIL_MSG = "Couldn't save to this browser. Export the project to keep a copy.";
const KEPT_OPEN_TAIL = "so it's still open. Export it or free space, then try again.";
/** Why switching projects was refused: the open project's edits couldn't be saved. */
export const keptOpenMessage = (name: string) => `Couldn't save ${q(name)}, ${KEPT_OPEN_TAIL}`;

/** One of the save-error banners, which a later good save clears. */
const isSaveError = (text: string) => text === QUOTA_MSG || text === SAVE_FAIL_MSG || text.endsWith(KEPT_OPEN_TAIL);

export interface SaveFlowDeps {
  project: () => Project;
  /** The browser copy, then the folder; null when nothing changed. */
  persist: (p: Project) => SaveResult | null;
  /** The project settled (undo checkpoint). */
  checkpoint: () => void;
  show: (text: string) => void;
  /** Hide the banner if `match` accepts the text it shows. */
  hide: (match: (text: string) => boolean) => void;
}

/** The app's delayed save of the open project. */
export function createSaveFlow(deps: SaveFlowDeps) {
  let timer: ReturnType<typeof setTimeout> | undefined;

  function cancel(): void {
    clearTimeout(timer);
    timer = undefined;
  }

  /** Saves now; false when the browser save failed (the banner says so). */
  function flush(): boolean {
    cancel();
    deps.checkpoint();
    const r = deps.persist(deps.project());
    if (r?.ok) deps.hide(isSaveError);
    if (!r || r.ok) return true;
    deps.show(r.reason === 'quota' ? QUOTA_MSG : SAVE_FAIL_MSG);
    return false;
  }

  return {
    schedule(): void {
      clearTimeout(timer);
      timer = setTimeout(flush, SAVE_MS);
    },
    cancel,
    flush,
    pending: (): boolean => timer !== undefined,
    /**
     * Before another project opens: saves the open one, even with no save pending (an earlier one may
     * have failed). False, with a banner, when it couldn't be saved; then it must stay open.
     */
    leave(): boolean {
      if (flush()) return true;
      deps.show(keptOpenMessage(deps.project().name));
      return false;
    },
  };
}
