import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type MouseEvent as ReactMouseEvent,
  type PointerEvent as ReactPointerEvent,
} from "react";
import { useQueryClient } from "@tanstack/react-query";
import { useNavigate, useParams, useSearchParams } from "react-router-dom";

import { queryKeys, useBook, useSeries, useSettings } from "../../api/queries";
import type { BookSummary } from "../../api/types";
import { EmptyState } from "../../components/ds/EmptyState";
import { cn } from "../../lib/cn";
import { formatViewerCounter } from "../../lib/format";
import { toggleFullscreen } from "../../lib/fullscreen";
import { DARK_MEDIA_QUERY, resolveTheme } from "../../lib/theme";
import { useMediaQuery } from "../../lib/useMediaQuery";
import { useShellData } from "../../lib/shellData";
import { useUiStore } from "../../store/ui";
import { settleMutations, type Settled } from "./settleMutations";
import { HeaderAccount } from "../auth/LogoutButton";
import {
  registerChromeFocusHold,
  selectStaleAckOwed,
  useViewerStore,
  type DisplayMode,
  type FitMode,
  type ReadingDirection,
} from "../../store/viewer";
import { NextVolumeCard } from "./NextVolumeCard";
import {
  PAGE_LOADING_LABEL,
  PageLoadingIndicator,
} from "./PageLoadingIndicator";
import { PageStage } from "./PageStage";
import { ViewerBottomBar } from "./ViewerBottomBar";
import { ViewerTopBar } from "./ViewerTopBar";
import { CoverDialog } from "./CoverDialog";
import { bookErrorMessage } from "./bookErrors";
import {
  PAGE_FILTER_VAR,
  isCorrected,
  selectDisplayStatus,
  selectPageFilter,
  useDisplayStore,
} from "./displayCorrection";
import {
  makeDimsLookup,
  nextPage,
  prevPage,
  stagePages,
  type PageDims,
} from "./fit";
import { usePrefsWriter } from "./prefsWriter";
import { useDelayedFlag } from "./useDelayedFlag";
import { DEFAULT_PREFETCH, usePrefetch } from "./usePrefetch";
import { useProgressSync } from "./useProgressSync";
import { useTouchZones, zoneAt, type StageZone } from "./useTouchZones";
import { useViewerKeys } from "./useViewerKeys";

/**
 * Screen 3 — the viewer (prd UI-003, FR-VWR-001..012, ui-spec §6).
 *
 * Route element for `/series/:sid/books/:bid`, and the one place the fifteen
 * pieces of this package are actually wired together. Everything below is a
 * composition decision the parts cannot make for themselves:
 *
 *  * **The dark wrapper.** `<div data-theme="dark">` re-scopes the whole token
 *    layer, so the viewer is the same near-black ground in both app themes
 *    (NFR-CMP-003) without a single hardcoded colour. `--color-bg` inside it is
 *    already the near-black reading ground, which is why the components use
 *    `bg-bg`/`text-ink` and not the ui-spec's `background: var(--color-text)` —
 *    that inversion is the prototype's way of saying the same thing from
 *    *outside* a themed scope.
 *    The next-volume card deliberately steps back out to the app theme (§6.5),
 *    which is why `appTheme` is threaded into it as a prop.
 *  * **`cursor: none`.** design.md principle 2: while reading there is no UI,
 *    and the pointer is UI. Ruling **E-27** separated it from the chrome: the
 *    cursor answers to the pointer's own idleness, the chrome answers only to
 *    the screen edges, the centre tap and `H`. Before E-27 they were one thing,
 *    which meant the smallest nudge of the mouse raised three rows of controls
 *    over the page — the state the ruling exists to remove.
 *  * **Where each page number comes from.** The store owns the current page;
 *    the *opening* page is the route's `?page=` (set by the series screen) or
 *    the server's `progress.last_page` (FR-VWR-009 resume). The guard is a ref
 *    on the book id (`openedRef`), not a dependency list — the prefs write puts the fresh
 *    prefs into the book cache, and a re-run would throw the reader back to
 *    where they resumed on every 양면/화면 press.
 *  * **Which page turn.** `nextPage`/`prevPage` committed through the store's
 *    `turnTo` — never `goTo`. The stride has to be however many pages are
 *    *actually* on screen, so a landscape scan (FR-VWR-004) does not put the
 *    book one page out of phase; and `goTo` wakes the chrome, which a page turn
 *    must not do (E-27). `goTo` is what the slider and the thumbnail strip call,
 *    where the bar must not vanish under the press.
 *  * **What "loading" means.** A page is pending until its `<img>` has fired
 *    `load` or `error`. That, delayed by 240 ms, is the only thing that shows
 *    the indicator — the stage itself is never blanked (ui-spec §6.3).
 */

/** What `PageFrame` has told us about a page: decoded size, and that it settled. */
interface DecodeState {
  /** `bookId:cv` — a new content version invalidates every measurement. */
  key: string;
  measured: Map<number, PageDims>;
  /** Pages whose image has loaded *or* failed; either way it is no longer pending. */
  settled: Set<number>;
}

function emptyDecodeState(key: string): DecodeState {
  return { key, measured: new Map(), settled: new Set() };
}

/** The cursor goes this long after the pointer stops moving (E-27). */
export const POINTER_IDLE_MS = 1600;

/**
 * How deep the screen-edge strips reach (E-27).
 *
 * 44px is the tap target the responsive layer uses everywhere else, and it is
 * also roughly the height of the bar each strip summons — so the gesture is
 * "reach for where the bar will be", not "find an invisible line".
 *
 * Exported because it is also *where the pointer has to not already be* for a
 * strip to count as entered (E-31, `edgeBandAt` below), which is a rule the unit
 * tier has to be able to state in the same numbers the screen uses.
 */
export const EDGE_STRIP_PX = 44;

/** Which end of the screen a strip is at — and which band belongs to it. */
type EdgeBand = "top" | "bottom";

/**
 * Which of the two screen-edge bands a pointer at `clientY` is in, if either.
 *
 * The viewer root is `fixed inset-0`, so the viewport *is* its box — hence
 * `innerHeight` rather than a rect off `rootRef`, which is also the only one of
 * the two a layout-less DOM can answer.
 *
 * **Which band, not merely whether.** There are two strips and they are two
 * different places; a pointer resting in one of them is no reason to refuse the
 * *other*, which a boolean cannot express. Crossing the screen from the top band
 * into the bottom strip is the plainest entry there is, and the browser hands
 * that crossing to the gate before the `mousemove` that would report the new
 * position — boundary events are dispatched first — so a one-bit memory answers
 * it with the band the pointer just left, and the strip stays silent.
 *
 * This is deliberately **geometry**, not a hit test. E-31 forbids deriving the
 * wake from the same signal as E-30's hold: the hold asks the browser what node
 * is under the pointer *now*, and the strip does not exist while the chrome is
 * up, so that question can never distinguish "the pointer walked in" from "the
 * strip appeared underneath it".
 */
function edgeBandAt(clientY: number): EdgeBand | null {
  if (clientY < EDGE_STRIP_PX) return "top";
  if (clientY > window.innerHeight - EDGE_STRIP_PX) return "bottom";
  return null;
}

/** The one sentence that explains a viewer which opens with nothing on it. */
export const CHROME_HINT =
  "좌·우 클릭으로 페이지 · 중앙 클릭 또는 상하 가장자리로 컨트롤";

/** FR-VWR-009's one line. */
const STALE_NOTICE = "파일이 변경되었습니다";

/**
 * The two surfaces the chrome can be held open from — by a pointer resting on
 * one (E-30), or by the keyboard's focus inside one (E-62).
 */
const CHROME_BARS =
  '[data-role="viewer-top-bar"],[data-role="viewer-bottom-bar"]';

/** Whether a node — under the pointer, or holding the focus — belongs to one of the two bars. */
function inChrome(node: EventTarget | null): boolean {
  return node instanceof Element && node.closest(CHROME_BARS) !== null;
}

/** Whether the focus is in what opens inside the bottom bar: the thumbnail strip or the 보정 panel. */
function inBarPanel(node: Element | null): boolean {
  return (
    node?.closest(
      '[data-role="thumbnail-strip"],[data-role="display-panel"]',
    ) != null
  );
}

/**
 * `KeyboardEvent.key` values that only modify another key (UI Events, "Modifier
 * keys"; `OS` is Firefox's old name for Meta). Pressed alone they operate
 * nothing, so they are not the keyboard taking over a bar (E-62 §2.4).
 */
const MODIFIER_KEYS: ReadonlySet<string> = new Set([
  "Alt",
  "AltGraph",
  "CapsLock",
  "Control",
  "Fn",
  "FnLock",
  "Hyper",
  "Meta",
  "NumLock",
  "OS",
  "ScrollLock",
  "Shift",
  "Super",
  "Symbol",
  "SymbolLock",
]);

export function ViewerPage() {
  const { auth } = useShellData();
  // Kept whole, not only destructured: the object itself is the open effect's
  // "a navigation landed here" token — see `openedRef`.
  const params = useParams();
  const seriesId = params.sid ?? "";
  const bookId = params.bid ?? "";
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();

  const rootRef = useRef<HTMLDivElement | null>(null);
  const stageZonesRef = useRef<HTMLDivElement | null>(null);

  const pageFilter = useDisplayStore(selectPageFilter);
  const corrected = useDisplayStore((s) => isCorrected(s.correction));
  const peek = useDisplayStore((s) => s.peek);
  const displayStatus = useDisplayStore(selectDisplayStatus);
  const fixLevels = useDisplayStore((s) => s.fixLevels);
  const togglePeek = useDisplayStore((s) => s.togglePeek);
  const [displayOpen, setDisplayOpen] = useState(false);
  // A layout effect, so the volume before never lends its correction to a painted frame.
  useLayoutEffect(() => {
    useDisplayStore.getState().open(bookId);
  }, [bookId]);

  const book = useBook(bookId, { enabled: bookId !== "" });
  const coverOpen = useUiStore((s) => s.overlays.includes("cover"));
  useEffect(
    () => () => {
      useUiStore.getState().closeOverlay("cover");
    },
    [bookId],
  );
  const queryClient = useQueryClient();
  /**
   * The cached detail is known to be out of date and its re-read is on the wire.
   * E-69 §2.3 moved the direction a book opens with to the server's ladder, so a
   * series or global direction change (and the seed upload) invalidates every
   * book — but an invalidated query still hands its old data to the next mount,
   * and this screen opens a book once. Opening on that data would open a volume
   * read earlier in the direction it had then, and the re-read landing a moment
   * later could not turn it. So the open waits for the re-read; a detail that is
   * merely old by `staleTime` still opens at once, as before.
   */
  const reReading =
    book.isFetching &&
    queryClient.getQueryState(queryKeys.books.detail(bookId))?.isInvalidated ===
      true;
  const settings = useSettings();
  // Only for the next-volume card's title/meta; the series detail is almost
  // always already in the cache because that is the screen the reader came from.
  const series = useSeries(seriesId, { enabled: seriesId !== "" });
  const { save: savePrefs, saveNow: savePrefsNow } = usePrefsWriter(bookId);

  const themeSetting = useUiStore((s) => s.theme);
  const systemDark = useMediaQuery(DARK_MEDIA_QUERY);
  const appTheme = resolveTheme(themeSetting, systemDark);
  const setRevealSeries = useUiStore((s) => s.setRevealSeries);

  const page = useViewerStore((s) => s.page);
  const pageCount = useViewerStore((s) => s.pageCount);
  const mode = useViewerStore((s) => s.mode);
  const dir = useViewerStore((s) => s.dir);
  const fit = useViewerStore((s) => s.fit);
  const chromeVisible = useViewerStore((s) => s.chromeVisible);
  const stripOpen = useViewerStore((s) => s.stripOpen);
  const dragging = useViewerStore((s) => s.dragging);
  const dragPage = useViewerStore((s) => s.dragPage);
  const open = useViewerStore((s) => s.open);
  const goTo = useViewerStore((s) => s.goTo);
  const turnTo = useViewerStore((s) => s.turnTo);
  const setMode = useViewerStore((s) => s.setMode);
  const setDirection = useViewerStore((s) => s.setDirection);
  const setFit = useViewerStore((s) => s.setFit);
  const setDragging = useViewerStore((s) => s.setDragging);
  const setLoading = useViewerStore((s) => s.setLoading);
  const toggleChrome = useViewerStore((s) => s.toggleChrome);
  const toggleStrip = useViewerStore((s) => s.toggleStrip);
  const wake = useViewerStore((s) => s.wake);
  const holdChrome = useViewerStore((s) => s.holdChrome);
  const releaseChrome = useViewerStore((s) => s.releaseChrome);
  const syncPage = useViewerStore((s) => s.syncPage);
  const hintVisible = useViewerStore((s) => s.hintVisible);
  // E-45 §1: latched when the book was opened, not re-derived from the query
  // cache per render.
  const staleVisible = useViewerStore((s) => s.staleVisible);
  // Not `s.staleSeen`. The latch and this screen's writer can be looking at two
  // different books for the length of a volume change (E-45 §1 REVISION), and
  // `selectStaleAckOwed` is where that is decided — see the effect below.
  const staleAckOwed = useViewerStore((s) => selectStaleAckOwed(s, bookId));
  const dismissStale = useViewerStore((s) => s.dismissStale);

  const detail = book.data;
  const cv = detail?.cv ?? null;
  const pages = useMemo(() => detail?.pages ?? [], [detail]);
  const decodeKey = `${bookId}:${cv ?? ""}`;

  const [decoded, setDecoded] = useState<DecodeState>(() =>
    emptyDecodeState(decodeKey),
  );
  // Derived during render rather than in an effect: an effect would let one
  // frame paint with the previous book's measurements still in force.
  if (decoded.key !== decodeKey) setDecoded(emptyDecodeState(decodeKey));

  const dims = useMemo(
    () => makeDimsLookup(pages, decoded.measured, book.data?.kind === "pdf"),
    [pages, decoded.measured, book.data?.kind],
  );
  const shown = useMemo(
    () => stagePages(page, pageCount, mode, dims),
    [dims, mode, page, pageCount],
  );

  // 세로 scrolls through the whole book, so only the page the reader is on can
  // meaningfully be "the page being waited for".
  const watched = mode === "vertical" ? [page] : shown;
  const pending = pageCount > 0 && watched.some((n) => !decoded.settled.has(n));
  const showIndicator = useDelayedFlag(pending);

  useEffect(() => {
    setLoading(pending);
  }, [pending, setLoading]);

  const onPageLoaded = useCallback(
    (n: number, width: number, height: number) => {
      setDecoded((previous) => {
        const measured = new Map(previous.measured);
        measured.set(n, { w: width, h: height });
        const settled = new Set(previous.settled);
        settled.add(n);
        return { ...previous, measured, settled };
      });
    },
    [],
  );

  const onPageFailed = useCallback((n: number) => {
    setDecoded((previous) => {
      const settled = new Set(previous.settled);
      settled.add(n);
      return { ...previous, settled };
    });
  }, []);

  // -------------------------------------------------------------------------
  // Opening and closing
  // -------------------------------------------------------------------------

  const requestedPage = Number(searchParams.get("page"));

  /**
   * The book this instance opened, and the route render it last saw it under.
   *
   * A book id alone used to be the whole latch, and it was never tied to the
   * store being open. Two sequences close the store **without unmounting this
   * instance**, and each left the latch set over a closed store, so the viewer
   * never opened again (store `bookId` null under a mounted screen):
   *
   *  * StrictMode's dev mount → unmount → mount. Refs survive it; the unmount
   *    cleanup below closes the store, so it also clears the latch.
   *  * 뒤로 / 라이브러리 / `Esc` call `close()` synchronously — the global `Esc`
   *    ladder keys off `bookId !== null`, so the close cannot wait — while the
   *    navigation away is a transition. A return to this URL before that
   *    transition commits (the browser's Back, say) supersedes it, and the
   *    route this instance renders never changed.
   *
   * **Why `params` and not `location.key`.** Back is a POP to the very history
   * entry the leave started from, which hands back that entry's *own* key —
   * measured: `default` before, `default` after — and the router memoises the
   * location by its fields, so neither the key nor the location object moves.
   * `useParams()` is rebuilt every time the router renders this route, which is
   * what a navigation landing here does, POP included.
   *
   * **Why the route, and not merely "is the store closed".** The leave's own
   * `close()` leaves a closed store under a mounted viewer for as long as its
   * transition is in flight. A detail write landing then (a progress `PUT`'s
   * answer — `useSaveProgress.onSuccess` replaces `books.detail`) re-runs this
   * effect, and reopening there resets the page to `?page=` just before the
   * unmount flush writes it (D-13). No route render since the store was last
   * seen open means the close was the leave's, and it stands.
   *
   * **Every leave takes the latch itself.** Left before its detail answers, a
   * cold entry has opened nothing, so the leave found the latch empty — or
   * holding the volume before, after 다음 권 — and a detail landing inside it
   * opened the book: the unmount flush then wrote `?page=` as progress for a book
   * the reader never saw, and moved it up 이어보기. So a leave latches the book
   * the last committed route names, under that route (`latchLeave`), and that
   * detail meets the rule above. A return to this URL before the leave commits
   * renders the route again, so it still opens.
   *
   * *Every* leave, not the first: a return before the detail answers renders the
   * route while the open effect, with no detail, stops at its first line and
   * leaves the latch on the first leave's route — so a second leave that kept it
   * made its own detail look navigated-to. And every leave, whoever makes it:
   * `exit` and `goLibrary` latch before they close (`closeForLeave`), and any
   * other close of an open store — the global `Esc` ladder, which closes the
   * store itself and navigates — is caught by a store subscription.
   *
   * **What is left: the browser's Back out of a cold entry.** There is no
   * `close()` to latch in, and until its transition commits nothing in the
   * committed tree says a leave has begun, so a detail landing in that window
   * still opens. What it writes is what an ordinary open writes.
   *
   * The assumption this rests on: the router renders this route during a leave
   * only to land a navigation. True while no route has a `loader` (a pending
   * leave would publish a `loading` state first) — see `router.tsx`.
   */
  const openedRef = useRef<{ bookId: string; route: object } | null>(null);

  /**
   * The `params` of the last route render this instance **committed** — what a
   * leave latches `openedRef` with. Written in an effect, not during render: a
   * render that never commits (a transition that suspends) must not move it.
   * A *layout* effect, not a passive one: the global `Esc` ladder is a native
   * `keydown` listener, not a React event, so it can run between a commit and
   * that commit's passive effects — and would latch the route before it.
   */
  const routeRef = useRef(params);
  useLayoutEffect(() => {
    routeRef.current = params;
  }, [params]);

  /** Latch the book the last committed route names, under that route — see `openedRef`. */
  const latchLeave = useCallback(() => {
    const route = routeRef.current;
    openedRef.current = { bookId: route.bid ?? "", route };
  }, []);

  useEffect(() => {
    if (detail === undefined || bookId === "" || reReading) return;
    const opened = openedRef.current;
    if (opened?.bookId === bookId) {
      const routedHere = opened.route !== params;
      opened.route = params;
      // Still open: a refetch, a `PUT`'s answer, a prefs write — and re-running
      // `open()` would throw the reader back to where they resumed.
      if (useViewerStore.getState().bookId === bookId) return;
      // Closed, and nothing has navigated here since: our own leave, in flight.
      if (!routedHere) return;
    }
    openedRef.current = { bookId, route: params };
    const resume =
      Number.isFinite(requestedPage) && requestedPage >= 1
        ? Math.trunc(requestedPage)
        : (detail.progress?.last_page ?? 1);
    open(bookId, {
      pageCount: detail.page_count,
      page: resume,
      mode: detail.prefs.display_mode,
      // E-69 §2.3: the server's ladder — the book's own direction, else the
      // series', else the global default — so every door into the viewer
      // (series screen, 이어보기, a pasted link) opens the same way. E-33 §2's
      // client-side seed is gone; nothing here may second-guess this value.
      dir: detail.prefs.reading_direction,
      fit: detail.prefs.fit_mode,
      // E-45 §1. This is the one moment `progress.stale` is trustworthy: the
      // detail has just been fetched and no `PUT` has answered over it yet.
      stale: detail.progress?.stale === true,
    });
  }, [bookId, detail, open, params, reReading, requestedPage]);

  // Leaving the screen must not leave a viewer open in the store — the global
  // `Esc` ladder and the shell both key off `bookId !== null`. The latch goes
  // with it, for StrictMode's remount of this same instance (see `openedRef`),
  // and goes *after* the close: the subscription below latches on that close if
  // it is still listening, which depends only on declaration order, and a latch
  // left over the remount (same instance, same `params`) never opens again.
  useEffect(
    () => () => {
      useViewerStore.getState().close();
      openedRef.current = null;
    },
    [],
  );

  // Any close of an open store under this screen is a leave, whoever makes it.
  // The global `Esc` ladder (`useHotkeys.ts`) closes the store itself before it
  // navigates, and never comes through `closeForLeave`: on a cold 다음 권 the
  // viewer's own keys are off (no detail yet) while the store still holds the
  // volume before, so nothing else would latch the volume being left.
  useEffect(
    () =>
      useViewerStore.subscribe((state, previous) => {
        if (previous.bookId !== null && state.bookId === null) latchLeave();
      }),
    [latchLeave],
  );

  /**
   * The close 뒤로 / 라이브러리 / `Esc` make before navigating away, latching
   * first — always; see `openedRef`. On a book this instance has opened that
   * rewrites the value already there: once the detail is in, the open effect
   * re-runs on every route render (`params` is a dependency) and moves the
   * latch's `route` to it, which is what `routeRef` holds by then. On a cold
   * entry the open effect has not got that far, so the latch may hold an older
   * route or another book, and only the leave can bring it up to date. The
   * subscription above cannot do it for this close: a cold first entry's store
   * was never open, so there is no close for it to see.
   */
  const closeForLeave = useCallback(() => {
    latchLeave();
    useViewerStore.getState().close();
  }, [latchLeave]);

  const exit = useCallback(() => {
    closeForLeave();
    void navigate(seriesId === "" ? "/" : `/series/${seriesId}`);
  }, [closeForLeave, navigate, seriesId]);

  /**
   * 라이브러리 — the whole shelf, not this book's volume list (**E-34**).
   *
   * **It does not clear `scope` or `q`, and that is the ruling.** The prototype's
   * `goLibrary` sets `scope: 'all'` and `q: ''` alongside the navigation, which
   * costs it nothing: there they are volatile `setState`. Here `library_scope`
   * is an A-5 write-back — `useLibrarySettingsSync` PUTs it to `/api/settings`
   * and it is in `localStorage` besides — so the same two lines would read, to
   * the reader, as "leaving the viewer permanently unset my sidebar filter", on
   * every machine and every session after.
   *
   * What it does instead is arm the reveal: the library scrolls the series this
   * book belongs to into view and focuses its card, which is the orientation the
   * prototype was reaching for when it reset the filters.
   */
  const goLibrary = useCallback(() => {
    closeForLeave();
    if (seriesId !== "") setRevealSeries(seriesId);
    void navigate("/");
  }, [closeForLeave, navigate, seriesId, setRevealSeries]);

  // -------------------------------------------------------------------------
  // Progress (FR-VWR-009 / FR-VWR-012)
  // -------------------------------------------------------------------------

  /**
   * The writer is off until *this* book has been loaded and opened.
   *
   * **`detail !== undefined` is the load-bearing half, and what it guards is a
   * volume change, not a first mount.** `pageCount` and `page` are store state
   * that survives the route param moving: 다음 권 읽기 swaps `:bid` while the
   * store still holds volume 1's length and volume 1's page, and
   * `useProgressSync`'s effect re-runs the moment `save`'s identity changes with
   * the new `bid`. Without this gate that re-run writes **volume 1's page onto
   * volume 2** (D-13 / NFR-DAT-004) — the same class of defect as E-45's
   * misdirected acknowledgement, one route param earlier. `detail` is per-book
   * query data, so it is `undefined` for exactly the window `open()` has not
   * closed yet.
   *
   * `pageCount > 0` is the narrower half: a book with no pages has no place to
   * record, and it is also what keeps the acknowledgement below from being
   * consumed for a book the writer would refuse.
   */
  const progressReady = detail !== undefined && pageCount > 0;
  const progress = useProgressSync(bookId, page, pageCount, {
    enabled: progressReady,
  });

  // The logout ends the session the page write needs: send the pending page and
  // wait for it before the POST. Its button lives in the top bar, so the bar
  // stays up for the wait — the auto-hide would take the 저장 없이 로그아웃 the
  // reader is offered after the limit (it is asked again then, in case a tap
  // had put the bar away).
  const loggingOut = useRef(false);
  const settleProgress = useCallback(async (): Promise<Settled> => {
    loggingOut.current = true;
    wake();
    progress.flush();
    return settleMutations(queryClient);
  }, [progress, queryClient, wake]);

  /**
   * The acknowledgement (**E-45 §2**).
   *
   * The store latches `staleSeen` only when `파일이 변경되었습니다` has been on
   * screen for its whole `STALE_NOTICE_MS`, so this is the single place a
   * `stale_seen: true` body is born — and the only thing that lets the server
   * re-baseline `page_count`. Leaving early therefore sends nothing: `close()`
   * runs on unmount, the timer is dropped un-fired, and the next entry warns
   * again. That is the ruling's intended ending, not a missed write.
   *
   * `dismissStale()` consumes the latch in the same tick, so a re-render (or a
   * page turn changing `acknowledgeStale`'s identity) cannot send a second one —
   * which is also why the latch is not consumed before `progressReady`: the
   * writer refuses while the book has no length, and consuming a latch nothing
   * acted on would drop the acknowledgement silently.
   *
   * **`staleAckOwed`, never `staleSeen` (E-45 §1 REVISION).** `acknowledgeStale`
   * writes to whatever `:bid` the route currently names, and the route changes a
   * beat before the store does: 다음 권 읽기 inside the notice's window used to
   * latch volume 1's timer and sign it here as volume 2, sending
   * `{"bid":"nextbook…","body":{"page":1,"stale_seen":true}}` — volume 2's
   * baseline burnt over a warning nobody was shown. The selector asks the store
   * whether the latch belongs to *this* `bookId`, so the mismatch simply never
   * produces a write.
   */
  const { acknowledgeStale } = progress;
  useEffect(() => {
    if (!staleAckOwed || !progressReady) return;
    acknowledgeStale();
    dismissStale();
  }, [staleAckOwed, progressReady, acknowledgeStale, dismissStale]);

  // -------------------------------------------------------------------------
  // Per-book preferences (FR-VWR-002 / D-35)
  // -------------------------------------------------------------------------

  // Seg changes apply at once; the write is debounced (`usePrefsWriter`), so a
  // burst — native radio ←/→ fire one `change` per step — is one PUT of where the reader stopped.
  const applyMode = useCallback(
    (next: DisplayMode) => {
      setMode(next);
      if (detail !== undefined) savePrefs({ display_mode: next });
    },
    [detail, savePrefs, setMode],
  );
  const applyDir = useCallback(
    (next: ReadingDirection) => {
      setDirection(next);
      if (detail !== undefined) savePrefs({ reading_direction: next });
    },
    [detail, savePrefs, setDirection],
  );
  const applyFit = useCallback(
    (next: FitMode) => {
      setFit(next);
      if (detail !== undefined) savePrefs({ fit_mode: next });
    },
    [detail, savePrefs, setFit],
  );

  /**
   * Clearing the per-book override (**E-33 §3**).
   *
   * Three `null`s is the whole request: `enumPatch` in `internal/httpapi/books.go`
   * decodes the body into `json.RawMessage` precisely so that `{"fit_mode": null}`
   * and `{}` are different things, and `null` is the one that means "go back to
   * the global default". The response is the re-merged `BookPrefs`, i.e. the
   * defaults themselves, with `is_override: false`.
   *
   * **And the store has to be told, by name.** The prefs writer's answer writes the
   * query cache and nothing else; `open()` is guarded by `openedRef` and runs
   * once per book — correctly, because re-running it throws the reader back to
   * where they resumed on every press. So a reset that only invalidated would
   * leave the bar's three segments, and the page on screen, still showing the
   * override the reader just deleted. The three setters below are not
   * belt-and-braces; without them the feature does not work.
   *
   * All three are set from the response as it came back. With the override
   * gone, "what this volume shows when nobody chose anything for it" is the
   * series' direction if it has one and the global default otherwise — and
   * since E-69 §2.3 that ladder is the server's, so the re-merged answer already
   * says it, and the very next open of the same book agrees. Every fit the
   * server can name has a segment since E-44 restored 화면, so there is nothing
   * to coerce either.
   */
  const resetPrefs = useCallback(() => {
    if (detail === undefined) return;
    savePrefsNow(
      { reading_direction: null, display_mode: null, fit_mode: null },
      (prefs, untouched) => {
        // The answer can land after the reader has left or moved to 다음 권, and
        // a seg chosen while it was on the wire is newer than it.
        if (useViewerStore.getState().bookId !== bookId) return;
        if (untouched.has("display_mode")) setMode(prefs.display_mode);
        if (untouched.has("reading_direction"))
          setDirection(prefs.reading_direction);
        if (untouched.has("fit_mode")) setFit(prefs.fit_mode);
      },
    );
  }, [bookId, detail, savePrefsNow, setDirection, setFit, setMode]);

  // -------------------------------------------------------------------------
  // Page turns, keys, taps, prefetch
  // -------------------------------------------------------------------------

  /**
   * Whether the reader has put the end-of-volume card away (see `NextVolumeCard`).
   *
   * Local, and deliberately not in the viewer store: it is not a preference and
   * it must not outlive the situation that raised it. The effect below is that
   * rule — leaving the last page clears it, so arriving at the end again always
   * raises the card, and so does opening the next volume, which reaches page 1
   * through the same route.
   */
  const [endCardDismissed, setEndCardDismissed] = useState(false);

  // `turnTo`, not `goTo`: these two are the *reading* path — the arrow keys,
  // `Space`, the side tap zones and a swipe all land here — and E-27 says
  // reading never summons the chrome. Routing them through `goTo` woke it on
  // every turn, which also took the quiet page counter below off the screen for
  // the rest of the volume.
  const goNext = useCallback(() => {
    const target = nextPage(page, pageCount, mode, dims);
    // A forward turn with nowhere to go is the reader asking for what comes
    // after this volume, which is the card. It is the only way back to it once
    // the scrim has been dismissed, and it is deliberately the *same* gesture
    // that raised it in the first place — 다음 페이지 — rather than a new one to
    // learn. `nextPage` clamps at the end, so `target === page` is that case.
    if (target === page) setEndCardDismissed(false);
    turnTo(target);
  }, [dims, turnTo, mode, page, pageCount]);

  const goPrev = useCallback(() => {
    turnTo(prevPage(page, pageCount, mode, dims));
  }, [dims, turnTo, mode, page, pageCount]);

  const onToggleFullscreen = useCallback(() => {
    void toggleFullscreen(rootRef.current ?? undefined);
  }, []);

  // -------------------------------------------------------------------------
  // The keyboard-focus hold (E-62 §2.3–2.4)
  // -------------------------------------------------------------------------
  //
  // **Keyboard focus inside a bar holds the auto-hide**, so the reader who
  // pressed `H` and is Tabbing to a control is not overtaken by the 2 600 ms
  // deadline (and, the bars then going inert, by the loss of the focus too).
  //
  // **It is a question, not a flag** (`registerChromeFocusHold`): the auto-hide
  // asks it when it fires, and the answer is read off the live DOM — "was the
  // last input a key, and is `document.activeElement` in a bar?" It used to be
  // taken on `focusin` and dropped on `focusout`, and each way that went wrong
  // was an event that never came: the focused thumbnail unmounted by `T` (React
  // passes on no `focusout` for a node removed in a commit — the hold stayed and
  // the chrome never hid again), arrow keys on a slider a click had focused (no
  // focus moved, so no hold — the chrome hid mid-use and took the focus), and
  // 다음 권's `open()` resetting a hold whose focus had not moved.
  //
  // **Not every focus, and not every key.** Focus from a click or a tap does not
  // hold: every press on a bar control focuses it, and holding on that pins the
  // chrome open after one tap — the defect E-30 removed. And a key the viewer
  // takes to **turn the page** is reading, not the keyboard working a bar: the
  // arrows and `Space` on a bar *button* (a thumbnail just clicked, 썸네일 · T)
  // turn pages, and counting them would pin the chrome over the reading (E-27).
  // So the screen remembers the last input, and only a key that was not a turn
  // makes the focus in a bar count. Not `:focus-visible`: jsdom cannot evaluate
  // it, and the rule would then be untestable below the browser tier.

  /**
   * The reader's last input (E-62 §2.4): `keydown`, `pointerdown`/`pointerup`,
   * or a keyboard page turn, which overwrites the `keydown` it came from.
   *
   * Listened for on the **window**, in the capture phase, rather than on the
   * root: the first `Tab` into a bar is pressed with the focus on `body` —
   * nothing in the viewer has it yet — and that `keydown` never passes through
   * the root. Capture, so no handler can stop it first, and so it is recorded
   * before `useViewerKeys`' bubble-phase listener decides the key is a turn. A
   * ref: nothing renders from it.
   *
   * Two inputs that are not the keyboard working a bar, each of which used to
   * pin the chrome over a pointer's focus until that focus left:
   *
   *  * **A modifier on its own** (`MODIFIER_KEYS`) — a hand resting on Shift,
   *    Ctrl+scrolling, the first half of a shortcut. It operates nothing; the
   *    key it modifies, if one comes, is recorded as usual (Shift+Tab is a Tab).
   *  * **Keys inside a press.** A drag on the slider, `H` (ignored mid-drag),
   *    release: the `keydown` was the last input and the focus is on the
   *    slider, so the hold engaged. `pointerup` ends the gesture the key was
   *    pressed inside of, and the pointer is the input that acted last.
   */
  const lastInput = useRef<"keyboard" | "pointer" | "reading" | null>(null);

  useEffect(() => {
    const onKey = (event: KeyboardEvent): void => {
      if (MODIFIER_KEYS.has(event.key)) return;
      lastInput.current = "keyboard";
    };
    const onPointer = (): void => {
      lastInput.current = "pointer";
    };
    window.addEventListener("keydown", onKey, true);
    window.addEventListener("pointerdown", onPointer, true);
    window.addEventListener("pointerup", onPointer, true);
    return () => {
      window.removeEventListener("keydown", onKey, true);
      window.removeEventListener("pointerdown", onPointer, true);
      window.removeEventListener("pointerup", onPointer, true);
    };
  }, []);

  useEffect(
    () =>
      registerChromeFocusHold(
        () =>
          loggingOut.current ||
          (lastInput.current === "keyboard" &&
            inChrome(document.activeElement)),
      ),
    [],
  );

  const readNext = useCallback(() => {
    lastInput.current = "reading";
    goNext();
  }, [goNext]);
  const readPrev = useCallback(() => {
    lastInput.current = "reading";
    goPrev();
  }, [goPrev]);

  /**
   * `T` and 썸네일 · T — the E-62 §2.5 landing, for the strip and for the 보정
   * panel it takes the place of.
   *
   * Either one closing unmounts the control that has the focus, and a node
   * removed in a commit drops the focus to `body`, where the reading keys do
   * not reach the viewer. So the focus goes to the root first, while the
   * control is still there to be left: after the commit there is nothing left
   * to ask `activeElement` about. Same landing as the chrome's below.
   */
  const toggleStripLandingFocus = useCallback(() => {
    if (inBarPanel(document.activeElement)) {
      rootRef.current?.focus({ preventScroll: true });
    }
    setDisplayOpen(false);
    toggleStrip();
  }, [toggleStrip]);

  const toggleDisplay = useCallback(() => {
    if (useViewerStore.getState().stripOpen) toggleStrip();
    setDisplayOpen((open) => !open);
    wake();
  }, [toggleStrip, wake]);

  const fixDisplayLevels = useCallback(() => {
    // 다음 권 still loading: `page` is the volume before's.
    if (useViewerStore.getState().bookId !== bookId) return;
    void fixLevels(cv, page, pageCount);
  }, [bookId, cv, fixLevels, page, pageCount]);

  useViewerKeys({
    dir,
    onNext: readNext,
    onPrev: readPrev,
    onToggleStrip: toggleStripLandingFocus,
    onToggleFullscreen,
    onToggleChrome: toggleChrome,
    onTogglePeek: togglePeek,
    onExit: exit,
    onSetMode: applyMode,
    enabled: detail !== undefined,
  });

  // -------------------------------------------------------------------------
  // The pointer (E-27)
  // -------------------------------------------------------------------------
  //
  // The cursor used to be tied to `chromeVisible`, on the reading that the
  // pointer is part of the UI and goes with it. E-27 splits them, because after
  // it the chrome is no longer summoned by moving the mouse: leaving the two
  // joined would mean a reader who nudges the mouse gets a pointer *and* three
  // rows of controls, which is exactly what the ruling set out to stop. So the
  // pointer now answers to the pointer — visible while it moves, gone 1 600 ms
  // after it stops — and the chrome answers to the screen edges, the centre tap
  // and `H`.

  const [pointerAwake, setPointerAwake] = useState(true);
  const pointerTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  /**
   * Which tap zone the pointer is over, for the cursor alone.
   *
   * The two side zones turn the page, so they say so — the design gives them
   * `cursor: pointer` and leaves the centre on the viewer's own cursor. The
   * zones are not elements here (an overlay across the stage would eat the
   * wheel in 세로 and 너비, where the stage is the scroller), so the zone is
   * resolved from the same geometry `useTouchZones` uses and only while the
   * pointer is actually over the stage — over a bar, or an edge strip, the
   * cursor stays the plain arrow.
   */
  const [hoverZone, setHoverZone] = useState<StageZone>("centre");

  /**
   * Which screen-edge band the pointer's last **movement** left it in, if either
   * (**E-31**).
   *
   * This is the whole of the wake rule, and it is a ref rather than state
   * because nothing renders from it — it only ever answers one question, asked
   * inside an event handler.
   *
   * `null` until the pointer moves at all, which is the honest answer: a viewer
   * that has seen no movement has no grounds to claim the pointer is parked in
   * an edge, and refusing the first wake on a guess would break the strips for a
   * reader who has simply not moved the mouse yet.
   *
   * **Named for the band and not for a yes/no.** Each strip is entitled to ask
   * only about its own end of the screen; collapsing the two into one bit makes
   * the top band vouch for the bottom strip and vice versa, which refuses a real
   * entry (see `edgeBandAt`).
   */
  const pointerRestingBand = useRef<EdgeBand | null>(null);

  const nudgePointer = useCallback(
    (event: ReactMouseEvent<HTMLDivElement>) => {
      // Before anything else, and before the early return below: this is the
      // only event family that reports *movement*, and the strips' wake is a
      // function of movement (E-31). It has to be recorded wherever the pointer
      // moved — over a bar and over a strip just as much as over the stage.
      pointerRestingBand.current = edgeBandAt(event.clientY);
      setPointerAwake(true);
      if (pointerTimer.current !== null) clearTimeout(pointerTimer.current);
      pointerTimer.current = setTimeout(() => {
        pointerTimer.current = null;
        setPointerAwake(false);
      }, POINTER_IDLE_MS);

      const stage = stageZonesRef.current;
      if (stage?.contains(event.target as Node) !== true) {
        setHoverZone("centre");
        return;
      }
      // Release guarantee #3 (see `trackChromeHover`). A move over the *stage*
      // is the pointer saying, in a different event family entirely, that it is
      // on the page and not on a bar — and unlike a boundary crossing it keeps
      // arriving for as long as the reader's hand is on the mouse. Idempotent
      // in the store, so a reader who never touched the chrome pays nothing and
      // the 2 600 ms deadline is not pushed back by moving the mouse (E-27).
      // The **pointer's** hold only: a mouse move says nothing about where the
      // keyboard focus is, and E-62's hold is asked, not released.
      releaseChrome();
      const rect = stage.getBoundingClientRect();
      setHoverZone(zoneAt(event.clientX - rect.left, rect.width));
    },
    [releaseChrome],
  );

  useEffect(
    () => () => {
      if (pointerTimer.current !== null) clearTimeout(pointerTimer.current);
    },
    [],
  );

  // A click on the top or bottom strip both wakes the chrome and must not reach
  // the tap zones underneath, where the same click is a page turn.
  //
  // **Ungated, unlike the hover below.** A press is input the reader performed;
  // there is nothing phantom about it, and it is the escape hatch that keeps
  // E-31 from ever leaving a reader stranded — a pointer parked in an edge whose
  // hover has been (correctly) refused can still press the same 44px and get the
  // chrome back without moving the mouse away first.
  const wakeFromEdge = useCallback(
    (event: ReactMouseEvent) => {
      event.stopPropagation();
      wake();
    },
    [wake],
  );

  /**
   * The strips' *hover* half — **an entry, not a position** (**E-31**).
   *
   * The strips are rendered only while the chrome is away, so every path that
   * hides the chrome mounts them, and it mounts them wherever the pointer
   * happens to be. With the pointer at rest inside the 44px, that mount is
   * followed ~13 ms later by the browser's own re-hit-test (measured at all four
   * widths) landing a `mouseover` on a strip that nothing walked into — and the
   * chrome the reader just dismissed came straight back. Under E-30 it no longer
   * flickers, it settles: "visible and held", so `H` looked broken at that one
   * pointer position (E-30 §7, left unruled; E-31 rules it).
   *
   * The answer is that waking is an **event**: only movement into a band counts,
   * so a strip that arrives under a stationary pointer wakes nothing. E-31 is
   * explicit that this must not share a signal with E-30's hold — the hold is a
   * function of *where the pointer is*, the wake of *where it moved* — because
   * one signal cannot express both and the defect comes back.
   *
   * ## Why the gate is here and not on the hide paths
   *
   * E-31's 적용 범위 is "every path that hides the chrome, auto-hide included",
   * and the way to honour that is to not mention the hide paths at all. Nothing
   * below knows or cares whether the chrome went away to `H`, to a centre tap or
   * to the 2 600 ms deadline; the rule is stated once, on the wake, so a new way
   * to dismiss the chrome inherits it for free. Scoping it to `H` — the one path
   * that reaches the defect *today*, only because E-30's hold keeps the
   * auto-hide from getting there — would leave it to reappear silently the day
   * the hold rule changes.
   *
   * ## One gate, but two bands
   *
   * Each strip asks about **its own** band. A pointer resting in the top 44px is
   * a reason to refuse the top strip and no reason at all to refuse the bottom
   * one — the pointer was never in the bottom band, so arriving there is an
   * entry by any reading of the ruling. Two handlers rather than one shared
   * closure, because the band a strip guards is a property of the strip and the
   * gate has no other way to learn it.
   */
  const wakeFromEdgeEntry = useMemo(() => {
    const gate = (band: EdgeBand) => () => {
      if (pointerRestingBand.current === band) return;
      wake();
    };
    return { top: gate("top"), bottom: gate("bottom") };
  }, [wake]);

  // -------------------------------------------------------------------------
  // The hover-hold (E-27), and why it lives here rather than on the bars
  // -------------------------------------------------------------------------
  //
  // E-27 pins the chrome open while the pointer rests inside it: "the reader is
  // looking at the control they are about to press." That was wired as
  // `onMouseEnter`/`onMouseLeave` on each bar, and it did not engage on the one
  // path the ruling added at the same time — **waking from a screen-edge
  // strip**. The strip is rendered only while the chrome is away, so a wake
  // unmounts the strip and lights the bar *in the same commit, under a pointer
  // that has not moved*.
  //
  // The browser handles that perfectly well: measured at all four viewport
  // widths, Chrome re-hit-tests after the layout change and dispatches
  // `pointerover`/`mouseover` on the bar ~10 ms later. What drops it is React:
  // `onMouseEnter`/`onPointerEnter` are **synthesised** from `mouseover`/
  // `pointerover`, and the synthesis returns early when the event's
  // `relatedTarget` is a node React manages — on the assumption that the
  // matching pair was already dispatched during the corresponding `…out`. Here
  // it was not: the `…out` went to the strip, which was being removed. So the
  // bar's `onMouseEnter` never ran, no hold was taken, and 2 600 ms later the
  // chrome dissolved under a pointer sitting in it — or, where the pointer had
  // come to rest inside the 44px the strip re-occupies, the strip re-mounted
  // beneath it, summoned the chrome again, and the bars blinked every 2.6 s for
  // as long as the reader left the mouse alone.
  //
  // ## So the hold is *derived*, not latched
  //
  // `pointerover`/`pointerout` bubble, and they are the browser's own answer to
  // "what is under the pointer now" — they are not synthesised and they are not
  // dropped. One rule on the viewer root therefore covers every way the chrome
  // can arrive: crossing into a bar, a strip hover, a strip click, `H`, a
  // centre tap. The bars carry no hold handlers of their own any more; there is
  // one statement of the rule, in one place.
  //
  // ## Nothing may strand the chrome held open
  //
  // A hold that is never released disarms the auto-hide for the rest of the
  // session, so the release may not rest on one event that might not arrive:
  //
  //  1. `pointerout` — the same authority, saying the pointer went somewhere
  //     that is not a bar. A `relatedTarget` of `null` (the pointer left the
  //     window) is exactly that, and releases;
  //  2. `onPointerLeave` on the root — the pointer left the viewer altogether;
  //  3. a `mousemove` over the stage (`nudgePointer`) — a different event
  //     family, arriving continuously rather than only on a boundary;
  //  4. `open()` and `close()` in the store, which reset the module-scoped flag
  //     — so a viewer that is left, or a volume swapped underneath one, cannot
  //     bequeath a hold to whatever comes next.
  //
  // And a **touch never holds at all**. There is no such thing as a pointer
  // resting on a control on a touch screen: the finger is gone the instant the
  // tap ends, and E-27's justification goes with it. Chrome's compatibility
  // mouse events do not say they came from a finger, which is how the shipped
  // build ended up pinning the chrome open forever after a single tap inside a
  // bar at mobile widths (measured). `pointerType` says.
  const trackChromeHover = useCallback(
    (event: ReactPointerEvent<HTMLDivElement>) => {
      if (event.pointerType === "touch") return;
      // Where the pointer is *now*: `pointerover` names it as the target,
      // `pointerout` as the thing it is leaving for.
      const under =
        event.type === "pointerout" ? event.relatedTarget : event.target;
      if (inChrome(under)) holdChrome();
      else releaseChrome();
    },
    [holdChrome, releaseChrome],
  );

  const releaseChromeHold = useCallback(
    (event: ReactPointerEvent<HTMLDivElement>) => {
      // The pointer has left the viewer altogether, so the last position it was
      // seen at is no longer a claim about anything — and whatever it does next
      // *is* movement (E-31). Without this, a reader who left the window through
      // the top edge would come back through it to a strip that refuses to
      // answer, because the last move it recorded was inside the band.
      // Unconditional: this half is not about the hold, so it is not about
      // `pointerType` either.
      pointerRestingBand.current = null;
      if (event.pointerType === "touch") return;
      releaseChrome();
    },
    [releaseChrome],
  );

  // -------------------------------------------------------------------------
  // The focus landing (E-62 §2.5)
  // -------------------------------------------------------------------------
  //
  // Hidden, the bars are `inert` (each bar sets it on itself), so Tab cannot
  // reach a control nobody can see — and a focus already in a bar when it goes
  // would fall to `body`. **The chrome hiding with the focus in a bar puts the
  // focus on the root** (`tabIndex=-1`, no ring) instead — and so does the strip
  // closing over a focused thumbnail (`toggleStripLandingFocus`). The
  // keyboard-focus hold, the other half of E-62, sits with the key wiring above.

  // Whatever hid the chrome — `H`, a centre tap, the auto-hide — and whatever
  // the input was. A layout effect, so the focus has moved before the frame is
  // painted; the bars' own layout effects (children first) have made them inert
  // by now, and `activeElement` still names the control the focus was on.
  useLayoutEffect(() => {
    if (chromeVisible) return;
    if (!inChrome(document.activeElement)) return;
    rootRef.current?.focus({ preventScroll: true });
  }, [chromeVisible]);

  const touch = useTouchZones({
    dir,
    mode,
    onNext: goNext,
    onPrev: goPrev,
    onToggleChrome: toggleChrome,
    enabled: detail !== undefined,
    resetKey: `${String(bookId)}:${String(page)}`,
  });
  const zoomed = touch.zoom.scale > 1;

  usePrefetch({
    bookId: detail === undefined ? null : bookId,
    cv,
    page,
    pageCount,
    shownCount: Math.max(1, shown.length),
    count: settings.data?.prefetch ?? DEFAULT_PREFETCH,
  });

  // -------------------------------------------------------------------------
  // Render
  // -------------------------------------------------------------------------

  const nextBook: BookSummary | null =
    detail?.next_book_id == null
      ? null
      : (series.data?.books.find((b) => b.id === detail.next_book_id) ?? null);

  const atVolumeEnd =
    detail !== undefined &&
    pageCount > 0 &&
    page >= pageCount &&
    mode !== "vertical";

  // Leaving the end forgets the dismissal — see `endCardDismissed`. Keyed on the
  // derived flag rather than on `page`/`bookId` so every way out is covered by
  // one rule: a page turn back, a slider commit, a thumbnail, 세로 mode, and the
  // next volume (whose page 1 makes this false before its own end can be reached).
  useEffect(() => {
    if (!atVolumeEnd) setEndCardDismissed(false);
  }, [atVolumeEnd]);

  /** The opening hint is up — shown and announced on the same condition. */
  const hintShown = hintVisible && !chromeVisible && detail !== undefined;

  return (
    <div
      ref={rootRef}
      data-theme="dark"
      data-role="viewer"
      data-chrome={chromeVisible ? "visible" : "hidden"}
      // E-62: where the focus lands when the chrome hides from under it. Not a
      // Tab stop, and no ring — the same reasoning as `ds/Dialog`'s panel.
      tabIndex={-1}
      className="fixed inset-0 z-viewer flex flex-col overflow-hidden bg-bg text-ink focus:outline-none focus-visible:outline-none"
      style={{
        cursor: pointerAwake
          ? hoverZone === "centre"
            ? "default"
            : "pointer"
          : "none",
      }}
      onMouseMove={nudgePointer}
      onPointerOver={trackChromeHover}
      onPointerOut={trackChromeHover}
      onPointerLeave={releaseChromeHold}
    >
      {/* The screen edges (E-27). Rendered only while the chrome is away: once
          it is up, the bars themselves are what the pointer rests on, and a
          strip over them would eat the first click on 뒤로.

          Which is also why the hover half is `wakeFromEdgeEntry` and not `wake`
          (E-31): being mounted under a pointer is not the same as being entered
          by one. */}
      {!chromeVisible && detail !== undefined && (
        <>
          <div
            data-role="viewer-edge-top"
            className="absolute inset-x-0 top-0 z-[2]"
            style={{ height: EDGE_STRIP_PX }}
            onMouseEnter={wakeFromEdgeEntry.top}
            onClick={wakeFromEdge}
          />
          <div
            data-role="viewer-edge-bottom"
            className="absolute inset-x-0 bottom-0 z-[2]"
            style={{ height: EDGE_STRIP_PX }}
            onMouseEnter={wakeFromEdgeEntry.bottom}
            onClick={wakeFromEdge}
          />
        </>
      )}
      {book.isError ? (
        <div className="flex min-h-0 flex-1 items-center justify-start p-8">
          {/* Level 2: under the top bar's level-1 title (10-23 a11y audit). */}
          <EmptyState
            headingLevel={2}
            title="책을 열 수 없습니다"
            body={bookErrorMessage(book.error)}
            action={{ label: "시리즈로", onClick: exit }}
          />
        </div>
      ) : detail === undefined ? (
        // Deliberately empty: the reading ground is the loading state. Anything
        // else here is a flash on every 다음 권.
        <div className="min-h-0 flex-1" />
      ) : pages.length === 0 ? (
        <div className="flex min-h-0 flex-1 items-center justify-start p-8">
          <EmptyState
            headingLevel={2}
            title="열 수 없는 파일"
            {...(detail.error === null ? {} : { body: detail.error })}
            action={{ label: "시리즈로", onClick: exit }}
          />
        </div>
      ) : (
        <div
          ref={stageZonesRef}
          data-role="stage-zones"
          className={`flex min-h-0 flex-1 flex-col${zoomed ? " overflow-hidden" : ""}`}
          // The browser must not take the pinch or a sideways drag: pan-y keeps
          // the native vertical scroll of a tall 너비-fitted page, none hands a
          // zoomed page entirely to the pan (E-70). 세로 keeps the default.
          style={{
            ...({ [PAGE_FILTER_VAR]: pageFilter } as CSSProperties),
            ...(mode === "vertical"
              ? undefined
              : { touchAction: zoomed ? "none" : "pan-y" }),
          }}
          onMouseDown={touch.onMouseDown}
          onMouseUp={touch.onMouseUp}
          onTouchStart={touch.onTouchStart}
          onTouchMove={touch.onTouchMove}
          onTouchEnd={touch.onTouchEnd}
          onTouchCancel={touch.onTouchCancel}
        >
          <div
            data-role="zoom-layer"
            data-zoom={touch.zoom.scale.toFixed(2)}
            className="flex min-h-0 flex-1 flex-col"
            style={
              zoomed
                ? {
                    transformOrigin: "0 0",
                    transform: `translate(${String(touch.zoom.x)}px, ${String(touch.zoom.y)}px) scale(${String(touch.zoom.scale)})`,
                  }
                : undefined
            }
          >
            <PageStage
              preferRecordedDims={detail.kind === "pdf"}
              bookId={bookId}
              cv={cv}
              pages={pages}
              page={page}
              pageCount={pageCount}
              mode={mode}
              fit={fit}
              dir={dir}
              measured={decoded.measured}
              cause={detail.error}
              onPageLoaded={onPageLoaded}
              onPageFailed={onPageFailed}
              // Not `goTo`: a webtoon scroll is reading, and reading does not
              // summon the chrome any more (E-27).
              onScrollToPage={syncPage}
            />
          </div>
        </div>
      )}

      <PageLoadingIndicator visible={showIndicator} />

      {/* The page number, while there is no bar to hold it. Suppressed in the
          two modes where the number on screen is not the number being read:
          세로 scrolls through several at once, and 너비 leaves the page taller
          than the viewport. */}
      {!chromeVisible &&
        !showIndicator &&
        mode !== "vertical" &&
        fit !== "width" &&
        pageCount > 0 && (
          <span
            data-role="quiet-page-counter"
            className="pointer-events-none absolute bottom-[10px] right-[14px] text-xs tabular-nums tracking-[.06em] text-ink-dim"
          >
            {formatViewerCounter(page, pageCount)}
          </span>
        )}

      {/* ui-spec §6.1: bottom-left, clear of the hint (centre) and the counter (right). */}
      {corrected && !chromeVisible && (
        <span
          data-role="display-badge"
          aria-hidden="true"
          className="pointer-events-none absolute bottom-[10px] left-[14px] bg-bg px-2 py-1 text-xs tracking-[.06em] text-ink"
        >
          {peek ? "원본" : "보정 중"}
        </span>
      )}

      {hintShown && (
        <div
          data-role="viewer-chrome-hint"
          aria-hidden="true"
          className="pointer-events-none absolute bottom-[22px] left-1/2 -translate-x-1/2 border border-neutral-800 bg-bg px-3 py-[7px] text-center text-xs tracking-[.04em] text-neutral-400"
        >
          {CHROME_HINT}
        </div>
      )}

      {coverOpen && detail !== undefined && (
        <CoverDialog
          key={detail.id}
          book={detail}
          pages={mode === "vertical" ? [page] : shown}
          onClose={() => {
            useUiStore.getState().closeOverlay("cover");
          }}
        />
      )}
      <ViewerTopBar
        visible={chromeVisible}
        seriesName={detail?.series_name ?? ""}
        bookName={detail?.name ?? ""}
        mode={mode}
        dir={dir}
        fit={fit}
        isOverride={detail?.prefs.is_override ?? false}
        onBack={exit}
        onLibrary={goLibrary}
        onResetPrefs={resetPrefs}
        onModeChange={applyMode}
        onDirChange={applyDir}
        onFitChange={applyFit}
        account={
          auth.mode === "oidc" ? (
            <HeaderAccount beforeSubmit={settleProgress} />
          ) : undefined
        }
        onCover={
          detail !== undefined &&
          ((detail.status === "ok" && pageCount > 0) || detail.cover !== null)
            ? () => {
                useUiStore.getState().openOverlay("cover");
              }
            : undefined
        }
      />

      {/* FR-VWR-009: the recorded page count no longer matches the file, so the
          resumed page may not be the page it was. One line, never a dialog.

          **Not gated on the chrome** — it used to be, and E-27 would have
          quietly deleted the warning: the viewer now opens chromeless and the
          chrome never appears on its own, so a notice that rides along with it
          is a notice nobody is shown.

          It follows the *bars'* rule rather than a fixed offset, and it has to.
          A `top-14` overlay cleared a 53px single-row bar by three pixels and
          nothing else: once E-28 let the bar wrap — 103px at 900, 122px at 760 —
          the notice was inside the bar's box, and the bar's `z-chrome` paints
          over it. So while the chrome is up this is a row *in the column*,
          directly under the bar at whatever height it has wrapped to (same
          `order-first`, later in the DOM). Chromeless it goes back to being an
          overlay, which is the state it most needs to be readable in.

          **It has a lifetime now, and that lifetime is store state (E-45 §1).**
          This condition used to read `detail?.progress?.stale === true` — a
          derivation off the query cache, which `useSaveProgress.onSuccess`
          overwrites wholesale with the `PUT`'s own `progress` (`stale:false`).
          The automatic write goes out simply because the book loaded, so the
          notice unmounted about a second in and never came back: not a designed
          lifetime, a side effect of the save path. `staleVisible` is latched by
          `open()` and timed down by the store exactly as `hintVisible` is, and
          is therefore immune to whatever the server answers next — but **per
          book, not per entry** (E-45 §1 REVISION): unlike the hint above, this
          is dropped and re-asked on every volume, because the next volume is a
          different file.

          It is spoken through the viewer's one live region below (ba), so the
          box itself is `aria-hidden` and carries no role.

          The DOM shape is load-bearing — the paper grain is declared on the
          **span** rather than on this wrapper (`base.css:384` for the
          containment, `:400` and `:466` for the `::after` itself), because the
          wrapper is a transparent full-width flex row and papering it would lay
          the wash straight over the artwork. `tokens.test.ts:1969` is the
          assertion that the wrapper is *not* matched, `:1978` that the span is
          contained, and `:2011` that the span is still the element carrying the
          ground. */}
      {staleVisible && (
        <div
          data-role="stale-progress"
          aria-hidden="true"
          className={cn(
            "pointer-events-none flex justify-center",
            chromeVisible
              ? "relative order-first w-full flex-none"
              : "absolute inset-x-0 top-14",
          )}
        >
          {/* `text-on-accent`: the dark theme's `--ink` is 4.33 washed on this
              fill under E-46's palette. See the longer note in PageError.tsx. */}
          <span className="bg-accent px-[7px] py-[3px] font-ui text-3xs uppercase tracking-[.1em] text-on-accent">
            {STALE_NOTICE}
          </span>
        </div>
      )}

      {/* The viewer's one live region (ba). Always mounted and only its text
          changes: a region inserted together with its message is often never
          announced. Each message is its own node and `aria-atomic` is off, so a
          message joining one already up is read alone. */}
      <div
        data-role="viewer-status"
        role="status"
        aria-atomic="false"
        className="sr-only"
      >
        {staleVisible && <p>{STALE_NOTICE}</p>}
        {hintShown && <p>{CHROME_HINT}</p>}
        {showIndicator && <p>{PAGE_LOADING_LABEL}</p>}
        {displayStatus !== null && <p key={displayStatus}>{displayStatus}</p>}
      </div>

      <ViewerBottomBar
        visible={chromeVisible}
        bookId={bookId}
        cv={cv}
        page={page}
        pageCount={pageCount}
        dir={dir}
        stripOpen={stripOpen}
        displayOpen={displayOpen}
        dragging={dragging}
        dragPage={dragPage}
        onToggleStrip={toggleStripLandingFocus}
        onToggleDisplay={toggleDisplay}
        onOperateDisplay={wake}
        onFixLevels={fixDisplayLevels}
        onDragStart={(n) => {
          setDragging(true, n);
        }}
        onDrag={(n) => {
          setDragging(true, n);
        }}
        onCommit={(n) => {
          setDragging(false);
          goTo(n);
        }}
        onJump={goTo}
      />

      {/* Last in the DOM, and deliberately **without** a z-index: the scrim
          covers the stage but the two chrome bars carry `z-chrome` and stay
          above it, which is the prototype's own layering (bars z-3, scrim
          auto). Reaching the last page used to drop an opaque sheet over the
          whole viewer — 뒤로, the slider, 표시 모드 and the thumbnail strip all
          went under it, so the only way back from the end of a volume was the
          card's own two buttons. */}
      {atVolumeEnd && !endCardDismissed && (
        <NextVolumeCard
          nextBook={nextBook}
          completed={detail.progress?.completed ?? false}
          appTheme={appTheme}
          onNext={() => {
            if (detail.next_book_id === null) return;
            progress.flush();
            void navigate(
              `/series/${seriesId}/books/${detail.next_book_id}?page=1`,
            );
          }}
          onBackToSeries={exit}
          onToggleCompleted={progress.setCompleted}
          onDismiss={() => {
            setEndCardDismissed(true);
          }}
        />
      )}
    </div>
  );
}
