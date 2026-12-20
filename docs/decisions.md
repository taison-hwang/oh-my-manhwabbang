# Decision log — SHELF

One line per decision. `prd.md` wins every conflict; where a decision deviates from it, the deviation is
stated explicitly. Status: **D** = decided, **E** = escalated to the human (decided provisionally, but
being wrong is expensive).

Sources: `prd.md` (URD, authoritative) · `design.md` · `ui-spec.md` · `arch-backend.md` · `data-survey.md`
· `impl-plan.md` (§0 carries the full reconciliation table).

---

## Product & scope

| # | Decision | Rationale |
|---|---|---|
| D-01 | Product name **SHELF**, module **`shelf`** (bare path, no host prefix), binary `shelf`. | Matches the UI prototype's branding. *Originally `github.com/hwangtaeseung/shelf`; superseded by the binding **E-1 ruling** below and by the landed `go.mod`. All docs realigned 2026-07-28 — see D-51.* |
| D-02 | Scope = prd §9 **stages 1 + 2**; stage 3 only where trivially free. | Task mandate. Full in/out list per FR id in `impl-plan.md` §1. |
| D-03 | **PDF ships in this build**, not deferred. | Stage 2 is in scope and AC-004 requires it; arch measured 296 ms/page on a real 284-page Korean PDF, so prd §10's top risk is retired. |
| D-04 | **FR-STT-004 export/import: backend endpoints in, UI out.** | ~80 lines, and it protects the only authored data in the system; the UI is genuinely stage 3. |
| D-05 | **Docker image out of scope**; `make release` cross-compilation in scope. | prd §9 stage 3 calls Docker "부가적"; NFR-OPS-003 (Linux/Windows/macOS binaries) is a hard NFR. |
| D-06 | Basic touch (tap zones + horizontal swipe) **in**; gesture *optimisation* out. | FR-VWR-011 is 권장 and NFR-CMP-002 needs the basics; "모바일 제스처 최적화" is the stage-3 item. |
| D-07 | ~~Nested archives (a ZIP of ZIPs)~~, ~~RAR/CBR~~, 7z **out**; `internal/archive.Reader` stays an interface. | prd §7.2. **Nested ZIPs are now IN — see D-70. RAR/CBR are now IN — see D-71. HV3 is now IN — see E-51.** 7z and friends remain out. The clause that survives all of it is the last one, and it is the reason the other two were cheap: the interface was kept. |
| D-70 | **Nested ZIPs are in, as books.** A ZIP whose entries are ZIPs becomes a series of `kind:"nestedzip"` volumes, one per inner archive. Supersedes the first clause of D-07 and narrows E-14. | 45 books — 623 volumes, 16.9 GB — were unreachable, `겟 벡커스 1~39완.zip` among them, and "the container is `empty`" was a true statement about a library the reader could not open. The cost turned out to be small: the inner archive is presented as an `io.ReaderAt` (`internal/archive/nested`), so the existing reader indexes and streams it unchanged, and the entries are stored JPEGs whose deflate ratio is measured at 1.0000, making the inflate very nearly a copy. Nothing is extracted and no cache is added. Only a book that produced **no pages of its own** is ever opened looking for volumes, so the ordinary path is untouched. |
| D-71 | **RAR 4 is in, as a book format.** `.rar`/`.cbr` on disk are `kind:"rar"`; inside a container they are `kind:"nestedrar"`. New package `internal/archive/rar4` implements `archive.Reader`. Supersedes D-07's RAR/CBR clause. **Solid archives, multi-volume sets, split entries, encrypted entries and RAR 5 are refused by name**, not attempted. *RAR 5 under the same conditions is IN since **E-71** (2026-11-09); the other refusals stand and apply to RAR 5 too.* | The measurement decided it, and it is the number a reader should check first if this is ever revisited. Across all **14** RAR archives in the collection (**2,914** entries, ~1.1 GB, none of them a book until now): **solid archives 0, solid entries 0, multi-volume 0, encrypted 0, RAR 5 0**; **2,685 entries stored, 229 packed** (method 0x31, in 3 books); packing ratio **1.0000**, because they are JPEGs. Solid is the one that matters — in a solid archive page N cannot be produced without decompressing 1..N-1, so FR-SRV-002's "one page, one seek" would be a lie and the format could not be admitted at all. None of these is solid, and 92% of their entries are *stored*, which is byte-for-byte the access pattern of a stored ZIP entry. So the stored path takes no dependency at all (an `io.SectionReader` over the container, seekable, so Range still works); only the packed 8% reaches `rardecode`. Indexing reads block headers only (FR-IDX-002), and serving reaches a packed entry by splicing `signature + the container's own main header + this entry's block` into a one-file archive — valid RAR, correct because non-solid, **O(1)** rather than O(entries), and needing no new column: `LocalHdrOff` keeps exactly the meaning FR-SRV-002 gives it. Measured: reaching entry 826 of a 385 MB archive costs **6 ms**. Verified against a whole-archive `rardecode` oracle over the real collection — 14 archives, 2,914 entries, every name, length and CRC-32 agreeing. Also in: `사모님은 학생회장.zip`'s 8 RAR volumes, which D-70 had to drop. |
| D-73 | **An archive whose pages live in per-chapter directories is one 권 per directory.** `books.kind:"nesteddir"`, `inner_path` = the directory inside the container; the container stops being a book. The rule fires only when, after the longest shared directory prefix is stripped, **two or more** directories remain; pages left at the container's top level become one more 권 (`inner_path:"."`, `… (loose pages)`, sorted first). Extends D-70's move to the case where the inner 권 are folders rather than archives. | **484 of the collection's 11,153 archives (4.3%) are this, holding 279,541 pages** — `여자친구 만들고파! 01~08권.zip` is 842 pages in eight per-volume folders, `배틀로얄 1~15 [완결].zip` 1,540 in fifteen, `암살교실 1~180화.zip` 3,534 in **182** folders literally named 화. Each was one book: a 권 list with a single unnavigable entry, and 6,097 volumes the reader could not address. **prd §2.2 row 2 had already decided this** for the same tree on disk — one 권 per image sub-folder — so the archive was the odd one out, not the folder. The cost is a pass over a page list the scan already holds (no extra read, no payload) plus one central-directory read per chapter, and it is paid only by a book that has the shape; each chapter goes through `indexUnit`, so FR-IDX-003 still skips an unchanged one and the 6,097 page-row sets are not rewritten every scan. The partition is **total** — measured 1,540 pages before and after on 배틀로얄 — which is why the loose cover image beside 29 volume folders in `야와라!` becomes a 권 rather than a dropped page, and why the one ambiguous shape (a shared wrapper folder *and* loose pages, which no archive in the collection has) is left unsplit rather than guessed at. An index that already exists splits on a **full** scan only: E-39 skips a container recorded `ok`. |
| D-72 | **A book that is one format this build cannot open reports the format, not `empty`.** `status:"unsupported"` with the format named in `books.error`, for a container whose entries are all foreign (`.7z`, `.alz`, `.egg`, `.lzh`, …; **`.hv3` was the original example and is no longer one — see E-51**) — but **only when there are no pages and no volumes**, so a foreign entry beside readable content stays a footnote. Narrows D-29 and E-14. | `펌프킨 시저스 04.zip` was the last of the 48 books reporting `비어 있음 · no supported image entries`, and the only one where that sentence was **false** rather than merely unhelpful: it holds 39.5 MB in a single `.hv3`. HV3 is a proprietary container and this one is *encrypted* — the header carries an `ENCR` chunk (value 2), the `LIST` chunk is empty, and the body measures **7.9972 bits of entropy per byte** with **2** JPEG signatures in 39.5 MB. Nothing recovers that without the key and nothing here tries. **That last sentence was wrong and E-51 overturns it: the `LIST` length was read from the wrong field (it is the 64-bit one, and it is 18,512 bytes of complete file records), the entropy figure is what 104 JPEGs measure whatever you do to them, and `ENCR` 2 is a keyless byte-position XOR. The *rule* in this row is untouched — `.7z` and friends still need it — and D-72 remains the reason `펌프킨 시저스 04.zip` stopped lying about itself. It just had one more step to go.** What was wrong about D-07's answer was the explanation: `비어 있음` sends an owner looking for damage in a file that is intact. E-14's `비둘기.zip` — one directory entry, 128 bytes — keeps `empty`, which is what it is. The "no volumes" half of the rule is not decoration: naming the `.7z` inside `사모님은 학생회장.zip` closed the container as `unsupported` before the scanner ever looked for its 15 volumes, and the e2e round caught it two tiers from the change. |

## Architecture & dependencies

| # | Decision | Rationale |
|---|---|---|
| D-08 | Dependency set frozen at the arch §1.1 versions: `modernc.org/sqlite v1.54.0`, `x/text v0.40.0`, `x/image v0.44.0`, `disintegration/imaging v1.6.2`, `gen2brain/avif v0.6.0`, `klippa-app/go-pdfium v1.19.6`, `nwaples/rardecode/v2 v2.3.0`, `wazero v1.12.0`, `yaml.v3`, `x/crypto`. | All verified to build and run `CGO_ENABLED=0` on this machine; pinning removes a class of "works on my box". `rardecode` was added by **D-71** and verified to the same standard (§1.1); `Makefile`'s `FROZEN_DEPS` and `make tidy` count **10**. |
| D-09 | **No HTTP router dependency** — Go 1.22+ `net/http.ServeMux`. | Method+wildcard patterns, 405s and `StripPrefix` under a base path were all verified; a router would be cost for zero capability. |
| D-10 | `imaging.Lanczos` for downscaling, **not** `x/image/draw`. | 18.7 ms vs 196.9 ms measured at our ratios — a 10× regression nobody would have noticed. |
| D-11 | **Ship our own ZIP central-directory reader** (`internal/archive/zipidx`); keep `archive/zip` as a permanent differential-test oracle. **Deviates from prd 6.1.** | `zip.File` does not expose the local-header offset FR-SRV-002 (필수) needs; the stdlib route did not finish in 10 min vs 32.3 s for ours. prd 6.1 is a technology hint, FR-SRV-002 is a requirement. *(See E-2.)* |
| D-12 | Go **1.25.0** floor with `GOTOOLCHAIN=auto`. **Widens prd 6.1's "1.22 이상".** | `os.Root` (Go 1.24+) is path-traversal layer 3 for NFR-SEC-001 and is worth the floor; the toolchain auto-downloads here. |
| D-13 | Two SQLite files: `index.db` (derived, disposable) and `user.db` (authored, never rebuilt), joined by `ATTACH` on every index connection; **no transaction spans both**. | NFR-DAT-001/004. Verified under 64 goroutines against an 8-connection pool with zero failures. |
| D-14 | Ids are `SHA-256(IDVersion ‖ domain ‖ root name ‖ NormalizeRel(root-relative path))` truncated to 80 bits, lowercase base32, 16 chars, NUL-separated. `IDVersion = "shelf-id/1"`; `domain ∈ {"series","book"}`. | FR-CFG-004 / AC-006: identity depends only on the config file and the filesystem, so a rebuild reproduces it byte-identically. The version tag is *inside* the hash so bumping it necessarily changes every id, which is what lets startup refuse a `meta.id_version` mismatch instead of silently orphaning progress. *(Sharpened 2026-07-28 — see D-51.)* |
| D-15 | `pages` is `WITHOUT ROWID` keyed `(book_id, page_no)`, and `GET /api/books/{bid}` returns **all** pages at once. | 1 071 pages ≈ 110 KB of JSON; one fetch makes every jump instant, which is literally AC-008. |
| D-16 | **Polling (1 s) for scan status, not SSE.** | A full cold scan is 32 s ⇒ ~32 requests against an atomic snapshot; SSE would permanently hold one of six HTTP/1.1 connections the viewer needs for prefetch. |
| D-17 | Page URLs carry `?v={content_version}`; `Cache-Control: immutable` **only** when it matches. | `immutable` is a promise the bytes never change — a path-derived `book_id` alone cannot keep it. |
| D-18 | Thumbnails are **JPEG only** in v1; the format string is part of the cache hash. | CON-003. A later switch to WebP/AVIF is then a pure cache-invalidation event with no migration. |
| D-19 | Cache invalidation is **structural**: `content_version` is an input to the thumbnail hash. | FR-THM-006 with no invalidation code that can be forgotten. |
| D-20 | pdfium and AVIF wasm runtimes are **lazily initialised and idle-torn-down**; wazero uses a persistent on-disk compilation cache. | Keeps idle RSS inside NFR-PRF-005's 200 MB (init drops 3.885 s/299 MiB → 135 ms/43 MiB warm). |
| D-21 | Four independent path-traversal layers: opaque ids only → `filepath.IsLocal` on write → `os.Root` per root → a final prefix assertion. | NFR-SEC-001. Layer 1 alone is sufficient; the rest are cheap insurance. |
| D-22 | **No built-in TLS**; reverse proxy + `base_path` + `trusted_proxy_headers`. | NFR-SEC-003 already anticipates a proxy; certificate management is not this product's job. |
| D-23 | Auth is all-or-nothing and covers static assets; `SameSite=Lax` + no state-changing `GET` removes the need for CSRF tokens. | NFR-SEC-002 with the smallest correct surface. |

## Data-driven adjustments (from the real 414 GB collection)

| # | Decision | Rationale |
|---|---|---|
| D-24 | CP949 decoding is a **critical MVP path**, and the decision rule probes for valid UTF-8 **before** trying CP949. | 14 630 of 14 630 flagless non-ASCII names are CP949; and `korean.EUCKR` never returns an error (it substitutes U+FFFD), so the error return is useless and a UTF-8-first probe is what stops modern flagless-but-UTF-8 archives being corrupted. |
| D-25 | All seven FR-IDX-011 formats implemented, but **AVIF is lazily initialised, 1-permit-serialised and killable**; animated WebP thumbnails degrade to `422`. | Zero `.webp` and zero `.avif` exist in the collection, yet FR-IDX-011 is 필수 — implement, but never on the critical path. |
| D-26 | ZIP64 implemented and tested **only** against a synthetic fixture. | FR-IDX-009 is 필수; no real ZIP64 archive exists (largest is 1.48 GB). |
| D-27 | **≤3 loose images beside real books are covers, not a one-page book** (`scan.cover_max_loose_images: 3`). | The "mixed" row of prd §2.2 occurs 47 times and is always "N archives + 1 cover jpg". |
| D-28 | **Duplicate books are all shown**, natural-sorted, with no dedup heuristic. | `군계` really holds `01권/` *and* `01권.zip`, and three copies of `07권`; silently picking one risks hiding the only readable copy. |
| D-29 | A series whose root child holds only non-media files is listed rather than hidden. | Hiding directories the user can see in their file manager is more confusing than greying them out. **Narrowed by D-72**: the status is `empty` only when there is genuinely nothing in there. A child holding a format this build recognises and cannot open — `.hv3` was the original example here — is `unsupported` and says which format. |
| D-30 | Two-level series (`건담 시리즈` → 8 sub-dirs) **flatten** into one series with ~60 books, with the sub-path carried in the book display name. | prd §1.3 defines a series as the root's direct child. Follow it literally. |
| D-31 | Natural sort ships as **two agreeing representations** — `Compare()` for Go and a `Key() []byte` BLOB SQLite orders under BINARY collation — with a property test asserting they agree. | Mixed zero-padding is pervasive; sorting in SQL without a user-defined function is what keeps `sort=name` cheap at 10⁴ series. |

## UI decisions

| # | Decision | Rationale |
|---|---|---|
| D-32 | Wire enum values are **`spread`** (not `double`) and **`contain`** (not `screen`); sort keys are the API's `name\|mtime\|recent\|size\|books\|added`. | The API contract is frozen and shared; the Korean labels (양면 / 화면) are unaffected. |
| D-33 | **Roots are read-only in the UI.** Settings shows them with per-root 재스캔 and the config path; onboarding says "설정 파일 위치 보기". **Overrides design.md 화면 4.** | prd FR-CFG-001 makes YAML the source of roots and prd 6.3 has no `POST /api/roots`; writing YAML from a web UI is a security surface prd never asked for. |
| D-34 | Search and the command palette query the **server** (`/api/series?q=`, 150 ms debounce); the client `chosung()` helper survives only for highlighting. **Overrides ui-spec §8.4.** | FR-LIB-007 means the client never holds all series, so a client-side filter is wrong by construction. |
| D-35 | Reading direction persists **per book** via `/api/books/{bid}/prefs`; the series-detail `.seg` is a client-only seed stored in `localStorage`. **Overrides ui-spec §5.1's "manga root ⇒ rtl" heuristic.** | prd FR-VWR-002 says 권 단위, and no metadata exists to key a root heuristic on. |
| D-36 | Sidebar smart lists are served by a **new `progress=any\|reading\|done\|unread` parameter** on `GET /api/series` (amendment A-4). | The alternative — filtering client-side — breaks under FR-LIB-007. |
| D-37 | Thumbnail widths **`[120, 240, 400, 640]`**, derived from the ui-spec's real rendered sizes at 2× DPR; the frontend always sends an explicit `w` from that set. | The server snaps *up*, so a mismatched set silently doubles bandwidth. Closes arch OQ-7. |
| D-38 | Default fit mode **`height`** (was `contain` in arch). | The prototype capture is live evidence; the config default was a guess. |
| D-39 | **Archivo vendored latin-only** (`@fontsource/archivo` 400/600/800); Korean uses the system fallback stack. The DS stylesheet's Google Fonts `@import` is deleted. | NFR-OPS-001/002 forbid a runtime external dependency; a subsetted Korean face is 1.5–4 MB against an 18 MB binary. |
| D-40 | **Zero corner radius everywhere**; Tailwind's `borderRadius` is *overridden*, not extended, so `rounded-lg` cannot exist. The radio dot and the viewer spinner are the only circles. | The Modernist DS sets `--radius-*: 0px` deliberately; enforcement beats discipline. |
| D-41 | Dark theme derived by flipping **semantic** tokens (`--ink`, `--rule`, `--fill-*`) while the raw ramps stay constant; the viewer is `data-theme="dark"` in both app themes. | NFR-CMP-003 with one palette, not two. |
| D-42 | A **responsive layer must be built from scratch** (240px → 56px rail → off-canvas drawer; list drops columns at 768; viewer controls move to a bottom sheet below 768). | The prototype has none — captured breakage at 768 and 400 px. |
| D-43 | Frontend stack: **React Router v7** (`createBrowserRouter`, basename from `<base href>`) + **TanStack Query v5** for server state + **Zustand** for UI state + **@tanstack/react-virtual** for both list and grid. | Clean split (server data never in Zustand, UI state never in Query); virtualisation is FR-LIB-007 and AC-008. |
| D-44 | **One typed API module**, `web/src/api/client.ts`, is the only place `fetch` appears; enforced by ESLint. | It is the single reconciliation point between the parallel backend and frontend builds. |

## Process decisions

| # | Decision | Rationale |
|---|---|---|
| D-45 | 14 work packages in 5 waves, **file ownership is exclusive**. | Parallel agents; a shared file is a merge conflict waiting to happen. |
| D-46 | Consumers declare interfaces (`internal/httpapi/deps.go`); producers return concrete types. | Lets wave-2 packages compile before wave-3 exists. |
| D-47 | The frozen contract is `arch-backend.md §7` **plus amendments A-1…A-11** in `impl-plan.md` §0.3; reconciliation artefact = WP-12's golden JSON diffed against WP-06's `types.ts`. *(Was A-1…A-7; **A-8** was added 2026-07-28 to carry ruling **E-9** — `GET /api/series?scope=added` + `user.db.first_seen_at`. It is the one amendment newer than the landed `types.ts` and `internal/index`, so both carry follow-up work listed in impl-plan §0.3.)* *(Range corrected 2026-07-30: it had said A-1…A-8 since that note was written, while **A-9** (E-13), **A-10** (E-25) and **A-11** (E-26) had already landed in §0.3. The table in impl-plan §0.3 is and has always been the authority on which amendments are in force; this row only points at it, and a stale range here could be misread as excluding three that are binding.)* | Backend and frontend must never need to talk to each other mid-build. |
| D-48 | The E2E test uses a **root pointed at the real collection constrained by `scan.include_globs`** (new config key), naming 10 specific series (~5.1 GB), copying nothing. | **Symlinks are impossible**: `os.Root` refuses any symlink escaping its root (verified) and `follow_symlinks` defaults false — a symlink farm would index as an empty library. Copying would destroy the 2012–2018 mtimes that `content_version`, incremental scan and FR-THM-006 all key off, and hard links cannot cross the `/mnt/big-data` → `/mnt/data` filesystem boundary. |
| D-49 | A `--synthetic` E2E mode reproduces the same ten shapes in ~12 MB, **plus** an encrypted ZIP and a ZIP64 archive that the real collection does not contain. | The suite must be runnable without the media volume, and two required behaviours have no real sample. |
| D-50 | FR-CFG-005 is enforced by a `make lint` grep guard (no filesystem mutation primitive may appear in `internal/{scanner,source,archive,openpool}`) **and** by an integration test asserting `find "$ROOT" -newermt "$START"` is empty. | A read-only guarantee that is only a convention will not survive six parallel agents. |
| D-51 | **(2026-07-28, post-wave-1 doc realignment.)** The item-id hash input is **versioned and domain-separated**: `IDVersion ‖ 0x00 ‖ domain ‖ 0x00 ‖ root name ‖ 0x00 ‖ NormalizeRel(rel)` with `IDVersion = "shelf-id/1"`. Where a document and `internal/ids` disagree, **the code is authoritative** for this scheme. arch §3.4's worked example and §10.1, and impl-plan §3 WP-02 acceptance 1 and §6.1, were recomputed to `SeriesID("mangga","[만화] 군계 1~25") = ruzwlotzngls2ua5` and `BookID("mangga","[만화] 군계 1~25/군계(軍鷄) 01권.zip") = yvtfrny77ehkt2we`. | The pre-existing example strings (`gzj75n6x7rir6but` / `ox74tfcrwwnfopch`) came from a spike that hashed `root ‖ rel` with **both tags dropped**, contradicting the construction printed three paragraphs above them. Untagged, `SeriesID == BookID` for every input — which for the 291 single-file series of arch §4.2 ("series == its own single book") means one id for two entities — and `meta.id_version` would describe nothing. D-14 and impl-plan §3 WP-02 acceptance 1 both require the domain tag, so the tagged construction wins on precedence. Fixing it in wave 1, with no `user.db` on disk anywhere, costs two constants; fixing it later is a `user.db` migration. Values recomputed by running `internal/ids`, not by hand; `TestIDs_hashInput_isTheArchSpecString` rebuilds the byte diagram from literals so the doc and the code cannot silently diverge again. |

---

## Escalations — decided provisionally, expensive if wrong

| # | Question | Provisional answer (what the build assumes) | Cost of being wrong | Wanted from the human |
|---|---|---|---|---|
| **E-1** | **Module path and product name.** | `github.com/hwangtaeseung/shelf`, binary `shelf`, UI brand "SHELF". | Low **now** (one `go.mod` line + a `sed`), high after wave 1 — it touches every import in every package. | Confirm or replace **before WP-00 lands**. |
| **E-2** | **Deviating from prd 6.1 by shipping our own ZIP central-directory reader** instead of `archive/zip`. | Deviate; keep `archive/zip` as a permanent differential-test oracle that must agree on every fixture and every real archive. | If rejected, FR-SRV-002 (필수, seek straight to a stored offset) becomes unimplementable at acceptable speed — the stdlib route did not finish in 10 minutes vs 32.3 s. We would have to renegotiate FR-SRV-002 instead. | Accept the deviation, or tell us to renegotiate FR-SRV-002. |
| **E-3** | **Roots are read-only in the UI**, contradicting design.md 화면 4 ("루트 관리: 목록, 추가/제거"). | Read-only: list + per-root rescan + the config path, with `+ 루트 추가` and `제거` removed from the UI. | Medium. If the human actually wants add/remove, it needs `POST/DELETE /api/roots`, a YAML writer with atomic rename and comment preservation, path validation against traversal, and an onboarding flow that can browse the filesystem — roughly a whole extra work package, and a new security surface. | Confirm read-only for this build. |
| **E-4** | **Two-level series flatten** — `[만화] 기동전사 건담 시리즈` becomes one series with ~60 books rather than 8 sub-series. | Flatten, per prd §1.3's literal definition of a series. | Medium. Changing it later changes `series_id` for those directories, which **orphans their reading progress**. Cheap now, a migration later. | Confirm, or say "auto-promote a sub-directory to a series when it contains ≥N books". |
| **E-5** | **Duplicate books are all listed** — `군계` shows `01권/`, `01권.zip`, `07권.zip`, `07권.repair.zip`, `07권 (2).repair.zip`. | Show them all, natural-sorted. | Low-medium. It makes one real series look messy, but any dedup rule risks hiding the *only* readable copy (two of the three `07권` files are truncated). | Confirm, or supply a preference rule (e.g. prefer `.zip` over the folder, prefer non-`.repair`). |
| **E-6** | **`scan.include_globs` is a new config key** invented for the E2E subset (amendment A-3) and is not in prd. | Add it. It is ~15 lines and genuinely useful to users. | Low. Removing it later is trivial; but if the human objects to inventing config surface, the E2E plan needs rework (there is no alternative that avoids copying — see D-48). | Accept, or approve copying ~5 GB into a dedicated test root instead. |
| **E-7** | **No Korean webfont is vendored** — Hangul renders in the system fallback. | Latin-only Archivo bundled; Korean falls back to Pretendard / Apple SD Gothic Neo / Noto Sans KR / system-ui. | Low-medium, but *visible*: the product is Korean-first and the typography will differ across Linux, macOS and Windows. Vendoring a subsetted face costs 1.5–4 MB on an 18 MB binary. | Confirm the fallback is acceptable, or approve the binary-size hit. |
| **E-8** | **Auth is in scope but unconfigured by default.** | The `auth:` block is omitted from `shelf.example.yaml`, i.e. **no password by default**, with a comment explaining how to enable it. | Medium if the server is ever exposed beyond a LAN. NFR-SEC-002 says "선택적", so defaulting to open matches the requirement — but it is worth an explicit human "yes". | Confirm open-by-default, or ask for a first-run password prompt. |

---

## Escalation rulings (orchestrator, 2026-07-28) — BINDING

These supersede the provisional answers above. Every implementer reads this table as authoritative.

| # | Ruling | Basis |
|---|---|---|
| **E-1** | Module path is the bare `shelf`. Binary `shelf`, UI brand "SHELF". **No `github.com/<user>/…` prefix** — the app is embedded and never `go get`-ed, and inventing a repo host in 200 import lines is worse than a later `sed`. | NFR-OPS-001/002 (single binary, no external deps). Prototype title supplies "SHELF". |
| **E-2** | **Accept the deviation.** Ship our own ZIP central-directory reader; keep `archive/zip` as a permanent differential-test oracle that must agree on every fixture and every real archive. | FR-SRV-002 is 필수 and `archive/zip` exposes no local-header offset — measured 32.3 s vs >10 min. prd 6.1 is a 기술 방침, FR-SRV-002 is a requirement; the requirement wins. |
| **E-3** | **Roots are read-only in the UI.** List + per-root manual rescan + show the config file path. No add/remove, no `POST/DELETE /api/roots`, no filesystem browser. | prd 5.2 UI-004 states the settings screen scope literally: "루트 목록 조회 및 수동 재스캔 실행". design.md's 화면 4 is broader; per impl-plan §0.1's own rule, prd wins. |
| **E-4** | **Flatten.** A series is exactly one direct child of a root; a two-level directory becomes one series with all its books. | prd 1.3 and 2.1 define 시리즈 as "루트의 직계 자식 1개 항목" with no promotion rule. Record the `series_id` sensitivity in README so a future change is a conscious migration. |
| **E-5** | **List every book, natural-sorted**, including `.repair` and ` (2)` duplicates. No dedup heuristic. | prd 7.2 puts collection editing out of scope; two of three `07권` files are truncated, so any dedup rule risks hiding the only readable copy. Surface `status` per book instead (FR-IDX-010). |
| **E-6** | **Accept `scan.include_globs`.** Documented in `shelf.example.yaml`, empty by default (= scan everything). | Needed for the E2E subset without copying 5 GB; FR-CFG-003 already establishes config-driven scan tuning. ~15 lines, trivially removable. |
| **E-7** | **Latin Archivo vendored; Hangul falls back to the system stack** (Pretendard → Apple SD Gothic Neo → Malgun Gothic → Noto Sans KR → system-ui). Do not vendor a Korean face in this build. | Keeps the binary near 18 MB per NFR-OPS-001. Reversible by dropping one woff2 into `web/src/styles/fonts/` and one `@font-face` block. Must be listed in README as a known cross-platform typography variance. |
| **E-8** | **No password by default.** The `auth:` block ships commented-out in `shelf.example.yaml` with enabling instructions. No first-run prompt. | NFR-SEC-002 says 선택적. Single-user LAN tool per prd 1.4. |

### Also settled
- **PDF ships in v1**, not deferred. `data-survey.md`'s "defer to Phase 2" is overruled by the arch spike's measurement (296 ms/page on a real 284-page Korean PDF, cgo-free, +8.34 MB). prd 9 puts PDF in stage 2 and both stages are in scope. `nopdf` build tag remains as the escape hatch.
- **Go commands.** Every `go` invocation in every Makefile target, script and agent shell MUST carry
  `GOPROXY=https://proxy.golang.org,direct GOSUMDB=sum.golang.org GOTOOLCHAIN=auto`.
  Bare `go build` fails on this machine with "GOPROXY list is not the empty string, but contains no entries".

---

## Wave-2 rulings (orchestrator, 2026-07-28) — BINDING

| # | Question (raised by the wave-2 wiring agent) | Ruling | Basis |
|---|---|---|---|
| **E-9** | **`최근 추가` has no backing filter.** The sidebar item is required but the frozen contract has no `added` scope, so the count currently shows the whole-library total (24 vs the prototype's 11) — a visibly wrong number. | **Amend the contract (A-8).** Add `scope=added` to `GET /api/series` and a `first_seen_at` timestamp per series. **`first_seen_at` lives in `user.db`, not `index.db`** — set on first sighting, never overwritten, so it survives `--rebuild-index`. Default window 14 days, configurable as `library.recently_added_days`. Doing this in `index.db` would reset every series to "new" after a rebuild, which is the opposite of what the label means. | prd 5.2 UI-001 and design.md 화면 1 both require the sidebar item; NFR-DAT-004 requires user-meaningful state to survive an index rebuild; AC-005/AC-006. WP-12 is unwritten, so the contract is still cheap to change. |
| **E-10** | At 768px the built UI shows a 56px icon rail (ui-spec §7) while the reference screenshot shows the full 240px sidebar. | **Follow ui-spec §7 — the icon rail is correct.** The prototype shipped **no responsive layer at all**; its 768px screenshot is the desktop layout clipped, not a design. | design.md 반응형 기준 (768–1024: 사이드바 접힘); ui-spec §7 documents the prototype's breakage with `*-broken.png` evidence. |
| **E-11** | `formatBytes` computes binary (MiB) but labels decimal (MB) — every size in the product reads ~4.6% low (799,000,000 B → `762 MB`; the prototype shows `799 MB`). | **Decimal units with decimal labels.** `1 MB = 1000² B`, matching the prototype and ordinary user expectation for media sizes. | The prototype is the design reference; prd 5.2 UI-002 lists 총 용량 as a user-facing figure, and a silently wrong number is worse than either convention. |
| **E-12** | Volume rows print `완독` (state) immediately followed by `안읽음` (the toggle action), both bare red — reads as a contradiction. | **State and action must be visually distinct.** Keep the state as a badge; render the manual toggle (FR-VWR-012) as a real button with button chrome and an unambiguous label. Never two bare accent words in a row. | prd FR-VWR-012 requires a manual override; ui-spec §2 reserves the accent for the primary action and small emphasis, not for two adjacent meanings. |

---

## Wave-3 rulings (orchestrator, 2026-07-28) — BINDING

| # | Question | Ruling | Basis |
|---|---|---|---|
| **E-13** | **arch §8.2 mandates a 429 rate limit but §7.2's `ErrorCode` enum has no value for it.** `web/src/api/errors.ts` already carries a workaround. | **Add `rate_limited` to the `ErrorCode` enum as amendment A-9.** Update arch §7.2, the Go error codes, the golden JSON, and `web/src/api/errors.ts` so the workaround becomes the contract. | A response the contract cannot name is a contract defect; §8.2 already requires the behaviour. |
| **E-14** | **`series.status` is undefined when every book in a series is `encrypted`/`unsupported`.** §3.5 allows `ok\|empty\|error`; §7.3 types it `ItemStatus`. | **`error`** when the series has ≥1 book and *no* book is `ok`. `empty` stays reserved for "no books at all". | FR-IDX-010 requires the failure to be visible, and design.md 화면 2 requires an error state with a reason. A series the user cannot read anything in must not present as healthy. |
| **E-15** | `Settings.library_sort` is typed `string` where the union is known. | **Type it as the closed union** (the FR-LIB-004 sort set) on both the wire spec and in `web/src/api/types.ts`. | impl-plan §5.2 bans loose typing; FR-LIB-004 fixes the set of sorts. An open string invites a silent 400. |
| **E-16** | **A partial first-seen bootstrap can never recover.** WP-14's fix correctly withholds the bootstrap marker when a run is cancelled/restricted/partial, but `FirstSeenBootstrapNeeded` *also* requires `series_seen` to be empty (arch §3.6 rule 6) — so once one batch has landed, the recovering run is not treated as a bootstrap and the remaining series get stamped "added today". | **Relax rule 6 to marker-only.** The withheld marker is now the authoritative signal; the emptiness precondition is redundant and actively harmful. Update arch §3.6. | It reproduces exactly the wrong number E-9 was raised about, on the most common real path (a first scan of 414 GB interrupted once). |
| **E-17** | WP-12 made the auth gate unconditional (including static assets, per arch §8.2 / WP-12 acceptance 6) and added a **server-rendered** 401 login form — which leaves WP-05's React `LoginScreen.tsx` unreachable on cold entry. | **Keep both, with distinct jobs.** Server-rendered form = cold entry, because the SPA bundle itself is gated. `LoginScreen.tsx` = **in-app re-authentication** when a session expires mid-session, so the reader is not thrown back to a full page load. Verify it is actually wired to the 401 path; if it is not, wire it. Dead code is not acceptable — if it cannot be wired, delete it and record that. | arch §8.2 is explicit that static assets are gated, so a client-rendered cold login is impossible. Losing in-place re-auth would be a real UX regression for a long reading session. |
| **E-18** | The bootstrap run seeds `first_seen_at = min(runStart, series.mtime)` — an extension beyond E-9 that WP-14 flagged in-doc rather than hiding. | **Accept.** Without it, day one stamps the entire pre-existing collection as "최근 추가", which is the failure E-9 exists to prevent. | Same basis as E-9. The behaviour is documented at the point of definition, which is what made it reviewable. |

---

## Wave-4 rulings (E2E round 3, 2026-07-29) — BINDING

Raised by the round-3 repair pass with measurements, not opinion. **E-19 changes a
number the orchestrator set; it is recorded here so the divergence is explicit
rather than silent, and it is flagged for confirmation in the round-3 repair
report.**

| # | Question | Ruling | Basis |
|---|---|---|---|
| **E-19** | **The `≤ 20 MB` release-size budget of impl-plan §7.3 is unreachable while shipping the 필수 feature set.** `make release` has failed on it identically in rounds 1, 2 and 3 — the linux/amd64 binary is **27,418,916 B**, 30.8 % over the 20 MiB gate — so the first §7.3 checkbox can never be ticked, and the only levers the Makefile can offer are `-tags nopdf` (FR-SRV-006, and therefore AC-004) and `-tags noavif` (FR-IDX-011). | **Raise the budget to 28 MiB (`29,360,128 B`) and keep the gate hard.** The 20 MB figure was never a requirement: prd NFR-OPS-001 asks for *a single executable with the frontend embedded* and states **no size at all**, and prd wins every conflict (§0 precedence). 20 MB was impl-plan §7.3 rounding up arch-backend §1.2's "18 MB is fine for a NAS", an estimate whose *base* term — everything that is neither pdfium nor AVIF — was ~7 MB low. Measured, `CGO_ENABLED=0 -trimpath -ldflags "-s -w"`: **full 27,418,916** · `-tags noavif` 25,833,656 (**AVIF = 1,585,260**, against the estimate's 1.58 MB — correct) · `-tags nopdf` 19,689,764 (**PDF = 7,729,152**) · both off **15,286,456**. So the base the estimate put at ~8 MB is really **15.3 MB**, most of it `modernc.org/sqlite` — the pure-Go SQLite that **CON-001's `CGO_ENABLED=0` requires**. Nothing regressed; the estimate was wrong on the day it was written. The new number is the measured build plus 7.1 %, which is **less than the cost of either build tag**, so the gate still cannot be satisfied by anything that matters and still trips on a lost `-s -w`, an accidentally embedded asset tree, or the 4 MB end of E-7's Korean webfont. | prd NFR-OPS-001 (single file, no size) · §0 precedence (prd > impl-plan) · CON-001 (`CGO_ENABLED=0`) · FR-SRV-006 + AC-004 and FR-IDX-011 are both 필수, so neither tag is a free win. Compressing the vendored `pdfium.wasm` (5,225,611 B → 2,401,643 B gzipped) is the only other lever and saves 2.8 MB — it lands at ~24.6 MB, still over, at the cost of vendoring a third-party binary blob into the repo. |

> **SUPERSEDED on the number only, by E-21 §4 (below).** The `28 MiB (29,360,128 B)` of this row was
> confirmation-flagged and never confirmed; the orchestrator's E-19 row in the next section says
> **32 MiB (`33,554,432`)**, and **E-21 §4 resolves the divergence in favour of 33,554,432**, which is what
> `Makefile`'s `SIZE_BUDGET` and impl-plan §7.3 now carry. Everything else in this row — the measurements,
> the reasoning, and "keep the gate hard" — still stands. Do not re-litigate this; the two rows are a
> recorded divergence, not a mistake to be fixed.

---

## Wave-4 E2E rulings (orchestrator, 2026-07-29) — BINDING, read before any further repair

| # | Question | Ruling | Basis |
|---|---|---|---|
| **E-19** | **`make release` fails the 20 MiB binary-size gate** (linux/amd64 = 27,418,916 B, 30.8% over). Raised as a failure in E2E rounds 1, 2 and 3; the E2E engineer twice flagged it as needing a decision rather than a patch. | **Raise the gate to 32 MiB and document the breakdown.** Do NOT shrink by dropping features, and do NOT delete the gate. Set `SIZE_BUDGET` in the `Makefile` to 33,554,432 and correct `docs/impl-plan.md` §7.3, adding a comment naming what occupies the space (pdfium WASM ≈8.34 MB, AVIF WASM ≈1.58 MB, pure-Go SQLite, the embedded SPA). Keep `nopdf` and `noavif` as the documented small-build path and record their sizes in the README. | **prd NFR-OPS-001 specifies a single self-contained binary — it states no size limit.** The 20 MiB figure was invented by the planning agent, not derived from a requirement, and it is now failing a build that satisfies every actual requirement. The real resource requirement is NFR-PRF-005 (idle memory ≤200 MB), which is unaffected. A gate that a correct build cannot pass is a broken gate, and this one has burned three E2E rounds. |
| **E-20** | **`web/e2e/` (the Playwright browser suite) is owned by no work package**, so impl-plan §6.3 step 6 and §7.4's `docs/e2e-shots/` deliverable were never built and `scripts/e2e/e2e.sh` step 11 silently self-skips. | **In scope — assign it explicitly.** The next repair agent owns `web/e2e/**` and `scripts/e2e/e2e.sh`. Build the twelve browser assertions across the four viewport projects and produce `docs/e2e-shots/`. **A step that self-skips must fail loudly instead** — a skipped check that reports success is worse than a missing one. | prd §8 acceptance and impl-plan §6.3/§7.4 both require it; ownership was a planning gap, not a scope decision. FR-VWR-* and FR-LIB-* are only end-to-end-verifiable in a browser. |

**Note to repair agents:** neither of these is fixed by editing product code. E-19 is a one-line `Makefile`
constant plus a doc correction. E-20 is new test-suite work. Do not attempt to shrink the binary by removing
PDF or AVIF support — decisions E-2/OQ-2 put PDF in v1 deliberately, on measured evidence.

---

## E-21 — the shipped binary is not static (orchestrator, 2026-07-29) — BINDING

**Found by the orchestrator during final verification, after the E2E rounds had ended.** `make build` produces a
binary that reports `CGO_ENABLED=0` in its build metadata yet is **dynamically linked** against
`libc.so.6`, `libdl.so.2` and `libpthread.so.0`.

Measured on linux/amd64:

| Build | Linkage | Size |
|---|---|---|
| default (current) | **dynamic** | 27,418,916 B |
| `-tags noavif` | **static** | 25,833,656 B |
| `-tags "noavif nopdf"` | static | 15,286,456 B |

Cause: `internal/thumbs` → `github.com/gen2brain/avif` → `github.com/ebitengine/purego`, which emits dynamic
import directives regardless of `CGO_ENABLED`. **`nopdf` does not help — pdfium/wazero is innocent.**

### Ruling
**The default build is static: `noavif` becomes a default build tag.** AVIF ships as an explicitly documented
opt-in variant, and `make release` emits **both** a static default artefact and an `-avif` variant per platform,
with the difference stated in the README and in `SHA256SUMS`' companion notes.

### Basis, and the requirement conflict this resolves
- **prd CON-001** does not merely ask for `CGO_ENABLED=0`; it names the *purpose*: "정적 단일 바이너리와 손쉬운
  크로스 컴파일을 확보한다". We currently satisfy the flag and miss the goal. A glibc-linked binary is the exact
  failure CON-001 exists to prevent.
- **prd NFR-OPS-003** makes NAS the primary deployment target. Synology/QNAP/Alpine frequently run musl or an
  older glibc, where this binary will not start at all. This is a deployment-blocking defect, not a nicety.
- **prd FR-IDX-011 lists `avif` as 필수**, so this is a genuine conflict between two requirements, not a free
  choice. It is resolved on evidence rather than preference: **every sample taken of the collection contains
  zero `.avif` and zero `.webp` files** — two independent passes, `docs/data-survey.md`'s 500-ZIP scan (≈4.5 %
  of the 11,157 archives) and arch-backend §1.1's ~56k-entry extension census (98.7% JPEG, 2014–2018 vintage).
  It is a well-corroborated sample, not a census of all 414 GB, and it is the sole evidentiary basis for this
  필수-vs-필수 resolution, so it is stated as what it is. The default build
  therefore loses nothing real, while the dynamic linkage costs the primary deployment target.
- Degradation is already graceful: `internal/thumbs` treats an undecodable page as a logged per-page failure with
  a placeholder (never a crash, never a failed scan), so an AVIF file in a default build is a visible,
  self-explanatory placeholder rather than a broken product.

### Required work
1. `Makefile`: default `TAGS ?= noavif`; `release` builds both variants for all seven targets; both in `SHA256SUMS`.
2. **A test that fails if the default binary is ever dynamically linked again** — this defect survived four
   review passes and a full E2E cycle precisely because nothing asserted it. Assert on the ELF headers of the
   built artefact, not on the build flags.
3. `README.md` + `docs/arch-backend.md` §11 + `docs/impl-plan.md` §7.3: document both variants, their sizes,
   and why the default excludes AVIF.
4. `SIZE_BUDGET` is currently 29,360,128 (28 MiB), set without a ruling. Align it to **33,554,432 (32 MiB)** per
   E-19 so the gate does not flap on the next small addition.

---

## E-22 — `GET /api/books/{bid}` for a book with no index row is **404**; the E2E "got 200" was a foreign server (2026-07-29) — BINDING

**Do not re-open this. It has been adjudicated against the contract, the code and the packet capture, and the
answer is that nothing in the product was wrong.**

`scripts/e2e/e2e.sh` step 10 reported:

```
FAIL  expected 404 for a book with no index row, got 200
```

`docs/HANDOFF.md` §5.2 originally speculated that the *test* was wrong — that impl-plan §4's
`status != "ok"` → `200 + pages: [] + error` rule might cover this case. It does not, and the 200 did not
come from our server at all.

### Ruling

1. **The contract mandates 404, unambiguously.** A book id with no row in `index.db` is a "well-formed but
   unknown id".
   - `docs/arch-backend.md:1391` (§7.1): *"All ids are `[a-z2-7]{16}`. A syntactically invalid id is `400`; a
     well-formed but unknown id is `404`."*
   - `docs/arch-backend.md:1758` (§7.6): *"`404` for an unknown `bid`. Books with `status != "ok"` still return
     200 with `pages: []` and a populated `error` …"* — **one sentence, two disjoint cases.**
2. **impl-plan §4 #4 does not reach this case.** `docs/impl-plan.md:744`: *"Books with `status != \"ok\"` return
   **200** with `pages: []` and a populated `error`, not an HTTP error."* `status` is a **column on the `books`
   row** (`internal/index/books.go:36-38`: `"ok" | "error" | "encrypted" | "empty" | "unsupported"`). **A book
   with no row has no status**, so the rule is inapplicable by its own terms. The 200 case is "the row exists and
   says the book is broken"; the 404 case is "there is no row". Conflating them is the error §5.2 made.
3. **The code already implements the contract.** `internal/httpapi/books.go:40-46` — `s.idx.GetBook` →
   `errors.Is(err, index.ErrNotFound)` → `notFound(...)`. There is **no fallback branch**: the only other exits
   are `503` (`s.idx == nil`) and `500`. `internal/index/books.go:95-105` maps `sql.ErrNoRows` → `ErrNotFound`.
   `internal/httpapi/api_test.go:138-169` (`TestIDs_invalidIs400_wellFormedUnknownIs404`) already asserts
   `GET /api/books/aaaaaaaaaaaaaaaa` → `404 not_found`, and it passes.
4. **The assertion is correct and stays verbatim.** `scripts/e2e/e2e.sh:632-634`. Its `probe_book` is a *real* id
   read from the live index before the wipe (`:600-608`), i.e. a book that exists on disk but has no row —
   exactly §7.1's "unknown". There is no rescan race to excuse a 200: the E2E config sets
   `scan.on_start: false` (`test/shelf.e2e.yaml.tmpl:38`) and passes no `--rebuild-index`, so
   `internal/app/app.go:405` starts no background scan at restart.
5. **What actually produced the 200: the run never owned its port.** A `shelf` process left over from an earlier
   debugging session was bound to `:8791` with `data_dir: /tmp/shelf-e2e-dev/data`. Our binary could not bind,
   exited, and every request in the run was answered by that foreign server — whose `index.db` was never
   deleted, because step 10 deleted `/tmp/shelf-e2e-3286544/data/index.db*`.

### Evidence (recorded so this cannot be argued about later)

- `docs/e2e-last-run.log:8` — the run's state dir is `/tmp/shelf-e2e-3286544`; `:23` — its scan is
  `run_id f6a067bd84cab711`.
- The **same `run_id` is logged by the other process**: `/tmp/shelf-e2e-dev/server.log:1182`
  `msg="scan started" run_id=f6a067bd84cab711`, in a server whose config is `port: 8791` /
  `data_dir: /tmp/shelf-e2e-dev/data`.
- The whole of step 10 appears in that foreign log, in order: `PUT …/progress` `00:41:41.454` →
  `PUT …/prefs` `.463` → `PUT /api/settings` `.471` → `GET /api/health` `.487` (this is `start_server`'s probe)
  → `GET /api/settings` `.497` → **`GET /api/books/i4kixpa2b2oxpcg5 status=200` `.536`**.
- That log has **no shutdown/startup pair between `00:19:51` and `00:49:52`** (`:630`, `:1374`): the server that
  answered was never restarted and its index was never deleted. The 16 ms between the last pre-stop request and
  the post-"restart" health probe is by itself impossible for a real SIGTERM + graceful shutdown + restart.
- Corroborating: `docs/e2e-last-run.log:22` reports "the full scan finished in 1s" — 374 ms for 101 books and
  13,033 pages is a warm-index rescan, not the cold rebuild step 10 is supposed to force.

### The real defect, and the guards now in place

`scripts/e2e/e2e.sh`'s `start_server()` polled `curl /api/health` **before** `kill -0 "$server_pid"`. A foreign
server answers the probe instantly, so the loop returned success having started nothing, and `stop_server`
then no-opped on an already-dead pid without a single FAIL. **A health probe cannot tell whose server answered
it** — that is the whole lesson. Four guards were added, and each was demonstrated to fire before landing:

1. **Pre-flight refusal** — `start_server` `die`s if anything answers `$BASE/api/health` *before* the spawn.
   After the spawn the two servers are indistinguishable, so this check has to come first.
2. **Liveness before health** — the poll loop asks "is our child alive?" before it asks "is the port up?". With
   the old order, a child that died on `address already in use` was never noticed.
3. **`uptime_ms` identity** — the responding server must prove its age: a process we spawned moments ago cannot
   have been up longer than we have been waiting for it (`/api/health.uptime_ms`, arch §7.4). This catches a
   squatter that appears *between* the pre-flight and the spawn. The 2026-07-29 squatter had been up 22 minutes.
4. **`stop_server` proves the port went quiet** — our child exiting is not the same as the port being free, and
   step 10's whole premise (delete the index, the book is gone) is void if it is not.

An independent review of those four then found one surviving hole and three ways a run could still report
success it had not earned. All four are closed, and each was demonstrated firing against functions extracted
verbatim from the shipped script (2026-07-29):

5. **Port ownership — the guard that must pass.** Guards 1–3 all lose to a *freshly started* foreign server:
   it binds *after* the pre-flight, our child is still alive when guard 2 asks (aliveness is not ownership),
   and its `uptime_ms` is far inside guard 3's 5 s budget. Reproduced: `start_server` returned 0 and steps 5–9
   would have printed PASS against it, guard 4 catching it only at step 10. `start_server` now asks the kernel
   rather than the process — the pid holding the listening socket (`ss -ltnpH "sport = :$port"`) must be our
   child, and `/proc/<pid>/exe` must be the `dist/shelf` we launched. `uptime_ms` stays as the near-free
   cross-check for a machine without `ss`; a missing `ss` is itself recorded as a failure, because "could not
   determine the owner" must never read as "the owner is us". Both port checks now allow 10 s for an answer
   and treat only "connection refused" as absence: a foreign server that is merely slow used to read as an
   empty port in the pre-flight and in `stop_server` alike.
6. **A signalled run can no longer report success.** `trap cleanup EXIT INT TERM` never exited: after a
   SIGTERM, `cleanup` deleted `$STATE` — and, with the default `keep=0`, `$CONFIG` — and the script then
   carried on for four more steps against a deleted state directory and exited 0. INT/TERM/HUP now clean up
   and leave with 130/143/129; EXIT keeps its cleanup-only behaviour, and `cleanup` is explicitly idempotent
   because both paths can reach it.
7. **Step 11's browser tree is reaped.** `cleanup` knew only about `$server_pid`, so a signal orphaned the
   whole `pnpm` → `node` → `chromium` tree; one was found still running 9.5 minutes after its orchestrator
   died, writing into the log of a run that no longer existed. Playwright now runs in its own process group
   (`setsid`, or job control as a fallback) in the background under `wait`, so the trap fires at once instead
   of being deferred until the browser run finishes, and one group kill takes the tree with it.
8. **The state directory is confirmed against the server, not assumed.** Step 10 wipes `$STATE/data/index.db*`
   from its own variable and never asked the server — the assumption that made this incident so hard to read.
   `start_server` now matches the `data_dir=` the server logs at startup against `$STATE/data`. The process on
   the port must also report the `version`/`commit` of the `dist/shelf` this round checked, and `--no-build`
   records a failure if that binary predates the sources it embeds.

### Standing rules

- **Never** change `internal/httpapi/books.go`, `web/src/api/types.ts` or any file in
  `internal/httpapi/testdata/golden/` on the strength of this E2E line. The frontend already expects 404
  (`web/src/api/types.ts:31`, `web/src/api/errors.ts:15`, `ViewerPage.tsx:300-303`) and separately consumes the
  200 + `error` path for `status != "ok"` (`SeriesDetailPage.tsx:100`, `features/series/volume.ts:62-63`). Both
  paths are implemented and both are correct. `tools/contractcheck` diffs *shapes*, not status codes, so no
  status change is in its scope either.
- Widening this endpoint to resolve ids from the filesystem — so a book survives an index wipe — would be a
  **contract change** and requires a new `A-` amendment per `docs/impl-plan.md:737-739`, not a silent 200.
- **The 2026-07-29 E2E run is void in its entirety**, not just step 10. Steps 4–11 were all graded against a
  warm foreign index and cache, including the Playwright suite (see `docs/HANDOFF.md` §5.3). Re-run it, on a
  port proven free, before treating any of its numbers as evidence.
- Before blaming product code for an E2E-only failure, **prove which process answered**. The cost of not doing
  that here was one wrong bug report, one wrong suspect file, and a full 15–25 minute E2E cycle.

---

## Wave-5 rulings — the §5.5 / §5.6 close-out (orchestrator, 2026-07-29) — BINDING

Both rows below settle a question a previous document left open **in the wrong direction**: E-23 unblocks work
that `docs/HANDOFF.md` §5.5 had parked as "needs the user's call" on a premise that measurement disproves, and
E-24 answers an implementer who escalated a number that `impl-plan.md` had already fixed. Neither invents a
requirement; both stop one being re-litigated.

| # | Question | Ruling | Basis |
|---|---|---|---|
| **E-23** | **Does covering the RTL 양면 rule (ui-spec §6.2 / impl-plan §6.3 WP-11 acceptance 4) require adding a portrait volume to the §6.3 curated ten?** `docs/HANDOFF.md` §5.5 said it did — "명세 범위 변경이라 사용자 판단 없이 진행하지 않았다" — and blocked the work for two sessions on that basis. | **No. Do not change the §6.3 curated set for this, and do not re-open the question.** Two of the ten already-curated series are 100 % portrait **in both real and synthetic mode**, so the witness the rule needs was always inside D-48's subset: `[만화] 자살도114-122` (181 / 181 portrait pages, real; 11 / 11 synthetic) and `[만화] 미생 1~9 (완결 pdf)` → `미생 1권.pdf` (306 / 306 portrait, MediaBox ~378×548 pt; 4 × 595×842 synthetic). The coverage accordingly lives in **`04-viewer.spec.ts` 6.6b** (raster path, 자살도) and **`05-pdf-and-large.spec.ts` 6.8** (pdfium path, 미생), both with the two-frame branch made **unconditional**. `[만화] 군계 1~25` stays the subject of 6.6 and must not be swapped for a portrait book: at 0 / 104 portrait it is the **only** curated volume that exercises FR-VWR-004's landscape auto-split, and replacing it would trade one covered rule for another. Corollary, binding on any future E2E spec: **a two-frame check may not sit behind a guard that can silently skip** — assert the precondition (`toHaveCount(2)`) instead of testing it (`if (count === 2)`), and assert the frames are painted (`[data-status="ready"]`) before measuring any geometry. | Measured read-only over 100 % of the pages of every curated first volume (PIL for rasters, poppler `pdfinfo` MediaBox for the PDFs), not sampled; 군계's 104 / 104 landscape figure was independently re-confirmed at the same time. D-48 (the curated root) and D-49 (the synthetic twin reproduces the same ten shapes) already bind the set, and neither says anything about page orientation — so no amendment is needed, only the measurement nobody had taken. The guard corollary is `docs/HANDOFF.md` §6.5: at desktop-1440 the pre-existing `if (count === 2)` block passed against a frame that had **not painted** (an undecoded `PageFrame` has an absolutely-positioned `opacity:0` child, hence content width 0 — a zero-width box that still carries a bounding rect), proven to the pixel by scanning `docs/e2e-shots/step-06-8b-viewer-pdf-rtl-spread-desktop-1440.png`. |
| **E-24** | **Is `scripts/e2e/e2e-assert.py`'s AC-008 budget of 200 ms a ruling or a habit, and may the measured page set drop page 900?** The repair implementer read the 200 ms as unowned ("nothing in decisions.md or impl-plan.md rules on it") and escalated it, and the first rewrite derived the jump set from `page_count`, which silently dropped page 900. | **It is a ruling, and page 900 stays.** `docs/impl-plan.md:966` (§6.3 step 5) is the binding description of *this* script — `scripts/e2e/e2e.sh` names the step `7 · curl assertions (impl-plan §6.3 step 5)` — and it spells out `GET /api/books/{battle_royale}/pages/900` returning `200 image/jpeg` **in < 200 ms**. So: page 900 is measured **by name and unconditionally**, and "the volume reaches page 900" is a **precondition to assert**, never a guard (`{900} if pc >= 900 else set()` would make a named requirement disappear on exactly the volume that broke it). The 200 ms does **not** conflict with I-8's `p95 TTFB < 100 ms warm` (`docs/impl-plan.md:890`, measured by `integration/perf_test.go`): those are two different measurements of the same acceptance criterion — I-8 is the 95th percentile of time-to-**first**-byte over 50 warm jumps; this suite is the worst time-to-**last**-byte over a handful of **cold** ones, through CPython/urllib over loopback. **Neither number is `e2e-assert.py`'s to change.** No page under measurement may be pre-warmed: warm page 1 and never measure page 1, exactly as `integration/perf_test.go` does. | §0 precedence puts `impl-plan.md` above `arch-backend.md`, and `impl-plan.md` carries both numbers itself, so there is nothing to reconcile — only two measurements to keep labelled. prd AC-008 (`docs/prd.md:345`) is about an **arbitrary**, i.e. never-before-served, jump, which is why the old code measuring its own warm-up page was a defect and why the fix makes every measured page cold. A ZIP page has no server-side per-page cache at all (`serveArchivePage` streams from a stored offset), so "warm" can only ever mean the openpool handle and the index rows — which is what I-8 means by it. |

**Note on what was deliberately NOT ruled.** Two questions surfaced in the same close-out and are **not**
recorded as rulings, because nobody with spec authority answered them. They are carried as open items in
`docs/HANDOFF.md` §5.6.1 instead, so this log keeps only what was actually decided.

1. **The `?verbose=1` thumb counters' contract status** (§5.6.1 D). `scripts/e2e/e2e-assert.py` now polls
   `GET /api/health?verbose=1`'s `thumbs.{cover_depth,page_depth,active,inflight}` as a hard gate, while
   `arch-backend.md` §7.4 does not specify the `?verbose=1` payload at all and `internal/httpapi/dto.go` calls
   the block *"diagnostics, not contract"*. Four diagnostic fields are now load-bearing without anyone having
   decided they are contract. **A decision is needed before any of the four is renamed or removed.**
2. **What a touch device gets from the `SeriesCard` hover overlay** (§5.6.1 C). `ui-spec` §4.5 specifies the
   overlay as hover-revealed and says nothing about a pointer that cannot hover; `VolumeTile` ships an
   `[@media(hover:none)]` fallback and `SeriesCard` deliberately does not. `SeriesCard.tsx` argues the case in
   place — a touch user loses a shortcut but no destination, because `상세` and the cover share `onOpen` and the
   series screen's own always-visible `이어 읽기` is the same route — and its comment ends *"Changing that is a
   product ruling, not a component's call; escalated with no ruling in decisions.md yet."* ~~That is still true.~~
   **[2026-08-01] 판정 E-29가 이것을 닫았다: 폴백 없음, 지금 동작이 그대로 명세다.** 근거와, 뒤집을 경우
   반드시 지켜야 하는 전제(스크림은 무조건 `pointer-events-none`)는 E-29에 있다.

---

## E-25 — the settings screen must name the configuration file it is telling the user to edit (orchestrator, 2026-07-30) — BINDING

The row below closes an item that three earlier decisions all assumed was already closed. C-5, ruling E-3 and
arch OQ-3 each accept **read-only roots** on the strength of a sentence the UI shows the user — and the
sentence shipped without the one thing that makes it actionable. This is `docs/HANDOFF.md` §6.5 in its
purest form: the note was reviewed, the note was tested, and what the note omitted was neither.

| # | Question | Ruling | Basis |
|---|---|---|---|
| **E-25** | **Where does the resolved `shelf.yaml` path enter the contract, given that C-5, ruling E-3 and arch OQ-3 all promised the settings screen would show it and none of them said which payload carries it?** `RootsPanel.tsx` and `SettingsDialog.tsx` have carried an optional `configPath` prop since WP-10, documented as "unwired until the contract carries a config path"; `Overlays.tsx` and `LibraryPage.tsx` — the only things that mount them — never had a value to pass, so every user saw `shelf.yaml을 편집한 뒤 재시작하세요` beside no file name at all, and the onboarding screen's `설정 파일 위치 보기` copied the literal string `shelf.yaml`. | **`GET /api/settings` → `Settings.server.config_path: string`, amendment A-10**, absolute and cleaned, read-only like every other `server.*` key (a `PUT` carrying it is `400 bad_request` under the existing whole-block rule — no per-key allowlist exists and none is to be added). **Not `/api/health`**: its `?verbose=1` block is `internal/httpapi/dto.go`'s *"diagnostics, not contract"*, and the close-out note at the end of the Wave-5 section records that four of its fields are already load-bearing without a decision — this field is not to become the fifth. **Not `/api/roots`**: the path is a property of the server, not of a root, and `RootsResponse` would have to carry it once per row or grow a sibling key. The server computes it with the new **`(*config.Config).AbsFilePath()`**, and **`Config.FilePath` is never rewritten**: entry 2 of the lookup order (`./shelf.yaml`) makes it legitimately relative, but it is also the prefix of every message of `config.Error`, which quotes the path the user named. Both consumers read the field from `useSettings`, never from a prop supplied by a caller: `RootsPanel` fetches it exactly as it fetches its roots (a `useSettings()` in `SettingsDialog` or `Overlays` would fetch on every page, because `Overlays` mounts the dialog permanently), and `LibraryPage` passes it to the pure `Onboarding`. | The lookup order has **four** entries — `$SHELF_CONFIG`, `./shelf.yaml`, `$XDG_CONFIG_HOME/shelf/shelf.yaml`, `/etc/shelf/shelf.yaml` (`cmd/shelf/flags.go`) — so "edit shelf.yaml" identifies a file only for a reader who already knows which one won. An **absolute** path is the whole requirement and not a detail: the case the field exists for is a user who ran the binary from the directory holding the file, and for that user the raw `FilePath` is the four-character answer they already had. The Go check is therefore not `assertGolden` alone — a golden file will pin `""` as happily as a path, and it did during this work — but an explicit non-empty + `filepath.IsAbs` + basename assertion, plus a case that sets `FilePath` to a relative path and re-reads the endpoint. The frontend check drives the value MSW → `useSettings` → panel for the same reason: a test that passes `configPath` as a prop re-tests the one thing that was never broken. **Disclosure was weighed, and the answer is that it is not a new one.** An absolute path usually contains the OS user name, and `GET /api/settings` is unauthenticated whenever the configuration carries no `auth:` block (§8.2 — auth is optional, and when on it is all-or-nothing); but the same endpoint's neighbours already publish `Root.path` and `CacheUsage.cache_dir`, the two absolute paths `internal/httpapi/harness_test.go` names as "genuinely absolute paths" it cannot pin in a golden file. A-10 is therefore a third instance of an exposure the API already has — anyone who can read `/api/settings` can already read every root's location — and it changes no threat model; had it been a *new* class of disclosure, the answer would have been to gate it, not to ship it and hope no one asked. |

---

## E-26 — the settings screen may add and remove roots; D-33 and E-3 are overturned in part (orchestrator, 2026-07-30) — BINDING

**This is a reversal, and it is recorded as one.** D-33 and ruling **E-3** deleted `+ 루트 추가` and `제거` from
the settings screen and forbade `POST`/`DELETE /api/roots`. Neither was wrong on the evidence it had: prd 5.2
UI-004 scopes that screen literally to *"루트 목록 조회 및 수동 재스캔 실행"*, `impl-plan.md` §0.1 ranks prd above
`design.md`, and `design.md` 화면 4's *"루트 관리: 목록, **추가/제거**"* lost on precedence. That reading is not
being revised. **The owner of the requirement has extended the requirement** — §0 precedence exists to serve
the person who wrote the prd, so when that person answers the question directly, the answer is the top of the
stack rather than a fourth document competing with the other three.

The question was also asked under the right conditions. `docs/HANDOFF.md` §5.6.1 **J** parked it deliberately
behind **I** — *"먼저 I를 닫는 것이 훨씬 싸고, 사용자가 실제로 겪는 불편의 상당 부분을 해소할 가능성이 높다"* — on
the theory that most of the pain was not knowing *which* of four candidate files to edit. Ruling **E-25**
closed I, and the settings screen now shows the absolute path of the configuration this server loaded. J was
re-asked with that in hand, so what is being bought here is *"I would rather not open the file at all"*, not
*"I cannot find the file"*.

**What the reversal costs, written down once so nobody has to rediscover it:**

1. **A write path into the configuration file**, in a product whose one-line summary of itself has been "SHELF
   never writes". That guarantee (FR-CFG-005 / NFR-DAT-002) is about *media volumes* and is untouched — but it
   is now a sentence with an exception clause in it, and every future reader of `internal/config` has to learn
   which half applies to them.
2. **A new authority on a server that ships open.** See the Basis column: this is the reason the feature is
   off by default, and the reason the switch is a YAML key rather than a UI toggle.
3. **A new value in the frozen `ErrorCode` enum** — the fourth amendment to touch §7.2's contract, landing in
   `arch-backend.md` §7.2, `internal/httpapi/errors.go`, `web/src/api/types.ts` and `web/src/api/errors.ts`,
   plus a golden file. Ruling **E-13** / amendment **A-9** is the precedent and the cost estimate.
4. **A YAML round-tripper where there is none.** `internal/config` is read-only today: there is not one
   `yaml.Marshal` in product code. Comment preservation is not a nicety — `shelf.example.yaml` is 14 KB of
   which the overwhelming majority is explanatory comments, and a writer that reformats the user's file is a
   writer that destroys the documentation the product ships *inside* the file.
5. **A `제거` button whose effect is deliberately invisible for one restart, and partly invisible after it.**
   Decision 3 below keeps the data; the consequence is spelled out under *Deliberately not ruled*.

| # | Question | Ruling | Basis |
|---|---|---|---|
| **E-26** | **May the settings screen add and remove roots, reversing D-33 and ruling E-3?** The user raised the absence of `design.md` 화면 4's 추가/제거 (`docs/HANDOFF.md` §5.6.1 **J**), was told it was a ruling rather than a defect, and — after ruling E-25 landed the configuration path — has overruled the ruling. E-3 had already priced the reversal at *"roughly a whole extra work package, and a new security surface"*. | **Yes, as amendment A-11: `POST /api/roots` and `DELETE /api/roots/{name}`, under seven limits that are part of the ruling and not implementation detail.** (1) **Restart-based, not hot-reload.** The endpoints edit `shelf.yaml`; the running server does not adopt the change. (2) **Opt-in.** New config key **`server.allow_root_editing`**, default **false**; with it false both verbs are **403**, and the capability is mirrored read-only into `Settings.server` so the UI knows whether to render the controls at all. (3) **Removal keeps the data.** `DELETE` removes the entry from the file and nothing else; index rows and reading progress stay. The UI must say so at the point of removal. (4) **Path validation on `POST`**: absolute, cleaned, symlinks resolved for comparison; must exist, be a directory and be readable; must not duplicate an existing root; and **must not be an ancestor or descendant of one**. Each rejection is a `400` naming the rule it broke. (5) **`name` is server-generated** from the label or the directory's base name, uniquified against the current configuration. (6) **The write is atomic and comment-preserving** — temp file in the same directory, fsync, rename, mode preserved, `.bak` of the previous contents — and a round-trip test against the real `shelf.example.yaml` is mandatory. (7) **`Settings.server` gains a truthful restart notice**: a boolean saying the file on disk differs from the one this server loaded. Normative text: **arch §7.2, §7.4, §7.8, §3.2, §12 OQ-3**; amendment row and follow-up work: **impl-plan §0.3 A-11**. | **The gate is the whole security argument, and it is not theoretical.** The default deployment binds every interface — `shelf.example.yaml`'s `server:` block ships `listen: "0.0.0.0"` — and ruling **E-8** deliberately ships **no `auth:` block at all**, so the default server is an unauthenticated listener on a LAN. An ungated write API there would let anyone who can reach the port make the server open an arbitrary directory, and the rest of the API would then dutifully publish it: `GET /api/roots` returns `Root.path` absolute, and `GET /api/series` → `GET /api/books/{bid}/pages/{n}` serves the contents. **This is not a path-traversal defect** — NFR-SEC-001's layer 1 still holds, every read still resolves an opaque id against a configured root — **it is worse in kind, because the caller does not need to escape a root; they can add one.** Gating on a YAML key resolves it exactly: the privilege is granted by the one person who can already edit the YAML, i.e. by someone who could add the root by hand anyway, so the key confers no authority its holder did not already hold. That is the same shape as prd **FR-CFG-001** making the file the source of truth for *which* roots exist — it now makes it the source of *permission* as well. `false` by default is load-bearing rather than conservative decoration: with E-8 there is no password to fall back on, so a default-on switch would be a remote-configuration API with no authentication in front of it. |

### What survives of D-33 and E-3

Naming the surviving part is half the ruling. **All three of these still stand and are not reopened:**

* **The YAML remains the source of truth** (prd FR-CFG-001). The endpoints do not maintain a second copy of the
  root list, do not write roots into `index.db` or `user.db`, and do not take effect without the file. A root
  that exists is a root that is written in `shelf.yaml`; that sentence is exactly as true after A-11 as before.
* **The settings screen is still not a general configuration editor.** `roots[]` is the only block reachable
  over HTTP. Everything else in §3.2 — `server:`, `storage:`, `scan:`, `thumbnails:`, `pdf:`, `library:`,
  `auth:`, `log:` — stays file-only, and `Settings.server` stays a read-only mirror rejected on `PUT`
  (arch §7.8, unchanged). Even inside `roots[]` the reachable surface is add and remove: **`enabled` is not
  editable over HTTP** (prd FR-CFG-002 is 선택 and no screen asked for it), and neither are `name`, `path` or
  `label` of an existing root, because changing `name` orphans that root's reading progress (D-14, D-51) and
  changing `path` silently re-points every id in it.
* **There is still no filesystem browser, and no endpoint that lists directories.** E-3's cost estimate
  included "an onboarding flow that can browse the filesystem"; that part is **not** bought. `POST /api/roots`
  takes a path the user types or pastes. A browse API would hand the whole readable directory tree of the host
  to an unauthenticated LAN listener (ruling E-8), which is precisely the hazard the gate in decision 2 exists
  to contain — and it would be reachable *before* anyone had granted the privilege, since browsing is a read.
* **Nothing else in prd 5.2 UI-004 changes.** Cache usage and purge, the reading defaults, the theme, the
  prefetch count and the scan-log panel are all untouched. The per-root 재스캔 of E-3 is untouched. C-5's
  instruction sentence — `shelf.yaml을 편집한 뒤 재시작하세요` — is untouched and becomes *more* necessary, not
  less: with A-11 the server is one of the things that edits the file, so the user needs to be told when it did.

`arch-backend.md` **OQ-3** keeps its 2026-07-28 answer visible and dated, with the 2026-07-30 answer beside it.
Read-only was the right v1 answer for two years' worth of reasoning and about four days of calendar; deleting it
would leave the next reader wondering why `roots.go` was written the way it was.

### The error code, and the amendment it forces

Decision 2 fixes the status at **403**. §7.2's enum has **no code for it**, and this was checked against the
enum rather than assumed:

* **`unauthorized` (401) — rejected, and it would have been actively harmful.** Its meaning is "auth enabled
  and the session is missing or expired", and `web/src/api/errors.ts`'s `isAuthError()` keys the whole re-auth
  path of ruling **E-17** off it. A correctly authenticated user — or a user on the default server, which has
  no password at all — would be shown a login screen for a refusal that no login can lift.
* **`unsupported` (501) — the nearest neighbour, and still wrong.** It has a genuine claim: arch §7.6 already
  answers `501 unsupported` for a PDF page "in a `nopdf` build **or with `pdf.enabled: false`**", so a config
  key disabling a capability already produces this code. But its documented meaning in all four copies of the
  enum is *"feature absent from this build"*, and the two answers differ in the only way the user cares about —
  the remedy. `unsupported` means "run a different binary"; this means "set one key in the file whose absolute
  path this same API already publishes as `Settings.server.config_path`". Pairing it with 403 would also make
  one code map to two statuses, and `web/src/api/errors.ts`'s `STATUS_TO_CODE` a non-function in both
  directions.
* **`bad_request` (400) — rejected.** The precedent for a code/status mismatch is `405` carrying `bad_request`,
  and §7.2 justifies it as "this verb does not exist here", i.e. genuinely a malformed request produced by the
  *router*. A well-formed `POST` to a configured server that has the feature switched off is not malformed.

So **none of the ten fits, and A-11 adds `"forbidden"` (403)** to the enum. The name follows the enum's own
convention — every member is named after its status, not after its cause (`bad_request`, `not_found`,
`conflict`, `unprocessable`, `rate_limited`, `unavailable`) — and it stays reusable if a second gated write ever
lands, which a per-feature name like `root_editing_disabled` would not. **The precedent is ruling E-13 /
amendment A-9, and it is exact**: §8.2 mandated a `429` that §7.2 could not name, so the enum gained a name and
the client's status-only workaround became the contract. Here a ruling mandates a `403` that §7.2 cannot name.
A response the contract cannot name is a contract defect, and it is cheaper to fix now than after a client has
invented its own answer for it.

### Deliberately not ruled — the phantom row

**`GET /api/roots` lists roots from the index, not from the configuration** (`internal/httpapi/roots.go`,
`handleRoots` → `idx.ListRoots`), and `App.reconcileRoots` (`internal/app/app.go`) deliberately keeps the rows
of a root that has left the configuration: *"absence from one run is never evidence of absence on disk"*
(arch §4.9). Both are correct and neither changes here. The consequence is that **a removed root keeps
appearing in the settings list even after the restart the UI demanded**, with `available: false` — which is the
same payload an unplugged drive produces, because `rootAvailable` answers through the `*os.Root` handle set
that startup opened from the configuration.

That is not a new behaviour: hand-editing a root out of `shelf.yaml` has always done exactly this. What is new
is that a **button** now produces it, and "the user pressed 제거, restarted as instructed, and the row is still
there looking like a hardware fault" is the shape this project's own `docs/HANDOFF.md` §6.5 catalogues.
**Nobody with spec authority has ruled on what the settings screen should show for a root that is in the index
but not in the configuration**, so it is carried here as an open item rather than invented in an amendment. The
three candidate answers, none of them chosen: filter `GET /api/roots` to configured roots (hides indexed data
and changes a frozen endpoint); add a read-only `Root.configured: boolean` and let the UI label the row
(smallest honest change, but it is contract surface); or leave the payload alone and explain it in the removal
dialog only. **A-11 requires the third as a floor** — the confirmation dialog must state that the index rows and
the reading progress are kept — and settles nothing beyond it.

### REVISION 2026-07-30 (later the same day) — the row disappears: decisions 3 and 1 are narrowed

**This section is a revision of E-26, not a rewrite of it.** Everything above stands as it was written and is
what E-26 first said; the two changes below are named R1 and R2, and each one states what it replaces. The
trigger is the user's instruction that this screen follow the **Claude Design prototype**, in which pressing
the trash button makes the root's row *disappear*. That is a requirement about what the user sees, and two of
E-26's answers cannot produce it.

#### R1 — `DELETE` purges the removed root's index rows, and takes effect immediately

**What E-26 said** (decision 3, and §7.4's `DELETE`): *"Removes that entry from the `roots:` list. It removes
nothing else."* The phantom-row subsection above then priced the consequence honestly and left it open: the
row keeps appearing after the restart the UI demanded, with `available: false`, and *"nobody with spec
authority has ruled on what the settings screen should show"*.

**Somebody now has.** The prototype shows the row gone, and the three candidate answers parked above are no
longer equivalent: the second and third both leave the series in the library, because `GET /api/roots` reads
`idx.ListRoots` **and** because `GET /api/series` has no configured-root filter either — the removed root's
series stay listed, searchable and readable. "제거" that leaves the shelf exactly as it was is not the word's
meaning.

**What is now required.** `DELETE` writes the YAML **and** deletes that root's rows from `index.db`
(`index.DeleteRoot`, which is already one SQL transaction over `pages`, `books`, `series` and `roots`). This
is affordable precisely because `index.db` is **derived and disposable** — arch §3.5's own heading, and
`shelf.example.yaml`'s own words: *"delete it, restart, and it rebuilds"*. **`user.db` is not touched.**
Reading progress, per-book preferences and `series_seen` survive, and they *reattach* if the same directory is
added again under the same generated name — which is exactly why A-11 uniquifies names against the
**configuration** and not the index (§7.4, "How a root `name` is generated", step 3). That paragraph was
written for a rule that then had nothing to protect; R1 is what makes it load-bearing.

**The live server must stop scanning it before the restart.** The removal takes effect in the running process
through an **in-memory removed-set**, mutex-protected, which (a) excludes the root from `GET /api/roots`,
(b) makes `POST /api/scan {"roots":["<name>"]}` answer **`404`**, and (c) skips it in a full scan. That is the
whole of it: the open `*os.Root` set, the handle pool and the source factory are **not** hot-swapped, and
"restart-based" is unchanged for everything else. A page URL for a book under the removed root keeps working
until the restart, because the root's rows are gone from the index and the id no longer resolves — it 404s,
which is the same answer it will give after the restart.

**`App.reconcileRoots` does not change.** Its warn-and-keep behaviour for a root that has left a
**hand-edited** YAML is correct and stays exactly as it is: *"absence from one run is never evidence of absence
on disk"* (arch §4.9). The distinction R1 draws is evidential, not behavioural — **an explicit `DELETE` is
evidence of intent; a missing line in a file is not.** A typo in the YAML must still cost nothing. Pressing a
button labelled 제거 and confirming a dialog is a different act, and it is the only path that purges.

**Consequences for the ruling's own text.** Decision 3's *"Removal keeps the data"* now means *"removal keeps
the data you authored"* — `user.db`, not `index.db`. The confirmation dialog's mandated sentence changes with
it: it must say that **reading progress is kept** and must **not** promise that the index rows are.

#### R2 — `POST` makes the new root appear immediately, as a *pending* row

**What E-26 said** (§7.4): *"`GET /api/roots` is deliberately unchanged until then — a `POST` that appeared to
work and then served nothing would be worse than one that says what it did."* The reasoning is right and is
kept; the conclusion drawn from it is not the only one available. In the prototype the added root appears in
the list at once, and a row that is present and *labelled* as not yet loaded is not the failure that sentence
guards against — a row that *claims* to be loaded is.

**What is now required.** `GET /api/roots` also reports roots that are in the **configuration file on disk**
and have no index row, marked **pending**: no counts, no scan timestamps, `available: false`, and no rescan
offered. The `Root` DTO gains one boolean for it (§7.3 / §7.4), named in the house style and carrying its
reason in the comment. The server already re-reads and re-hashes that file on every `GET /api/settings` for
`config_changed_on_disk`; **the `roots:` list is read from that same code path**, not from a second one, so
there is exactly one place that knows what the file currently says.

A pending row is *not* a hot-add. Nothing is opened, nothing is scanned, and the row stays pending until the
restart — which is precisely why it must say so, and why the restart notice
(`Settings.server.config_changed_on_disk`) is what tells the user how to make it real.

#### What R1 and R2 do not change

The gate (decision 2), the default of `false`, the validation table, server-generated names, the atomic
comment-preserving write, "no filesystem browser", "no `PATCH`", and the fact that **the running server does
not adopt a new root** are all untouched. R1 and R2 are about what the user is *shown* and what a removal
*means*; neither buys the hot-reload the user declined.

## E-27 — 뷰어는 크롬 없이 열리고, 맞춤 '화면'은 컨트롤에서 사라진다 (오케스트레이터, 2026-07-31) — BINDING

**출처.** 사용자의 Claude Design 프로토타입 `만화방.dc.html`(프로젝트 `ad00fd5c`)이 갱신됐고, 사용자가
"클로드 디자인에서 수정한 부분을 반영"할 것을 지시했다. 아래 두 항목은 그 파일이 **기존 명세와 충돌하는**
지점이라 판정으로 남긴다. 나머지(브랜드·아이콘·치수)는 명세와 충돌하지 않아 판정 없이 반영했다.

### 1. 맞춤 모드는 세 종이다 — 너비 · 높이 · 원본

프로토타입이 네 번째 옵션 `fitS`(화면)를 삭제했다. `docs/prd.md` **FR-VWR-005는 네 종을 `필수`로**
규정하고 있었으므로 이것은 패치가 아니라 **PRD 개정**이다. 사용자가 개정을 택했다.

| | |
|---|---|
| UI | 뷰어 상단 바의 맞춤 `.seg`는 **너비 · 높이 · 원본** 세 개다. 설정 화면에는 애초에 맞춤 컨트롤이 없어 변경 없음 |
| 계약 | **`arch-backend.md` §7은 바뀌지 않는다.** `fit_mode`의 열거값은 여전히 `width\|height\|original\|contain`이고 `PUT /api/books/{id}/prefs`는 `contain`을 계속 받는다 |
| 기존 데이터 | `user.db`에 `contain`으로 저장된 책은 **'높이'로 열린다**(`store/viewer.ts`의 `openingFit`). 저장값 자체는 다시 쓰지 않는다 |
| 기하 | `fit.ts`의 `contain` 기하는 **그대로 두고 그대로 테스트한다**(`fit.test.ts`). 사라진 것은 도달 경로지 계산이 아니다 |

**왜 삭제와 강제변환이 한 쌍인가.** 컨트롤만 지우면 `contain`으로 저장된 독자는 **자기가 어느 맞춤에
있는지 볼 수도 없고 거기서 빠져나올 수도 없다** — 어떤 라디오도 선택돼 있지 않은 세그먼트를 보게 된다.
계약을 그대로 둔 이유는 반대쪽 대칭이다: 값을 거부하면 개정 이전에 쓰인 `user.db`가 읽히지 않는다.

### 2. 뷰어는 크롬 없이 열리고, 크롬은 마우스 이동으로 깨어나지 않는다

프로토타입이 뷰어의 표시 모델을 통째로 바꿨다. `design.md` 원칙 2("읽는 동안에는 UI가 없다")를 실제로
지키는 쪽으로 간 것이며, 종전 구현은 그 원칙을 **가장 중요한 순간에** 어기고 있었다 — 책의 첫 프레임이
페이지 위에 얹힌 컨트롤 세 줄이었다.

| 규칙 | 종전 | E-27 이후 |
|---|---|---|
| 열 때 | 크롬 표시 | **크롬 없음** + 힌트 한 줄(3 400 ms) |
| 마우스 이동 | 크롬을 깨움 | **아무 일도 하지 않음** (커서만 다시 나타남) |
| 페이지 넘김 · 세로 스크롤 | 크롬을 깨움 | **깨우지 않음** — 읽기는 인터페이스를 부르지 않는다 |
| 커서 숨김 | 크롬에 연동 | **포인터 유휴 1 600 ms**에 연동 |
| 크롬을 부르는 것 | 마우스 이동 · 중앙 탭 | **화면 상·하단 44px 가장자리 · 중앙 탭 · `H` 키** |
| 바 위 호버 | 2 200 ms 뒤 사라짐 | **자동숨김 보류(hold)**, 벗어나면 재무장 |
| 자동숨김 | 2 200 ms | **2 600 ms** |
| 크롬이 켜졌을 때 바 | 페이지를 덮는 오버레이 | **flex 흐름에 참여**해 스테이지를 밀어냄 |

**함께 가야 하는 것 둘.** ① `H` 키와 좌/우·중앙 클릭이 **단축키 시트에 들어간다.** 크롬이 스스로
나타나지 않는 이상, 그것을 부르는 방법은 어딘가에 적혀 있어야 한다. ② **`파일이 변경되었습니다`
경고(FR-VWR-009)는 크롬에서 분리한다.** 종전에는 `stale && chromeVisible`이었는데, 그대로 뒀다면 E-27이
그 경고를 조용히 삭제했을 것이다 — 크롬이 스스로 뜨지 않으니 아무도 보지 못한다.

**반영하지 않은 것 (근거 있음).**
- **`--grid-min`**: 프로토타입은 뷰포트별 120/136/150/168을 쓰지만, 로컬 표(150/224/150/152)는
  `ui-spec.md` §7이 명시한 **열 수**(2 / 3 / 4–5 / 6–8)에서 역산된 값이고 `useLibrary.test.ts`가
  `tokens.css`와의 일치를 고정한다. 프로토타입 값은 <768에서 3열이 되어 §7과 어긋난다.
- **표·목록의 가로 스크롤**: 프로토타입은 `min-width` + `overflow-x:auto`로 좁은 화면을 처리하지만,
  로컬은 이미 브레이크포인트별 컬럼 변형(`md:`/`lg:`)으로 같은 문제를 풀어 놓았다. 가로 스크롤로
  되돌리는 것은 후퇴다.

---

## E-28 — 상·하단 컨트롤은 접히지 않고 접히며, 권 전환은 진입이 아니다 (오케스트레이터, 2026-08-01) — BINDING

**출처.** 같은 프로토타입 `만화방.dc.html`(프로젝트 `ad00fd5c`)의 재갱신. 사용자의 지시는
"상하단 컨트롤영역에 대한 처리와, 만화전환처리에 개선이 있었습니다. 정확히 반영해주세요"다.
E-27이 크롬을 **언제** 보일지 정했다면, 이것은 크롬이 **어떻게 접히고 무엇 위에 놓이는지**를 정한다.
아래 두 항목만 기존 명세와 충돌하므로 판정으로 남기고, 나머지(슬라이더 치수, 썸네일 슬롯, 탭 존 비율,
힌트 문구)는 충돌이 없어 판정 없이 반영했다.

### 1. 좁은 화면에서 상단 바는 `⋯` 시트로 숨지 않고 **줄바꿈한다**

`ui-spec.md` §7의 <768 행은 *"Top overlay keeps only 뒤로 + title; all controls move to a bottom sheet
opened by a `⋯` button"* 이었다. 프로토타입은 시트를 갖고 있지 않고, 세 `.seg` 그룹을 **모든 너비에서
인라인으로 유지한 채 바를 여러 줄로 접는다** — 실측 55px @1440 · 103px @900 · 151px @500.
**§7의 그 행을 개정한다.**

| | |
|---|---|
| 상단 바 | `flex-wrap` + 각 `.seg`의 `flex-none whitespace-nowrap`. 그룹은 **통째로** 다음 줄로 내려간다 |
| 하단 바 | 컨트롤 행에도 `flex-wrap`. 좁아지면 슬라이더가 눌리는 대신 제 줄을 갖는다 |
| 스테이지 | E-27이 바를 flex 흐름에 넣어 뒀으므로, 세 줄이 된 바는 페이지를 덮지 않고 **스테이지를 줄인다** |
| 삭제 | `[data-role=viewer-control-sheet]`, `뷰어 컨트롤` 버튼, 그리고 그 시트를 떠받치던 세 장치 — 시트가 열린 동안의 크롬 고정, 크롬이 사라질 때의 시트 동반 폐쇄, 두 바의 z-index 금지 |

**시트를 없앤 이유는 취향이 아니라 ②의 전제다.** 시트는 상단 바의 자식이면서 `z-overlay`로 바 **바깥에**
그려져야 했고, 그래서 두 바 어느 쪽도 z-index를 가질 수 없었다(스태킹 컨텍스트가 생기면 시트의 탈출이
바 안에서 해소되고 하단 바가 그 위를 덮는다 — 400px에서 실측된 결함). 시트가 사라지면 그 금지도 사라진다.
`viewer-overlay-400-broken.png`가 잡았던 원래 문제(그룹이 넘치고 라벨이 세로로 깨짐)는 `flex-wrap` +
`whitespace-nowrap`이 같은 자리에서 해결한다.

### 2. 권 끝 카드는 크롬을 덮지 않는다 — 두 바가 스크림 **위**에 있다

프로토타입의 층 순서는 가장자리 스트립 `z-2` · 탭 존 `z-1` · 스테이지 · **권 끝 스크림 `z:auto`** ·
**두 바 `z-3`** 이다. 즉 마지막 페이지에서도 뒤로 · 슬라이더 · 표시 모드 · 썸네일이 전부 살아 있다.
로컬 구현은 스크림이 DOM 마지막이고 어느 바에도 z-index가 없어 **스크림이 크롬 전체를 삼켰다** — 권의
끝에서 빠져나가는 길이 카드 자신의 버튼 두 개뿐이었다.

| | |
|---|---|
| 토큰 | `zIndex.chrome = 3` (뷰어 내부 층. 뷰어 자체는 여전히 `z-viewer` = 60) |
| 적용 | `[data-role=viewer-top-bar]` · `[data-role=viewer-bottom-bar]`에 `z-chrome` |
| 스크림 | z-index 없음. 스테이지 위, 바 아래 |

**바에 z-index를 주면 바 밑으로 들어가는 것이 하나 생긴다 — `파일이 변경되었습니다`(FR-VWR-009).**
종전에 이 경고는 `absolute top-14`(56px)로, 한 줄짜리 53px 상단 바를 **3px 차이로** 비켜 서 있었다.
바가 줄바꿈하기 시작하자(900에서 103px, 760에서 122px) 경고가 바의 상자 **안**으로 들어갔고,
`z-chrome`이 그 위를 덮었다. 고정 오프셋이 애초에 우연이었던 것이다. 그래서 이 경고도 **바와 같은 규칙을
따른다**: 크롬이 켜져 있으면 `order-first`를 공유하는 **흐름 속 한 줄**(DOM에서 바보다 뒤 → 항상 바 아래),
크롬이 없으면 다시 오버레이. 후자가 E-27이 이 경고를 크롬에서 분리한 이유이므로 그대로 둔다.

### 3. `다음 권 읽기`는 **진입이 아니라 계속**이다 (판정 아님, 기록)

프로토타입의 `goNextVol`은 권과 페이지만 바꾸고 그 외 아무것도 건드리지 않는다. 로컬 구현에서 권 전환은
같은 화면에 도착하는 **두 번째 `open()`** 이었고, 그것을 진입으로 취급한 탓에 권을 넘길 때마다 독자가
직접 올려 둔 크롬이 다시 내려가고, 썸네일 스트립이 닫히고, **한 번만 읽히면 되는 힌트가 3 400 ms 동안
다시 떴다.** `open()`은 이제 *이미 다른 책이 열려 있는 상태에서의 open*을 계속으로 보고 `chromeVisible` ·
`hintVisible` · `stripOpen`을 그대로 잇는다. `close()`가 `bookId`를 비우므로 뷰어를 나갔다 오면 다시
진입이다. 어느 문서와도 충돌하지 않아 판정이 아니라 기록으로 남긴다.

**함께 반영한 것 (충돌 없음, 프로토타입 실측치).**
- **슬라이더 상자**: 기본 24px, <768에서 44px(`--touch-min`). 종전에는 `PageSlider`가 **모든 너비에서**
  44px을 인라인으로 박아 데스크톱 하단 바가 설계보다 12px 높았다. 트랙은 뷰어에서 `.on-dark`로
  `--color-neutral-600`까지 올린다 — 어두운 바닥에서 `--color-divider`는 배경과 구분되지 않는다.
- **썸네일 스트립**: 셀이 `56×84 / md:48×72`인데 스트립의 슬롯(52px)과 트랙 높이(72px)가 고정이라
  <768에서 셀이 4px씩 겹치고 아래가 잘렸다. 슬롯 60/52 · 트랙 84/72로 셀을 따라가게 했다.
  **그리고 `virtualizer.measure()`를 슬롯 변경에 걸어야 한다** — `virtual-core`는 측정값을
  `[count, paddingStart, scrollMargin, getItemKey, enabled]` + 크기 캐시로 메모하고 **`estimateSize`는
  그 키에 없다.** 즉 `estimateSize`만 바꾸면 아무 일도 일어나지 않는다. 900→700에서 스트립을 연 채로
  실측: 셀은 56px로 커졌는데 피치는 52px 그대로여서 썸네일마다 4px씩 겹쳤고, 트랙은 97페이지가 필요로
  하는 5,820px 대신 5,044px에 머물러 꼬리 776px에 닿을 수 없었다. `measure()`는 크기 캐시를 새 Map으로
  갈아끼우고, 그것은 메모 키에 있다.
- **탭 존**: 30/40/30 → **32/36/32**(1440px 실측 461/518/461). 페이지를 넘기는 두 존이 큰 쪽이다.
  좌·우 존 위에서는 포인터가 깨어 있는 동안 `cursor:pointer`.
- **스와이프**: 임계 40 → **44px**, 수직 기각 `|dy| > |dx|`(종전 0.75배), 그리고 **600 ms** 제한.
- **힌트 문구**: `좌·우 클릭으로 페이지 · 중앙 클릭 또는 상하 가장자리로 컨트롤`.

---

## E-29 — `SeriesCard`의 호버 오버레이에 터치 폴백을 넣지 않는다 (오케스트레이터, 2026-08-01) — BINDING

**출처.** `docs/HANDOFF.md` §5.6.1 항목 C가 요청한 제품 판정. 같은 질문이 Wave-5 말미의
"판정하지 않은 것" **2번**으로도 남아 있고, `web/src/features/library/SeriesCard.tsx`의 근거 주석은
*"Changing that is a product ruling, not a component's call; escalated with no ruling in decisions.md yet"*
로 끝난다. 이 판정이 그 줄을 닫는다. **동작은 바뀌지 않는다 — 바뀌는 것은 지위다.** 지금까지 이것은
"근거가 적힌 미판정 사항"이었고, 이제부터는 명세다.

**판정한 사람은 사용자다**(8세션차, 2026-08-01). 항목 C가 여섯 세션을 열린 채 버틴 이유가 바로 이것이
컴포넌트가 정할 수 있는 문제가 아니었기 때문이므로, 세 선택지(폴백 없음 · 터치 전용 코너 칩 ·
`VolumeTile`과 같은 전체 폴백)를 실제 화면 모양과 함께 제시하고 물어서 결정했다. 아래 §2의 근거는
그 결정을 뒷받침하는 것이지 그것을 대신한 것이 아니다.

### 1. 판정 — 폴백 없음. 지금 동작이 그대로 명세다

| | |
|---|---|
| 동작 | 커버 위 오버레이(`이어 읽기`/`읽기 시작` + `상세`)는 `group-hover`·`group-focus-within`에서만 열린다. 호버할 수 없는 포인터에서는 열리지 않고 두 버튼은 도달 불가다 |
| 지위 | **의도된 동작.** `VolumeTile`의 `[@media(hover:none)]`을 여기로 옮기지 않는다 |
| 코드 | 변경 없음. `SeriesCard.tsx` 주석의 마지막 한 줄만 이 판정을 가리키도록 고친다 |
| 명세 | `ui-spec.md` §4.5 "Grid mode"가 **터치 기기가 무엇을 받는지 말해야 한다.** 종전에는 "호버로 드러난다"만 있고 그 반대편이 비어 있었다 — 판정이 필요했던 것은 그 공백이다 |
| 열려 있던 곳 | `docs/HANDOFF.md` §5.6.1 C, §5.7 우선순위 2번 |

### 2. 왜 — 터치 기기가 잃는 것은 목적지가 아니라 단축키다

- **`상세`와 커버는 같은 `onOpen` prop이다.** 오버레이의 두 번째 버튼은 커버를 탭하면 가는 곳과
  똑같은 곳으로 간다. 오버레이가 열리지 않아도 그 목적지는 잃지 않는다.
- **시작하지 않은 시리즈에서는 `onResume`도 `onOpen`으로 떨어진다** — `LibraryPage.tsx`의
  `resumeSeries`에 열 책 id가 없기 때문이다. 즉 그 경우 오버레이의 **두 버튼 모두** 커버와 같다.
- **진짜로 잃는 것은 하나뿐이다**: "시작한 시리즈의 마지막 읽던 권을 저장된 페이지에서 다시 연다".
  그런데 그것이 정확히 시리즈 화면의 **항상 보이는** `이어 읽기` 버튼이 하는 일이고
  (`SeriesHeader.tsx` → `resumeTarget`), 그 화면은 이 카드가 **이미 응답하는 탭 한 번** 뒤에 있다.
  이어보기 행(FR-LIB-010, `ContinueCard.tsx`)도 호버 게이트 없이 한 번의 탭으로 같은 일을 한다.
  하나의 목적지에 세 개의 경로가 있고, 호버 게이트에 걸리는 것은 그중 가장 짧은 하나다.

**기각한 대안 ① — `VolumeTile`의 `[@media(hover:none)]` 클래스를 그대로 옮긴다.**
`VolumeTile`이 폴백을 갖는 이유는 그 화면에 **두 번째 경로가 없기** 때문이고, 그쪽 오버레이는
코너의 66×29 px 버튼이다(`e2e/03-series-detail.spec.ts` 6.5 (guard)). 이쪽은 `--scrim-cover`
(ink 72 %, `tokens.css`)가 `inset-0` 전체를 덮는다. 같은 클래스를 옮기면 **모든 터치 기기에서
그리드의 모든 커버가 스크림으로 덮인다** — 라이브러리의 첫 화면이 통째로.
`docs/ui-shots/library-grid-card-hover-1440.png`가 그 카드 한 장이다. 두 오버레이는 이름이 같을 뿐
같은 물건이 아니고, 한쪽의 근거가 다른 쪽으로 옮겨가지 않는다.

**기각한 대안 ② — 터치에서 오버레이를 상시 표시한다.** ①의 같은 이유로 더 나쁘다. 그리고 이 카드의
디자인은 커버가 주인공이라는 것이다(design.md 원칙 1의 반대편) — 오버레이가 상시라면 커버 이미지는
읽을 수 없고, `FR-LIB-008`의 스트라이프 폴백과 `완독` 배지, 진행률 바가 전부 그 아래로 들어간다.

### 3. 뒤집을 경우의 전제 조건 (판정의 일부, 미래 세션용)

미래에 이 판정을 뒤집는 판정이 나오더라도, **스크림 div(`bg-scrim-cover`)는 무조건
`pointer-events-none`으로 남는다.** `pointer-events-auto`로 갈 수 있는 것은 **두 버튼뿐이고**, 그것도
오버레이를 *보이게* 만드는 것과 **정확히 같은 게이트** 아래에서만이다(보이지 않는데 클릭되는 버튼은
안 된다). 스크림은 `inset-0`이고 커버 버튼과 형제이며 z-index가 없어 **DOM 순서가 곧 페인트 순서**다 —
스크림이 포인터를 받는 순간 `docs/HANDOFF.md` §5.3 **1번**(커버 클릭이 죽던 결함)이 터치 기기에서
그대로 재발한다. 마우스는 클릭하기 전에 반드시 호버하기 때문이다.

> `library.test.tsx`가 이 불변식을 **jsdom이 볼 수 있는 형태로** 이미 고정하고 있다: 계산된 스타일이
> 아니라 **클래스 목록 자체**를 파싱해, 스크림을 무장시키는 변형이 하나도 없고(`pointer-events-auto`
> 게이트 집합이 공집합), 두 버튼의 무장 게이트 집합이 오버레이를 드러내는 게이트 집합과 **정확히
> 같음**을 단언한다. `css: false`가 계산 스타일을 무의미하게 만드는 tier에서 이것이 실제로 발화하는
> 유일한 형태다 — 뒤집는 세션은 이 단언을 지우지 말고 **뒤집힌 형태로 다시 쓸 것.**

**그리고 테스트 재작성이 폴백과 함께 가야 한다.** headless Chrome은 `(hover: none)`을 **참으로**
보고하므로, 클래스만 추가하면 오버레이 e2e 두 건이 **호버 게이트를 통째로 지워도** 통과한다
(`docs/HANDOFF.md` §5.7 2번). 뒤집기는 "클래스 한 줄"이 아니라 클래스 한 줄 + 그 두 검사의 재작성이다.

---

## E-30 — 크롬의 자동숨김 보류는 **포인터가 어디 있느냐**의 속성이다. 바가 구독하는 이벤트가 아니다 (오케스트레이터, 2026-08-01) — BINDING

**출처.** 이번 세션의 실측. E-27의 `바 위 호버 → 자동숨김 보류(hold)` 행이 **E-27이 같은 판정에서 새로
만든 경로에서 발화하지 않고 있었다** — 화면 가장자리 44px 스트립에서 깨운 크롬. `docs/HANDOFF.md`
§6.5의 모양 그대로다: 유닛도 e2e도 초록이었고, 초록인 이유가 정확성과 무관했다(둘 다 **크로싱이 있는**
호버만 재현하고 있었다). **수정 자체는 사용자가 승인했다** — 결함을 네 브레이크포인트에서 실측해
제시한 뒤 결정을 받았다. 아래 §2의 **터치 조항은 오케스트레이터의 판단**이고, 근거는 이 판정 자신의
논리다(E-27의 보류가 정당한 이유가 터치에는 존재하지 않는다).

### 1. 판정 — 규칙은 뷰어 루트에 한 번 진술된다

| | |
|---|---|
| 규칙 | 뷰어 루트의 `onPointerOver`/`onPointerOut` 하나. **지금 포인터 밑에 있는 노드**가 `[data-role="viewer-top-bar"]` 또는 `[data-role="viewer-bottom-bar"]` 안이면 `holdChrome()`, 아니면 `releaseChrome()` |
| 두 바 | `onMouseEnter`/`onMouseLeave`도, 스토어 구독도 **없다 — 이제 표현 전용(presentational)이다.** 두 바가 이 규칙에 기여하는 것은 자기 `data-role` 하나뿐이다 |
| 덮는 범위 | 스테이지에서 걸어 들어오기 · 스트립 호버 · 스트립 클릭 · `H` · 중앙 탭 — **크롬이 켜지는 모든 경로**가 규칙 하나로 덮인다. 경로가 늘어도 보류 배선은 늘지 않는다 |
| 코드 | `ViewerPage.tsx`의 `trackChromeHover`(그 긴 주석이 근거다), 스토어의 `holdChrome`/`releaseChrome`/모듈 스코프 `chromeHeld` |

**왜 종전 배선이 발화하지 않았나 — 리액트가 그 이벤트를 버린다.** 스트립은 **크롬이 없는 동안에만**
렌더된다. 그래서 스트립에서 깨우면 **같은 커밋에서** 스트립이 언마운트되고 바가 마운트되는데, 그동안
포인터는 **한 번도 움직이지 않는다.** 브라우저는 이것을 제대로 처리한다 — 레이아웃 변경 뒤 Chrome은
다시 히트테스트해서 약 10 ms 뒤 바에 `pointerover`/`mouseover`를 보낸다(**실측 22/24/24/26 ms @
1440/1024/768/400**). 버리는 쪽은 리액트다: `onMouseEnter`/`onPointerEnter`는 `mouseover`/`pointerover`
에서 **합성**되는데, 이벤트의 `relatedTarget`이 리액트가 관리하는 노드면 **"짝이 되는 `…out`에서 이미
쌍이 발송됐다"고 가정하고 조기 반환한다.** 여기서 그 `…out`은 **삭제되는 중인 스트립**으로 갔다.

**그래서 무슨 일이 일어났나 (네 폭 전부 실측).**

| 폭 | 종전 동작 |
|---|---|
| 768 / 400 | 포인터가 바 안에 놓여 있는 채로 **2 600 ms 뒤 크롬이 사라졌다** — 독자가 지금 누르려던 컨트롤이 손 밑에서 없어진다 |
| 1440 / 1024 | 크롬이 사라지고, 그 정지한 포인터 밑에 **스트립이 다시 마운트돼 약 13 ms 만에 다시 깨웠다.** 바가 **2.6초마다 무한히 깜빡였다** |

후자가 왜 검사를 통과했는지도 기록해 둔다: 진동은 `data-chrome`을 **읽는 거의 모든 순간에 `visible`로
답한다.** 상태 샘플링으로는 "보류됐다"와 "숨었다가 다시 불려 왔다"를 구별할 수 없다 — 그래서 브라우저
tier의 검사는 상태가 아니라 **전이 목록이 비었음**을 단언한다(`e2e/09-viewer-chrome.spec.ts`).

### 2. 제품이 바뀌는 지점 — 터치에서 탭 한 번은 더 이상 크롬을 붙잡지 않는다

**이것은 출하돼 있던 동작의 변경이므로 버그 픽스로 슬쩍 넘기지 않고 판정으로 적는다.** 바뀌는 것은
E-27의 `바 위 호버 → 보류` 행이 **터치 기기에서 무엇을 뜻하는가**다.

| | |
|---|---|
| 종전 (출하됨) | mobile-400에서 **하단 바 안을 한 번 탭하면 크롬이 영구히 열린 채 고정됐다.** Chrome의 호환 마우스 이벤트가 보류를 잡았고, 손가락에는 `mouseleave`가 없으므로 해제가 **영영 오지 않았다** — 실측 |
| E-30 이후 | **터치는 보류를 잡지 않는다**(`pointerType === 'touch'`). 바를 탭해도 크롬은 다른 모든 곳과 똑같이 **마지막 깨우기로부터 2 600 ms 뒤** 사라진다 |
| 근거 | 터치 화면에는 **"컨트롤 위에 머무는 포인터"라는 것이 없다.** 탭이 끝나는 순간 손가락은 사라지고, E-27이 보류에 대어 놓은 이유("독자가 지금 누르려는 컨트롤을 보고 있다")도 함께 사라진다. 이유가 없으면 규칙도 없다 |
| 왜 호환 이벤트로는 못 걸렀나 | Chrome이 탭 뒤에 보내는 호환 마우스 이벤트는 **자기가 손가락에서 왔다고 말하지 않는다.** 그것을 구별하는 유일한 것이 `pointerType`이고, 그것은 포인터 이벤트에만 있다 — 보류를 포인터 이벤트로 옮긴 §1이 이 조항을 **가능하게** 만들었다 |

### 3. 보류를 잡아 둔 채 방치하는 경로가 있어서는 안 된다 — 그래서 해제가 넷이다

**해제되지 않은 보류는 그 세션 내내 자동숨김을 무장 해제한다.** `chromeHeld`는 모듈 스코프이고 아무것도
그것을 렌더하지 않으므로, **독자가 볼 수도 고칠 수도 없는 상태**다. 그리고 §1의 보류는 애초에 **크로싱
없이** 잡혔으므로, 해제가 "짝이 되는 크로싱이 도착한다"에 기대는 것 자체가 같은 함정이다. 하나의
이벤트에 얹은 해제는 그 이벤트가 오지 않는 날 조용히 제품을 망가뜨린다.

| # | 해제 경로 |
|---|---|
| 1 | `pointerout`의 **목적지가 바가 아닐 때.** `relatedTarget`이 `null`인 경우 — 포인터가 창 밖으로 나감 — 도 여기에 포함되고, 해제한다 |
| 2 | 루트의 `onPointerLeave` — 포인터가 뷰어를 통째로 떠났다 |
| 3 | 스테이지 위의 평범한 `mousemove`(`nudgePointer`에 접어 넣음) — **경계에서 한 번 발화하는 대신 계속 도착하는** 다른 이벤트 계열이다. 경계 이벤트를 놓쳐도 이것은 놓칠 수 없다 |
| 4 | 스토어의 `open()`·`close()`가 모듈 스코프 `chromeHeld`를 되돌린다 — **떠난 뷰어나 밑에서 갈린 권이 보류를 물려주지 못한다.** 모듈 스코프 상태는 그것을 세운 컴포넌트보다 오래 산다 |

**1과 2가 실제로 독립이라는 것은 뮤테이션으로 증명했다**: `pointerout` 해제를 망가뜨려도 창을 벗어나는
경우는 루트의 `pointerleave`로 **여전히** 해제됐다. 겹쳐 보이는 두 경로가 실은 서로 다른 실패를 막고
있다는 뜻이고, 둘 중 하나를 "중복"이라며 지우는 것은 이 판정을 어기는 것이다.

### 4. `holdChrome`/`releaseChrome`의 멱등성은 계약이지 정리정돈이 아니다

파생 규칙은 **한 번의 여정에서 여러 번 발화한다** — 바 안에서 버튼과 버튼 사이를 지나가는 것만으로도
`pointerover`/`pointerout`이 연달아 온다. 조건 없이 재무장하는 `releaseChrome`이었다면 **페이지 위에서
마우스가 움직일 때마다 2 600 ms 마감이 뒤로 밀린다** — 독자의 손이 마우스에 얹혀 있는 한 마감을 넘겨
살아 있는 크롬, 즉 E-27이 없애려던 바로 그것이다. 그래서 **답을 바꾸지 않는 호출은 아무 일도 하지
않는다**: `holdChrome`은 이미 잡혀 있으면 반환하고, `releaseChrome`은 잡혀 있지 않으면 반환한다.

### 5. 기각한 대안 셋

**① 스트립도 `holdChrome`을 부르게 한다.** 스트립 두 경로(호버·클릭)만 고친다. 그러고 나면 **해제는
여전히 바의 `onMouseLeave` 하나에 통째로 얹혀 있고**, 그 `onMouseLeave`는 §1이 보인 것과 같은 이유로
오지 않을 수 있다 — 잡히기는 했는데 놓이지 않는 보류, §3이 말하는 바로 그 가닥이다. 게다가 §2의 터치
결함은 손도 대지 못한다.

**② 바가 `mousemove`에서 보류한다.** 실패하는 바로 그 경우에 **발화할 수 없다.** 그 경우의 정의가
"포인터가 움직이지 않았다"이기 때문이다. 실패 조건이 곧 이벤트의 부재인 설계는 검사할 수도 없다.

**③ 바 뒤에 스트립을 계속 마운트해 둔다** (그러면 언마운트/마운트가 없으니 합성 공백도 없다). 스트립을
크롬이 켜질 때 **언마운트하는 이유**를 되살린다 — 바 위에 얹힌 스트립이 `뒤로`의 **첫 클릭을 먹는다**
(§6.1이 이미 그 이유로 이 구조를 고정하고 있다). 그리고 그러고도 **보류는 생기지 않는다**: 포인터 밑에
있는 것은 스트립이지 바가 아니고, 스트립은 보류의 대상이 아니다.

### 6. 뒤집을 경우의 전제 조건 (판정의 일부, 미래 세션용)

보류를 다시 두 바 위로 옮기는 사람은 **리액트의 합성 공백을 그대로 되살린다.** 옮기기 전에,
**스트립에서 깨운 뒤의 보류를 검사하는 테스트가 자기 변경 없이 빨개지는 것을 먼저 보일 것.**
(`ViewerPage.test.tsx`의 *"holds the chrome a screen edge just summoned …, under a pointer that never
moved"* 두 케이스와, 히트테스트가 실제로 필요한 브라우저 tier의 `e2e/09-viewer-chrome.spec.ts`.)
그 테스트들이 초록인 채로 옮겨졌다면 옮긴 것이 아니라 **결함을 되돌린 것**이고, 초록인 이유는
그 검사가 **크로싱이 있는 호버만** 재현하고 있다는 뜻이다 — 이 판정이 시작된 자리로 정확히 되돌아간다.

같은 규칙이 §2에도 적용된다: 터치 조항을 지우는 세션은 **탭 한 번 뒤 2 600 ms에 크롬이 사라지는지를
mobile-400에서 실측**해서 보일 것. 유닛의 `pointerType: 'touch'` 케이스만 지우면 아무것도 빨개지지
않는다.
브라우저 tier 가드(2026-10-23 추가): `e2e/09-viewer-chrome.spec.ts`의 *"E-30 · a finger resting on a bar does not hold the chrome (touch)"* — mobile-400에서 바 위에 손가락을 댄 채(CDP touchStart) ~2 600 ms에 크롬이 숨는지 본다. `pointerType` 검사를 지운 뮤턴트에서 빨개진다(짧은 탭으로는 잡히지 않았다, E-62 §4).

### 7. 고치지 않고 남긴 잔여 하나 — 기존 결함, 실측, 판정하지 않음

**포인터가 44px 가장자리 스트립 안에 머문 채 `H`를 눌러 크롬을 내리면 크롬이 내려가지 않는다.** 크롬이
사라지는 순간 스트립이 **그 정지한 포인터 밑에 다시 마운트돼** 곧바로 다시 깨우기 때문이다. E-30
이전에는 이것이 §1의 2.6초 주기 무한 깜빡임이었고, **지금은 첫 사이클에서 보이는 채로 보류돼 정착한다**
— 나빠진 것이 아니라 덜 나빠졌다.

옳다고 볼 여지가 있다(포인터는 **실제로** 바 안에 있고, 그러면 보류가 규칙대로 걸린 것이다). 하지만
결과적으로 **그 한 위치에서는 `H`가 듣지 않는 것처럼 보인다.** 이번 판정의 범위가 아니고 사용자에게
묻지 않았으므로 **판정하지 않는다.** 다음 세션이 이것을 새 결함으로 다시 발견하지 않도록,
**측정된 기지(旣知) 사항**으로 여기에 남긴다.

## E-31 — 가장자리 스트립은 **진입**으로만 깨운다. 자기 밑에 이미 있던 포인터로는 깨우지 않는다 (오케스트레이터, 2026-08-04) — BINDING

**출처.** E-30 §7이 판정하지 않고 남긴 잔여. 사용자에게 물었고 답은 "스트립은 '진입'으로만 깨운다"다.

포인터가 44px 가장자리 스트립 안에 머문 채 `H`를 누르면 크롬이 내려가지 않는다. 크롬이 사라지는 순간
스트립이 **그 정지한 포인터 밑에 다시 마운트돼** 곧바로 다시 깨우기 때문이다.

**판정.** 깨우기는 **사건**이지 상태가 아니다. 스트립이 마운트되는 시점에 포인터가 이미 그 영역 안에
있었다면 그것은 진입이 아니므로 **깨우지 않는다.** 포인터가 실제로 움직여 들어올 때만 깨운다.

E-30이 "보류는 포인터가 **어디 있느냐**의 속성"이라고 정한 것의 짝이다: 보류는 위치의 함수이고,
깨우기는 **이동**의 함수다. 둘을 같은 신호로 구현하면 이 결함이 다시 생긴다.

**적용 범위.** `H`만이 아니다. 크롬이 사라지는 모든 경로(자동숨김 포함)에서 같은 규칙이 선다.
자동숨김 경로는 E-30의 보류 때문에 지금은 이 상황에 도달하지 않지만, 규칙을 `H`에만 걸면
보류 규칙이 바뀌는 순간 조용히 되살아난다.

**뒤집을 경우의 전제 (판정의 일부).** 되돌리는 사람은 `H`를 누른 뒤 크롬이 숨은 채로 **남아 있는지**를
검사하는 테스트가 자기 변경 없이 빨개지는 것을 먼저 보일 것. 그 검사는 **"아무 일도 일어나지 않았다"**
가 주장이므로 `toHaveAttribute`로 쓰면 안 된다 — 그것은 재시도하므로 깨어났다가 2 600 ms 뒤 자동으로
숨은 크롬에 대고도 통과한다(8세션차에 실제로 그랬다). `MutationObserver`로 전이 목록을 받아
**빈 목록**을 단언할 것.

## E-32 — soft-UI 스킨을 전면 채택한다. **D-40을 폐기하고**, 다크 램프는 새로 유도한다 (오케스트레이터, 2026-08-04) — BINDING

**출처.** 사용자의 Claude Design 프로토타입 `만화방 v2 soft.dc.html`(프로젝트 `ad00fd5c`). 지시는
"새로운 클로드디자인 결과물을 철저히 적용해주세요. UI모양뿐 아니라 UI동작도 기존과 더 개선된 부분이
있으면 빼먹지말고 적용해주세요"다. 선택지 넷을 실측과 함께 제시했고 **전면 채택**으로 판정됐다.

### 1. 무엇이 바뀌는가

| | 이전 | 이후 |
|---|---|---|
| 바탕 / 표면 / 잉크 | `#f3f2f2` / `#eae9e9` / `#201e1d` | `#EAE3D4` / `#F3EEE3` / `#263B38` |
| 액센트 | `#ec3013` (적) | `#17595B` (딥 티일) — 9스텝 램프 전부 교체 |
| 2차 액센트 | 별개 coral 램프 | **액센트와 동일**. 2차 액센트는 사실상 소멸한다 |
| 중립 램프 | 중성 회색 | 온난 오커 |
| radius | `0px` (D-40) | `sm 3 / md 4 / lg 6 / pill 7 / full 999` |
| 그림자 | 단일 잉크 드롭 | **듀얼 라이트**(좌상단 하이라이트 + 우하단 그림자) + 신규 `--shadow-inset` |
| — | — | **신규 `--color-hot: #EC3013`** |

**`--color-hot`은 옛 브랜드 적색이고, 이제 브랜드가 아니라 "현재 / 선택됨 / 포커스" 마커 전용이다.**
사이드바 선택 행의 inset 링, 포커스된 라이브러리 카드, 현재 썸네일, 슬라이더 드래그 프리뷰, 오버라이드
칩, `:focus-visible` 아웃라인, 체크박스/라디오 `accent-color`, `.seg-opt:has(:checked)`의 inset 링.
**그 외 어디에도 쓰지 않는다** — 브랜드 색으로 되돌아가는 순간 이 판정의 요점이 사라진다.

### 2. D-40은 폐기된다

D-40("Zero corner radius everywhere")과 그 집행 장치가 함께 개정된다:
`web/tailwind.config.ts`의 `borderRadius` **override**, `web/src/lib/hygiene.test.ts`의
`border-radius` 화이트리스트(`{0, 0px, 50%, 9999px}`)와 `rounded-*` 유틸리티 전면 금지.
집행이 규율을 이긴다는 D-40의 근거 자체는 유효하므로, **금지를 푸는 것이 아니라 허용 집합을 토큰에
묶는다**: 새 화이트리스트는 `--radius-*` 토큰이 산출하는 값과 `50%` / `9999px`뿐이고, 임의의 px은
계속 금지한다.

### 3. D-41과 NFR-CMP-003은 **유지된다** — 다크 램프를 새로 유도한다

`soft-ui.css`는 라이트 팔레트만 정의한다. 그러나 NFR-CMP-003(prd), D-41, ui-spec §1.4는 구속력이 있고
이 판정은 그것을 건드리지 않는다. 따라서 **다크 램프는 티일/크림 기준으로 새로 유도한다.** 세 가지가
필수다:

1. `[data-theme='dark']` 블록을 티일 기준으로 다시 만든다. 뷰어는 두 앱 테마 모두에서 다크다.
2. **시맨틱 토큰 24종을 다시 유도한다.** 프로토타입은 이 층이 없어 원시 램프 스텝을 인라인으로 쓴다.
   램프는 "테마 불변 절대 명도"이므로 그 방식을 그대로 옮기면 다크에서 대비가 무너진다.
3. **듀얼 라이트 그림자의 하이라이트 로브를 다크용으로 재유도한다.** `rgba(255,253,246,.9)`는 크림
   지면에서만 하이라이트이고 다크 지면에서는 **흰 테두리**가 된다.

### 4. 채택하지 **않는** 것 — 판정의 일부

프로토타입에 있으나 반영하지 않는다. 다음 세션이 "빠뜨렸다"고 보지 않도록 이유와 함께 남긴다.

| 항목 | 반영하지 않는 이유 |
|---|---|
| `.btn { justify-content: center }` | ui-spec §0.3 flush-left. 프로토타입은 스킨 시트가 `ds-styles.css` **뒤에** 로드돼 `.btn-block`의 `flex-start`를 이긴다(실측 computed `center`) |
| 사이드바 행 `min-height: 44px → 42px` | NFR-CMP-002 터치 타깃 |
| 섹션 라벨·메타에 `--color-neutral-600` | 크림 위 대비 **3.31**. AA 실패. 시맨틱 `--ink-dim`을 새 지면에서 AA를 넘도록 유도해 쓸 것 |
| 완독 진행바 `--color-accent-300` | 트로프 위 대비 **1.38**. 사실상 비가시 |
| 오버라이드 칩의 `#F6F2E9` on `--color-hot` | **3.76**. AA 실패. 11px에 쓰이므로 전경을 조정할 것 |
| `<h6>`·`<h4>` → 인라인 `<div>` | 문서 개요가 사라져 스크린리더 헤딩 탐색이 죽고, `e2e/06-settings.spec.ts`의 `getByRole('heading')`이 깨진다. **시각 스타일만**(16px / -.01em) 가져오고 태그는 유지한다 |

### 5. 이 판정이 무효화하지 않는 것

리뷰 기준 스크린샷 `docs/ui-shots/` 36장은 이 변경으로 **전부 무효**가 된다. Playwright에 픽셀
베이스라인은 없으므로(`toHaveScreenshot` 0건) 자동으로 빨개지지는 않는다 — 그래서 **조용히 낡는다.**
갱신하거나, 낡았다고 명시할 것.

## E-33 — 읽기 설정 오버라이드는 **권 단위**를 유지한다. 시리즈 상세의 씨앗은 실제로 씨앗이 된다 (오케스트레이터, 2026-08-04) — BINDING

**출처.** 프로토타입 v2는 방향·모드·맞춤 오버라이드를 **시리즈 단위**로 다룬다. 제품은 **권 단위**다
(C-9, prd FR-VWR-002). 사용자 판정은 **권 단위 유지 + 씨앗 결함 수정**이다.

### 1. C-9과 prd FR-VWR-002는 유지된다

저장은 `PUT /api/books/{bid}/prefs` 그대로다. 계약도 스키마도 바뀌지 않는다. 프로토타입의 시리즈 단위
모델은 **반영하지 않는다.**

### 2. 출하된 결함 — 시리즈 상세의 `읽기 방향` 컨트롤은 아무것도 바꾸지 않는다

C-9은 그 `.seg`가 *"seeds the direction for books opened from that screen"* 이라고 못박는데,
**씨앗이 전달되지 않는다.** `store/seriesDir.ts`의 소비자는 `SeriesDetailPage` 하나뿐이고 그것도
자기 `.seg`의 표시 상태만 쓴다. `openBook`은 `?page=`만 실어 보내고, 뷰어는 언제나
`detail.prefs.reading_direction`으로 연다. R→L로 켜고 권을 열면 전역 기본값으로 열린다 —
localStorage에는 남고 세그먼트도 켜진 채라 **동작한 것처럼 보인다.**

§6.5 그 모양이다: *판정을 구현한 스토어가 있다는 것* 대 *화면이 그 값을 목적지까지 실어 보내는지*.
8세션차의 `step(delta)`와 같은 병이다.

**판정: 씨앗을 실제로 연결한다.** 그 화면에서 여는 책에 **권 오버라이드가 없을 때만** 씨앗이 초기값이
된다. 권 오버라이드가 있으면 그것이 이긴다 — 씨앗은 기본값을 대신하는 것이지 오버라이드를 이기는
것이 아니다.

**뒤집을 경우의 전제.** 씨앗을 다시 떼어내는 사람은, 시리즈 상세에서 방향을 바꾸고 권을 연 뒤 뷰어가
그 방향으로 열리는지 검사하는 테스트가 자기 변경 없이 빨개지는 것을 먼저 보일 것. 스토어를 단언하는
테스트로는 보이지 않는다 — 스토어는 결함이 있을 때도 올바른 값을 담고 있었다.

### 3. 오버라이드 배지와 리셋 — 문구는 "이 **권** 전용 설정"

서버는 `BookPrefs.is_override`를 이미 내려준다. **UI가 한 번도 읽지 않는다.**

- 뷰어 상단 바에 `--color-hot` 칩. 문구는 프로토타입의 "이 시리즈 전용 설정"이 아니라 **"이 권 전용 설정"**.
- 누르면 `PUT /api/books/{bid}/prefs`에 세 필드를 **`null`로** 보내 오버라이드를 지운다.
- **캐시만 갱신하면 반쪽이다.** `ViewerPage`의 `open()`은 `openedRef`로 책당 1회만 도는데 그것이 옳다
  (재실행은 독자를 이어보던 자리에서 튕겨낸다). 따라서 리셋은 `setMode`/`setDirection`/`setFit`을
  **명시적으로** 호출해 뷰어 스토어를 되돌려야 한다.

## E-34 — 뷰어의 `라이브러리` 버튼은 필터와 검색어를 지우지 않는다. 포커스 복귀는 가상화를 통과해야 한다 (오케스트레이터, 2026-08-04) — BINDING

**출처.** 프로토타입 v2의 `goLibrary`. 사용자 판정은 **버튼은 추가, 필터는 유지**다.

### 1. 지우지 않는다

프로토타입의 `goLibrary`는 `scope: 'all'`과 `q: ''`를 함께 쓴다. 제품에서 `library_scope`는 A-5
write-back 대상이라 서버와 localStorage에 **영구 저장**된다. 프로토타입에서는 휘발성 `setState`인
것이 제품에서는 "뷰어를 나갔더니 사이드바 필터가 영구히 풀렸다"가 된다. **`scope`도 `q`도 건드리지
않는다.**

### 2. 포커스 복귀는 `getElementById`로 하지 않는다

프로토타입은 `document.getElementById('card-' + id)`로 카드를 찾는다. **제품에서는 대부분 실패한다** —
그리드와 리스트가 **둘 다 가상화**돼 있어 창 밖 카드는 DOM에 없고, 무한 스크롤이라 아직 fetch되지
않았을 수도 있다. 올바른 구현은 `items`에서 인덱스를 찾아 virtualizer의 `scrollToIndex`로 스크롤한 뒤
**다음 프레임에** 포커스하는 것이다.

프로토타입의 **96px 오프셋도 그대로 쓰지 않는다.** 그것은 프로토타입의 스크롤 컨테이너 기준값이다.
제품의 스크롤 컨테이너는 라이브러리 화면 전체가 아니라 그리드/리스트 밴드이고, 이어보기 행과 섹션
헤더는 그 밖에 있다. 컨테이너 상단이 이미 헤더 아래이므로 96px을 그대로 쓰면 카드가 지나치게 내려간다.
`align: 'start'`로 두고, 필요하면 실측해서 정할 것.

## E-35 — 종이 질감은 다시 유도한다. 프로토타입의 구현은 이 제품에서 출하할 수 없다 (오케스트레이터, 2026-08-04) — BINDING

**출처.** Claude Design 프로젝트 `ad00fd5c`의 `만화방 v2 soft.dc.html`이 다시 갱신됐다. 세션 9
스냅샷과 바이트 단위로 대조한 결과 **바뀐 것은 셋뿐**이다 — 신규 `paper-texture.js`(전면 그레인
오버레이), 썸네일 스트립 자동 센터링, 썸네일 상한 60 제거. `soft-ui.css`·`ds-styles.css`·`support.js`·
`image-slot.js`·`_ds_bundle.js`는 **전부 동일**하다(`ds-styles.css`는 끝줄 개행 1바이트 차이뿐).

### 0. 셋 중 둘은 프로토타입이 제품을 따라온 것이다

**상한 60 제거와 "모든 페이지 변경에서 리센터"는 제품에 이미 있었다.** `ThumbnailStrip.tsx`는 처음부터
전체 페이지를 가상화하고(주석 `:10-14`가 *"프로토타입은 60에서 자른다"*고 명시), 리센터 이펙트가
`current`가 바뀔 때마다 `align:'center'`로 스크롤한다. **반영할 것이 없다.** 남은 진짜 델타는
**애니메이션의 구분** 하나다.

> **그 이펙트의 행 번호는 일부러 적지 않는다** — 이 판정을 낸 것과 **같은 커밋**이
> `ThumbnailStrip.tsx`를 +215줄 고쳐, 처음 쓴 `:94-97` 인용을 스스로 죽였다(현재는 `:249-276`).
> §6.5가 경고하는 그 모양이고, 판정 자신이 거기 걸렸다.

### 1. 텍스처 — 옮기는 것이 아니라 다시 유도한다

프로토타입의 `paper-texture.js`를 그대로 옮기는 것은 **불가능하다.** 실측(실브라우저):

| | 프로토타입 |
|---|---|
| 외부 의존 | 런타임에 `https://esm.sh/@paper-design/shaders@0.0.78` **2요청**. 실패는 조용히 삼켜져 콘솔 흔적 0 |
| 결정성 | **리로드만 해도 픽셀의 89.1 %가 달라진다.** `seed` 속성을 **무시**하고 `Math.random()`이 직접 들어간다 |
| 비용 | 폴백 타일 생성이 메인 스레드 **동기 21.7 ms**, 결과가 **약 198 KB짜리 인라인 `style` 속성** |
| 톤 전환 | 뷰어용 `#0d0c0c`가 **적용되지 않는다** — `_push()`가 조기 반환해 폴백 타일은 마운트 시점 톤으로 굽고 다시 만들지 않는다 |

이 제품은 **CDN 의존 0의 단일 정적 바이너리**이고(`hygiene.test.ts:136-141`이 폰트 CDN까지 금지),
`docs/ui-shots/`는 **사람이 눈으로 대조하는** 리뷰 기준이다. 비결정적 그레인은 그 기준을 못 쓰게 만든다.

**그러므로 제품의 구현은:** `body::after` 한 겹 · 인라인 SVG `feTurbulence`(고정 `seed`,
`stitchTiles`) · `feColorMatrix`가 **알파만** 써서 이미지는 마스크이고 색은 토큰 · **JS·캔버스·네트워크
0**. 실측 **리로드 간 변경 픽셀 0**(같은 탭 하드 리로드, 콜드 로드 교차 전부).

### 2. `mix-blend-mode: multiply`는 채택하지 않는다

프로토타입은 multiply로 합성한다. 실측 결과 **비용이 전부 블렌드 모드**이고(마스크는 공짜),
**얻는 것이 없다.**

| 구성 | fps | median 프레임 | vsync 놓침 |
|---|---|---|---|
| 레이어 off | 60.0 | 16.7 ms | 0.0 % |
| 레이어 on, 일반 합성 | 59.9 | 16.7 ms | 0.2 % |
| 레이어 on, **`multiply`** | **28.4** | 16.7 ms | **38.4 %** |
| 레이어 on, multiply, 마스크 없음 | 28.3 | 16.7 ms | 37.2 % |

**median이 어느 구성에서도 16.7 ms다** — multiply는 프레임을 느리게 만드는 것이 아니라 **38 %를
도착시키지 않는다**(매 프레임 배경 리드백 강제). 그리고 두 합성의 차이는
`opacity × maskAlpha × tone × (1 − backdrop/255)`이라 이 진폭·근검정 톤에서 **어떤 배경에서도 최대
2/255**다(0~255 전 회색 램프 + 크림 카드·neutral-100·액센트 필·hot·뷰어 지면·순검정·순백에서 실측).
**공짜가 아닌 것을 위해 아무것도 사지 않는 거래이므로 하지 않는다.**

### 3. 만화 그림 위에는 덮지 않는다 (사용자 판정)

프로토타입은 전 화면에 깐다. 그러나 프로토타입의 뷰어는 **어두운 자리표시자**라 이 효과가 드러난 적이
없다. 실제 만화 아트 위에서는 **픽셀의 100 %가 변형되고 평균 −3.0/255, 최대 13/255, 밝은 영역(원본
160~191)에서는 평균 −5.0**이다. **사용자에게 물었고 판정은 "읽기 화면에서는 뺀다"** 다.

경계는 이렇다 — **질감은 UI에 남는다**: 라이브러리 · 시리즈 상세 · 설정 · 커맨드 팔레트 · 온보딩,
그리고 **뷰어 크롬(상·하단 바, 썸네일 스트립, 권 끝 카드)까지.** 걷어내는 것은 **만화 그림이 그려지는
스테이지뿐**이다. 합격 기준은 픽셀이다 — 같은 프레임에서 **아트 변경 픽셀 0**, 크롬 바 96 %.

구현은 CSS만으로 한다(`features/**` 무수정): `body:has([data-role='viewer'])::after`로 전역 레이어를
끄고, 크롬의 불투명 표면마다 `::after`로 재도포한다 — 출하된 것은 **여섯 셀렉터**다(`viewer-top-bar` ·
`viewer-bottom-bar` · `viewer-chrome-hint` · `stale-progress > span` · `page-error` ·
`next-volume-card`). 썸네일 스트립은 하단 바의 자식이라 따로 필요 없다 — **스트립 자체에 걸면 가로 스크롤과 함께 흘러간다.** 권 끝 카드에는 `position: relative`가
함께 가야 한다. 없으면 카드의 `::after`가 전면 스크림에 걸려 **스테이지를 통째로 다시 칠한다.**

### 4. 대비 — 그레인은 AA 바닥을 뚫었다. 진폭이 아니라 토큰을 옮긴다

**출하 직전에 잡힌 구속 판정 위반이다.** E-32는 AA 4.5:1을 못박는데, 전면 오버레이는 전경과 배경을
함께 어둡게 하므로 **바닥에 붙어 있던 쌍이 아래로 내려간다.** 실측(합성식 모델과 렌더 픽셀 두 갈래가
±0.02 내 일치):

| 쌍 | 그레인 OFF | 그레인 ON | 재유도 후 |
|---|---|---|---|
| `--on-hot` on `--color-hot` (오버라이드 칩, 11 px) | 4.555 | **4.335** | **4.737** |
| `--ink-faint` on `--color-bg` (light) | 4.584 | **4.483** | **4.747** |
| `--ink-meta` on `--color-surface` (dark) | 4.603 | **4.468** | **4.830** |

**진폭을 낮추는 것은 답이 아니다** — `--on-hot`을 살리려면 `--paper-intensity ≤ 0.12`가 필요한데
그러면 텍스처가 사실상 사라진다. **씻긴 지면 기준으로 토큰을 다시 유도한다**(E-32 §3이 다크 램프에
했던 것과 같은 수순): `--on-hot` `#1B0B07` → **`#000000`**(hot 마커 위 이론 상한이 5.00이라 순검정
말고는 평균과 마스크 피크를 둘 다 넘기지 못한다), `--ink-faint` `#6C6453` → **`#68604F`**,
`--ink-meta`(dark) 알파 `0.7` → **`0.75`**.

> **이 위반이 통과할 수 있었던 이유가 더 중요하다.** 대비 테스트는 **토큰 값**을 보고 화면을 보지
> 않았으므로, 그레인을 두 배로 키워도 초록이었다. 그래서 **테스트가 그레인을 모델링하도록 만든다** —
> `washed(c) = c(1−a) + tone·a`, `a = --paper-intensity × (matrix[15] × 0.5)`이고 `matrix[15]`는
> 토큰에서 **파싱**한다. 바닥 판정은 평균 알파, 실패 메시지는 피크 알파를 함께 낸다. 톤은 셋(앱
> 라이트·앱 다크·뷰어) 중 **최악**을 쓴다. 이제 진폭을 건드리면 바닥이 따라 움직인다.

### 5. `prefers-contrast: more`에서는 끈다

텍스처는 최대 0.28의 대비비를 내주는 장식이다. OS에 더 높은 대비를 요청한 독자에게까지 물릴 이유가
없다. 네 레이어 전부 `display: none`.

### 6. 스트립 애니메이션 — 프로토타입의 **의도**를 따르고 문자 그대로의 동작은 따르지 않는다

프로토타입은 열 때 `centerThumb('auto')`를 넘기지만, 컨테이너에 `scroll-behavior: smooth`가 걸려 있어
CSSOM 규칙상 `'auto'`가 CSS에 위임된다. **즉 프로토타입은 열 때도 애니메이션한다 — 실측 1,541 ms /
29프레임.** 그 자리에만 `'auto'`를 명시적으로 넘긴 것이 저자의 의도를 드러내고, CSS가 그것을 무효화한
것이 결과다.

**제품이 채택하는 규칙은 하나다: 목표 오프셋과 현재 오프셋의 거리가 스트립 가시 폭 이하일 때만
smooth, 그 외에는 instant.** 이유는 미학이 아니라 **AC-008**이다 — 1,540쪽 볼륨에서 12쪽 → 1,200쪽
리센터 중 마운트되는 서로 다른 페이지 수가 `auto` **29** 대 `smooth` **998**이고, 페이지마다 별개
쿼리 키에 서버 썸네일은 lazy 생성이다. 이 파일 자신의 헤더 주석이 그것을 *"precisely the stall AC-008
forbids"* 라고 부른다. **프로토타입은 썸네일을 60개로 자르고 가상화가 없어 이 비용을 낼 일이 없었다 —
프로토타입에서 무해했던 CSS 버그가 제품에서는 무해하지 않다.**

**"항상 중앙"은 단언하지 않는다.** 실측상 202쪽 볼륨에서 **26쪽이 최대 675 px 어긋난다** — 클램프의
정상 동작이다. 그것을 "항상 중앙"으로 고정하는 테스트는 틀린 것을 지킨다.

### 7. 프로토타입에 있으나 채택하지 않는 것 (E-32 §4에 이어서)

| 항목 | 사유 |
|---|---|
| `<x-import>`의 `paperTexture` / `paperVariant` / `paperIntensity` 프롭 | 디자인 캔버스의 **설계 시점 노브**이지 제품 설정이 아니다. E-27 말미가 `--grid-min`에 내린 것과 같은 판정 |
| `mix-blend-mode: multiply` | §2 |
| 만화 아트 위 그레인 | §3, 사용자 판정 |
| `seed` 무시 · `Math.random()` | §1. 결정성이 `docs/ui-shots/`의 전제다 |
| `probe.html` | 프로토타입이 참조하지 않는 스크래치 파일이다 |

## E-36 — soft-UI의 나머지 절반, **컨트롤은 융기한 표면이다**를 마저 적용한다. 낡은 명세가 판정을 이기고 있었다 (오케스트레이터, 2026-08-05) — BINDING

**출처.** E-32는 soft-UI 스킨을 **전면 채택**으로 판정했다. 10세션차 감사가 프로토타입의 `soft-ui.css`와
제품의 `web/src/styles/base.css`를 대조한 결과, **약 30개의 컴포넌트 규칙이 반영되지 않은 채**
판정에도 소스 주석에도 **기록이 없다**. 전체 표는 인수인계에 있다. 이 판정은 그 발견과 원인,
그리고 다음 세션이 할 일을 못박는다.

### 1. 발견 — 빠진 30개는 무작위가 아니라 **한 가지**다

빠진 것들은 공통점이 하나다. **soft-UI를 soft-UI이게 하는 동작 — "컨트롤은 테두리 친 상자가 아니라
융기한 표면이다" — 이 아예 도착하지 않았다.** E-32가 바꾼 것 중 토큰·램프·radius는 전부 적용됐고,
그 토큰들을 **쓰는 쪽**만 옛 모양으로 남았다.

실측(10세션차 코드 기준):

| | 실측 |
|---|---|
| `base.css`의 `var(--shadow-inset)` | **0회.** 토큰은 `tokens.css`에 라이트·다크 양쪽으로 정의돼 있다(`:217`, `:359`). Tailwind `shadow-inset` 유틸리티로만 7곳 — 커버 우물·스켈레톤·진행바 트로프·온보딩 |
| `base.css`의 `var(--shadow-sm)` | **5회.** 슬라이더 thumb 2회(`:189`·`:202`, webkit/moz), 선택 마커 2회(`.seg-opt[data-checked='true']` `:654`, `.sidebar-nav-row[data-active='true']` `:904`), 그리고 통과 유틸리티 `.elev-sm`(`:700`). Tailwind `shadow-sm` 유틸리티가 컴포넌트 3곳에 더 있다 |
| `.btn-secondary` (`:478`) | `border-color: var(--control-border)` 하나. 그림자도 채움도 없다 |
| `.tag-outline` (`:536`) | `border-color` + `color`. 그림자도 채움도 없다 |
| `.seg` (`:625`) | `border: 1px solid var(--control-border)`. 그림자도 채움도 없다 |
| `.tag-neutral` (`:532`) · `.input` (`:575`) | **채움은 있다.** 없는 것은 그림자다 — `.tag-neutral`은 `--shadow-sm`, `.input`은 `--shadow-inset` |
| `.card` (`:666`) | 그림자 없음. `--shadow-md`가 있어야 한다 |

즉 `--shadow-inset`은 **정의만 되고 스타일시트에서 한 번도 쓰이지 않는다.** 그것이 이 판정이 존재하는
이유의 요약이다.

### 2. 원인 — 판정을 이긴 것은 `ui-spec`의 두 문장이다

구현자는 E-32를 읽고 토큰과 radius를 고쳤다. 그리고 컴포넌트를 만들려고 `ui-spec.md`를 폈고,
거기서 **E-32가 폐기한 계약이 여전히 현행으로 적혀 있는 것**을 보고 그대로 만들었다.

- **`ui-spec.md` §0.2** — *"Only three things carry a shadow: `.dialog`, the viewer's next-volume card,
  and the `.elev-*` utilities."* E-32는 이 문장을 **개정하지 않았다.**
- **`ui-spec.md` §2.3** — `.btn-secondary` · `.tag-outline` · `.input` · `.seg`(그리고 `.tag` ·
  `.seg-opt` · `.card`)의 계약이 **Modernist의 테두리 형태 그대로**였다.

증거는 코드에 있다. `web/src/components/ds/Card.tsx:6-8`이 그림자를 **거부**하면서 근거로
*"ui-spec §0.2"* 를 든다 — 폐기된 문장을, 충실하게 인용해서.

**§6.5가 문서 층위에서 그대로 재현된 것이다:** 낡은 계약이 자기를 폐기한 판정보다 오래 살았고,
그 계약을 읽은 사람은 판정을 어긴 줄도 모른 채 어겼다. 이 저장소의 §6.5 표에 있는 *"이전 세션의
인수인계 문장 / 인용된 코드의 지금 상태"* 와 *"상수가 스타일시트와 일치한다는 것 / 지금도 일치하는지"*
와 같은 병이고, 이번에는 그 낡은 쪽이 **명세 자신**이었다.

**두 곳 모두 이 판정과 함께 개정했다.** §0.2는 다섯 단계의 승강 언어로 교체하고 **옛 문장이 사고로
살아남았다고 명시**했다. §2.3은 여덟 행을 `soft-ui.css`에서 인용해 다시 쓰고 ⟳로 표시했으며, 절 제목의
*"verbatim from the DS"* 를 뗐다. 두 절 모두 **명세가 목표를 기술하고 구현이 아직 따라오지 못했다**고
못박고 이 판정을 가리킨다.

**같은 목록의 §0.1도 낡아 있었다.** *"Zero corner radius. Everywhere."* 는 E-32 §2가 D-40을 폐기하면서
함께 죽은 문장인데 그대로 서 있었다. 취소선 + `Superseded` 주석으로 함께 개정했다 — **지우지 않고
남긴다.** 그 두 문장이 같은 판정을 함께 살아남았다는 것이 §6.5의 교훈이기 때문이다. 이 개정으로
`ui-spec` §0의 다섯 항목 중 **셋**이 E-32의 사후 정정을 달게 됐다 — §0.1·§0.2, 그리고 10세션차 감사가
뒤늦게 찾은 **§0.4**다(*"Viewer background is literally `var(--color-text)` (#201e1d) … `var(--color-bg)`
(#f3f2f2)"* — E-32가 두 값을 `#263B38`/`#EAE3D4`로 바꿨다). **판정을 쓰면서 그 판정이 진단한 병을 같은
목록에서 하나 놓쳤다** — 감사가 아니었으면 §0.4는 그대로 남았을 것이다.

**아직 고치지 않은 것 하나를 명시한다: `ui-spec` §1의 토큰 표 전체가 여전히 pre-E-32다.** §1.1은
`#f3f2f2` / `#ec3013` / `--radius-*: 0px`를, §1.2는 `--shadow-sm: 0 1px 2px rgb(45 43 43 / .14)`를,
§1.4는 옛 다크 램프를 싣고 있고 **E-32를 가리키는 표시가 한 곳도 없다.** `--shadow-inset`도 `--color-hot`도
`--shadow-sidebar`도 그 표에 없다. 이 판정의 범위 밖이라 손대지 않았으나, **원인 §2와 정확히 같은
모양이므로 다음 세션이 §5의 1단계와 함께 처리한다.** 그때까지 토큰의 권위는 `web/src/styles/tokens.css`다.

### 3. 판정 — 나머지 절반도 채택된다. "적용됐다"의 정의

**E-32의 전면 채택은 유효하고, 컨트롤 융기 절반도 그 안에 있었다.** 다음 세션이 적용한다.
"적용됐다"는 다음 일곱 가지가 전부 참인 것을 말한다. 전부 grep으로 확인 가능한 형태로 쓴다.

1. `web/src/styles/base.css`에서 `var(--shadow-inset)`가 **0회가 아니다.** 최소한 `.input`과 `.seg`
   트랙이 그것을 쓴다.
2. `.btn-secondary` · `.tag-neutral` · `.tag-outline`이 `--shadow-sm`을, `.card`가 `--shadow-md`를 갖는다.
3. **컨트롤 클래스 중 `border: 1px solid var(--control-border)`만으로 정의되는 것이 0개다.** 테두리가
   남는 곳은 *마커*뿐이다 — `--color-hot` inset 링, 포커스 아웃라인, `.radio .dot`.
4. 눌리는 컨트롤의 `:active`가 `--shadow-inset` + `transform: translateY(1px)`이다.
5. `.seg-opt + .seg-opt` 규칙이 없다(§5 참조).
6. **E-32 §2와 hygiene은 그대로 선다:** 스타일시트 층의 하드코드 hex 0, `--radius-*`가 산출하지 않는
   임의 px 0. 프로토타입의 `5px`(`.tag`)·`8px`(`.seg`)은 **토큰 값이 아니다.** 그대로 옮기지 않는다.
7. 새로 유도한 시맨틱 토큰이 **라이트·다크 양쪽에 존재하고**, 램프 스텝을 칠하는 클래스마다
   `[data-theme='dark']` 짝이 있다.

### 4. 뷰어 크롬 — **지면은 어둡게, 컨트롤은 크림으로.** 그 채움 토큰은 절대값이다

여기가 가장 조심할 곳이다. 프로토타입에는 **다크 팔레트가 없고**, 제품의 뷰어는 두 앱 테마 모두에서
`data-theme="dark"`다(NFR-CMP-003, ui-spec §1.4). 따라서 `soft-ui.css`의
`.btn-secondary { background: var(--color-surface) }`를 문자 그대로 옮기면 라이브러리에서는 크림 알약,
**뷰어에서는 딥 티일 알약**이 된다 — 어두운 바 위의 어두운 버튼이다.

그러나 9세션차가 프로토타입의 뷰어를 **직접 실측해** 두 곳에 남겼다.

- `docs/ui-shots/README.md`(§"The viewer's bars are not cream") — 프로토타입의 `뒤로` 버튼 내부는
  1440에서 `(235, 230, 220)`이고 바는 `(37, 57, 55)`인 반면, **제품에서는 같은 픽셀이 `(37, 58, 55)`,
  즉 바 자신이다.** 채움은 `rgba(0,0,0,0)`. 델타는 *"컨트롤: 테두리 고스트 → 크림 채움"* 이라고
  그 파일 자신이 적고 있다(같은 문서의 divergence 목록 1번: *"이 세트에서 가장 큰 차이이고 네 폭 모두에서
  나타난다"*).
- 9세션차의 실측 노트 `design-v2/MEASURED.md` — `뒤로` 버튼 `bg #F3EEE3`(크림),
  `color rgb(13,52,54)` = accent-800, `border-radius 7px`. 그리고 그 문서의 결론이
  *"델타는 '뷰어가 밝아진다'가 아니다. 지면은 그대로 어둡고, 바뀌는 것은 컨트롤이 테두리 고스트에서
  크림 채움으로 바뀐다는 점"* 이다.

**판정: 뷰어의 지면은 어둡게 유지하고, 뷰어의 컨트롤은 크림으로 채운다.** 이것은 NFR-CMP-003 위반이
아니다 — 그 요구사항은 **지면**에 대한 것이고, 지면은 `#263B38` 그대로다. ui-spec §1.4의 "뷰어는 두 번째
팔레트가 아니라 같은 토큰의 재스코프"도 유지된다.

**그러므로 그 채움은 테마에 따라 뒤집히는 시맨틱 토큰이면 안 되고, `tokens.css`가 이미 갖고 있는
`--on-accent` / `--on-hot` / `--scrim-volume-end` / `--scrim-broken` 같은 절대값(`tokens.css:150-176`,
주석 *"absolutes — not theme-relative"*)이어야 한다.** 그 절대값들이 존재하는 이유가 정확히 이것이다:
"바탕이 뒤집히지 않는 표면 위의 전경". 컨트롤 알약도 같은 부류다.

유도할 때의 실측 근거(직접 계산):

| 쌍 | 대비 |
|---|---|
| accent-800 `#0D3436` on `#F3EEE3` (프로토타입의 `뒤로`) | **11.62** |
| `#F3EEE3` 알약 vs 뷰어 지면 `#263B38` (분리도) | **10.28** |
| accent-800 on `#F8F4EC` (호버) | **12.26** |
| accent `#17595B` on `#F8F4EC` (호버 전경) | **7.32** |

**`#F8F4EC`에는 대응하는 토큰이 없다.** `tokens.css`·`base.css` 전체에서 0회다. `#FBF8F1`(슬라이더
thumb)도 마찬가지로 0회다 — 제품은 그 자리에 `--accent-fill`을 쓰고, 다크에서 accent가 트로프 위
1.09:1이라는 이유가 `base.css`에 적혀 있으므로 **되돌리지 않는다.** `#F6F2E9`만 이미
`--on-accent`로 존재한다. 새로 유도할 때 **위 숫자들은 그레인 이전 값**이라는 점에 주의할 것(§5).

### 5. 다음 세션이 할 일 — 이 순서로

1. **시맨틱 토큰을 먼저 유도한다.** 라이트 + 다크 + §4의 절대값, 그리고 **종이 그레인을 씌운 뒤의**
   대비로 검증한다.
   *왜 먼저인가:* `base.css`를 먼저 손대면 원시 램프 스텝과 리터럴 hex를 임시로 넣게 되고, 그 순간
   hygiene의 hex 규칙 2개가 빨개진다 — 그러면 규칙을 우회할 압력이 생기는데, 그 규칙은 E-32 §3이
   기대고 있는 바로 그 집행 장치다.
   *왜 그레인 뒤인가:* **E-35 §4가 대비 바닥을 그레인을 모델링하도록 옮겼다.** 마른 지면 기준으로
   유도한 토큰은 통과한 뒤 씻긴 지면에서 실패한다. E-35 §4에서 `--on-hot`이 4.555 → **4.335**로
   내려간 것이 그 사례이고, 그때 답은 진폭이 아니라 **토큰**이었다.
2. **`base.css`에 적용한다.** §3의 일곱 항목이 판정 기준이다.
3. **이제야 죽은 것을 걷어낸다.**
   - 뷰어의 `border-neutral-700` 오버라이드 5곳: `ViewerTopBar.tsx:113`·`:177`·`:191`,
     `ViewerBottomBar.tsx:111`, `PageError.tsx:45`.
   - 프로토타입이 지운 `.seg-opt + .seg-opt` 구분선(`base.css:641-643`).
   *왜 마지막인가:* 그 오버라이드들은 **지금 실제로 일을 하고 있다** — 뷰어 컨트롤의 테두리 색을
   바꾼다. 2단계 전에 지우면 뷰어의 컨트롤이 테두리도 그림자도 없는 상태로 한 커밋 동안 존재한다.
   테두리를 없애는 것이 2단계이고, 그 뒤에야 이 오버라이드들이 dead가 된다.
   **`PageLoadingIndicator.tsx:34`의 `border-neutral-700`은 건드리지 않는다** — 그것은 컨트롤 테두리가
   아니라 스피너의 링 자체다. 같은 문자열을 grep으로 일괄 치환하면 스피너가 사라진다.

### 6. 커버리지 경고 — 게이트는 "끝났다"고도 "깨뜨렸다"고도 말하지 않는다

**약 30개 중 게이트가 보는 것은 6개뿐이다.** 직접 센 것이다:

- `web/src/styles/tokens.test.ts`의 `describe('a ramp step painted by a class flips with the theme…')`
  — `it` **4개**(`:1468`부터). `.tag-neutral`의 채움을 neutral-200으로 옮기고 다크 짝을 빠뜨리면
  이쪽이 빨개진다. 그 블록의 첫 `it`은 **캘리브레이션**이라 규칙 목록이 바뀌기만 해도 빨개진다.
- `web/src/lib/hygiene.test.ts`의 `describe('colour lives in the token layer…')` — `it` **2개**(`:96`).
  `#F8F4EC`를 그대로 넣으면 이쪽이 잡는다.

**나머지 24개에는 검사가 하나도 없다.** 모든 `box-shadow`, 모든 `transition`, 모든 `border: 0`,
`font-weight`, `:active`의 `translateY(1px)` 프레스가 그렇다. 다시 말해 — **게이트는 이 작업이 끝났다고
말해주지 않고, 되돌려도 깨졌다고 말해주지 않는다.** 이것은 각주가 아니라 **위험**이고 §6.5 그 모양이다:
검사가 출하되는 대상 옆의 것을 보고 있어서, 정확성과 무관한 이유로 초록이다. 실제로 이 30개가
**이번 세션까지 전 게이트 초록 아래에서 살아 있었다.**

따라서:

- **완료 판정을 게이트에 맡기지 말 것.** 기준은 §3의 일곱 항목이고, 그것을 사람이 grep으로 확인한다.
- 그리고 **그 일곱 항목을 검사로 만드는 것을 같은 세션 안에서 할 것.** 값싼 길이 이미 있다 —
  `tokens.test.ts`와 `hygiene.test.ts`가 쓰는 `allRules(BASE)` 스타일시트 파서가 그것이다.
  같은 기법으로 "컨트롤 클래스에 `border: 1px solid var(--control-border)`만 있으면 실패"를 쓸 수 있다.
  검사를 붙이지 않고 넘기면, 다음 세션은 이 판정을 **다시** 발견하게 된다.
- 리뷰 기준 스크린샷 `docs/ui-shots/`는 E-32 때 이미 무효화됐고(E-32 §5) 이 작업으로 **한 번 더**
  무효가 된다. 픽셀 베이스라인이 없으므로 자동으로 빨개지지 않는다 — 갱신하거나 낡았다고 명시할 것.

### 7. 판정하지 않고 남기는 것 — `.radio` `.dot`의 `--color-hot`

**이것은 진짜로 모호하므로 결정하지 않는다. 다음 세션은 판정을 받고 움직일 것.**

프로토타입은 `soft-ui.css:107`에서 이렇게 한다:

```css
.radio:has(:checked) .dot { border-color: var(--color-hot) !important; }
```

E-32 §1은 `--color-hot`이 허용되는 자리를 **여덟 개** 열거하고 *"그 외 어디에도 쓰지 않는다"* 로
끝난다. 그 여덟 개에 라디오가 들어 있긴 하지만 **네이티브 `accent-color`로서**이고,
커스텀 `.dot`은 목록에 없다.

- **닫힌 목록으로 읽으면 거부다** — "그 외 어디에도"가 문자 그대로 적용된다.
- **§4(채택하지 않는 것)에 대고 읽으면 누락이다** — E-32 §4는 반영하지 않을 것을 이유와 함께 전부
  적었는데, `.dot`은 거기에도 없다. 의도적 거부였다면 §4에 있었을 것이다.

현재 제품은 `.radio[data-checked='true'] .dot`에 `--accent-fill`을 쓰고(`base.css:618-622`), 그 이유가
주석에 있다 — 다크에서 `--color-accent`가 지면 대비 **1.09:1**이라 체크된 라디오가 체크 안 된 것처럼
보인다. 즉 **지금 값은 근거가 있는 값이고, 프로토타입 값으로 바꾸는 것은 그 근거를 대체할 다른 근거를
요구한다.** 어느 쪽으로 판정하든, hot 링과 accent-fill 채움은 **서로 다른 것을 사는 선택**이므로
다크에서의 대비를 먼저 재고 결정할 것.

### 8. 이 판정이 뒤집지 않는 것

E-32 §4의 여섯 항목과 E-35 §7의 다섯 항목은 **전부 그대로 거부**다. 특히
`.btn { justify-content: center }`는 계속 거부이고, `.btn-block`의 flush-left(ui-spec §0.3)는
§2.3의 어떤 개정 행도 건드리지 않는다. `.input::placeholder`의 `--color-neutral-500`도 채택하지
않는다 — surface 위 **2.37:1**(`tokens.css`의 `--ink-faint` 주석)이라, E-32 §4가 neutral-600을
3.31로 거부한 것과 같은 이유로 더 나쁘다.

## E-37 — 이어보기는 **시리즈당 한 장**, 채택 기준은 **뒷화**. 카드 폭은 ×0.8 (사용자, 2026-08-05) — BINDING

**출처.** 사용자의 스크린샷 두 장과 지시 두 줄이다. 그대로 옮긴다:

> "같은 만화작품에 대해서 두 개 이상의 이어보기가 생기는데, 하나만 생길 수 있도록 해주세요. 기준은
> 뒷화 우선으로 채택해주세요."

> "이어보기 카드의 넓이가 좀 깁니다. 20%정도 줄여주세요."

### 1. 판정 — 시리즈당 한 장. 채택은 **읽을 수 있는 권 우선**, 그 다음 `ord`가 가장 큰 권, 동률이면 `id`가 큰 쪽

`ORDER BY (b2.status = 'ok') DESC, b2.ord DESC, b2.id DESC` 위의
`ROW_NUMBER() OVER (PARTITION BY b2.series_id)` = 1.
`ord`는 스캐너가 매기는 시리즈 내부 순서이고, 이웃 권 이동이 이미 그것으로 항해한다. `id` 타이브레이크는
장식이 아니다 — `ord`는 스캐너가 물리는 값이고 동률을 금지하는 것이 없으므로, 없으면 셸프가 스캔마다
흔들린다.

> **정정 2026-08-05 — 여전히 E-37이다. 새 판정이 아니라 이 판정의 기록을 고치는 것이다.**
> 이 절은 원래 채택 규칙을 `ORDER BY b2.ord DESC, b2.id DESC`로 적었다. **가독성 키가 빠져 있었다.**
> 그 키(`(b2.status = 'ok') DESC`)와 §2.4의 시리즈 활동 정렬은 **첫 구현에 대한 리뷰가 결함 두 개를
> 찾았을 때 함께 들어왔다.** 왜 들어왔는지가 기록에 남아야 규칙이 다시 지워지지 않으므로, 두 결함을
> §2.4에 명시한다. 판정문이 코드보다 약하게 적혀 있으면 그 판정문을 읽고 구현을 되돌리는 사람이 생긴다
> — E-36 §2와 이 판정 §4가 같은 병을 두 번 진단했다.
>
> **`ord`는 `id`의 별칭이 아니다.** 이것도 이때 함께 못박혔다. 실제 `id`는
> 루트 상대 경로의 SHA-256을 base32로 자른 값(`internal/ids`)이라 `ord`와 아무 상관이 없는데,
> `index_test.go`의 모든 픽스처가 `ord`가 큰 권에 `id`도 큰 값을 주고 있어서 **`b2.ord DESC`를 지워도
> `TestListContinue` 17개 케이스(그리고 `internal/httpapi` 전체)가 전부 통과했다**. 즉
> `ORDER BY (b2.status='ok') DESC, b2.id DESC`라는 그럴듯한
> 오타가 시리즈마다 사실상 임의의 권을 출하하면서 검사를 통과했다. `ord` 순서와 `id` 순서가
> **어긋나는** 픽스처(`TestListContinue_electionRanksByOrd_whenTheIDOrderDisagrees`)가 그 구멍을
> 닫는다. **사용자의 요구(뒷화 우선)를 지키는 키는 실패할 수 있는 테스트를 가져야 한다.**

**진행률도 최근성도 기준이 아니다.** 이건 취향 문제가 아니라 셋이 실제로 갈라지기 때문이고, 사용자가
신고한 화면이 정확히 그 모양이다. 실측(제품 서버 `GET /api/continue`, 판정 전 바이너리):

| | `ord` | 읽은 위치 | `updated_at` |
|---|---|---|---|
| 「사랑」 **07권** — **채택** | 6 | **1 / 113p** | 1785768424 |
| 「사랑」 01권 — 탈락 | 0 | 24 / 116p | 1785759494 |

**셸프 16장 / 15개 시리즈, 중복은 정확히 이 한 건.** 즉 판정 후 16→15장이 된다.

이 실측 한 건이 죽이는 것은 **진행률 기준**뿐이라는 점을 명시한다 — 07권은 최근성으로도 이긴다.
`updated_at`을 기준으로 삼는 규칙은 이 데이터에서 **같은 답**을 내므로, 실데이터만으로는 구별되지 않는다.
구별은 테스트가 한다: `TestListContinue_laterVolumeWins_evenWhenTheEarlierIsFresherAndFurther`는 낮은
`ord` 쪽에 **더 늦은 `updated_at`과 더 많이 읽은 페이지를 둘 다** 주고도 져야 한다고 단언하며, 픽스처가
실제로 그 모양인지를 두 개의 가드로 다시 확인한다. **판정을 실데이터로 확인하고 테스트로 못박는다.**

### 2. 구현과 함정 — 넷 다 조용히 틀릴 수 있는 자리다

*(§2.4는 첫 구현에 대한 리뷰가 결함 두 개를 찾은 뒤 2026-08-05에 추가됐고, §2.2·§2.3도 같은 날
정정됐다. 판정 자체는 E-37 그대로다.)*

1. **중복 제거는 SQL 안, `LIMIT` 앞에서 한다.** Go에서 사후 필터링하면 `limit=N` 요청이 말없이 줄어든다
   — 한 시리즈의 여섯 권을 물어온 `limit=20`은 카드 15장을 그린다. 페이지네이션이 없어 눈에 안 띌 뿐,
   틀린 것은 틀린 것이다.
2. **서브쿼리 안의 `p2.completed = 0`은 필수다.** 빼면 마지막 권을 완독한 시리즈가 그 완독한 권을
   당선시키고, 그 권은 바깥 쿼리(`p.completed = 0`)에서 아무것도 매치하지 못해 **시리즈가 셸프에서 통째로
   사라진다** — 앞 권을 읽는 중이어도. 전용 회귀 테스트가 있다
   (`TestListContinue_seriesSurvivesWhenItsLastVolumeIsFinished`).
   반면 `r.enabled = 1`은 **일부러 반복하지 않는다**: 한 시리즈의 모든 권은 그 시리즈의 단일 루트에
   달리므로 파티션 안에서 enabled는 균일하다. 다만 그 논증은 **바깥 절이 제 일을 한다는 전제 위에**
   서 있는데 그 바깥 절에는 오래도록 테스트가 없었다 —
   `TestListContinue_disabledRoot_isOffTheShelf`가 지금 그것을 못박는다.
   바깥의 `p.completed = 0`은 반대로 **구조적으로 잉여**다(`progress`는 `book_id`가 키라 당선 서브쿼리가
   이미 같은 행을 걸렀다). 지워도 테스트가 전부 통과하지만 **지우지 않는다** — 계약을 읽는 자리에
   적혀 있는 편이 낫다. 대신 그것이 완독 책을 막는 장치라고 오해되지 않도록 소스에 그렇게 적었다.
3. **쿼리 플랜은 실측으로 나빠지고, 인덱스로는 못 고친다.** 중복 제거 전에는 부분 인덱스
   `ix_progress_continue`(`progress(updated_at DESC) WHERE completed = 0`)가 구동 루프였고 임시
   b-tree는 `b.id` 타이브레이크에만 필요했다. 지금은 `ORDER BY` 전체가 임시 b-tree로 정렬된다.
   **어떤 인덱스도 이걸 없애지 못한다** — 정렬 대상이 중복 제거된 후보 집합이고, 그것을 실체화하는
   인덱스는 존재하지 않기 때문이다.

   > **정정 2026-08-05 — 이 항목이 인용하던 4.4 ms는 1라운드 수치이고 폐기됐다.** 그 뒤 셸프의 정렬
   > 키가 §2.4로 바뀌었고, 2라운드가 같은 픽스처에서 잰 값은 6.33-6.44 ms였다. 즉 4.4 ms는 지금
   > 출하되는 쿼리를 설명하지 않는다. 더 중요한
   > 것은 **픽스처 기술 자체가 부족했다**는 점이다: "2 000 시리즈 / 10 000 권 / 미완 600행"에는
   > 정렬 비용을 실제로 결정하는 수 — **그 미완 행들이 덮는 서로 다른 시리즈의 수**(= `LIMIT` 이전의
   > 셸프 행 수) — 가 빠져 있다. 그 수만 움직여 재측정하면 `limit=5`가 **3.0 ms(60개) → 6.2 ms(200개)
   > → 10.9 ms(600개)** 로 갈린다. 소스 주석이 달고 있던 **다섯 형태의 속도 순위표도 이때 함께
   > 폐기했다**: 순위가 바로 그 빠진 변수에 따라 뒤집혔기 때문이다(같은 픽스처 안에서 한 대안이
   > 60개에서는 2 % 느리고 600개에서는 28 % 빠르다). **재측정이 뒤집는 순위는 사실이 아니므로 기록하지
   > 않는다.** 재측정으로 살아남은 주장은 하나다 — **측정한 모든 형태가 모든 `limit`에서 바이트 단위로
   > 동일한 행을 돌려준다.**
   >
   > **제품 크기에서의 정직한 비용**(964 시리즈 / 11 261 권, `limit=5`, best-of-25): 중복 제거가 없던
   > 쿼리 **0.40 ms** → 지금 쿼리 **0.95 ms**(미완 12행, 그럴듯한 서재). 미완이 늘면
   > 1.5 ms(50) · 5.0 ms(200) · 13.8 ms(600)이고, **같은 600행이라도 60개 시리즈에 몰려 있으면
   > 5.0 ms**다. 즉 **비용은 서재 크기가 아니라 "읽는 중인 시리즈 수"를 따라간다.** 배수는 진짜이고
   > 절대값은 무의미하다 — 다섯 장짜리 셸프가 알아챌 수 있는 값이 아니다. 되돌리려는 사람은 플랜이
   > 아니라 시계를 근거로 들 것. 실측 표는 `internal/index/books.go`의 `ListContinue` 주석에 있다.

4. **셸프의 정렬 키는 카드의 `updated_at`이 아니라 그 시리즈의 `MAX(updated_at)`이다** — 그것도 그
   시리즈의 **미완** 권들만 본다(`seriesActivity`). 이 항목과 §1의 가독성 키는 **첫 구현에 대한 리뷰가
   결함 두 개를 찾아서 함께 들어왔다.** 무엇을 고쳤는지 남긴다:

   - **결함 1 — 낡은 카드가 시리즈를 가라앉힌다.** `ord`로 한 장을 뽑고 나면 그 카드의 `updated_at`은
     더 이상 시리즈에 대한 진술이 아니다. 한 달 전에 07권을 잠깐 열고 5분 전에 01권을 읽은 독자에게
     07권은 여전히 뒷화 우선이 고르는 카드지만, 07권의 한 달 전 시각으로 셸프를 정렬하면 그 시리즈가
     맨 아래로 간다 — ui-spec §4.3이 트랙을 다섯 장으로 자르므로 **여섯 번째부터는 셸프에서 아예
     떨어진다**. 카드는 시리즈의 모양이 고르고, 셸프는 시리즈의 활동이 정렬한다
     (`TestListContinue_ranksBySeriesActivity_notByTheElectedCard`).
   - **결함 2 — 못 여는 권이 좋은 권을 영원히 가린다.** `status`가 `ok`가 아닌 권은 `page_count`가
     0이라 `userdata.PutProgress`가 자동 완독 처리를 할 수 없고, 따라서 **영구히 미완**으로 남아
     `ord`가 크다는 이유만으로 파티션을 계속 이긴다. 그래서 가독성을 **필터가 아니라 순위 키**로
     넣었다: 필터로 넣으면 시작한 권이 전부 깨진 시리즈가 셸프에서 통째로 사라진다
     (`TestListContinue_readableVolumeWins_overABrokenLaterOne`,
     `TestListContinue_seriesWithOnlyBrokenBooks_stillKeepsItsCard`).

   `seriesActivity` 안의 `p3.completed = 0`도 §2의 `p2.completed = 0`만큼 필수다. 빼면 **독자가 방금
   완독한 권이 그 시리즈를 셸프 위로 끌어올린다** — 이어보기는 남은 것의 셸프이므로 완독은 순위를
   올릴 근거가 될 수 없다. 이 절이 처음 쓰였을 때 그 절에는 테스트가 없었고 지워도 전부 통과했다.
   지금은 `TestListContinue_seriesActivity_ignoresFinishedVolumes`가 막는다.

### 3. 판정 — 카드 폭 ×0.8

272 → **218**, 336 → **269**. `flex-[0_0_218px] md:flex-[0_0_269px]`. 커버(96×144), 갭(12), 패딩(12)은
움직이지 않으므로 20%는 전부 **글자 열**에서 나온다: `width − 96 − 12 − 24`로 **140 → 86**(<768),
**204 → 137**(md). 크롬 실측으로 확인했다.

**작은 쪽에서 권 파일명이 잘린다. 이것은 받아들인 열화이지 깨진 것이 아니다** — 그 줄은 원래
`truncate whitespace-nowrap`이고, 카드가 사는 이유는 시리즈 이름·이어읽을 위치·표지이지 파일명이 아니다.
페이지 카운터는 잘리지 않는다: Archivo tabular 12px에서 `1,234 / 1,234p`가 **76.5px**, 86px 열에
들어간다(실측). 다섯 자리(`12,345 / 12,345p`, 90.2px)에서 처음으로 두 줄로 접히지만 카드 높이는 그대로다
— 높이를 정하는 것은 144px 커버다. **`truncate`를 붙이지 않는다**: 붙이면 그 경우가 줄바꿈 대신
`12,345 / 12,3…`이 되어 더 나쁘다.

### 4. 이 판정이 정정하는 **문서 사실**

ui-spec §4.3은 **첫 커밋부터** 카드를 `flex:0 0 300px`라고 적어 왔다. 제품은 같은 첫 커밋부터 272/336을
출하했다. **300px는 단 하루도 출하된 적이 없다.**

272/336과 96×144 커버는 **5세션차**에 들어왔고, `docs/HANDOFF.md` §1.0e가 그것을 **판정 없이** 반영했다고
기록한다(*"나머지(브랜드·아이콘·치수)는 충돌이 없어 판정 없이 반영했다"*). **E-32는 이 치수를 건드린 적이
없다** — E-32 커밋은 `flex-[0_0_272px] md:flex-[0_0_336px]`와 `h-[144px] w-[96px]`를 바이트 단위로
그대로 두고 지나가며, E-32 판정문에는 336도 272도 96도 없다. 그럼에도 이번 작업의 첫 초안은 두 치수를
E-32의 것이라고 적었고 그 문장을 ui-spec 두 곳과 소스 주석 한 곳에 복제했다. **감사가 git으로 뒤집었고,
네 곳 전부 정정했다.** 없는 판정을 지어내는 것은 낡은 판정을 방치하는 것보다 나쁘다 — 뒤의 것은 낡았다는
표시라도 남기지만, 앞의 것은 **근거가 있는 것처럼 보이게 만들어 재검증을 멈춘다.**

**이것이 E-36 §2가 진단한 병의 재발이고, 같은 파일에서다.** 자기를 폐기한 판정보다 오래 산 계약이 다시
발견됐다. 다만 이번 것은 더 나쁜 변종이다: `300px`를 반박할 판정이 애초에 **존재한 적이 없었다.**
5세션차가 판정 없이 넣었으므로 열 세션 동안 그 숫자와 충돌하는 문서가 하나도 없었고, 명세를 읽은 사람은
자기가 무엇을 어기는지 알 방법이 없었다. **E-37이 그 공백을 닫는다 — 이 치수는 이제 판정을 가진다.**

같은 절에서 **네 개의 값이 더 틀린 채로 서 있었고**(구역 `border-bottom:2px`, 트랙 `padding-bottom:4px`,
카드의 `border` + accent 호버, 제목 `Archivo 800`, 진행바 `height:3px` + `var(--color-accent)`), 전부
pre-E-32 계약이다. 취소선으로 실제 값과 함께 남겼다. **"확인했다"는 긍정 주장이 침묵보다 나쁘다**는 것이
여기서의 교훈이다: 첫 초안은 *"Nothing else in this section moved … all as stated"* 라고 적었고, 그
문장은 다섯 항목에 대해 거짓이었다. 재측정 없는 확인 문장은 쓰지 않는다.

### 5. 열린 채로 남기는 것 — 이 판정은 이것들을 폐기하지 **않는다**

ui-spec §7 반응형 표의 이어보기 열 아래 두 칸은 **미구현 요구사항**이다:

- **`<768`** — 전폭 카드, 화면당 한 장, **스냅 스크롤**. 트리 어디에도 `scroll-snap`이 없다(실측 0건).
- **768–1023** — **260px** 티어.

이 판정은 카드 폭을 정하지만 **반응형 계층을 짓지 않는다.** §7 서두("The prototype implements none of
this … Build the layer below")와 §0.5가 살아 있고, §0.2 개정이 명령하는 독법 — *명세가 명세고
스타일시트가 뒤처진 쪽* — 이 그대로 적용된다. **코드에 맞춰 이 두 칸을 고쳐 쓰는 것은 개정이 아니라
요구사항 삭제다.** 실제로 이번 작업의 첫 초안이 그렇게 했고 되돌렸다.

**이 구멍이 열 세션 살아남은 이유를 함께 기록한다: `web/e2e/07-responsive.spec.ts`에 이어보기 커버리지가
0이다.** 그 파일은 네 티어 전부에서 사이드바·그리드·리스트·뷰어를 몰지만 셸프는 한 번도 언급하지 않는다.
**보지 않는 검사는 없다고 보고하지 못한다**(§6.5). 이 두 칸을 닫는 순서는 400과 900에서의 테스트가
먼저이고 CSS가 나중이다.

---

## E-38 — 설정 대화상자 안에서 스캔 진행을 보여준다 (사용자 서명, 2026-08-06) — BINDING

> **서명 기록.** 이 절은 11세션차에 구현 에이전트가 초안으로 작성했고(2026-08-05), 12세션차 시작
> 시점에 **사용자가 서명했다(2026-08-06).** 서명 전까지는 구속력이 없었으므로 `docs/ui-spec.md`
> §8.6 §1과 `RootsPanel.tsx`의 `ScanProgress`는 그동안 근거 없이 서 있었다 — 지금부터는 이 절이
> 그 근거다. 초안 형식을 쓴 이유는 새 화면 요소를 판정 없이 명세에 밀어 넣지 않기 위해서였다:
> E-36 §2와 E-37이 같은 파일에서 진단한 병이 "자기를 폐기한 판정보다 오래 산 계약"이었고,
> 그 반대편이 "출처 없이 생긴 명세"다.

**출처.** 사용자의 한 줄이다. 그대로 옮긴다:

> "재스캔이 있을 경우, 처리진행 상태를 볼 수 있어야 하는데 안 보임."

### 1. 실측 — FR-IDX-004는 이미 **두 번** 구현되어 있었다. 둘 다 스크림 뒤에 있었다

| 렌더러 | 위치 | 보이는가 |
|---|---|---|
| 96×2px 바 + `%` | `components/shell/TopBar.tsx:132` (상단 바) | `.dialog-backdrop` **아래** |
| 점 + `스캔 중 {done} / {total}` | `components/shell/ScanIndicator.tsx` ← `Sidebar.tsx:221` | `.dialog-backdrop` **아래** |
| `스캔 중` | `features/series/SeriesHeader.tsx:202` (시리즈 상세) | 다른 화면 |
| **재스캔 버튼** | `features/overlays/RootsPanel.tsx:90` | **설정 대화상자 안** |

즉 이것은 없는 기능이 아니라 **배선 결함**이다. 백엔드는 `GET /api/scan/status`로
`state · current_root · current_item · total · done · errors · covers_* · elapsed_ms · eta_ms`를 전부
내보내고 있고(arch §7.10), 클라이언트는 이미 1초마다 그것을 폴링하고 있었다(`api/queries.ts:503`).
**사용자가 스캔을 시작할 수 있는 유일한 화면이, 스캔을 볼 수 없는 유일한 화면이었다.**

**테스트가 이것을 잡지 못한 이유도 실측했다: 비-idle 스캔 상태를 프로바이더를 통해 렌더러까지 몰아본
테스트가 저장소에 하나도 없었다.** `router.test.tsx:66`은 idle 픽스처만 서빙하고
`SettingsDialog.test.tsx`는 `/api/scan/status`를 아예 등록하지 않았다. 요구사항은 자기가 가진 모든
테스트를 통과하면서 사용자에게는 아무것도 보여주지 않고 있었다 — **엉뚱한 것을 보는 검사**의 교과서적
사례다.

### 2. 판정 — 블록은 **루트 관리 안**, 실행 중에만, **전체 실행 단위**로

1. `<h6>루트 관리</h6>` **바로 아래**. 스캔 로그 절(§8.6 §3)이 의미상 더 맞지만 그것은 대화상자
   맨 아래이고 `overflow-y:auto`의 접힌 부분이다 — 사용자가 누른 버튼의 대답은 버튼 옆에 있어야 한다.
2. **`state !== "idle"`일 때만 렌더한다.** idle 문구(`스캔 대기 — {n}분 전 완료`)는 `ScanIndicator`의
   것이고, 두 벌을 두면 동기화해야 할 곳이 둘이 된다. arch §7.10에 `"done"` 상태는 없다 — 끝난 실행은
   `finished_at`이 찍힌 `idle`이므로 이 한 줄이 판정의 전부다.
3. **루트별 진행률은 만들지 않는다.** `ScanStatus`에 루트별 분해가 없다(`PerRoot`는 HTTP 경계에서
   버려지고 `Root`에는 스캔 상태 필드가 없다). `current_root`는 "지금 어느 루트 안에 있는가"이므로
   현재 항목 경로의 접두어로 찍고, 행 안에는 아무것도 넣지 않는다. **API가 대답할 수 없는 주장을
   화면이 하지 않는다.**
4. 숫자는 `lib/format.ts`의 `formatScanLabel`·`scanPercent`를 **재사용한다**. 사이드바와 상단 바가
   쓰는 바로 그 함수여야 세 자리가 반올림 규칙으로 어긋나지 않는다. 바는 `ds/ProgressBar` —
   `TopBar.tsx:134`의 손수 만든 `<span>`은 `role="progressbar"`가 없고, 그 실수를 복제하지 않는다.
5. 전송은 **D-16 그대로**: `GET /api/scan/status` 1초 폴링, SSE 없음. 두 번째 폴링 경로도 만들지
   않는다 — `useScanStatus`는 같은 쿼리 키를 공유하므로 관측자가 둘이어도 요청 루프는 하나다.

### 3. 함께 닫는 두 구멍 — 판정이 필요 없고, 같은 버튼의 것이다

- **`POST /api/scan`의 실패가 UI를 하나도 만들지 않았다.** `RootsPanel`은 `startScan.isPending`만
  읽었으므로 arch §7.10의 `400`·`404`·`409`·`503` 전부가 성공과 **바이트 단위로 같은 화면**을 냈다.
  `rootErrors.ts`와 같은 집 규칙(`role="alert"`, 상태마다 제 문장)으로 표면화한다. 이 패널의 `409`는
  **반드시 "이미 스캔 중"이다** — 나머지 하나의 `409`("설정된 루트가 전부 제거됨")는 서버
  `scanRoots`의 `len(requested) == 0` 가지에서만 나오고 이 패널은 언제나 루트 하나를 지명한다.
- **`재스캔`이 실행 내내 살아 있었다.** `scanDisabled`가 `isPending`뿐이어서, 요청이 날아가는
  밀리초만 꺼지고 스캔이 도는 **수 초** 동안 켜져 있었다. 아무 일도 안 일어난 것처럼 보일 때 사람이
  하는 가장 자연스러운 행동인 두 번째 클릭이 조용한 `409`로 갔다. 실행 중에는 끈다 — 이 비활성화는
  지킬 수 있는 약속이다(실행이 끝나면 폴이 idle을 보고하고 버튼이 돌아온다).
- **실행이 끝나도 아무것도 갱신되지 않았다.** `non-idle → idle` 전이를 보는 코드가 저장소에
  없었다. `useStartScan`은 `['scan','status']`만 무효화하고 그것은 폴을 다시 켤 뿐이다. 특히
  `useScanLog`에는 `refetchInterval`이 없고 그 키는 `['scan','log',params]`라 `['scan','status']`와
  **매치되지 않는다** — 사용자가 열어놓고 보는 로그 패널이 영영 움직이지 않는 이유가 그것이다.
  완료 시 `series`·`roots`·`continue`·`scan.log` 넷을 무효화한다.

### 4. 열린 채로 남기는 것

- **스캔 중 로그는 여전히 실시간이 아니다.** 완료 시점에 한 번 다시 읽을 뿐이다. 실행 중 폴링을
  붙이면 D-16의 1초 예산이 초당 두 요청이 되므로, 그것은 별도 판정이다.
  → **E-59**(2026-10-18)가 그 판정이다. 스캔 중 로그 증분 폴링을 붙이고, 이 절과 §2-5를 그 범위에서 대체한다.
- **`covers` 단계에서 바는 100%에 머문다.** `done`/`total`은 권 수이고 커버 생성은 그 뒤다.
  `covers_done`/`covers_total`로 분모를 바꾸면 이 블록과 사이드바가 서로 다른 숫자를 말하게 되므로
  하지 않았다. 두 단계를 나눠 보여줄지는 판정이 필요하다.
- **§9 #11 `ScanIndicator`의 `pct` prop은 실제 컴포넌트에 없다.** 표에 플래그만 달고 고치지 않았다
  (E-36 §2의 독법).

---

## E-39 — 증분 스캔의 건너뛰기는 **`status='ok'`인 권에만** 적용된다 (사용자 서명, 2026-08-06) — BINDING

> **서명 기록.** 이 절은 11세션차에 구현 에이전트가 초안으로 작성했고(2026-08-06), 12세션차 시작
> 시점에 **사용자가 서명했다(2026-08-06).** 이로써 `docs/arch-backend.md` §4.6의 증분 스킵 계약이
> 정식으로 바뀐다 — 스킵 대상은 이제 "크기·mtime이 같은 모든 권"이 아니라 **"크기·mtime이 같고
> `status='ok'`인 권"** 이며, `internal/scanner/incremental.go`의 `prior.Status != StatusOK`가
> 그 계약의 코드다. 거부되었더라면 "고친 파일을 다시 읽는 유일한 길은 `full: true`뿐"이 계약으로
> 남고 재스캔 버튼을 바꾸는 별도 판정이 뒤따라야 했다 — **그 후속 판정은 이제 필요 없다.**
> 문서화된 계약을 바꾸는 변경이었기 때문에 초안 형식을 썼다.

**출처.** 사용자의 증상 한 줄이다. 그대로 옮긴다:

> "깨진 zip을 고쳐 넣고 재스캔했는데 여전히 `비어 있음 / 읽을 수 있는 페이지가 없습니다`."

### 1. 실측 — 한 증상, 세 개의 결함. 판정이 필요한 것은 그중 하나다

사용자의 실제 서재(11,261권)에서 측정했다.

| 사실 | 값 |
|---|---|
| `궁 24.zip`을 제품 자신의 리더(`zipidx.ReadIndex` → `source.Excluded`)로 읽은 결과 | `entries=94 kept=93 dropped={directory entry:1}, readErr=<nil>` — **디스크의 파일은 멀쩡하다** |
| 같은 권의 `index.db` 행 | `status='empty', page_count=0, error='no supported image entries'` |
| 그 행의 `file_size` / `file_mtime` | **디스크의 값과 정확히 일치**, `scan_gen`은 최신 세대 — 최신 스캔이 방문했고 다시 읽지 않고 지나갔다 |
| `scan_log`의 실패 기록 시각 / 파일 mtime | 20:32:00 / 20:30:52 — 스캔이 "비었다"고 선언했을 때 파일은 이미 68초 전에 완성돼 있었다 |
| 잘못 표시된 권 수 | 11,261권 중 **정확히 2권**, 둘 다 사용자가 **막 교체한** 파일 |
| 나머지 비-ok 57권 | 전부 진짜로 깨졌거나 진짜로 이미지가 없다 |

**폭발 반경이 정확히 "교체된 파일"이라는 것 자체가 원인을 가리킨다.**

1. **열린 핸들 풀이 교체된 파일의 서술자를 내준다.** `openpool.Pool.Acquire`는 캐시 히트에서
   재검증을 하지 않는다(`pool.go:180`). `ref()`는 호출자가 원한 `(mtime,size)`를 **핸들이 열릴 때
   기록된** 값과 비교해 `stale`을 세우고 경고를 찍은 뒤 **그 핸들을 그대로 돌려준다**(`:233`).
   `zipsource.List`는 `ref.Stale()`을 아예 보지 않았다(`zipsource.go:41`). `mv 궁\ 24.zip.new 궁\ 24.zip`
   뒤에 경로는 새 inode를 가리키지만 풀은 unlink된 옛 inode의 살아 있는 서술자를 쥐고 있다 — 이것은
   낡은 읽기가 아니라 **사용자가 지운 파일을 읽는 것**이고, 그 결과가 새 파일의 신원으로 기록된다.
   *(측정: `TestZipSource_List_afterTheFileIsReplaced_readsTheNewInode`는 수리 전 트리에서
   `listing the repaired archive: no supported image entries`로 실패한다 — 사용자가 본 바로 그 문장이다.)*
2. **잘못된 판정이 영구적이다.** `unchanged()`는 `unsupported`만 다시 살폈다(`incremental.go:98`).
   `empty`와 `error`는 기록된 `(size, mtime)`이 디스크와 이미 일치하므로 **영원히** 건너뛰어진다.
   빠져나갈 길은 `full: true` 하나뿐인데, 재스캔 버튼은 그것을 보내지 않는다.
3. **스캔 진행 폴이 영구히 무장에 실패할 수 있다.** `Start`는 `progress.begin` **전에** 실행 id를
   반환했다(`scanner.go:321` vs `:448`). 클라이언트는 202에서 폴을 한 번 돌리고 `idle`을 보면 멈춘다.
   *(측정: 64회 반복 중 **0회차에서 즉시** `idle/""`가 관측된다 — 확률이 아니라 사실상 결정적이다.)*

**세 결함은 하나의 증상으로 합쳐진다.** ①이 틀린 판정을 쓰고, ②가 그것을 영구화하고, ③이 사용자에게서
스캔이 돌았다는 증거마저 빼앗는다. 이 중 **판정이 필요한 것은 ②뿐이다** — arch §4.6이 문서화한 계약이기
때문이다. ①과 ③은 자기 명세를 어긴 구현이므로 §3에 함께 적는다.

### 2. 판정 — 건너뛰기는 **성공적으로 읽은 권에 대한 최적화**다

1. **`prior.Status != 'ok'`이면 건너뛰지 않는다.** `(size, mtime)`도, 디렉터리 지문도 그다음에 본다.
2. **근거는 이미 저장소 안에 있었다.** 옛 규칙에도 예외가 하나 있었고(`unsupported`), 그 주석이 든
   이유가 정확히 옳았다 — *"이 상태는 이 **빌드**가 못 읽는다는 뜻이지 파일의 성질이 아니다."*
   틀린 것은 이유가 아니라 **범위**다. `empty`와 `error`도 파일의 성질이 아니다: ①이 만든 판정이 그렇고,
   일시적 I/O 오류가 그렇고, 복사 중인 파일을 스친 스캔이 그렇다. 셋 다 디스크의 바이트가 뒷받침하지
   않는 판정을 쓰고, 셋 다 그 뒤로 도달 불가능해진다.
3. **비용을 정직하게 적는다.** 비-ok 권 하나당 스캔 하나당 `open` 한 번 + 중앙 디렉터리 읽기 한 번이다.
   실제 서재에서 **11,261권 중 57권(0.5%)**이고, 엔트리 페이로드는 하나도 풀지 않는다(FR-IDX-002).
   이것은 `unsupported` 예외가 이미 받아들인 바로 그 비용이며, NFR-PRF-004(무변경 재스캔 < 30초)의
   예산에 대해 측정 가능한 크기가 아니다. **병든 서재에서는 이 비용이 커진다** — 절반이 깨진 서재라면
   재스캔의 절반이 콜드 스캔이 된다. 그것을 받아들이는 이유는 §4에 적는다.
4. **대안을 검토하고 버렸다: "사용자가 시작한 스캔에서만 다시 살핀다."** `Request`에 필드 하나와
   HTTP 경계까지의 배선이 필요하고, 무엇보다 **자동 스캔은 영영 낫지 않는다**. 사용자가 파일을 고치는
   시점과 버튼을 누르는 시점이 같아야만 낫는 규칙은, 고친 사람이 버튼을 눌러야 한다는 것을 알아야만
   작동한다. 지금 이 증상이 바로 그 가정이 틀렸다는 증거다.
5. **`ok`가 아닌 상태의 목록을 열거하지 않는다.** 규칙은 `!= 'ok'`이지 `in ('empty','error','encrypted','unsupported')`가
   아니다. 상태가 하나 늘어날 때 규칙을 고쳐야 한다면, 고치는 것을 잊는 날이 온다. 기록이 비어 있는
   행(`status=''`)도 성공한 읽기의 증거가 아니므로 같은 가지로 떨어진다.

### 3. 함께 닫는 두 구멍 — 판정이 필요 없다. 구현이 자기 명세를 어기고 있었다

- **①은 arch §5.2가 이미 요구한 것이다.** 그 절은 *"`Pool.Invalidate(path)`는 스캐너가 권을 다시 쓸
  때마다 호출된다"*고 적고 있었지만, `grep -rn Invalidate`의 **비-테스트 호출자는 0개**였다. 목록 경로만
  고친다: `List`는 stale ref를 받으면 핸들을 버리고(`Invalidate`) **한 번** 다시 열며, 새 서술자마저
  어긋나면 그 한 권을 `source.ErrContainerChanged` → `status='error'`로 실패시킨다(FR-IDX-010).
  기록된 `(size, mtime)`이 디스크와 다르므로 다음 스캔이 반드시 다시 읽는다 — 스스로 낫는다.
  **서빙 경로의 관용(arch §5.2, §7.6)은 손대지 않는다.** 페이지 스트림은 색인이 기록한 오프셋에
  묶여 있고 그 오프셋이 가리키는 것은 풀이 쥔 서술자다. **읽기는 관용하고, 쓰기는 관용하지 않는다.**
- **③은 arch §7.10의 202가 뜻하는 바다.** `Start`가 실행 id를 돌려주기 **전에** 그 실행의 상태를
  게시한다. 부수 효과 하나를 명세에 적었다: `roots[]`가 배경 고루틴이 아니라 호출자 고루틴에서
  해석되므로, `httpapi.scanStartError`의 `ErrUnknownRoot` 가지(§7.10의 `400` 행)가 **비로소 도달
  가능해진다** — 그 전까지 미지의 루트는 로그 한 줄과 `202`였다. 클라이언트는 건드리지 않는다.
- **`integration/harness_test.go`의 스캔 대기 루프는 이 변경으로 *정직해진다*.** 그 루프는 첫 `idle`을
  "스캔 종료"로 읽는데, arch §7.10에 `done` 상태가 없으므로 `idle`은 "아직 시작 안 함"과 "끝남"을 겸한다.
  202 이전에 상태가 게시되므로 그 루프가 볼 수 있는 모든 스냅숏은 이 실행의 것이고, 따라서 `idle`은
  이제 반드시 "끝남"이다. 그 위에 `run_id` 비교를 더했다 — 게시 순서가 퇴행하면 조용한 오탐이 아니라
  **타임아웃**으로 드러난다.

### 4. 열린 채로 남기는 것

- **깨진 권이 많은 서재의 재스캔 비용에는 상한이 없다.** 규칙은 "비-ok 권을 다시 읽는다"이고, 비-ok
  권의 수는 서재가 정한다. 실측 0.5%에서는 무의미한 비용이지만 50%인 서재에서는 아니다. 상한(예:
  "실행당 N권까지, 오래된 것부터")은 **다른 판정**이며, 그것을 지금 넣지 않는 이유는 상한이 곧
  "어떤 권은 영영 다시 읽히지 않는다"의 다른 이름이고 그것이 바로 이 판정이 없애려는 병이기 때문이다.
- **`error` 권은 이제 스캔마다 `scan_log`에 warn 한 줄씩 남긴다.** 실측 서재에서 실행당 57줄이고
  `index.LogRetention`이 흡수한다. 로그가 "지금 상태"를 말하게 된 것은 오히려 이득이지만, 운영자가
  같은 57줄을 매번 보게 되는 것도 사실이다. 중복 억제는 별도 판정이다.
- **①의 서빙 쪽 사촌은 그대로 남아 있다.** 색인이 갱신된 뒤에도 풀이 옛 서술자를 쥐고 있으면
  `Stale()`이 계속 참이므로 `?v=`를 든 요청은 그 핸들이 축출될 때까지 `409`를 받는다. 스캐너의
  목록 경로가 `Invalidate`를 부르게 되면서 **재스캔을 거친 권에 대해서는** 사라지지만, 일반 규칙으로
  닫으려면 `Acquire`의 히트에서 재검증을 하거나 스캐너가 다시 쓴 모든 권을 무효화해야 한다.
  후자가 arch §5.2가 원래 적어둔 것이고, 그것은 이 작업의 범위가 아니다.

---

## E-40 — 루트 **추가**는 재시작 없이 반영된다. 폴더 선택기는 **화이트리스트 안에서만** 탐색한다 (사용자, 2026-08-06) — BINDING

**출처.** 사용자의 한 줄이다. 그대로 옮긴다:

> "루트추가후 서버재시작이 필요없도록 해주고, 추가하려는 루트폴더를 다이알로그를 통해 선택할 수 있도록
> 개선해주세요"

이 판정은 **개정 A-12**를 만들고, **구속 판정 E-26의 개정 A-11 제한 (1)을 부분적으로 뒤집는다.**

### 1. 실측 — 사용자는 이미 이 두 마찰을 겪은 뒤에 요청했다

| 사실 | 값 |
|---|---|
| `shelf.yaml`의 `server.allow_root_editing` | **이미 `true`** — 인수인계와 메모리가 적어 둔 `false`는 낡은 것이었다 |
| `shelf.yaml.bak`의 존재 | 잔재가 아니라 **설정 작성기가 남긴 백업**이다(§7.4의 원자적 쓰기) |
| `shelf.yaml`과 `.bak`의 차이 | 루트 `root`(「일반책」) **한 줄** — 사용자가 UI로 추가했다 |
| 그 편집 시각 / 실행 중인 서버의 기동 시각 | **01:30 / 01:23** — 서버가 7분 먼저 떴으므로 그 루트는 지금 `pending`이다 |

즉 요청은 가정이 아니라 **직접 겪은 두 가지**다: 추가한 루트가 재시작 전까지 읽히지 않았고, 경로를
손으로 쳐야 했다.

### 2. 판정 — 추가만 뜨겁다. 제거는 A-11의 R1 그대로다

**`POST /api/roots`는 파일에 쓴 뒤 그 루트를 이 프로세스에 연다.** `source.RootSet.Add`가 `os.Root`
핸들을 열고, `Scanner.AddConfigRoot`가 이름표에 넣고, `index.UpsertRoot`가 행을 쓰고, 그 루트만 대상으로
스캔이 시작된다. `GET /api/roots`의 행은 `pending: false`가 되고 `config_changed_on_disk`는 **거짓**이
된다 — 이 프로세스와 파일이 다시 일치하기 때문이다.

**제거는 뜨겁게 만들지 않는다.** 사용자가 "추가만"을 골랐고, 그것이 옳다: 열린 핸들을 닫는 것은
페이지를 스트리밍 중인 요청과 경합하므로 항목별 참조 계수가 필요하고, A-11의 R1(제거 집합)이 그것 없이
이미 제거를 즉시 반영한다. **A-11 제한 (1) 중 살아남는 부분이 정확히 이것이다.**

**채택이 실패하면 `201`은 그대로다.** 파일 쓰기는 사용자가 요청한 것이고, 서버가 방금 `stat`에 성공한
디렉터리를 열지 못한다고 해서 사용자의 편집을 되돌리는 것은 우리 사정으로 그들의 의도를 버리는 것이다.
그때는 **A-11의 동작이 그대로 대체 경로가 된다** — `pending` 행과 재시작 안내. 그래서 그 경로는
문서가 아니라 테스트로 고정돼 있다(`TestCreateRoot_fallsBackToPendingWhenTheRootCannotBeOpened`).

### 3. 판정 — 폴더 선택기는 새 엔드포인트 `GET /api/browse`이며, 두 겹으로 갇힌다

E-26은 탐색 API를 **값을 매기고 사지 않았다.** 그 논거는 두 가지였고 지금도 유효하다: 기본 배포가
`listen: 0.0.0.0` + `auth:` 블록 없음(판정 E-8)이라 **인증 없는 LAN 리스너**이고, 탐색은 *읽기*라서
누군가 쓰기 권한을 주기 **전에** 도달 가능하다.

**두 겹이 그 두 논거에 각각 답한다:**

1. **`server.browse_bases` 화이트리스트.** 엔드포인트는 기준 디렉터리이거나 그 아래인 것만 나열한다.
   "파일시스템에서 일부를 뺀 것"이 아니라 **기준에 먼저 걸리지 않으면 도달하는 경로가 없다.**
   기본값은 비어 있고, 비면 전부 거부한다 — 이 키를 모르는 운영자는 E-40 이전 제품을 그대로 받는다.
2. **읽기 자체가 `os.Root`를 통과한다.** 매칭된 기준 위에 연 핸들이고, 이는 모든 미디어 루트가 쓰는
   layer-3 핸들 그대로다. 요청의 `..`도, 기준 안에서 밖을 가리키는 심볼릭 링크도 **커널이 openat(2)
   에서 거부**한다 — 이 파일의 문자열 비교가 아니라.

그리고 엔드포인트는 **`gateRootEditing()` 뒤에** 있다. 즉 운영자가 이미 더 큰 권한(읽을 수 있는 임의
디렉터리를 루트로 걸기)을 준 경우에만 도달한다. **탐색이 설치본이 부여하는 첫 권한이 되어서는 안 된다.**

`browse_bases`가 `allow_root_editing`과 **별개의 키**인 이유가 이것이다. 편집이 켜진 곳에서 탐색은 새
권한이 아니지만(편집이 그것을 이미 포함한다), 편집이 꺼진 곳에서는 새 권한이다 — 그리고 운영자가 그
포함 관계를 스스로 따져 보게 만들어서는 안 된다.

**경로는 `/api/browse`이고 `/api/roots/browse`가 아니다.** 후자가 더 읽기 좋지만, `browse`는 §3.2의
알파벳이 허용하는 **적법한 루트 이름**이고 Go의 `ServeMux`는 리터럴 패턴을 `/api/roots/{name}`보다
우선하므로 — `browse`라는 이름의 루트가 삭제 불가가 된다. 데이터에 의존하는 조용한 `405`다.

### 4. 판정 — 노출 범위는 `127.0.0.1`로 좁힌다

**사용자가 골랐고, 이것이 위 두 판정의 값을 치른다.** 이 설치본의 `shelf.yaml`은 `listen`을
`"127.0.0.1"`로 바꾼다. `auth:`는 여전히 없다(E-8). **`0.0.0.0`으로 되돌리려면 `auth:` 블록과 함께여야
한다** — 그 문장은 설정 파일 안에 적혀 있다.

이것은 제품의 기본값이 아니라 **이 설치본의 선택**이다. `shelf.example.yaml`의 `listen` 기본값은
바뀌지 않았다.

### 5. 선택기가 §7.4의 표를 다시 구현해서는 안 된다

모든 항목은 `selectable`과 `reason`을 들고 온다. **서버가 `validateRootCreate`와 같은 규칙에서, 같은
헬퍼로 계산한다.** 프런트엔드가 자기 논리로 회색 처리하면 두 판단은 언젠가 어긋나고, 어긋남은 사용자가
서버가 거부할 폴더를 누를 때까지 보이지 않는다 — §6.5가 말하는 "엉뚱한 것을 보는 검사"의 모양 그대로다.
`browse_test.go`는 그래서 각 경우를 **두 번** 단언한다: 선택기가 보여주는 깃발과, 같은 경로에 대해
`POST /api/roots`가 실제로 내는 상태.

### 6. 이 판정이 낡게 만드는 것

- `arch-backend.md` §7.4의 *"restart-based, not hot-reload"* — **추가에 한해** 폐기. §3.2에 `browse_bases`가 추가된다.
- `internal/httpapi/roots.go` 머리 주석의 규칙 1, `dto.go`의 `Root.Pending` 주석, `client.ts`의 `createRoot` 주석 — 전부 개정됐다.
- `AddRootForm.tsx`의 *"폴더 찾아보기는 제공하지 않습니다"* 와 *"서버를 다시 시작한 뒤 읽힙니다"* — 둘 다 교체됐다. **삭제가 아니라 교체다**: 왜 없었는지가 왜 생겼는지의 절반이다.
- `web/e2e/08-roots.spec.ts`의 *"실 라운드는 `allow_root_editing`을 끈 채로 둔다"* 는 여전히 참이다 — E-40은 기본값을 바꾸지 않았다.

## E-41 — 루트 **제거**도 채택 기준을 되돌린다. A-12가 추가 쪽만 옮겨 놓은 것을 마저 맞춘다 (사용자, 2026-08-07) — BINDING

**출처.** 13세션차가 세 세션 만에 `make e2e-synthetic`을 돌리자 08-roots가 네 뷰포트 전부에서 깨졌다.
낡은 단언 셋은 A-12 계약대로 고쳤는데 **하나가 남았다** — 추가한 루트를 제거한 뒤에도 설정 화면이
*"서버를 다시 시작하면 적용됩니다"* 를 계속 띄운다. 이것은 낡은 단언이 아니라 **제품 결함**이었다.

### 1. 메커니즘 — 대칭이 반쪽만 왔다

E-40은 `adoptRoot`에 기준 다이제스트를 **전진**시키는 단계를 넣었다(`roots.go:745-749`). 그래야
추가 직후 프로세스와 파일이 다시 일치하고 §7.8이 거짓 알림을 띄우지 않는다. **`handleDeleteRoot`에는
그 짝이 없었다.**

| 순서 | 파일 | `configDigest` | `config_changed_on_disk` | |
|---|---|---|---|---|
| 기동 | B0 | B0 | false | |
| 추가 | B1 | **B1** (A-12가 전진) | false | 맞다 |
| 제거 | **B0** (바이트 복원) | B1 (그대로) | **true** | **틀렸다** |

`dto.go:415`가 이 플래그를 정의하는 문장은 *"`ConfigPath`의 파일이 이 프로세스가 로드한 그것이
아니다"* 이다. 제거 뒤의 파일은 **로드한 그것 자체**다(`rootsfile.go`가 원시 줄을 스플라이스하므로
추가-제거는 바이트를 되돌린다). 즉 플래그가 자기 정의를 어겼다.

**같은 자리에 두 번째 것이 있었다 — 리뷰가 찾았다.** `handleDeleteRoot`는 `addedRoots`에서도 그 루트를
빼지 않는다. `configuredRoots()`는 `cfg.Roots + addedRoots`이고 제거 집합을 거르지 않으므로,
`GET /api/browse`가 **제거된 루트의 폴더를 계속 `duplicate`로**, 그 부모를 `overlaps`로 표시한다 —
같은 경로에 대해 `POST /api/roots`는 받아 주는데도. 선택기가 존재하는 이유가 *"클라이언트가 §7.4를
다시 유도하지 않는다"* 인데, 서버가 낡은 목록으로 답하면 **같은 드리프트가 서버의 권위를 달고** 나온다.

### 2. 판정 — 제거도 기준을 옮긴다

**`DELETE /api/roots/{name}`는 성공 시 `adoptRoot`와 같은 가드로 `configDigest`를 전진시키고,
`addedRoots`에서 그 이름을 뺀다.** 가드가 같은 이유도 같다: **내가 쓴 파일이 내가 이미 채택한
파일이었을 때만** 기준이 움직인다. 둘이 달랐다면 그 사이에 *다른 무엇*이 파일을 고친 것이고,
`config_changed_on_disk`는 그 변경에 대해 진실을 말하는 중이므로 내 쓰기가 그것을 침묵시켜서는 안 된다.

**이것은 A-11의 문장 하나를 뒤집는다.** A-11에서는 제거 뒤에도 재시작 안내가 떴다. 그러나 R1은
제거를 **즉시** 반영한다(제거 집합) — 그러므로 그 안내는 이미 적용된 변경에 대해 재시작을 요구하는
거짓말이었다. E-40이 추가에 대해 고친 것과 **같은 거짓말이고, 같은 이유로 고친다.**

**핫 리무브는 여전히 안 산다.** `releaseRoot`는 핸들을 닫지 않는다 — E-40 §2와 항목 `ae`가 그대로
유효하고, 스트리밍 중인 요청과 경합하는 항목별 참조 계수는 여전히 미구매다. 되돌리는 것은 **장부**뿐이다.

### 3. 왜 게이트 넷이 초록인 채로 살아남았나 — §6.5, 이음매에서

`TestCreateRoot_writesTheFileAndAdoptsIt`은 추가 쪽 절반을 지키고,
`TestSettings_configChangedOnDiskIsFalseUntilSomethingChanges`는 손으로 고친 파일에 대해서만 플래그를
본다. **둘 다 자기 절반을 정확히 보고 있었고, 결함은 그 사이에 있었다.** vitest·typecheck·lint·
`make test`가 전부 초록이었다.

**찾은 것은 `make e2e-synthetic`이고, 찾은 방식이 이 판정의 핵심이다** — 네 뷰포트 프로젝트가 서버
하나와 설정 파일 하나를 공유하므로, **첫 프로젝트의 추가-제거가 나머지 셋의 화면을 오염시켰다.**
결함이 한 사용자의 한 세션에 갇히지 않는다는 증거를 게이트가 스스로 만들어 낸 것이다.
**세 세션 연속 이 게이트를 안 돌린 대가가 이것이었다.**

### 4. 검사 — 뮤테이션으로 확인했다

`internal/httpapi/roots_test.go`에 둘을 넣고, `releaseRoot` 호출을 지운 상태에서 **둘 다 빨개지는 것을
확인했다**(무방비가 아니라 방어). e2e는 브라우저 계층에서 제거 뒤 선택기를 다시 열어 **그 폴더가 다시
선택 가능해지는 것**을 단언한다 — 와이어와 화면이 같은 답을 하는지가 선택기의 유일한 존재 이유이므로.

`config-changed-notice`의 `toHaveCount(0)` 둘은 **`GET /api/settings`의 값에 못박았다.** 요소가 없다는
것은 증거가 아니다 — `RootsPanel.tsx`의 알림 블록을 지우면 두 단언이 다 초록이 된다. §6.5 그 모양이다.

## E-42 — 컨트롤 표면은 **절대값**이다. 크림 알약은 두 테마 모두에 오고, 그림자는 테마가 아니라 표면을 따른다 (사용자, 2026-08-08) — BINDING

**출처.** E-36이 soft-UI의 나머지 절반을 채택하라고 판정하면서 두 가지를 남겼다 — §7의 `.radio .dot`
판정, 그리고 §4의 "뷰어의 컨트롤은 크림"이 앱 다크 테마에 대해 뜻하는 바. 14세션차가 둘 다 받았다.

### 1. 판정 z — `.radio:has(:checked) .dot`은 **채움은 accent-fill, hot은 inset 링**

프로토타입(`soft-ui.css:107`)은 `border-color: var(--color-hot) !important`다. 사용자 선택은
**절충안 C**: 몸통은 지금대로 `--accent-fill`이 지고, `--color-hot`은 그 위에 얇은 inset 링으로 얹는다.

```css
.radio[data-checked='true'] .dot {
  border-color: var(--accent-fill);
  background: var(--accent-fill);
  box-shadow:
    inset 0 0 0 1.5px var(--color-hot),
    inset 0 0 0 4px var(--color-bg);
}
```

**근거는 측정치다.** 다크 지면 `#263B38` 위에서 `--color-hot`은 **2.83**, 다크 표면 `#2F4A46` 위에서
**2.28** — UI 컴포넌트의 3:1 바닥에 미달한다. 프로토타입 값을 문자 그대로 옮기면 체크된 라디오의
형태를 지탱하는 것이 그 미달 색이 된다. `--accent-fill`은 다크에서 **6.21**(표면 5.01)이므로 형태는
그것이 지고, hot은 "현재/선택됨" 표식으로만 남는다.

**링 자체는 이 판정의 자기 기준으로 검증되지 않는다 — 그 사실을 적어 둔다.** 리뷰가 렌더로 기하를
확인하고(바깥부터 accent-fill 1.5px │ hot 1.5px │ `--color-bg` 2.5px │ accent-fill 코어) 링의 두 이웃을
쟀다: hot vs `--accent-fill`은 라이트 1.86 / **다크 2.18**, hot vs `--color-bg`는 라이트 3.25 /
**다크 2.72**. 즉 hot을 형태에서 물린 근거(2.83/2.28의 3:1 미달)가 링이 옮겨간 자리에도 해당한다.
**그럼에도 채택하는 근거는 링이 상태를 지지 않는다는 것이다** — WCAG 1.4.11이 3:1을 요구하는 것은
*상태를 식별하는 데 필요한* 부분이고, 여기서 그 일을 하는 것은 `--accent-fill` 몸통(다크 6.21)이다.
링은 그 위에 얹힌 표식이고, 적색 대 민트라는 **색상** 차이로 지각된다. 링을 못 봐도 체크 여부는
읽힌다 — 그것이 옵션 B를 물리고 C를 고른 이유이기도 하다.
덧붙여 `--color-bg` 도넛이 4px에서 **2.5px로 얇아졌다**(1.5px를 hot이 가져갔다). 의도된 결과다.

**그리고 `.card`에 대해 §7이 적은 것과 같은 실측을 이 판정 자신에게도 적용해 둔다: `.radio`는 소비자가
0건이다.** `components/ds/Radio.tsx`가 이 클래스의 유일한 생산자이고, 그 컴포넌트를 쓰는 화면이 없다.
**이 절의 판정은 화면을 바꾸지 않는다** — 판정 자체는 그래도 필요했다(E-36 §7이 명시적으로 남긴
질문이고, 답이 `.seg-opt`와의 문법 통일이라는 것이 다음에 라디오가 화면에 설 때의 계약이다).
한쪽 컴포넌트의 호출처 0만 공개하고 다른 쪽은 침묵하면, 그 비대칭 자체가 다음 사람을 오도한다.

**부수 효과가 이 안을 고른 진짜 이유다:** 이렇게 하면 `.seg-opt[data-checked='true']`(액센트 채움 +
`inset 0 0 0 2px var(--color-hot)`)와 **같은 문법**이 된다. E-32 §1이 hot에 준 역할이 제품 전체에서
한 가지 형태로 말해진다 — 채움이 형태를 지고, hot이 그 위에서 "이것이 선택된 것"이라고 말한다.

**E-32 §1의 여덟 곳 목록은 닫힌 목록이 아니라 열거였다는 뜻으로 읽는다.** 다만 이 판정은 그 목록을
넓히지 않는다 — hot이 새로 가는 자리는 여기 하나이고, 그 자리는 이미 목록에 있는
`.seg-opt` 선택 링과 같은 종류다.

### 2. 크림 컨트롤은 **전역**이다 — 뷰어의 예외가 아니라 제품의 규칙

E-36 §4는 뷰어에 대해서만 못박았다. 그러나 뷰어의 다크 스코프와 앱의 다크 테마는 **같은 토큰 블록**
(`[data-theme='dark']`)이고, tokens.css 머리말이 설명하듯 `:root[…]`로 둘을 가르는 것은 이 파일이
일부러 거부한 수법이다. 따라서 선택지는 둘뿐이었다 — 크림을 전역으로 올리거나, 스코프 분기를 도입해
컨트롤 언어를 둘로 가르거나.

**사용자 판정: 전역.** 라이트 앱·다크 앱·뷰어 세 곳에서 `.btn-secondary` · `.input` · `.seg`가
같은 크림 표면이다. 컨트롤 언어가 하나가 되고, E-36 §4가 요구한 뷰어가 예외가 아니라 규칙이 된다.
대가는 앱 다크 테마의 컨트롤이 눈에 띄게 바뀐다는 것이고, 그것이 이 판정이 사용자에게 간 이유다.

### 3. 새 토큰 여섯 + 그림자 셋 — 그리고 **그림자는 표면을 따른다**

절대값이라는 것은 **다크 블록에 짝이 없다**는 뜻이다. 짝을 만드는 순간 절대값이 아니게 된다
(tokens.css `absolutes` 블록의 `--on-accent` / `--on-hot`과 같은 부류).

| 토큰 | 값 | 근거 (그레인 씌운 뒤, 세 톤 중 최악) |
|---|---|---|
| `--control-fill` | `#F3EEE3` | 뷰어 지면과 **9.80** 분리. 9세션차가 프로토타입의 `뒤로`에서 실측한 값 |
| `--control-fill-hover` | `#F8F4EC` | E-36 §4가 "대응 토큰이 없다"고 적은 그 색 |
| `--control-well` | `#EFE9DC` | 파인 트랙(`.seg`). neutral-200을 고정한 것 |
| `--on-control` | `#0D3436` | 크림 위 **11.02**, well 위 10.55 |
| `--on-control-accent` | `#17595B` | 호버 잉크 — hover 크림 위 **7.06** |
| `--on-control-dim` | `#5F5849` | 플레이스홀더·미선택 세그 옵션 — 크림 위 **5.90**. 프로토타입의 neutral-500(2.37)은 E-32 §4가 이미 거부했다 |

**그림자를 고르는 규칙(이 판정이 세운다): 그림자는 테마를 따르지 않고, 그것이 떨어지는 표면을 따른다.**

- 페이지 지면·표면 위 → 기존 `--shadow-sm/md/lg` (테마 따라 뒤집힘)
- 크림 컨트롤 **안쪽** → `--shadow-control-inset` (라이트 inset 값을 고정)
- 크림 컨트롤 **위** → `--shadow-control-raised` (라이트 sm 값을 고정) — 크림 트랙 안의 선택된 세그 옵션
- 액센트 채움 **안쪽** → `--shadow-accent-inset` (다크 inset 값을 고정) — `.btn-primary:active`

이 규칙이 없으면 다크 테마에서 크림 알약 안쪽에 다크용 inset(검정 + accent-300 하이라이트)이 칠해진다.
표면이 뒤집히지 않는데 그림자만 뒤집히는 것이 정확히 그 오류다.

### 4. E-36 §3.1은 **토큰 이름이 바뀐 채로** 충족된다 — 기록해 둔다

E-36 §3의 완료 기준 1은 *"`base.css`에서 `var(--shadow-inset)`가 0회가 아니다"* 이다. §4의 절대값
판정 때문에 `.input`과 `.seg`가 실제로 쓰는 이름은 **`var(--shadow-control-inset)`**(라이트 값을 고정한
것)이다. 문자 그대로 세면 기준 1은 여전히 0회로 보인다. **이것은 미달이 아니라 이름의 대체이고,
그 사실을 여기 적는 이유는 E-36 §2가 진단한 병이 정확히 "기록 없는 차이"이기 때문이다.**
`--shadow-inset`은 Tailwind `shadow-inset` 유틸리티(커버 우물·스켈레톤·진행바 트로프)에서 계속 쓰인다 —
그것들은 테마를 따라 뒤집히는 지면 위에 있다.

### 5. 채택하지 않은 행 — 이유와 함께 남긴다

E-36 §5.7.6의 전수표 33행 중 셋과, `ui-spec` §2.3의 ⟳ 행 하나의 반쪽은 채택하지 않는다.
**기록 없는 미채택이 이 사태의 원인이었으므로**(E-36 §2) 여기 적는다.
(§8 ①의 `.seg` `overflow: hidden`이 그 "반쪽"이고, 실측 근거는 거기 있다.)

| 행 | 미채택 이유 |
|---|---|
| ▪3 `.btn { font-weight: 600 }` | `ui-spec` §2.3의 `.btn` 행은 ⟳가 아니다 — 10세션차가 여덟 행을 개정하면서 이 행은 그대로 두었다. 버튼 라벨은 heading 패밀리이고 E-32는 800을 유지했다. `.tag`의 600은 §2.3이 ⟳로 적었으므로 **채택한다** |
| ▪28 `.seg-opt { padding: 5px 12px }` | §2.3이 *"5px가 타깃을 통과한다고 **측정되기 전에는** 제품의 7px를 유지"* 라고 적는다. 측정하지 않았다 |
| ⬛18 `.tag-neutral`의 램프 쌍 100/800 → 200/700 | 없는 것은 **그림자**이지 채움이 아니다(§2.3도 그렇게 적는다). 지금 쌍은 다크 짝과 측정된 대비(10.68)를 갖고 있고, 그것을 한 스텝 옮기는 데는 근거가 없다. 그림자만 채택 |
| ▪17 `.tag-accent`를 프로토타입의 `accent` 채움 / `#F6F2E9` 잉크로 | 전수표 자신이 이 행을 *"Modernist 원본과 한 글자도 다르지 않다"* 고 강조한다 — 즉 프로토타입이 **바꾸지 않은** 자리다. 제품의 `accent-100`/`accent-800` 쌍은 다크 짝(`800`/`100`)과 측정된 대비 11.36을 갖고 있고, 프로토타입 값은 그 둘 다 없다. 바꿀 이유가 없으므로 바꾸지 않는다. **이 행은 리뷰가 지적하기 전까지 채택도 미채택도 기록되지 않은 유일한 행이었다** — 미기록 미채택을 금지하는 절 자신이 하나를 빠뜨린 것이고, 그래서 여기 적는다 |
| ▪32·33의 **알파 절반** — `--scrim-modal` `.50 → .34` | `backdrop-filter: blur(2px)`는 채택했다. 알파는 아니다: `--scrim-modal`은 다이얼로그 전용 토큰이 아니라 **`.drawer-backdrop`이 같이 쓴다.** 프로토타입 값을 넣으면 드로어의 스크림까지 얇아지는데, 드로어에는 그 차이를 메울 블러가 없다 — 전화 화면 전체에 거는 블러는 그 프레임에서 가장 비싼 연산이라 일부러 안 걸었다. **프로토타입에는 드로어가 아예 없다**(데스크톱 전용, ui-spec §0.5). 즉 프로토타입은 이 질문에 답한 적이 없고, 그 값을 그대로 옮기는 것은 근거 없이 다른 화면을 바꾸는 일이다. 알파를 옮기려면 다이얼로그 전용 스크림 토큰을 새로 유도해야 하고, 그것은 이 판정의 범위 밖이다 |

### 6. 이 판정이 뒤집지 않는 것

E-32 §4, E-35 §7, E-36 §8의 거부 목록은 전부 그대로다. `--color-hot`이 브랜드 색으로 돌아오지 않는다는
E-32 §1도 그대로다 — §1의 hot은 여기서도 마커로만 쓰인다.

### 7. E-36 §5.3의 철거 목록은 불완전했다 — 그리고 그것이 §6.5의 모양이다

E-36 §5.3은 죽는 것으로 `border-neutral-700` **5곳**만 열거했다. 실제로 세어 보니 테두리 유틸리티는
**7곳**이었고, 더 중요한 것은 **테두리가 아니라 잉크**였다. 컨트롤이 크림으로 채워지는 순간, 그 위에
얹힌 잉크 유틸리티는 다크 테마에서 밝은 색을 가리키고 있으므로 **글자가 사라진다.** 측정된 것:

| 자리 | 얹힌 것 | 크림 위 대비 |
|---|---|---|
| `ViewerBottomBar.tsx:111` | `text-accent-text` (다크 `#9BC3C1`) | **1.65** |
| `PageError.tsx:45` | `text-ink` (다크 `#EAE3D4`) | **1.10** |
| `VolumeTile.tsx:202` | `bg-bg` — 채움을 덮어써 죽이고, 새 잉크가 지면 위에 남는다 | **1.13** |
| `CommandPalette.tsx:156` | `bg-transparent` — 우물을 없애고 잉크만 남긴다 | **1.40** |
| `TopBar.tsx:109`·`:126` | `.input` **위에 겹쳐 놓인 형제 스팬**의 `text-ink-dim` | **1.50** |

**뒤의 셋은 판정에도, 첫 번째 조사에도 없었다.** 특히 마지막 것은 컨트롤의 `className`이 아니라
그 위에 절대 배치된 **다른 요소**라서, 클래스 목록을 훑는 어떤 grep에도 걸리지 않는다.

**메커니즘은 하나다: `base.css`는 `@layer components` 안에 있고 Tailwind 유틸리티는 그 뒤에 온다.**
그러므로 유틸리티 오버라이드는 **예외 없이** 컴포넌트 클래스의 채움과 잉크를 이긴다. 컨트롤의 채움을
바꾸는 작업은 그 클래스의 규칙을 고치는 일이 아니라, **그 클래스 위에 얹힌 모든 것을 다시 세는 일**이다.

이것을 여기 적는 이유는 §6.5 그 자체이기 때문이다 — 판정이 열거한 것은 고쳐지고, 열거하지 않은 것은
그대로 남는다(E-36이 E-32에 대해 발견한 것과 **같은 문장**이다). 다음에 컨트롤 표면을 바꾸는 사람은
목록을 믿지 말고 **다시 세라.**

**손으로 칠한 가짜 secondary 하나도 같이 정리했다.** `features/library/SeriesCard.tsx`의 커버 호버
오버레이에서 `상세`는 `variant`가 없는 `plain` 버튼에 `bg-bg text-ink`를 손으로 칠한 것이었다 —
`.btn-secondary`가 투명 테두리였던 시절, 커버 아트 위에서 읽히려면 불투명 바탕이 필요했기 때문이다.
그 이유가 이 판정으로 사라졌다(`.btn-secondary`가 불투명 크림이고 잉크는 11.02). 그대로 두면
**제품에서 secondary처럼 생긴 유일한 비-크림 버튼**이 되고, 바로 위 형제는 이미 액센트 알약이다.
`variant="secondary"`로 옮겼다. 이런 것은 33행 감사표에 잡히지 않는다 — 그 표는 `soft-ui.css`와
`base.css`를 대조한 것이고, 이것은 **컴포넌트가 손으로 흉내 낸 클래스**이기 때문이다.

**덧붙여 실측 하나:** `components/ds/Card.tsx`는 `web/src` 어디에서도 import되지 않는다. `.card`에
`--shadow-md`를 넣는 것은 계약을 맞추는 일이지 화면을 바꾸는 일이 아니다 — 실제 카드 표면은 전부
손으로 쓴 Tailwind다(`useLibrary.ts`의 `LIST_CARD_CLASS`, `ContinueCard`, `NextVolumeCard`의 `elev-lg`).

### 8. 리뷰가 실측으로 잡은 것 — 이 라운드가 스스로 낸 결함 셋

구현 뒤 **다른 에이전트**가 리뷰했고, 세 건은 계산이나 렌더로 재현된 진짜 결함이었다. 전부 고쳤다.

**① `overflow: hidden`을 지운 것이 크림 후광을 어두운 바 위에 그렸다.** `ui-spec` §2.3의 ⟳ 행이
*"`overflow:hidden` goes with `padding`+`gap`"* 라고 지시하고 구현이 따랐는데, 그 선언은 모서리만
자르던 것이 아니라 **승강도 자르고 있었다.** 선택된 옵션의 `--shadow-control-raised`는 up-left lobe가
`rgb(255 253 246 / 0.9)`, 도달거리 11px(offset 3 + blur 8)인데 트랙 padding은 3px다 — 클립이 없으면
근백색이 트랙 밖 8px까지 나간다. 실제 Chrome 렌더에서 뷰어 바 대비 **3.29:1**, 즉 3:1을 넘어 은은한
그림자가 아니라 **형태로 읽히는 밝은 테두리**다. `tokens.css`가 다크 elevation 블록에서 스스로
규탄하는 *"a white outline around every card"* 바로 그것이다.
**이것은 E-36 §4의 경고가 두 번째로 실현된 것이다** — 다크 팔레트가 없는 프로토타입의 지시를,
프로토타입이 가진 적 없는 스코프에 그대로 옮긴 것. `overflow: hidden`은 되돌렸고 §2.3의 그 반쪽은
**미채택**으로 기록한다.

**② 절대 표면 위의 테마 상대 tint — 다크에서 무동작이었다.** `.seg-opt[data-checked='false']:hover`가
`background: var(--hover-tint)`를 쓰는데 그 아래 `--control-well`은 뒤집히지 않는다. 다크에서
근백색 8% wash를 근백색 크림 위에 얹으면 **1.00:1** — 배경 호버가 일어나지 않았다. §3의 규칙을 어긴
유일한 자리였고, 프로토타입은 원래 **색만으로** 호버한다. tint를 지우고 잉크 호버만 남겼다.

**③ forced-colors에서 이 스킨은 통째로 증발한다.** 경계를 전부 `box-shadow`로 옮긴 것이 이 판정의
핵심인데, **forced-colors는 `box-shadow`를 `none`으로 강제한다.** 게다가 E-36 §3이 `.input`의 포커스
표시를 base 층의 `outline`에서 `box-shadow`로 옮겼으므로, 그 모드에서 **포커스된 입력 필드에 표시가
하나도 남지 않았다.** 리뷰가 Playwright `forcedColors: 'active'`로 실측했다. 저장소 전체에
`forced-colors` grep은 그때까지 **0건** — 이 모드를 다룬 적이 한 번도 없었다.
`@media (forced-colors: active)` 블록을 넣어 `.btn-secondary`·`.input`·`.seg`·`.tag-neutral`·
`.tag-outline`·`.card`에 `border: 1px solid ButtonBorder`를, `.input:focus-visible`에
`outline: 2px solid Highlight`를 준다. **일반 렌더에는 영향이 0이고, 이것은 테두리 상자의 귀환이
아니다** — 완료 기준 3의 세 번째 범주(마커 / 구조선 / forced-colors 폴백)이며, 검사는 그 예외를
**`@media (forced-colors: active)` 안에 있을 때만** 허용한다.

**그리고 기록만 하는 것 셋:**

- **`--control-fill`은 라이트 `--color-surface`와 같은 색이다(1.00).** 즉 라이트 테마에서 다이얼로그
  안의 `.btn-secondary`는 다이얼로그와 **완전히 같은 색**이고, 버튼으로 만드는 것은 `--shadow-sm`
  하나뿐이다. soft-UI의 의도한 모습이지만, 계약서가 측정한 쌍은 전부 어두운 지면(쉬운 이웃)이었다.
- **`.btn-ghost:hover`는 다크 `--color-surface` 위에서 3.90 washed다** — AA 미달이고 **이 라운드가
  만든 것이 아니다**(호버 잉크는 전부터 `--accent-text`였다). 사이드바·다이얼로그의 고스트 버튼이
  해당한다. 항목으로 연다.
- **비활성 `.btn-secondary`는 라이트에서 지면 대비 1.05로 사실상 사라진다**(라벨 2.55 washed).
  WCAG 1.4.3이 비활성 컴포넌트를 면제하므로 위반은 아니다.

### 9. 둘째 리뷰가 잡은 것 — **UA가 칠하는 잉크**, 그리고 그림자가 옮긴 바닥

컴포넌트·문서·검사 계층을 **또 다른 에이전트**가 리뷰했고(합성 픽스처로 실제 빌드를 띄워 계측했다),
넷이 진짜였다. 전부 고쳤다.

**① 다크에서 검색 필드의 네이티브 ✕가 크림 위 근백색 — 1.14:1.** `.input`이 절대 크림이 됐는데
`tokens.css`의 다크 블록은 여전히 `color-scheme: dark`를 선언한다.
`::-webkit-search-cancel-button`은 저자 CSS가 아니라 **UA가 스킴에서 색을 뽑아** 그리므로, 크림
필드 위에 근백색 ✕가 앉았다. 채움이 뒤집히던 동안에는 옳았던 선언이 채움을 고정한 순간 거짓이 된
것이다. **`.input`에 `color-scheme: light`를 선언해 닫았다** — 표면이 절대 라이트라고 말한 이상 그
안쪽의 UA 렌더링도 라이트여야 하고, 이 한 줄이 ✕·caret·네이티브 `<select>` 팝업을 함께 정합시킨다.
`appearance: none`은 증상을 컨트롤째 지우는 것이라 쓰지 않았다.
**이 자리가 중요한 이유는 §7이 세운 방법론이 닿지 못하는 곳이라는 것이다** — 잉크가 저자 CSS에
없으므로 grep에도, 토큰 스캐너에도, 클래스 목록 파싱에도, DOM 워크에도 걸리지 않는다. §7의 다섯
자리는 전부 저자 유틸리티였다. **여섯 번째 형태가 있다: UA가 칠하는 것.**

**② forced-colors에서 사라지는 것은 경계와 포커스만이 아니었다 — 선택 상태도였다.** §8③이 폴백을
넣으면서 테두리와 포커스만 복원했는데, 체크된 세그의 마커는 `inset 0 0 0 2px var(--color-hot)`,
즉 **그림자**다. 그 모드에서 체크된 옵션과 안 체크된 옵션이 계산 스타일까지 동일했다 — 뷰어의 표시
모드가 무엇인지 알 방법이 없었다는 뜻이다. `outline`은 forced-colors에서 살아남으므로 마커를
`outline: 2px solid Highlight; outline-offset: -2px`로 다시 세웠고, `[aria-pressed='true']`에도 같이
걸었다. `.btn-primary`에도 테두리를 줬다 — 없으면 제품에서 경계가 하나도 없는 유일한 것이
**주 동작 버튼**이 된다.
**§8③이 "닫았다"고 적은 범주가 그 문장 때문에 닫힌 목록으로 읽혔다는 것이 이 건의 교훈이다** —
§7이 E-36에 대해 지적한 바로 그 형태를, 그 지적을 쓴 라운드가 자기 문장으로 재현했다.

**③ 그림자가 잉크의 바닥을 옮겼고, 쌍 스캐너는 그림자를 못 본다.** ⌘K 힌트 칩은 14.8px인데
`--shadow-control-inset`은 36px 컨트롤용이다(offset 3 + blur 7 = 양쪽에서 10px). 두 로브가 가운데서
만나 **칩 안에 `--control-well` 픽셀이 하나도 없다** — 좌상단은 오커, 우하단은 근백색이다. 실제
픽셀에 대고 재면 dim 잉크는 **4.55 washed / 4.44 peak**로 11px 텍스트의 AA 바닥 아래인데,
선언된 토큰 쌍으로 재면 5.65라 통과처럼 보인다. 칩의 잉크를 `--on-control`로 올려 닫았다
(가장 어두운 픽셀에서도 10.4).
**아이러니가 기록할 값어치가 있다: 이 쌍은 §6.5를 닫으려고 이번 라운드가 `FILL` 정규식을 넓혀
새로 스캔하게 만든 유일한 쌍이고, 그 검사가 5.65로 인증했다.** 그림자를 경계 언어로 삼은 스킨에서는
"채움과 잉크의 쌍" 모델이 부분적으로 거짓이다.

**④ 포커스 링이 "우물 안쪽"이라던 주석이 렌더와 반대였다.** `0 0 0 2px`는 `inset`이 아니므로
border-box **바깥** 2px 밴드에 그려진다 — `outline-offset: 0`이 그리던 자리와 픽셀 단위로 같다.
주석 셋이 *"inside the well"*, *"flush to the well's edge rather than 2px outside it"* 라고 적고
있었다. 사실로 정정했다. 파생으로 `CommandPalette`의 필드가 그 틀린 기하를 근거로 `outline-offset: 0`을
골랐는데 실제로는 각진 링이 다이얼로그의 6px 라운드 코너 밖으로 튀어나온다 — `-2px`로 고쳤다.
**틀린 근거로 한 교체가 두 번째 규칙(§8③의 forced-colors 폴백)을 필요하게 만든 형태다.**

**그리고 리뷰가 문서에서 잡은 둘도 여기 적는다:** §5의 미채택 표에 ▪17이 빠져 있었고(위에서 추가),
`ui-spec` §0.2·§0.4·§2.3이 **E-36 §2가 지목한 바로 그 절인데 이번 라운드에 개정되지 않았다.**
§0.2는 지금 *"`var(--shadow-inset)`가 0이면 스킨이 적용되지 않은 것"* 이라고 적는데 §4가 기록한
이름 대체 때문에 0이 정답이고 검사가 그것을 단언한다 — **명세와 검사가 같은 grep에 대해 정반대를
지시하는 상태**였다. §1을 다시 쓰면서 지목되지 않은 절만 고치고 지목된 절을 남긴 것이므로,
같은 세션 안에서 개정했다.

## E-43 — 종이 질감을 두 배로 올린다. 그리고 **마커는 종이를 받지 않는다** (사용자, 2026-08-08) — BINDING

**출처.** 사용자가 종이 질감이 "하나도 안 들어갔다"고 했다. 측정해 보니 들어가 있었다 — 그때의
강도에서 라이브러리 지면은 크림 234에서 **227.2로** 내려앉고 10단계 폭으로 흔들리고 있었다
(첫 측정에서 인용한 225 / 210~241은 화면 전체를 잰 값이라 콘텐츠가 섞여 있었다. §1 표의 값이
평평한 지면만 잰 것이고 그쪽이 맞다). **다만 눈에 "종이"로 읽히기엔 약했다.**
`--paper-intensity: 0.5`는 프로토타입의 값을 그대로 가져온 것이고, 이 제품에서 그 값이 옳은지는
아무도 물어본 적이 없다.

### 1. 판정 — 강도는 **1**이다. 네 단계를 실제로 렌더해 고른 값이다

숫자로 고르지 않았다. 소스를 고치지 않고 런타임에 값만 갈아끼워 **같은 화면을 네 강도로 렌더**하고,
평평한 지면을 4배 확대해 나란히 놓고 골랐다.

| | intensity / 진폭 | 지면 평균 | 흔들림 폭 | 눈에 |
|---|---|---|---|---|
| A (그때까지) | 0.5 / .126 | 227.2 | 10 | 거의 매끈. 알갱이가 개별로 안 보인다 |
| B | 0.75 / .126 | 224.1 | 16 | 고운 모래가 **처음으로 보인다** |
| **C (채택)** | **1.0 / .126** | **221.0** | **21** | 명확히 거칠다. 알갱이가 분간되고 지면이 한 톤 내려앉는다 |
| D | 1.0 / **.20** | 213.7 | 34 | 갱지. **질감을 넘어 잡티**에 가깝고 크림이 탁해진다 |

**모델이 실제 렌더와 맞는다는 것도 이 라운드에 확인했다.** 찍힌 픽셀에서 역산한 합성 알파는
0.0310 / 0.0466 / 0.0620 / 0.0989로, `tokens.test.ts`의 산술이 내는 0.0315 / 0.0473 / 0.0630 / 0.1000과
**2% 이내**로 일치한다. 이 파일의 대비 수치는 이론이 아니라 화면에 나오는 값이다.

**다크 테마는 이 판정에 거의 반응하지 않는다 — 그 사실을 적어 둔다.** 씻는 색이 근검정이라 이미 어두운
지면에는 더 어둡게 할 여지가 없다: 다크 라이브러리는 네 단계에서 평균 36.2 → 34.6, 편차 0.43 → 0.90,
뷰어 바는 36.9 → 34.9다. **종이결은 본질적으로 라이트 테마의 효과다.** 다크에서도 질감을 원한다면
움직여야 하는 것은 강도가 아니라 `--paper-tone`이고, 그것은 별개의 판정이다(항목으로 연다).

### 2. 마커는 종이를 받지 않는다 — `--color-hot`을 움직이는 대신

강도를 올리자 세 쌍이 AA 아래로 갔다. 둘은 토큰을 옮겨 되찾았다:

| 쌍 | 전 | 후 |
|---|---|---|
| 다크 `--ink-faint` on `--color-surface` | `#A9BAB6` — washed **4.42** | `#AFC0BC` — **4.71** (peak 4.43) |
| 다크 `--ink-th` on `--color-surface` | α .72 — washed **4.45** | α **.75** — **4.68** (peak 4.39) |

**셋째는 토큰으로 고칠 수 없다.** `--on-hot`은 **이미 순검정**이고, 그것이 이 팔레트의 절대 천장이다
(E-35가 이미 그 자리까지 밀어 올렸다 — 밝은 잉크는 순백조차 4.20이라 애초에 못 간다). 씻기면 4.46이다.
길은 둘뿐이었다.

- **`--color-hot`의 상대 휘도를 올린다** — 실측으로는 **+2.0%면 4.533**이라 충분하다(이 저장소가
  여러 곳에 적어 온 "~4%"는 강도 0.5 시절의 값이고, 그 자리들도 이 판정과 함께 정정했다).
  그래도 E-32 §1이 못박은 은퇴한 브랜드 레드를 바꾸는 것이고,
  **그것은 텍스처의 부수 효과가 아니라 그 자체로 판정**이다(`tokens.test.ts`가 이미 그렇게 적어 두었다).
- **마커가 씻김을 받지 않는다.**

**후자를 택한다. 근거는 이 파일에 이미 있는 선례다:** 읽기 무대는 *"그림은 인쇄할 종이가 아니다"* 라는
사용자 판정으로 그레인에서 면제돼 있다. 같은 모양으로, **장식으로 얹은 텍스처가 AA 바닥을 넘기는
주체가 되어서는 안 된다.**

**예외의 범위를 정확히 적어 둔다 — "마커는 종이를 받지 않는다"는 일반론이 아니다.** 면제되는 것은
**AA 텍스트 쌍을 지고 있으면서 그 쌍을 옮길 잉크가 남아 있지 않은 원소** 하나다. 같은 바 안의 다른 hot
마커 — `.seg-opt` 선택 옵션의 inset 링 — 은 **여전히 씻긴다**(리뷰가 픽셀로 확인했다: 그레인을 끄면
그 링이 정확한 hot 988픽셀, 켜면 0픽셀). 그 링은 텍스트가 아니고, 3:1 미달은 E-42 §1이 이미 근거와
함께 수용했다. 다음 사람이 이 절을 "hot이면 종이를 안 받는다"로 읽지 않도록 못박는다.

구현은 한 규칙이다. 그레인은 바의 `::after`가 `--z-texture`에 그리는 것이므로, 칩을 그보다 한 단 위에
그리면 씻김 다음에 그려진다 —
`[data-role='viewer-override-chip'] { position: relative; z-index: calc(var(--z-texture) + 1) }`.
새 색도, 새 토큰도 필요 없다.

**예외는 검사가 지킨다 — 양방향으로.** `tokens.test.ts`의
`lifts the hot marker out of the wash rather than moving the brand red`가 ① 이 쌍이 씻기면 **실제로
4.5 아래**라는 것(예외가 필요하다는 증거)과 ② 마르면 4.5 이상이라는 것, 그리고 ③ `base.css`에 그
규칙이 **실재한다**는 것을 함께 단언한다. 규칙을 지우면 빨개지는 것을 뮤테이션으로 확인했다.
반대로 강도가 낮아져 씻긴 값이 4.5를 넘으면 ①이 실패한다 — **예외가 불필요해진 순간 누군가 지우라고
말하는 검사**다. painted-pair 스캐너도 이 한 쌍만 dry로 읽되, 그 이유를 예외 주석에 적고 나머지는
그대로 washed로 잰다.

### 3. 값을 치른 것을 적어 둔다 — peak는 전부 4.5 아래다

이 판정 이후 재유도한 네 쌍의 washed 값은 **평균 4.61~4.76 / 피크 4.39~4.46**이다. **피크가 전부
바닥 아래**이고, 그것이 사용자가 고른 강도의 값이다. 이 저장소는 피크를 **보고하되 게이트로 걸지
않는다** — 그 이유 셋(WCAG는 지정 색에 정의된다 / 피크는 무작위장의 극값이라 정의에 따라 흔들린다 /
11px 글리프에서는 안티에일리어싱이 지배한다)은 `tokens.test.ts`에 그대로 서 있고 이 판정이 뒤집지
않는다. 다만 **A에서는 피크가 4.5 언저리였고 지금은 전부 그 아래**라는 사실은 숨기지 않는다.

### 4. 이 판정이 뒤집지 않는 것

E-32 §1의 **hot은 마커이고 브랜드 색이 아니다**는 그대로다 — 이 판정은 오히려 그 값을 **지키기 위해**
예외를 골랐다. E-35의 읽기 무대 면제도 그대로이고, 이 예외는 그것의 확장이지 대체가 아니다.
E-42의 절대 컨트롤 토큰은 강도 1에서도 여유가 크다(`--on-control-dim` 5.71, `--on-control` 10.44).

## E-44 — 맞춤 `화면`이 돌아온다. E-27 §1을 **절반** 뒤집는다 — UI와 강제변환은 되돌리고, 계약과 기하는 손대지 않는다 (사용자, 2026-08-09) — BINDING

**출처.** 사용자가 디자인 프로토타입에 네 번째 옵션 **`화면`을 되돌려 놓고** 그것을 구현하라고 지시했다.
E-27 §1이 그 옵션을 지운 근거는 제품 논리가 아니라 **출처**였다 — *"프로토타입이 네 번째 옵션
`fitS`(화면)를 삭제했다"*(`:605`). 그 판정은 화면이 중복이라거나 아무도 안 쓴다고 주장한 적이 **없다.**
같은 종류의 증거가 반대 방향을 가리키게 됐으므로, 판정도 같은 방향으로 간다.

### 1. E-27 §1의 네 행 중 **둘**을 뒤집는다. 나머지 둘은 그대로 선다

| E-27 §1의 행 | E-44 |
|---|---|
| **UI** — *"뷰어 상단 바의 맞춤 `.seg`는 **너비 · 높이 · 원본** 세 개다"*(`:610`) | **뒤집는다.** 네 개다 — **너비 · 높이 · 화면 · 원본**. **화면이 셋째**이고, 아이콘은 lucide **`Maximize`**다(`features/viewer/ViewerTopBar.tsx`의 `FIT_OPTIONS`. 나머지 셋은 `MoveHorizontal` / `MoveVertical` / `Image`) |
| **기존 데이터** — *"`contain`으로 저장된 책은 **'높이'로 열린다**"*(`:612`) | **뒤집는다.** `store/viewer.ts`의 `openingFit`에서 강제변환을 없앤다. `contain`으로 저장된 책은 **`contain`으로 열린다** |
| **계약** — *"`arch-backend.md` §7은 바뀌지 않는다"*(`:611`) | **그대로.** 이 판정도 §7을 건드리지 않는다 |
| **기하** — *"`fit.ts`의 `contain` 기하는 그대로 두고 그대로 테스트한다 … 사라진 것은 도달 경로지 계산이 아니다"*(`:613`) | **그대로.** 새로 유도할 기하가 없다 |

**아래 두 행이 이 판정을 싸게 만든 것이고, 그것은 E-27이 의도한 것이다.** 계약 쪽은
`arch-backend.md` `:407`·`:726`·`:1559`가 네 값을 내내 적고 있었고
`internal/httpapi/api_test.go:832-846`이 `PUT /api/books/{id}/prefs`에 `{"fit_mode":"contain"}` →
**200**을 계속 단언해 왔다. 기하 쪽은 `web/src/features/viewer/fit.test.ts:185,201,210,225,247`이
`contain`을 계속 재고 있었다. **되살릴 것은 없고 다시 이어 붙일 것만 있다** — 제품 코드에서 움직이는
자리는 `FIT_OPTIONS`의 항목 하나와 `openingFit`의 강제변환 한 줄, **둘뿐이다.**

**셋째라는 위치는 실측이고, 저장소의 사본들과 어긋난다 — 어긋나는 쪽이 낡은 것이다.** 근거는
2026-08-09에 라이브 디자인 프로젝트에서 직접 받은 `만화방 v2 soft.dc.html`이고, 그 맞춤 `.seg`는
`isFitW · isFitH · **isFitS** · isFitO`를 낸다. **화면은 원래 넷째였다** — `docs/ui-html/…프로토타입.zip`
(2026-07-28)의 세 파일과 `docs/ui-shots/viewer-overlay-visible-1440.png`, `design.md` 화면 3은 전부
`너비 · 높이 · 원본 · 화면`이고, 그것이 E-27 이전의 배치다. 즉 사용자는 옵션을 되돌리면서 **자리도
옮겼고**, 저장소의 사본은 이제 두 번 낡았다(옵션이 없던 것으로 한 번, 자리로 또 한 번).
**순서는 장식이 아니라 키보드 매핑이다.** `Seg`에는 keydown 핸들러가 **하나도 없다** — 옵션들이
`name`을 공유하는 진짜 라디오 그룹이라(`components/ds/Seg.tsx:57-61`, 의도는 `:8-9`에 적혀 있다)
탭 스톱 하나와 ←/→ 순회가 **브라우저에서 온다.** 그래서 배열 순서가 곧 키 순서다.
캡처를 보고 넷째로 되돌리는 것은 판정 없이 키 매핑을 바꾸는 일이다.
**그리고 그 순회는 이 저장소의 어느 티어도 시험한 적이 없다**(15세션차 리뷰가 확인) — 네 번째
라디오가 키보드로 닿지 않아도 게이트는 전부 초록이다. 이 판정이 넓힌 공백이므로 같은 라운드에서 닫는다.

### 2. 강제변환은 컨트롤 부재의 **따름정리**였다. 전제가 사라지면 정리도 사라진다

E-27이 강제변환을 넣은 이유는 `contain`이라는 값에 대한 판단이 **아니었다.** 그 판정이 스스로 적은
이유는 이것 하나다: *"컨트롤만 지우면 `contain`으로 저장된 독자는 **자기가 어느 맞춤에 있는지 볼 수도
없고 거기서 빠져나올 수도 없다** — 어떤 라디오도 선택돼 있지 않은 세그먼트를 보게 된다"*(`:615-616`).
컨트롤이 돌아오면 그 문장은 주어를 잃는다. 라디오는 켜져 보이고, 나가려면 옆의 셋 중 하나를 누르면 된다.

**남겨 두는 쪽이 이제 결함이다.** 화면 버튼이 눌리고 저장까지 되는데 다시 열면 높이로 열리는 상태 —
제품이 독자가 방금 저장한 설정을 조용히 무시하는 상태가 된다. E-27이 막으려던 것과 같은 종류의
"보이는 것과 실제가 다르다"이고, 방향만 반대다.

### 3. PRD 개정 — FR-VWR-005의 **두 번째** 개정이고, 현재는 이쪽이다

E-27 §1은 스스로 *"이것은 패치가 아니라 **PRD 개정**이다"*(`:606`)라고 적었다. 되돌리는 것도 같은 값을
치른다. **`docs/prd.md` FR-VWR-005는 다시 네 종이다** — 너비 맞춤 · 높이 맞춤 · **화면 맞춤** · 원본 크기,
우선순위 `필수`는 그대로. 그 줄과 `HANDOFF.md` §3의 우선순위 목록은 **E-27 → E-44** 순서로 이력을 달고
있어야 한다. 한 요구사항이 두 번 개정된 이상, **어느 쪽이 현재인지가 그 줄 자체에서 읽혀야 한다.**

**E-27이 틀렸다고 적지 않는다.** 가진 증거에 대해 옳았고, 계약과 기하를 일부러 남겨 이 문을 닫지
않았다 — 그 두 행이 없었다면 이 판정은 스키마와 기하를 다시 유도하는 일이었을 것이다. 바뀐 것은
판정의 품질이 아니라 그 아래의 사실이다. E-26이 D-33 / E-3에 대해 적은 문장과 같은 모양이다 —
*"Neither was wrong on the evidence it had"*(`:408`).

### 4. 이 판정이 바꾸지 않는 것

- **설정 화면.** 애초에 맞춤 컨트롤이 없다 — `web/src/features/overlays/ReadDefaultsPanel.tsx`는
  읽기 방향 · 표시 모드 · 프리페치 · 테마 넷만 낸다. E-27의 *"설정 화면에는 애초에 맞춤 컨트롤이 없어
  변경 없음"*(`:610`)은 지금도 그대로 참이다.
- **`arch-backend.md` §7.** `:407`·`:726`·`:1559`가 이미 네 값을 적고 있고 한 번도 줄어든 적이 없다.
  **이 파일은 한 줄도 고치지 않는다.**
- **기본 맞춤은 `height`다** — C-13 / 개정 **A-2**, `store/viewer.ts`의 `DEFAULT_FIT`. 옵션이 넷이
  됐다고 기본값이 움직이지 않는다.
- **Go 계층 전부.** 골든 픽스처, 마이그레이션, `contractcheck`, `internal/**` — **변경 0건.**
- **C-2.** 와이어 값은 `contain`이고 `screen`은 제품 어디에도 없다. `api_test.go:832-846`이 `screen`에
  대해 **400**을 단언하며 그것을 지킨다. 프로토타입의 식별자 `fitS`/`screen`은 이번에도 들어오지
  않는다 — 돌아오는 것은 **라벨과 도달 경로**지 이름이 아니다.

### 5. 검사 — 뒤집힌 두 행에는 뒤집힌 검사가 필요하다

5세션차의 뮤테이션 기록에 *"`contain` 강제변환을 없애면 1건 빨감"* 이 있다(`HANDOFF.md` §4.7).
**그 뮤테이션이 이제 정답이므로 그 단언은 반대 방향으로 다시 서야 한다** — `openingFit('contain')`이
`'contain'`이라는 것. 강제변환을 지우고 그 테스트만 지우면 이 판정을 지키는 것이 아무것도 남지 않는다.

컨트롤 쪽은 §6.5의 모양을 피할 것: **옵션이 넷이라는 사실은 스토어가 아니라 화면에서 단언해야 한다.**
`FIT_OPTIONS`에 항목을 넣고도 그 세그를 렌더하지 않는 화면은 스토어 테스트를 전부 통과한다 —
E-33 §2가 씨앗에 대해 겪은 그것이다.

## E-45 — `파일이 변경되었습니다`에 수명을 준다. 그리고 진행률 쓰기는 그 알림의 근거를 지우지 않는다 (사용자, 2026-08-10) — BINDING

**출처.** 15세션차가 항목 `r`을 실측했고, 16세션차 시작 시점에 사용자가 *"수명 판정 + 저장 계층 둘 다"*
를 지시했다. 인수인계의 옛 설명 *"알림이 사실상 뜨지 않는다"* 는 **틀렸다** — 알림은 **약 1초, 딱 한 번**
뜨고 그 뒤 **영구히** 안 뜬다. 실측: GET `stale:true` → PUT 응답 `stale:false` → GET `stale:false`,
기록된 `page_count` **99 → 3**.

**이 판정은 계약을 뒤집지 않는다. 비어 있던 칸을 처음 채운다.** `docs/prd.md:166`의 FR-VWR-009는
*"마지막으로 읽은 페이지를 자동 저장하고, 재진입 시 해당 페이지에서 재개해야 한다"* 뿐이고 알림을 한
글자도 규정하지 않는다. `arch-backend.md:1596-1597`은 *"the UI **may** warn"* 이라고 허가만 하고,
`ui-spec.md:1496-1503`은 **배치만** 정하며(크롬 있을 때 같은 컬럼의 행, 없을 때 `top:56px` 오버레이),
`impl-plan.md:687`은 *"a one-line 힌트"* 라고만 적는다. **네 문서 중 어느 것도 이 알림이 얼마나
오래 떠 있어야 하는지 말한 적이 없다.** 그 공백이 곧 결함의 서식지였다.

### 1. 수명 — **3400 ms, 진입당 한 번.** 여는 힌트와 **같은 계약**이다

뷰어에는 한 줄 알림이 둘 있다. 하나(여는 힌트)에는 쓰인 수명이 있고 하나(변경 알림)에는 없다.
같은 화면의 같은 형태에 규칙이 둘일 이유가 없으므로, **있는 쪽을 없는 쪽에 그대로 적용한다.**

`ui-spec.md:1300`이 여는 힌트에 대해 적은 것: *"it is **timed, not dismissible** — **3400 ms**
(`CHROME_HINT_MS`, `store/viewer.ts:31`) — because a hint that has to be closed is a second thing to
learn"*, 그리고 `:1301-1303` *"armed **once per entry**"*, 다음 권은 진입이 아니라 **연속**(E-28 §3).

**변경 알림도 같다:** 타이머로 사라지고, 닫기 버튼은 없다. ~~그리고 **책 진입당 한 번** 무장된다.
연속(같은 화면에서 다음 권으로 넘어가는 것)은 진입이 아니다 — `store/viewer.ts:254`의 `continuing`
판정을 **그대로 재사용한다.** 새 판정 기준을 만들지 않는다.~~

> **REVISION 2026-08-10 — 위 두 문장은 틀렸다. 무장 단위는 진입이 아니라 책이다.**
> *(같은 날 교차 리뷰가 찾았다. 취소선 부분이 원문이고, 아래가 현재다.)*
>
> **두 알림은 서로 다른 것을 묻는다.** 여는 힌트는 *"이 독자에게 이미 인사했는가"* 이고, 그래서
> 다음 권으로 이어지는 것이 옳다(E-28 §3). **변경 알림은 *"이 파일이 바뀌었는가"* 이고, 다음 권은
> 다른 파일이다.** 같은 기준을 쓸 수 없다. *"새 판정 기준을 만들지 않는다"* 는 원문의 절약이
> 여기서는 **두 결함을 동시에 만들었다.**
>
> 1. **승인이 엉뚱한 책으로 나간다.** `open()`이 `continuing`일 때 `clearStale()`을 부르지 않으므로
>    1권에서 무장된 타이머가 2권에서도 살아 있다가 `staleSeen`을 세우고, 화면의 승인 이펙트는 그것을
>    **지금의 `bookId`(=2권)** 로 승인한다(`useProgressSync`가 현재 권에 묶여 있다).
>    **2권의 기준선이, 독자가 본 적도 없는 경고에 대해 소각된다** — E-45 §2가 막으려던 그 파괴가
>    다른 책에서 재생산된다. 평범한 경로다: 1권 재개 → 경고 → 3.4초 안에 `다음 권 읽기`.
>    실측된 PUT: `{"bid":"nextbook…","body":{"page":1,"stale_seen":true}}`.
> 2. **정작 2권이 변경된 책이어도 경고가 안 뜬다.** 연속을 "진입이 아님"으로 친 결과다.
>
> **그러므로 stale 래치는 책마다 다시 평가한다.** `open()`은 `continuing` 여부와 **무관하게**
> 이전 책의 stale 타이머를 지우고 새 책의 `stale`로 다시 무장한다. 여는 힌트의 `continuing` 처리는
> **그대로 둔다** — 그 알림에는 원래 맞는 기준이었다.
>
> **집안 패턴도 다른 쪽이 맞았다.** §1이 인용한 둘 중 옳은 것은 `continuing`이 아니라
> **`ViewerPage.tsx:264`의 `openedRef`** — 불리언 래치가 아니라 **"마지막으로 연 `bookId`" 값 래치**이고,
> `bookId`가 바뀌면 비교가 자동으로 실패해 **책당 한 번이 공짜로 따라온다.**
>
> **그리고 승인은 무장된 책에 묶인다.** 래치 옆에 그때의 `bookId`를 함께 들고, 승인은
> `staleSeen && staleBookId === bookId`일 때만 나간다. 위 수정만으로도 타이머가 남의 책에서 발화할 수
> 없게 되지만, **그것은 두 파일이 협력해야 성립하는 불변식이고 이 판정은 그 불변식을 한 자리에서
> 단언할 수 있기를 요구한다.** 승인이 어느 책에 대한 것인지는 승인 자신이 알아야 한다.

**수명은 파생값이 아니라 상태여야 한다.** 지금 `ViewerPage.tsx:715`의 `stale`은
`detail?.progress?.stale === true`, 즉 React Query 캐시의 **매 렌더 파생값**이다. 그래서
`useSaveProgress`의 `onSuccess`(`queries.ts:436-438`)가 PUT 응답의 `progress` 객체로 캐시를 통째로
덮는 순간 알림이 언마운트된다. **현재의 "약 1초"는 설계된 수명이 아니라 저장 경로의 부작용이다.**
`hintVisible`이 스토어 상태라 서버 데이터와 무관하게 사는 것과 대조된다(`store/viewer.ts:92`).
그러므로 **stale을 래치된 상태로 승격한다** — 모듈 스코프 타이머 + `clear` 헬퍼 + `dismiss` 액션,
`:173`·`:198-203`·`:397-400`과 같은 모양으로.

**`role="status"`를 붙인다.** 여는 힌트에는 있고(`ViewerPage.tsx:824`) 이 알림에는 없다(`:874`).
스스로 사라지는 알림에 라이브 리전이 없으면 스크린리더 사용자에게는 **수명이 0**이다.

### 2. 저장 — **기준선은 승인 없이 덮이지 않는다.** 파괴 지점은 두 줄이다

| 줄 | 지금 | E-45 |
|---|---|---|
| `internal/httpapi/progress.go:57` | 서버가 **인덱스의 현재** `page_count`를 넘긴다. 클라이언트는 이 값을 보낼 수 없다(`progressUpdateBody`는 `page`/`completed` 둘뿐, `DisallowUnknownFields`) | **그대로 넘긴다** — 클램프와 완료 판정에는 현재 길이가 맞다 |
| `internal/userdata/progress.go:132` | `page_count = excluded.page_count` — 매 쓰기가 기준선을 현재값으로 리셋한다 | **승인이 실린 쓰기에서만** 덮는다 |

**이 파일은 "덮지 않는 컬럼"을 이미 안다.** 같은 UPSERT에서 `started_at`은 일부러 갱신하지
않는다(`progress.go:102`). `page_count`도 같은 종류의 컬럼이었어야 했다.

**문서의 의도도 처음부터 기준선이었다.** `arch-backend.md:505`(§3.4): *"it is why `progress` also
stores `page_count` **so the UI can show a stale-progress hint if the count changed**"*, 그리고
`:2852`(§12.2)가 위험 완화책으로 같은 것을 적는다. **구현이 그 기준선을 매 쓰기마다 지우고 있었다.**

**승인의 모양 — `stale_seen`.** `progressUpdateBody`(`dto.go:516-522`)에 선택 필드 하나를 더한다:

```go
type progressUpdateBody struct {
	Page      *int  `json:"page"`
	Completed *bool `json:"completed"`
	StaleSeen *bool `json:"stale_seen"` // 독자가 변경 알림을 보았다 ⇒ 기준선을 현재 길이로 다시 잡는다
}
```

클라이언트는 **알림이 수명을 다 채웠을 때만** `true`를 보낸다. 페이지를 넘겼다는 것은 승인이 아니다 —
`useProgressSync.ts:48-51`의 자동 쓰기는 독자가 아무것도 하지 않아도 나가기 때문이다.
**독자가 1초 만에 탭을 닫으면 승인은 나가지 않고, 기준선이 살아남아 다음 진입에서 다시 경고한다.**
그것이 옳은 결말이다.

**암묵적 승인을 쓰지 않는 이유.** "페이지가 실제로 움직였으면 승인으로 친다" 같은 휴리스틱은 이 저장소가
반복해서 대가를 치른 §6.5의 모양이다 — 검사도 계약도 **알림이 보였는지**가 아니라 **그 옆의 무언가**를
보게 된다. 승인은 승인이라고 말하는 필드로 실린다.

**승인은 길이를 아는 경우에만 기준선을 옮긴다 — `page_count > 0`일 때만.**
*(2026-08-10 교차 리뷰가 찾은 구멍. 위 문단만으로는 이 경로가 열려 있었다.)*

책이 깨지면 스캐너가 인덱스 행을 `status='error', page_count=0`으로 둔다
(`internal/scanner/scanner.go:1157-1165`). 기록이 99인 독자에게 `isStale(99, 0)`은 **true**이므로
경고가 뜬다. 그런데 그 승인이 현재 길이를 무조건 기록하면 **기준선이 0이 되고**, `isStale(0, n)`은
**모든 `n`에 대해 false**다(§3의 "기록된 0은 stale이 아니다"). **책이 고쳐져 99쪽으로 돌아와도 경고는
영영 뜨지 않는다.** 실측: `index length → 0` 에서 `stale=true` → 승인 → `repaired to 7`에서도
`page_count=0 stale=false`. 회복 수단은 `DELETE /progress`나 임포트뿐이다.

**이것은 E-45가 고친 결함과 같은 종류다 — 쓰기가 자기 경고의 근거를 지운다.** 범위만 좁다.

**그러므로 승인은 `page_count > 0`일 때만 기준선을 옮긴다.** 알 수 없는 길이는 승인할 수 없다 —
독자가 본 것은 "파일이 바뀌었다"이지 "이 책은 이제 0쪽이다"가 아니다. 깨진 동안에는 승인이 붙지 않고,
고쳐지면 그때 옛 기준선(99)과 새 길이가 정직하게 비교된다. **와이어의 `page_count = 0`이 "길이 미상"
(arch §4.11) 하나만 뜻하도록 지키는 일이기도 하다** — 승인이 0을 쓸 수 있으면 그 값이 "독자가 길이 0을
승인함"이라는 둘째 뜻을 겸하게 되고, `arch-backend.md:1602`의 한 줄 주석은 그 상태를 설명하지 못한다.

**그리고 그 위에, 뿌리를 끊는다 — `isStale`은 대칭이다. 어느 쪽이든 0이면 stale이 아니다.**

두 리뷰가 같은 구멍의 양쪽 끝을 각각 찾았다: 서버 쪽은 *"승인이 기준선을 0으로 만든다"*, 화면 쪽은
*"깨진 책이 진입할 때마다 영원히 경고하고 승인은 원리적으로 불가능하다"*(`progressReady`가
`pageCount > 0`을 요구하므로 진행률 훅 자체가 꺼져 있다). **둘 다 증상이고, 원인은 하나다 —
`isStale(99, 0)`이 true인 것.**

**`isStale`의 주석이 이미 답을 적어 두고 있었다. 한쪽에만 적용했을 뿐이다.**
`convert.go:129-133`은 기록된 0에 대해 이렇게 말한다 — *"A recorded 0 … means the book had no known
length … and calling that 'the file changed' would **put a warning on the screen for a condition the user
cannot act on**"*. **깨진 책이 정확히 그 조건이다.** 그 화면은 이미 *"열 수 없는 파일"* 을 말하고 있고,
독자에게는 재개할 자리조차 없다. 거기에 *"저장된 자리가 옮겨졌을 수 있다"* 를 얹는 것은
**그 주석이 금지한 바로 그 일**이다.

**그러므로 `isStale`은 `recorded == 0 || current == 0`이면 false다.** 오염 판정은 **두 길이를 다 알 때만**
성립한다. 이 하나로 위의 두 증상이 함께 사라진다 — 경고가 안 뜨므로 승인도 나갈 일이 없고, 책이
7쪽으로 복구되면 그때 `isStale(99, 7)`이 true가 되어 정직하게 경고한다. **승인의 `page_count > 0`
게이팅은 그래도 남긴다** — 손으로 만든 API 호출은 화면을 거치지 않으므로, 계약이 스스로를 지켜야 한다.

**계약 영향.** `arch-backend.md`의 §7.3 `stale` 주석과 §3.6 DDL 주석이 "현재 0"의 경우를 말하도록
개정한다(`A-14`에 포함). **골든은 여전히 변경 0건** — 36개 중 `stale: true`가 하나도 없고, 이 변경은
true를 false로 바꾸는 방향뿐이다.

### 3. 이 판정이 바꾸지 않는 것

- **`isStale`(`convert.go:134-139`).** 판정 기준은 그대로다 — 기록된 길이 ≠ 현재 길이. 기록된 0은
  여전히 stale이 아니다(`status != "ok"` 책, arch §4.11). **고치는 것은 기준의 정의가 아니라 기준선의 수명이다.**
- **스키마.** 컬럼을 더하지 않는다. `arch-backend.md:834-838`(§3.6 규칙 8)이 마이그레이션 rung을
  `CREATE TABLE/INDEX IF NOT EXISTS`로만 제한하는데, **이 판정은 그 규칙을 건드릴 필요가 없다.**
  `schemaVersion`은 2에 머문다.
- **클램프와 자동 완료.** `[1, page_count]` 클램프와 `page === page_count ⇒ completed`(FR-VWR-012,
  arch §7.6)는 **인덱스의 현재 길이**로 계속 계산한다. 독자는 190쪽짜리가 된 파일의 190쪽에 갈 수 있어야
  한다. 보존되는 것은 **기록되는 컬럼 하나**지 계산에 쓰는 값이 아니다.
- **임포트(`export.go:161-172`).** 여기의 `excluded.page_count`는 인덱스가 아니라 **내보낸 파일이
  실어 온 기준선**이다(`ExportItem`, `export.go:22-33`). 이미 옳으므로 **한 줄도 고치지 않는다.**
  같은 모양의 SQL이라는 이유로 함께 고치지 말 것.
- **E-27의 배치 판정.** stale은 크롬에 게이팅되지 않는다(`decisions.md:637-638`). 수명이 생겨도
  크롬 가시성과는 여전히 무관하다.
- **골든 픽스처.** `progress.json`이 나오는 시나리오는 길이가 안 바뀐 책이라 `stale`은 계속 `false`다.
  **36개 골든 중 변경되는 것은 없다.**

### 4. 검사 — 지금 이 결함을 지키는 검사가 하나도 없다. 그중 하나는 이름으로 지킨다고 말한다

| 티어 | 지금 |
|---|---|
| Go 단위 | `api_test.go:782-793` `TestProgress_staleWhenTheIndexLengthMoved` — **순수 함수 `isStale`만 호출하고 HTTP를 한 번도 거치지 않는다.** 그래서 PUT이 기준선을 지우는 것을 원리적으로 못 본다 |
| 골든 | 36개 중 `stale: true`인 것이 **0건** |
| `contractcheck` | 요청 바디를 **의도적으로 검사하지 않는다**(`tools/contractcheck/main.go:48-53`). `stale_seen`은 이 검사가 볼 수 없는 자리에 있다 — 알고 넣는다 |
| vitest | `ViewerPage.test.tsx:1663` `'warns **once** when the recorded progress no longer matches the file'` — **이름이 once라고 말하지만 `getByText`가 있다는 것만 단언한다.** 타이머도, 사라짐도, 재진입도 재지 않는다. 1초 디바운스가 끝나기 전에 단언이 끝나서 통과한다 |
| e2e | `web/e2e/` 전체에서 이 알림을 단언하는 것이 **0건** |

**그러므로 이 판정은 다음 넷을 함께 요구한다.**

1. **Go 핸들러 테스트** — 인덱스 길이를 움직인 뒤 PUT을 보내고, 응답과 그 다음 GET이 **여전히
   `stale:true`** 인 것. 그리고 `stale_seen:true`를 보낸 뒤에야 `false`가 되는 것. 순수 함수가 아니라
   **HTTP를 지나야 한다.**
2. **vitest** — 가짜 타이머로 **3400 ms**를 실제로 지나 보내고 사라지는 것, 그 전에는 PUT 성공이
   캐시를 덮어도 **살아남는** 것, 재진입에서 다시 뜨지 않는 것. `:1663`의 이름값을 그 테스트가 갚는다.
3. **e2e — 그리고 이것이 `stale_seen` 이음매를 지키는 **유일한** 검사다.** 여는 힌트의
   `09-viewer-chrome.spec.ts:540-575`가 본이다. 거기에는 `CHROME_HINT_MS` 미러 상수(`:76`)와 하한 근거
   `HINT_FLOOR_MS`(`:90-97`)가 이미 있다. **같은 모양으로 세운다.**

   > **왜 유일한가 (2026-08-10 교차 리뷰).** `contractcheck`는 요청 바디를 안 보고, Go 테스트는
   > *"서버가 `stale_seen`을 받는다"* 만, vitest는 *"클라이언트가 `stale_seen`을 보낸다"* 만 고정한다.
   > **둘을 비교하는 것이 없다.** Go 쪽 태그를 `staleSeen`으로 개명하고 `api_test.go`를 같이 고치면
   > **다섯 게이트가 전부 초록**인데, 실제 승인 PUT은 `DisallowUnknownFields`(`params.go:108`)에 걸려
   > **400**이 되고 경고는 영원히 안 사라진다. 반대 방향(TS가 필드를 조용히 누락)은 200이 나와서 더
   > 조용하다. **양쪽을 각각 지키는 검사 둘이 있다는 것은 이음매를 지킨다는 뜻이 아니다** — §6.5의
   > 그 행 그대로다. 그러므로 이 e2e는 "알림이 뜬다"만이 아니라 **승인이 실제로 먹혔는지**(수명 뒤
   > 서버가 `stale:false`를 준다)를 단언해야 한다. 그것이 이음매 검사다.
4. **뮤테이션** — `page_count` 보존을 되돌리면 위 1이 빨개져야 하고, 래치를 되돌리면 위 2가 빨개져야 한다.
   **되돌렸는데 초록이면 그 테스트는 이 판정을 지키지 않는 것이다.**

### 5. 문서 개정 — `A-14`

- **`arch-backend.md:710-711`(§3.6 DDL 주석)의 `-- as of the last write`.** 이 문구는 **현재 구현과
  문자적으로 일치하므로**, 고치지 않으면 문서가 결함을 계속 승인한다. `-- as of the last acknowledged
  write` 쪽으로 간다. **같은 문구가 §7.3에도 한 번 더 있다** — `:1593`의
  `// as recorded when progress was written`. 두 곳 다 고친다. 한 곳만 고치면 낡은 사본이 남아
  다음 세션이 그것을 근거로 쓴다.
- **`arch-backend.md:2221-2237`(§7.6)** — `ProgressUpdate`에 `stale_seen?: boolean`과 그 의미,
  그리고 "승인 없는 쓰기는 `page_count`를 보존한다"는 저장 규칙을 명시한다.
- **`ui-spec.md:1496-1503`** — 배치 문단 아래에 수명 문단을 `:1300`과 **같은 모양**으로 붙인다.
- `docs/prd.md`는 **고치지 않는다.** FR-VWR-009는 이어보기 요구사항이고, 이 알림은 그 요구사항의
  구현 세부다. PRD 줄을 늘리는 것은 E-44가 FR-VWR-005에 한 것과 달리 여기서는 필요하지 않다.

### 6. 따름정리 — **`progress.page_count`는 분모가 아니다.** 겸직이 드러났으므로 갈라놓는다

**16세션차 구현 중에 발견됐고, 사용자가 같은 라운드에서 고치라고 지시했다.**

`progress.page_count`는 두 일을 겸하고 있었다:

1. **오염 감지의 기준선** — `isStale`이 현재 길이와 비교하는 값.
2. **"얼마나 왔나"의 분모** — 화면이 `last_page / page_count`로 비율과 카운터를 만드는 값.

**E-45 §2 이전에는 이 겸직이 보이지 않았다.** 매 쓰기가 기준선을 현재 길이로 리셋했으므로 두 값이 항상
같았기 때문이다. 기준선을 보존하는 순간 둘이 갈라지고, **분모 자리에 옛 길이가 들어간다.**

**분모는 인덱스의 현재 길이여야 한다.** 파일이 10쪽에서 190쪽으로 늘었고 독자가 10쪽까지 읽었다면
그는 100%가 아니라 **5%** 다. 반대로 190쪽이 10쪽으로 줄어 독자가 10쪽으로 클램프됐다면 그는 100%다.
**두 방향 모두 현재 길이가 옳은 답을 준다.** 옛 길이는 어느 쪽에서도 옳지 않다.

| 자리 | 지금 | E-45 |
|---|---|---|
| `web/src/features/series/volume.ts:80-86` `volumeProgressRatio` | `progress.last_page / progress.page_count` | 분모를 **`book.page_count`** 로. 이 함수는 **이미 `book: BookSummary`를 받는다** — 인자를 늘릴 필요가 없다 |
| `web/src/features/library/ContinueCard.tsx:44` | `const total = item.progress.page_count` | `item.book.page_count`. `ContinueItem.book`은 `BookSummary`다(`types.ts:481`) |
| `web/src/features/overlays/CommandPalette.tsx:97` | `formatContinueCounter(item.progress.last_page, item.progress.page_count)` | 같은 자리에 `item.book.page_count` |

**`Math.min(1, …)` 클램프가 이미 있어서 터지지는 않았다**(`volume.ts:85`). 그래서 이것은 크래시가 아니라
**조용히 틀린 숫자**였고, 기준선이 리셋되던 동안에는 우연히 옳았다. §6.5의 그 모양이다 — 검사도 화면도
"분모가 무엇인가"를 물은 적이 없다.

**계약은 바뀌지 않는다.** `Progress.page_count`는 와이어에 그대로 남고 의미도 그대로다(승인된 쓰기
시점의 기록된 길이). 바뀌는 것은 **화면이 어느 값을 분모로 고르는가**뿐이다.

**검사.** `volume.test.ts:85`는 `42/187`을 기대하는데 픽스처의 책 길이와 기록된 길이가 **둘 다 187**이라
분모를 바꿔도 통과한다 — **그 테스트는 이 구분을 지키지 못한다.** 둘이 **다른** 픽스처를 세워
현재 길이 쪽이 나오는 것을 단언해야 한다.

**따름정리의 따름정리 — `완독`이라는 낱말은 비율이 아니라 `completed`를 따른다.**
*(2026-08-10 교차 리뷰가 찾았다. §6의 분모 교정이 새로 도달 가능하게 만든 상태다.)*

190쪽이 10쪽으로 줄고 독자가 10쪽으로 클램프되면 비율은 **1.0**이 된다 — §6이 옳다고 판정한 값이다.
그런데 그 1.0이 **낱말**까지 끌고 간다: `volumeStateLabel`이 **`완독`** 을 내고, `VolumeRow.tsx:246`의
`isTerminalState('완독')`이 참이 되어 **터미널 상태 배지**로 그려지며 진행바가 `tone='done'`이 된다.
같은 행의 버튼은 여전히 **`읽음 표시`** 다(`progress.completed`가 `false`이므로). 그리드 쪽은 또 다르다 —
`VolumeTile`은 `volumeTone`이 `started`라 **꽉 찬 진행바**를 그리는데, **진짜 완독 볼륨에는 바가 아예
없다**(`:115`). 한 책이 리스트에서는 "완독", 그리드에서는 "읽는 중", 버튼으로는 "아직 안 읽음"이 된다.

**§6은 비율만 판정했고 낱말·색조·컨트롤의 정합은 말한 적이 없다.** 이것은 **E-12**가 겨냥한
"상태와 액션을 혼동시키지 말 것"이다.

**그러므로: `completed`가 거짓인 책은 어떤 표면에서도 `완독`으로 읽히지 않는다.** 비율 1.0은 그대로
두되(정직한 값이다) 터미널 낱말과 터미널 배지는 `progress.completed`에만 반응한다. 셋이 —
**라벨 · 색조 · 버튼** — 한 화면에서 서로 모순되지 않는 것이 이 판정이 요구하는 불변식이고,
`VolumeRow`와 `VolumeTile` **양쪽에서** 단언되어야 한다.

**새 테스트가 이 어긋남을 침묵으로 승인했다.** `volume.test.ts:126-133`은 `완독`만 단언하고 tone은
단언하지 않는다 — **바로 위 두 케이스에서는 tone을 단언하는데 여기만 빠졌다.** 검사가 결함을 통과시킨
것이 아니라, 검사가 결함을 **기록**한 것이다.

## E-46 — **서고 스킨을 전면 채택한다.** 제품명은 `석교만화방`, 서체는 명조, 인주는 액센트이자 마커다 (사용자, 2026-08-21) — BINDING

**출처.** 사용자가 Claude Design 프로젝트의 `만화방 v3 서고.dc.html`을 지목하며 *"이 디자인을 반영해
주세요. 오직 디자인만 반영해주세여. 기능은 현재 구현을 그대로 사용하여 주세요"* 라고 지시했고, 이어서
폰트(고운바탕 Regular/Bold)와 제품명(`석교만화방`)을 지정했다. 다크 램프의 처리는 그 자리에서 물어
**"어두운 종이로 새로 유도"** 로 판정받았다.

**이 판정은 E-32를 대체한다 — 폐기가 아니라 색과 서체에 한해서다.** E-32가 세운 것 중 살아남는 것이
많다: 컨트롤이 **절대값**이라는 E-42 §2, 그림자가 테마가 아니라 **표면**을 따른다는 규칙, 램프가
절대 밝기 척도라는 것, 그리고 *"프로토타입과 측정이 어긋나면 측정이 이긴다"* 는 E-32 §4의 관행.
바뀌는 것은 팔레트·서체·기하, 그리고 아래 §1의 한 가지 되돌림이다.

### 1. `--color-hot`은 이제 액센트 **자신**이다 — E-32 §1을 의도적으로 뒤집는다

E-32 §1은 둘을 떼어 놓았고 `tokens.test.ts`는 *"같아지는 순간 브랜드 레드가 되돌아온 것"* 이라며
**분리를 단언**했다. 근거는 그 팔레트의 사정이었다: 액센트가 짙은 청록이고 마커가 은퇴한 브랜드 레드
`#EC3013`이었으므로, 둘이 같다는 것은 빨강이 다시 브랜드 색으로 새어 들어왔다는 뜻일 수밖에 없었다.

서고 스킨에는 빨강이 **하나**고 두 일을 모두 시킨다. 그래서 테스트는 이제 **동일성을 단언**한다 —
바뀐 쪽을 못박아야 다음에 사고로 되돌아가지 않는다. 같은 보호를 반대 방향으로 거는 것이다.

### 2. `--on-hot`이 뒤집힌다. 그리고 E-43의 그레인 면제는 **가독성 근거를 잃는다**

E-43은 `--on-hot`을 순검정으로 못박아야 했다. `#EC3013`은 밝아서 밝은 잉크가 AA에 **닿지도 못했고**
(`#F6F2E9`가 3.76, 순백조차 4.20), 검정이 씻긴 상태에서 겨우 0.23의 여유로 통과했다. 그래서 칩을
바의 그레인 위로 들어 올리는 면제가 **가독성의 유일한 근거**였다.

`#A2382A`에서는 위치가 정확히 반대다. **검정이 2.88 씻김으로 명백히 실패**하고, 실패하던 크림이
**5.62**로 1.12의 여유를 가진다. 그래서:

- `--on-hot`은 `--on-accent`와 **같은 크림**이 된다(마커와 액센트가 한 색이므로 당연한 귀결이다).
- `base.css`의 그레인 면제 규칙은 **남긴다.** 다만 이유가 바뀐다 — 대비가 아니라 **모양**이다.
  낙관은 종이 위에 눌린 인주지 종이의 결 밑에 깔린 것이 아니다. `tokens.test.ts`의 해당 테스트는
  *"씻김이 이 쌍을 AA 아래로 끌지 못한다"* 를 단언하도록 뒤집혔고, 규칙이 왜 남는지를 본문에 적었다.
  **자기 조건이 성립하면 지우라고 스스로 적어 둔 테스트였고, 그 조건이 성립했다.**

### 3. 다크 램프는 **어두운 종이**로 새로 유도했다 — E-32가 쓴 방법 그대로

프로토타입은 `:root` 하나뿐이고 다크 블록이 없다. E-32도 같은 상황에서 *"다크 램프는 새로 유도한다"*
고 판정했으므로 그 방법을 그대로 쓴다: **지면은 라이트의 잉크(`#221E1A`), 잉크는 라이트의 지면
(`#DED5C4`)**, 나머지 의미 토큰을 그 위에 다시 뒤집는다. 램프는 그대로 둔다.

다크를 **없애는 것은 선택지가 아니었다.** 그것은 기능 제거이고, 사용자는 기능을 그대로 두라고 했다.

### 4. 서체 — 고운바탕을 **벤더링한다.** 한글이 처음으로 벤더 서체로 그려진다

프로토타입은 Google Fonts를 부른다. NFR-OPS-001/002가 런타임 외부 의존을 금하고 빌드 단언이
`dist/`에서 폰트 CDN URL을 찾으므로 그 `<link>`는 삭제한다. 대신 사용자가 지정한 저장소에서
고운바탕 Regular/Bold를 받아 서브셋한다.

**크기 예측이 틀렸고, 틀린 방향이 좋았다.** `fonts.css`는 오래도록 *"서브셋한 Pretendard/Noto Sans KR은
1.5–4 MB"* 라며 한글 서체를 벤더링하지 않는 이유로 삼았고, 그 결과 *"크로스플랫폼 타이포그래피 편차"* 를
알려진 이슈로 안고 있었다. 실측: **현대 한글 11,172자 전부 + 라틴 + CJK 문장부호**를 두 굵기에 담아
**888 KB**다. 바이너리는 26.47 MB → **27.19 MB**.

이 스킨에서는 그 차이가 지난 스킨보다 크다. **명조가 곧 디자인**이고, 시스템 산세리프 대체는 조금 다른
서고가 아니라 **다른 제품**이다.

**낙관의 藏은 따로 벤더링한다 — 2,148 바이트.** 고운바탕에는 **한자가 0자**다(서브셋 선택이 아니라
원본이 그렇다). 그대로 두면 CJK 세리프가 없는 기기에서 브랜드 마크가 두부(tofu) 상자가 된다. 한 글자를
위해 한자 서체 전체를 넣지도, 디자이너의 글자를 한글로 슬쩍 바꾸지도 않고, 본명조에서 그 한 글자만 뽑았다.

### 5. 측정이 프로토타입을 이긴 자리 — E-32 §4의 관행대로 적어 둔다

| 자리 | 프로토타입 | 실측 | 채택 |
|---|---|---|---|
| 스크롤바 썸 | neutral-400 | 지면 대비 **1.40** | neutral-500 (거부) |
| `--control-border` | `--color-divider` | 표면 대비 **1.92**, 직전 스킨은 2.32 | `#A5967E`로 직전 수치 유지 |
| ⌘K 칩 잉크 | neutral-600 | 최대 그레인에서 **4.39** (AA 미달) | `--on-control-dim` (6.37) |
| 낙관 색 | `--color-accent` | 라이트 4.33 씻김 / **다크 2.15** | `--accent-text` (6.18 / 6.00) |

마지막 행은 프로토타입이 답한 적 없는 경우다 — 라이트 전용 문서에는 다크의 낙관이 없다.
**e2e 대비 스캐너가 찾았다**(항목 `v`·`ar`, 같은 세션에 처음 선 장치다).

### 6. 이 판정이 만든 결함 셋, 그리고 무엇이 잡았나

전부 이 세션에 고쳤고, **셋 다 화면을 보고는 알 수 없는 것**이었다.

1. **다크에서 `text-ink`가 액센트 채움 위 4.33** (`PageError.tsx`, `ViewerPage.tsx`) — 옛 다크의
   `--ink`는 청록 위에서 통과했다. `--on-accent`가 이 자리를 위해 존재한다. **유닛 티어의 컴포넌트
   스캐너가 잡았다.**
2. **낙관이 다크에서 2.15** — 위 §5. **e2e 대비 스캐너가 잡았다.**
3. **藏 서브셋이 CSP에 막혀 로드되지 않았다.** Vite가 2,148바이트 파일을 `data:` URI로 인라인했고
   arch §8.4의 `default-src 'self'`가 그것을 거부한다. 화면에는 藏이 **보였다** — 시스템 본명조가
   대신 그렸을 뿐이고, 정확히 벤더링으로 막으려던 실패가 조용히 성립해 있었다. **e2e의 콘솔 가드가
   잡았다.** `vite.config.ts`에 `assetsInlineLimit: 0`.

### 7. 팔레트 다음 — 스킨이 요구하는 **표시**들, 그리고 비켜 간 두 자리

§1–§6은 색·서체·기하를 옮겼다. 프로토타입이 그리는 **표시(mark)** 는 그 위에 따로 온다. 사용자가
`이어보기 각 만화카드의 배경`, `도장처럼 보이는 완도 표시`, `읽은부분 표시(예: 10/214p)`,
`늘어진 리분으로 책의 읽은 부분을 표시하는 방법`을 지목했고, 같은 문장에서 상단 바의 정렬·보기
컨트롤을 **오른쪽 정렬**로 옮겨 달라고 했다. 셋 다 `ui-spec.md` §4.2 / §4.3 / §4.4 / §4.5에
개정으로 적혀 있다. 요지만:

- **완독은 이름표가 아니라 낙관이다** — `DoneSeal`. 完讀 두 글자를 위해 본명조에서 3,360바이트를
  더 뽑았다(藏과 같은 이유·같은 방법, `unicode-range`). **접근성 이름은 한글 `완독`** 그대로다:
  한자는 `aria-hidden`이고 카탈로그 낱말이 DOM에 남아 있으므로, 한자를 모르는 독자만 읽을 수 있는
  것은 제품 어디에도 없다.
- **진행률은 커버 발치의 레일이 아니라 위에서 늘어진 갈피다** — `ReadRibbon`. 모양만 바뀌고
  **정보는 그대로**다: `role="progressbar"`와 같은 `aria-valuenow`를 계속 낸다. 그래서 매트
  바깥에 그린다 — 카드 상자에 `overflow:hidden`이 있으면 위로 넘긴 4px이 잘린다.
- **이어보기 카드는 서류철의 한 장이다** — 크라프트 지면, 펀치 구멍, 22px 괘선, 도장 찍힌 쪽수
  (`PageStamp`), 발치의 2px 괘선(`ProgressBar track="rule"`).

**비켜 간 두 자리, 그리고 왜.** 프로토타입 카드는 336px에 커버 52px·좌여백 34px이다. 이 카드는
269px이고, 그 폭은 **E-37이 측정으로 못박았으며** e2e가 브라우저에서 잰다. 커버 96px 역시 *66px에서는
표지 속 제목을 읽을 수 없다*는 측정에 근거한다. 둘 중 하나를 프로토타입에 맞추면 본문 칸이 115px —
두 줄 제목이 들어가지 않는다. 그래서 **폭은 그대로 두고 좌여백만 12→22**로 열어 구멍을 놓았고,
본문 칸은 137→127px이 되었다. 프로토타입과 측정이 어긋나면 측정이 이긴다는 E-32 §4의 관행 그대로다.

---

## E-47 — **시리즈 진행률은 읽은 쪽 수로 센다.** 완독한 권 수가 아니다 (사용자, 2026-08-21) — BINDING

**출처.** E-46의 갈피(`ReadRibbon`)를 붙이고 나서, 읽는 중 49개 시리즈 중 리본이 그려지는 것이
**3개**뿐이라는 것이 실화면에서 드러났다. 원인을 재어 사용자에게 네 가지 정의를 실데이터 표로 제시했고
(A 완독한 권 수 / B 읽은 쪽 수 / C 권마다 분수의 평균 / D 지금 읽는 권의 위치), 사용자가 **B**를 골랐다.

**이 판정은 `prd.md` FR-STT-002를 개정한다.** 그 조항은 *"시리즈 진행률은 소속 권의 완독 수 기준으로
집계·표시해야 한다"* 이고, 이 판정은 그 기준을 바꾼다. 요구사항 자체의 개정이므로 prd 쪽에도 개정 이력을
남겼다(FR-VWR-005가 E-27·E-44를 안고 있는 것과 같은 방식).

### 1. 실측 — 계단이 안 올라가는 것이 문제였다

`books_completed / books_total`은 **권 하나를 다 읽기 전까지 분자가 0인 계단 함수**다. 40권짜리
`3X3 EYES`를 1권 13쪽까지 읽은 독자는 0%다. 컬렉션 전수(읽는 중 49개, 서버에서 직접 계산):

| 정의 | 3X3 EYES(40권) | Area88(23권) | 천상천하(23권) | 0.5% 이상인 시리즈 |
|---|---|---|---|---|
| A 완독한 권 수 *(구)* | 0.0% | 0.0% | 4.3% | **3 / 49** |
| **B 읽은 쪽 / 전체 쪽** *(채택)* | 0.2% | 0.9% | 4.2% | **19 / 49** |
| C 권마다 분수, 평균 | 0.1% | 0.9% | 7.0% | 19 / 49 |
| D 지금 읽는 권의 위치 | 5.3% | 20.2% | 4.1% | 26 / 49 |

**C가 아니라 B인 이유**는 천상천하의 4.2 대 7.0에 있다. C는 3쪽짜리 설정집 한 권과 400쪽 단행본 한 권을
같은 무게로 세고, "얼마나 읽었나"는 쪽으로 재는 말이다.

**D는 percent에 넣지 않는다.** 그것은 *시리즈*의 몫이 아니라 *지금 읽는 권*의 위치이고, 리스트의 진행률
칸이 `3X3 EYES 5%`를 시리즈의 5%로 읽히게 만든다. 그 값이 필요한 자리에는 이미 이어보기 카드의
`13 / 104p`가 있다.

### 2. 두 모서리는 방어 코드가 아니라 규칙이다

- **100은 "모든 권이 완독"에만 준다.** `progress=done`(완독 서가)은 `완독 권 수 >= book_count`이고
  프런트의 完讀 낙관은 `percent >= 100`이다. 쪽 수는 *완독 표시를 안 한 권*의 끝까지 갈 수 있으므로
  (실제로 `사쿠라통신`이 그 상태다) 클램프가 없으면 **완독 서가에 없는 시리즈에 낙관이 찍힌다.**
  그래서 완독이 아니면 99.9에서 멈춘다.
- **나눌 것이 없으면 정확히 0.** 계약(arch §7.3)이 명시하는 조건이고, NaN은 `encoding/json`이 거부해
  응답 전체가 500이 된다. 분모가 `books_total`에서 `pages_total`로 바뀌면서 **이 가지에 걸리는 시리즈가
  늘었다** — 권은 있는데 열리는 쪽이 하나도 없는 시리즈가 그것이다.

### 3. 분모는 인덱스의 현재 길이다 — E-45 §6을 그대로 따른다

`ud.progress.page_count`는 *stale 판정용 baseline*이고 파일과 어긋날 수 있다(양쪽으로). 롤업은
`books.page_count`를 조인해서 쓰고, 시작한 권의 기여분은 `MIN(last_page, books.page_count)`로 자른다.
baseline을 쓰면 늘어난 파일이 100%를 넘고 줄어든 파일이 영영 안 찬다.

### 4. 바뀌지 않는 것, 그리고 **프런트에서 하나 바뀐 것**

계약의 **모양**은 그대로다 — 새 필드가 없고 `contractcheck` 41개가 그대로 통과한다. `progress=reading`
/`done` 스코프도 그대로다(그 둘은 percent를 보지 않는다). 골든 4개에서 움직인 값은 한 자리 —
군계(5쪽 중 2쪽)가 `0` → `40`이고, 그것이 이 판정이 사려던 바로 그 변화다.

라이브러리의 카드와 행은 이미 `percent`를 그대로 읽으므로 손댈 것이 없었다. **그런데 시리즈 상세
헤더는 아니었다.** `volume.ts`의 `seriesProgressRatio`는 `books_completed / books_total`을 **화면에서
다시 계산**하고 있었고, 주석은 그렇게 하는 것이 *"완독 수 기준이라는 요구를 화면에서 단언 가능하게
만든다"* 고 적혀 있었다. 심지어 그 옆에는 **`ignores the server percent field, so a page-weighted
server cannot move it`** 이라는 이름의 테스트가 서 있었다 — 지금 이 판정을 정확히 겨냥해 미리 세워 둔
가드다.

E-47은 그 근거를 뒤집는다. 새 정의의 분자·분모(`pages_read`, `pages_total`)는 **와이어에 없다**.
그러니 화면에서 다시 계산한 값은 새 이름을 쓴 옛 정의일 수밖에 없고, 그러면 같은 시리즈를 두고
**서가의 갈피는 40%, 그 아래 상세 헤더는 0%** 라고 말하게 된다. `volumeStateLabel`이 E-12를 인용하며
막는 것과 같은 모양의 결함이다. 그래서 `seriesProgressRatio`는 `percent / 100`이 되었고, 가드
테스트는 **반대 방향으로 다시 세웠다**: 픽스처의 `percent`가 권 수와 일부러 어긋나 있으므로, 옛
공식이 돌아오는 순간 실패한다.

이건 "프런트는 안 고쳐도 된다"는 최초 판단이 틀렸던 자리이고, 찾아낸 것은 **유닛 스위트가 아니라
`percent`를 읽는 곳을 전수로 훑은 것**이다 — 스위트는 옛 동작을 초록으로 지키고 있었다.

### 5. 남은 것

**읽는 중 49개 중 30개는 B에서도 0%다.** 1쪽만 열어 본 시리즈들이고, 정의의 문제가 아니라 실제로 안
읽은 것이다. 리본을 그 자리에도 보이게 하려면 "시작했으면 최소 한 칸"이라는 **별개의** 판정이 필요하다
— `ReadRibbon`의 2% 하한은 *그린 길이*만 올리고 보고 값은 건드리지 않으므로, 0%면 리본을 아예 안 그린다.

> **정정 (E-48, 2026-08-22).** 이 문단의 진단은 틀렸다. 0%의 원인은 "1쪽만 열어 본 것"이 아니라 D-73이
> 만든 **고아 진행 행**이었다 — 2026-08-22 실측으로 0% 21건 중 **20건**이 그것이고, 진짜로 조금 읽은
> 것은 **1건**뿐이다. E-48이 그 20건을 되돌려 놓았고, 그 뒤 "시작했으면 최소 한 칸"이 걸리는 시리즈는
> 컬렉션 전체에서 `다이어트 고고(완)` **한 개**다. 판정은 아직 필요하지만 규모가 다르다.


---

## E-48 — **책의 모양이 바뀌면 진행률은 따라간다.** D-73이 끊어 놓은 60건을 쪽 수 산술로 되붙인다 (사용자, 2026-08-22) — BINDING

**출처.** E-47이 남긴 "읽는 중 30개가 0%" 항목을 판정하려고 현상을 전수 분류했더니, **전제가 틀렸다**는
것이 먼저 나왔다. 사용자에게 실측을 제시하고 네 방향(A 복구 마이그레이션 / B 읽기 시점 재부착 /
C 기록만 / D 추가 조사)을 물어 **A**를 골랐다.

### 1. 실측 — 0%는 안 읽은 것이 아니라 끊긴 것이었다

읽는 중 **56개** 중 0%가 **21개**. 그 21개를 `last_book_id`가 인덱스에 있는지로 갈랐다:

| 분류 | 건수 |
|---|---|
| `last_book_id`가 `books`에 없음 — **고아 진행 행** | **20** |
| 진짜로 조금 읽음 (`다이어트 고고`, 2,519쪽 중 1쪽) | **1** |

0%가 아닌 35개 중 고아는 **0건**. 고아 ⟺ 0%가 이 데이터에서 정확히 일치한다. 보고되던 값은 조금
어긋난 정도가 아니었다:

| 시리즈 | 실제로 읽은 위치 | 화면 |
|---|---|---|
| `데이트 어 파티` | 39쪽 / 48쪽 | **0%** |
| `에버그린 01~23 (완)` | 531쪽 / 768쪽 | **0%** |
| `리브니스(완결)` | 69쪽 / 104쪽 | **0%** |
| `누나 두근` | 109쪽 / 540쪽 | **0%** |

그리고 이 20개는 **이어보기 선반에서도 전부 빠져 있었다**(이어보기 36개 중 0개 포함).
`GET /api/books/<그 id>`는 404다. 독자 입장에서는 읽던 자리를 잃은 것이다.

### 2. 원인 — D-73은 책의 *정체*를 바꿨고, 진행률의 열쇠가 그 정체다

책 id는 `hash(root 이름, root 상대경로)`(D-14, arch §3.4)라 인덱스 재작성·라이브러리 이동·기계 교체를
견딘다. 견디지 못하는 것은 **책의 모양이 바뀌는 것**이다. `a94731d`(D-73, 8/21 16:59)가 아카이브 안의
화 디렉터리를 들여다보기 시작하면서 484개 컨테이너가 6,097권이 됐고, 컨테이너 자신의 id는 아무것도
가리키지 않게 됐다.

진행 행은 지워지지 않는다 — NFR-DAT-004가 그렇게 시켰고, 드라이브를 뽑았다고 독서 기록이 사라지면
안 되기 때문이다. 그래서 행은 남고, `series.go`의 E-47 롤업이 `LEFT JOIN`으로 NULL을 받아
`MIN(last_page, 0)` = **0**을 계산한다. `LEFT JOIN`은 의도된 설계였지만 **다시 붙여주는 쪽이 없었다.**

증거 셋이 맞물린다: ① 고아 행의 `page_count` 기준선이 **컨테이너 전체 쪽수**와 일치(생존게임 2069,
Judge 1214, 고우영 열국지 1207 — 전부 시리즈 총 쪽수), ② 고아 20개가 **전부** `nesteddir` 책을 가진
시리즈, ③ 8/21 16:45~16:55에 읽은 세 시리즈가 고아 — 커밋 **4분 전**이다.

전체로는 `progress` 149행 중 **60행이 고아**. 그중 23행이 D-73이 만든 것이고, 나머지 37행은 컨테이너
자체가 인덱스에 없다(더 오래된, 별개의 원인 — §5).

### 3. 매핑은 산술이지 추측이 아니다

분할은 같은 쪽 목록의 **전량 분할**이고 순서가 보존된다(D-73 커밋: 배틀로얄 1,540쪽 전후 동일). 그래서
컨테이너의 쪽 P는 누적 범위가 P를 포함하는 권 v의 `P - start(v) + 1`쪽이다. 이름·mtime·휴리스틱이
끼어들 자리가 없다.

세 관문이 이것을 희망이 아니라 산술로 유지한다. 하나라도 못 넘으면 **그 행은 손대지 않는다**:

1. 고아의 id가 `BookID(root, book_path)`여야 한다 — 컨테이너가 책이던 시절의 id. 아니면 다른 문제다.
2. 권들의 쪽 수 합이 고아 행의 `page_count` **기준선과 같아야** 한다. 그 칸은 독자가 마지막으로 이
   컨테이너를 그 길이라고 인정한 값이므로, 일치는 "권들이 독자가 실제로 읽던 쪽들의 분할"이라는 증명이다.
3. 쪽이 그 합 안에 있어야 한다.

실컬렉션 23행이 셋을 모두 통과했고, **두 번째 관문에서 예외 0건**이다 — 틀린 이론이었다면 여기서 걸렸다.

### 4. 지나온 권은 완독으로 찍는다. 그리고 **새 기록이 옛 추론을 이긴다**

권 하나만 쓰면 안 된다. E-47은 완독한 책을 전체 길이로, 시작한 책을 마지막 쪽으로 센다. `에버그린`에
15권 3쪽만 쓰면 **531/768이 3/768**이 되어 화면이 69.1% 대신 **0.4%**가 된다 — 0%와 다른 종류의
오답이지 복구가 아니다. **사본 검증이 이 결함을 잡았다**(유닛 테스트는 권 매핑만 보고 있었다). 지나온
권을 완독으로 찍는 것은 `PutProgress`의 자기 규칙이기도 하다: 책의 마지막 쪽에 닿으면 완독이 된다.

Σ(완독 권) + 지역쪽 == 원래 절대쪽. 이 항등식이 테스트가 단언하는 성질이다.

**충돌은 `updated_at`이 새 쪽이 이긴다.** 고아는 구조적으로 더 오래된 기록이므로, 덮어쓰면 독자를 옛
모양의 자리로 되돌리게 된다. 이 규칙은 지나온 권에도 적용되고, 그게 흥미로운 쪽이다: `고우영 삼국지`는
절대 239쪽(1권 완독을 함의)에서 끊겼지만 독자가 8/22에 **1권을 5쪽에서 다시 열었다.** 산술이 만든
추론이 독자가 남긴 기록에 진다 — 시리즈는 15%가 아니라 **4.4%** 로 읽히고, 그게 지금 라이브러리
모양에서 독자가 실제로 있는 자리다.

### 5. 결과와 남은 것

사본으로 앱을 통째로 띄워 잰 값(실서버 아님):

| | 복구 전 | 복구 후 |
|---|---|---|
| 읽는 중 0% | 21 | **1** (`다이어트 고고`, 진짜로 1쪽) |
| 이어보기 항목 | 36 | **50** (상한) |
| `에버그린` | 0% | **69.1%** |
| 되돌린 진행 행 | — | retired 23 / written 47 / kept 2 |

**남은 37행은 별개다.** 컨테이너가 인덱스에 아예 없다(`드래곤 헤드`, `궁`, `이누야샤` 등) — 파일이
옮겨졌거나 root가 바뀐, D-73보다 오래된 원인이다. 이 코드는 그 행들을 **건드리지 않고 세기만** 한다.
개별 로그를 찍지 않는 이유도 그것이다: 이 기계에서 할 수 있는 일이 없어 매 부팅마다 같은 37줄이 된다.
컨테이너를 찾았는데 숫자가 안 맞는 두 경우(`length-mismatch`, `page-out-of-range`)만 줄을 받는다.

**복구는 매 부팅마다 돈다.** 플래그 뒤에 한 번이 아니다 — 아직 일어나지 않은 스캔에 대해 플래그가 옳기가
어렵고, 이미 돈 라운드는 아무것도 못 찾고 두 문장만 쓴다. 이번 실행의 스캔이 만든 분할은 다음 부팅에서
복구된다.


---

## E-49 — **이동은 재스캔이 스스로 알아낸다.** 이름 규칙이 아니라 내용 지문으로 (사용자, 2026-08-23) — BINDING

**출처.** E-48이 이름 규칙(`[만화] ` 접두 태그 제거)으로 31건을 되붙인 뒤, 남은 6건을 놓고 규칙을
더 붙이려 하자 사용자가 막았다: *"마지막 6건 복구는 재스캔을 통해서 자동으로 되야지, 임의로
복구하는 게 아니고."* 그리고 그 앞에 *"재스캔의 동작을 개선해야겠어"*가 있었다. 판정은 규칙을
늘리는 것이 아니라 **메커니즘을 만드는 것**이다.

### 1. 먼저 실측 — 동기화 자체는 이미 되고 있었다

"재스캔이 폴더와 DB를 맞추느냐"를 양방향으로 전수 측정했다(2026-08-23, 실서버 DB):

| 방향 | 검사 | 결과 |
|---|---|---|
| 인덱스 → 디스크 | `books`의 서로 다른 경로 11,366개가 실제로 존재하는가 | **유령 0건** |
| | `series` 경로 1,112개 | **유령 0건** |
| 디스크 → 인덱스 | 루트 3개의 `.zip/.cbz/.rar/.cbr/.pdf` 11,242개 | **누락 0건** |

11,242(파일) + 124(`kind='dir'`) = 11,366으로 맞아떨어진다. `SweepRoot`(arch §4.9)가 매 스캔
세대 스윕을 돌고 있었다. **동기화되지 않는 것은 `user.db`의 진행률뿐이고, 그건 의도다**
(NFR-DAT-004): 이번 60건 중 54건이 "사라진 파일"이 아니라 **이름이 바뀐 파일**이었으므로,
같이 지웠으면 7,208쪽이 영구 소멸했을 것이다.

### 2. 지문은 이미 있었다

`contentVersion`(`internal/scanner/incremental.go`)은 `FNV-1a(size:mtime)`이고 **경로가 들어가지
않는다**. 캐시 무효화(D-17·FR-THM-006)를 위해 만든 값인데, 경로가 없다는 성질 덕분에 **파일을
옮기거나 이름을 바꿔도 값이 그대로**다. 이름 규칙이 필요 없는 이유가 여기 있다.

### 3. 스윕 직전이 유일한 순간이다

책 id는 `hash(root, 경로)`라 이름이 바뀌면 삭제 + 무관한 도착으로 보인다. 두 행이 동시에 존재하는
순간은 **워크가 새 경로에 행을 쓴 뒤, 스윕이 옛 세대 행을 지우기 전** 하나뿐이다. 그 트랜잭션
안에서 `content_version`으로 짝지으면 이동이 증명된다(`index.observeRelocations`).

**양쪽 1:1을 강제한다.** 같은 지문을 가진 사라지는 행이 둘이면 어느 것이 옮겨졌는지 말할 수 없고,
살아남은 행이 둘이면 어디로 갔는지 말할 수 없다. 손으로 모은 서가에서 **사본은 예외가 아니라
일상**이므로 이 엄격함이 방어가 아니라 본체다. 살아남은 쪽은 **모든 root**에서 찾는다 — root 간
이동이 실제 사례 중 하나였다.

### 4. 배선은 arch §3.7을 지킨다

스캐너는 `user.db`에 쓸 수 없다(`check-readonly` 게이트). 그래서 **스캔은 관측해서 보고하고**
(`RootResult.Relocations`), **app이 해석하고**, **userdata가 쓴다**. 새로 단 `AfterScan` 훅이
세 단계를 스캔 끝에 순서대로 돌린다: ① 증거 기반 이동 옮기기 → ② 경로 기반 고아 재부착(E-48,
증거가 이미 스윕된 과거분용) → ③ 잘못 묶인 `series_id` 교정.

**실증(합성 라이브러리, 실바이너리):** 진행률 3/5쪽(60%) 기록 → 파일명에서 `[만화] ` 제거 →
`POST /api/scan` 한 번 → **읽는 중 60% 유지, 이어보기 유지, 재시작 없음.**

### 5. 이 판정이 드러낸 결함 — `series_id`도 경로 해시다

E-48의 첫 판이 **`book_id`만 옮기고 `series_id`는 옛 것을 남겼다.** 이름이 바뀌면 시리즈 id도
바뀌는데(둘 다 경로 해시), 그 결과 행이 **닿기는 하고 보이지는 않는** 상태가 됐다: 이어보기는
책을 풀어 보여 주지만, 시리즈 백분율·`읽는 중`·`완독`은 전부 `series_id`로 묶으므로 못 본다.
**실서버에서 27건.** 아무것도 고장나 보이지 않는 형태라 [[checks-that-watch-the-wrong-thing]]의
전형이다.

고침은 두 겹이다. 앞으로는 목적지의 `series_id`를 옮기고(`SplitVolume.SeriesID`,
`Relocation.NewSeriesID`), 이미 어긋난 행은 `MisfiledProgress` → `RefileProgress`가 매 스캔
교정한다 — `books.series_id`가 인덱스 자신의 답이므로 추측이 아니라 조회다. 사본 실측: 27건 전부
교정, 잔여 0건, 읽는 중 55 → **68개**.

### 6. 남은 것

**고아 6건은 이 메커니즘으로도 안 살아난다.** 그 파일들의 옛 `books` 행은 이 코드가 있기 전의
스윕이 이미 지웠고, 지문을 이어 줄 증거가 그때 사라졌다. 여섯 파일 모두 디스크에 있지만 각각 다른
변환(상위 폴더 밖으로 이동 / `(사본)` 접미 제거 / ZIP이 폴더로 풀림)이라 이름 규칙으로는 여섯 개가
필요하다. **규칙을 더 붙이지 않는다** — 이 판정의 요지가 그것이다. 앞으로 일어나는 이동은 전부
자동으로 따라간다.


---

## E-50 — **완주한 스캔이 못 찾은 책의 진행률은 지운다.** NFR-DAT-004의 무조건 보존을 한정한다 (사용자, 2026-08-24) — BINDING

**출처.** 사용자가 E-49에 이어 정책을 완성했다: *"재스캔을 통해 이전 바뀐 경로를 알 수 있다면
경로를 바꿔주면 되고, 지워졌다면 DB에서 관련된 모든 정보를 지우면 되고."* 그리고 남은 고아
여섯 건이 **사용자가 파일 탐색기로 직접 바꾼 것들**임을 확인해 줬다.

### 1. 이 판정이 한정하는 것

NFR-DAT-004는 "책이 인덱스에서 사라져도 독서 기록은 지우지 않는다"였고, 그 근거는 **코드가
'삭제'와 '드라이브 안 붙음'을 구분할 수 없다**는 것이었다. 그 근거는 유효하다 — 2026-08-22에
"사라진 것처럼 보이던" 60건 중 **54건이 사실 이름 변경**이었고, 그때 지웠으면 7,208쪽이 소멸했다.

이 판정은 그 규칙을 뒤집지 않고 **구분이 가능해지는 조건을 명시한다.** 스캐너는 이미 그 조건을
쓰고 있다: `decideSweep`은 ① root 열거 실패 ② 스캔 취소 ③ 지정 시리즈만 훑은 실행, 이 셋 중
하나라도 있으면 인덱스 스윕을 **거부한다.** 부재가 "안 봤다"를 뜻할 수 있는 경우가 정확히 그
셋이기 때문이다. 그 셋이 아닌 root는 **끝에서 끝까지 걸었고 없었다**는 뜻이고, 그때 비로소
진행률도 지울 수 있다.

### 2. 순서가 가드의 일부다

정리는 스캔 뒤에만, 그리고 이 순서로 돈다:

1. **이동 이관** — 스캔이 `content_version`으로 증명한 이동 (E-49)
2. **고아 재부착** — 경로 산술 (E-48)
3. **`series_id` 교정** — 인덱스 조회
4. **삭제** — 위 셋이 전부 설명하지 못한 행

**시작 시에는 1·4를 안 돌린다.** 아무것도 걷지 않았으므로 모든 부재가 미설명이다. 삭제까지
왔다는 것은 시스템이 가진 모든 설명을 제시받고 하나도 안 맞았다는 뜻이다.

**빈 root 목록은 "전부"가 아니라 "없음"이다.** `VanishedProgress(nil)`은 아무것도 안 돌려준다 —
"완주한 root가 하나도 없음"이 "모든 독서 기록이 낡음"으로 읽히면 안 되고, 그 단언이 테스트의
첫 줄이다.

### 3. 지우는 것은 관련 정보 전부

`progress`와 **`book_prefs`를 같은 트랜잭션에서** 지운다. 열 수 없는 책에 걸린 읽기 방향은 이름만
다른 같은 고아다. 삭제되는 행은 **경로와 읽던 쪽까지 개별 로그**로 남긴다 — 개수만 찍는 정리는
엉뚱한 행을 가져간 정리와 구분되지 않고, 이건 제품 안에서 되돌릴 수 없는 유일한 연산이다.

### 4. 실증

**합성 라이브러리, 재스캔 한 번:**

| | 변경 전 | 디스크 조작 | 재스캔 후 |
|---|---|---|---|
| `[만화] 옮길책.zip` | 40% | 이름 변경 | **`옮길책.zip` 40%** |
| `지울책.zip` | 50% | 삭제 | **진행률 정리됨** |

**실 라이브러리 사본, 전체 스캔 완주**(1,112시리즈 · 17,617권 · 143만 쪽 · 112초):
정리 단계 로그 **한 줄도 없음**, `progress` **201행 → 201행**. 건강한 라이브러리에서 이
메커니즘은 침묵하고 아무것도 파괴하지 않는다.

### 5. 여섯 건은 사용자 확인으로 교정했다 (일회성)

메커니즘으로는 못 살린다 — 옛 `books` 행이 이전 스윕에 이미 지워져 지문이 없다. 사용자가
**직접 바꾼 것**이라고 확인해 주면서 기계에 없던 증거가 생겼고, 그래서 일회성으로 교정했다.
쪽 산술은 E-48과 동일하고, **여섯 건 전부 `Σ(완독 권) + 지역쪽 == 원래 절대쪽` 항등식을 통과**했다:

| 옛 경로 | → 지금 | 읽던 위치 |
|---|---|---|
| `[만화] 3X3 EYES 1~40(완).zip` | `3X3 EYES 1~40(완)/` 40권 | **4,055/7,823 (51.8%)** |
| `[만화] 4월은…(사본)/01권.zip` | `4월은 너의 거짓말 1~11권 완결/01권.zip` | 83/192 |
| `단편 만화/Akira Toriyama….zip` | `Akira Toriyama….zip` | 22/54 |
| `우마루/츠쿠시비요리.zip` | `츠쿠시비요리.zip` | 7/157 |
| `우마루/쓰레기의 본망.zip` | `쓰레기의 본망.zip` | 1/427 |
| `고다건 1-16권 완결.zip` | `고다건(완)/` 16권 | 1/1,520 (기준선 1,519와 1쪽 차이, 사용자 확인으로 진행) |

결과: **고아 0건 · `series_id` 불일치 0건 · 읽는 중 73개 · 0%는 진짜 1건**(`다이어트 고고`,
2,519쪽 중 1쪽). 백업은 `resources/shelf/user.db.backup-pre-manual-rename-fix-20260824-014447`.

**이 표는 기록이지 규칙이 아니다.** 앞으로 같은 일이 생기면 E-49가 자동으로 처리하고, 처리하지
못하는 것은 E-50이 지운다.

---

## E-51 — **HV3은 읽힌다.** D-72의 "암호화되어 복구 불가"는 헤더 오독이었다 (사용자 요청, 2026-08-24) — BINDING

**출처.** 사용자가 레퍼런스 구현(`hv3extract.py`)을 가리키며 *"hv3 파일에 대해서도 처리
가능하도록 해주세요"* 라고 요청했다. 재 보니 **D-72의 규칙은 옳았고 그 근거 중 둘이 틀렸다.**

### 1. 무엇이 틀렸나 — 측정 셋 중 둘

D-72는 세 가지를 근거로 "이 파일은 암호화됐고 키 없이는 아무것도 복구 못 한다"고 적었다.

| D-72가 적은 것 | 실측 (2026-08-24) |
|---|---|
| "`LIST` 청크가 비어 있다" | **틀렸다.** `LIST` 뒤 4바이트를 길이로 읽었는데 그건 0이다. 길이는 그 다음 **64비트** 필드고 값은 **18,512바이트** — 이름·크기·오프셋·CRC-32를 갖춘 **완전한 파일 레코드 104개** |
| "본문이 바이트당 **7.9972비트** 엔트로피" | **사실이지만 아무 뜻도 없다.** 본문은 JPEG 104장이고 JPEG은 손대기 전에 이미 8비트/바이트다 |
| "`ENCR` 청크(값 2)를 갖고 있다" | 사실이다. 그런데 **모드 2는 키 없는 바이트-위치 XOR 마스크**다: `plain[i] = stored[i] ^ (i & 0xFF)`, 파일마다 0에서 다시 시작 |

**엔트로피가 함정이었다.** "압축된 것"과 "암호화된 것"은 엔트로피로 구분되지 않는다. 두 번째
줄은 첫 번째 줄을 **확인해 주는 것처럼 보였을 뿐** 독립적인 증거가 아니었다 —
`stale-copies-agree-with-each-other`와 같은 모양이다.

**증명은 논증이 아니라 측정이다.** 컨테이너가 **정답을 스스로 적어 놓는다**: `FINF` 레코드마다
마스크를 씌우기 *전* 바이트의 CRC-32가 들어 있다. 마스크를 벗긴 104개 항목의 CRC-32가
**104/104 일치**하고, 104개 전부 `FF D8 FF E0`으로 시작한다. 레퍼런스 파이썬 추출기와
**104개 파일 바이트 단위 동일**.

### 2. 규칙은 그대로다 — 목록에서 한 줄이 빠질 뿐

D-72("읽을 수 없는 한 포맷뿐인 책은 `비어 있음`이 아니라 그 포맷 이름을 댄다")는 **손대지 않는다.**
`.7z`·`.alz`·`.egg`·`.lzh`가 여전히 그 규칙의 대상이고, `사모님은 학생회장.zip`의 `.7z`가
여전히 그 규칙을 지킨다. 바뀐 것은 **HV3이 더 이상 그런 포맷이 아니라는 것**뿐이다.
`foreignFormats`에서 포맷이 빠지는 유일한 방법은 **리더가 생기는 것**이고, 이번이 그 경우다.

### 3. 배선은 D-71과 같다 — 리더 하나, 오프너 둘

`internal/archive/hv3`가 `archive.Reader`를 구현하고, `KindHV3`/`KindNestedHV3`가 붙는다.
**이 패키지 위로는 아무것도 안 바뀐다** — 제외 규칙도, 자연 정렬도, 페이지 서빙도 전부 기존
코드다. D-07이 인터페이스를 남긴 것의 세 번째 배당이다.

- **모든 항목이 비압축이다.** HV3 페이지는 저장된 ZIP 항목과 같은 한 번의 seek이고, 마스크가
  켜져 있으면 스트림을 지나가는 바이트에 XOR 한 번이 얹힌다. `LocalHdrOff`는 `FILE` 블록의
  절대 오프셋 — FR-SRV-002에 새 컬럼도 새 개념도 필요 없다.
- **마스크는 위치 기반이라 seek이 살아 있다.** 10만 번째 바이트를 99,999번째를 건드리지 않고
  만들 수 있으므로 Range 요청은 정확히 그 범위만큼만 든다. 실측: `Range: bytes=400-419` →
  `206`, 20바이트, 전체를 읽은 결과의 같은 구간과 일치.
- **디렉터리가 파일 *앞*에 있다.** ZIP과 반대다. 중첩된 HV3(=실제 컬렉션의 모양)에서
  `internal/archive/nested`의 tail 윈도가 도움이 안 되는 유일한 지점이라, `OpenEntry`는
  **헤더를 먼저, 페이로드를 나중에** 읽는다 — 오프셋이 단조 증가해야 inflate 스트림이 재시작하지 않는다.
- **`ENCR` 모드는 인덱스가 아니라 컨테이너에서 다시 읽는다.** rar4가 method 바이트를 다시 읽는
  것과 같은 이유고, 여기서는 더 급하다: `FILE` 블록에는 모드의 흔적이 없으므로 낡은 행을 믿으면
  400 KB의 XOR 잡음을 `Content-Type: image/jpeg`로 내보내면서 아무도 오류를 못 낸다.

### 4. `.hv3`은 믿을 만한 주장이 아니다 — 55개 중 54개가 RAR이다

이 기계의 모든 `.hv3`을 실측했다. **54개가 확장자만 `.hv3`인 RAR 아카이브**(`궁` 시리즈 전체,
전부 `Rar!\x1a\x07\x00`)이고 진짜 HV3은 `펌프킨 시저스 04` **하나뿐**이다.

**54개는 전부 휴지통에 있고 라이브러리에는 없다.** 그래서 시그니처로 리더를 고르는 배선은
**하지 않는다** — 존재하지 않는 파일을 위해 규칙을 만드는 것이 잘못된 규칙이 출하되는 경로다
(D-73이 모호한 모양을 안 쪼갠 것과 같은 판단). 대신 리더가 **거짓말을 하지 않게** 했다:
`.hv3`인데 HV3이 아니면 오류가 **실제로 무엇인지 이름을 댄다** — `the file is named .hv3 but is
a RAR 4.x archive`. 멀쩡한 RAR에 `HV3 signature not found`라고 하면 주인이 손상을 찾아 나선다.
그게 D-72가 막으려던 실패를 방향만 바꾼 것이다.

**이건 열린 항목이다.** 사용자가 그 54개를 복구하거나 같은 출처에서 더 받으면, 시그니처 기반
선택이 필요해진다. 그때는 `books.kind`도 함께 움직여야 하므로 별도 판정거리다.

### 5. D-7이 한정된다

D-7의 ".txt/.hv3만 있는 최상위 디렉터리는 비어 있음으로 나열한다"에서 `.hv3` 절이 사라진다.
`.hv3`은 이제 컨테이너이므로, 그것만 있는 디렉터리에는 **책이 있다** — 열리면 `ok`, 안 열리면
`error`. 0바이트 `.zip`(`D.N.Angel 09권.zip`)이 받는 것과 같은 취급이고, 그게 일관된 답이다.
D-7의 의도(비-미디어 시리즈를 조용히 버리지 않는다)는 `.txt` 절이 그대로 지킨다.

### 6. 게이트 하나가 눈을 감고 있었다

`contractcheck`의 `checkBookKinds`가 kind 값을 `[a-z]+`로 읽고 있었다. `hv3`에는 숫자가 있다.
그래서 새 kind 둘을 `BOOK_KINDS`에 안 넣은 채로 **"41 checks agree"가 그대로 통과했다** —
D-71 때 `nestedrar`가 빠진 것을 잡으라고 만든 바로 그 게이트가, 같은 결함을 한 글자 때문에
놓치고 있었다. 정규식을 `[a-z0-9]+`로 넓혔고, 넓히자마자 두 건을 잡았다.

### 7. 실증

| 검사 | 결과 |
|---|---|
| 실 파일 104항목, 컨테이너가 적어 둔 CRC-32 대조 | **104/104 일치** |
| `hv3extract.py` 출력과 바이트 비교 | **104개 파일 동일** |
| 퍼즈 (`FuzzReadIndex`) | **1,262만 회, 크래시 0** |
| 실 서버에서 페이지 서빙 (중첩·단독 양쪽) | 904×1315 JPEG, 두 경로의 MD5 동일 |
| `Range: bytes=400-419` | `206`, 20바이트, 구간 일치 |
| 실 시리즈 재스캔 | `펌프킨 시저스` **14권 전부 `ok`**, HV3 권 **104쪽** |


---

## E-52 — **읽을 수 있는 것은 읽는다: 중앙 디렉터리가 없어도 로컬 헤더가 있다** (28세션차, 2026-08-27)

**요청.** 사용자: *"손상된 ZIP 9건 전수 분류해줘"*, 이어서 *"1,2,3 다 처리해 주세요"*.

### 1. 라벨 하나가 원인 넷을 덮고 있었다

인덱스의 `error 9`는 전부 같은 문자열을 달고 있었다 — `zip: end of central directory not found`.
그건 **증상**이다. 바이트를 읽으면 원인은 넷이고, 처방이 서로 다르다.

| 형태 | 건수 | 특징 |
|---|---|---|
| 꼬리 0-채움 | 3 | 파일 길이는 온전, 꼬리가 NUL. 0 시작점은 블록 경계에 안 맞는다 |
| 잘림 | 3 | 길이 자체가 짧다. 군계 두 권은 **정확히 4KiB 배수**에서 끊겼다 |
| 중간 손상 + 꼬리 손실 | 2 | 파일 한가운데 비-0 쓰레기, **그 뒤로 멀쩡한 엔트리가 더 있다** |
| 0바이트 | 1 | 회수 불가 |

**740쪽 중 733쪽(99.1%)이 CRC 검증을 통과하는 상태로 파일 안에 있었다.**

**"소스 하나 불량" 가설은 기각.** 9건은 8개 시리즈에 흩어져 있고 mtime은 2012~2016년이며 같은
배치의 형제 볼륨은 전부 정상이다. [[measure-before-believing-the-diagnosis]]의 재판이다.

### 2. 판정 — `nil`을 돌려주는 것은 없는 색인을 위해 읽히는 책을 버리는 것이다

ZIP은 뒤에서 앞으로 읽는다. end record가 중앙 디렉터리를, 디렉터리가 각 엔트리를 가리킨다. **둘 다
파일 끝에** 있다. 그래서 다운로드가 끊기거나 꼬리가 0으로 덮이는 두 사고는 **지도만 지우고 영토는
남긴다.** 엔트리마다 자기 앞에 30바이트 로컬 헤더가 있고 그건 파일 전체에 흩어져 있다.

**구조적 실패에서 로컬 헤더를 걷는다**(`internal/archive/zipidx/salvage.go`). 찾은 엔트리는
**에러와 함께** 돌려준다 — 책은 읽히되 손상 배지와 scan_log 행을 유지한다. FR-IDX-010이 요구하는
것은 격리이지 삭제가 아니다. 차등 오라클이 보는 **판정은 불변**이므로 archive/zip과 9건 전부에서
여전히 일치한다. FR-IDX-002도 지킨다 — 로컬 헤더가 압축 크기를 들고 있으므로 페이로드는 **읽지 않고
건너뛴다.**

### 3. 워크는 체인이자 검색이어야 한다, 그리고 재동기화 시작점이 정답을 가른다

- 시그니처 스캔만: 압축 데이터 속 `PK\x03\x04`를 엔트리로 오인 → 유령이 쓰레기를 서빙한다.
- 체인만: 첫 손상에서 멈춰 그 뒤를 통째로 버린다 (`유레카26` 3/91, `최종병기그녀 06권` 16/147).

그리고 끊겼을 때 **어디서부터 다시 찾느냐**가 한 엔트리를 더 가른다. 체인이 착지한 지점은 증거가
아니다 — 거기로 보낸 *마지막 헤더의 압축 크기 필드*가 바로 틀린 그 필드이기 때문이다. 그래서 검색은
**마지막으로 믿은 페이로드 안에서** 다시 시작하고, 워터마크가 앞으로만 움직여 전체를 선형으로 묶는다.

### 4. 퍼즈가 잡은 것 둘 — 둘 다 조용했다

1. **버퍼 오버런.** 시그니처 스캔이 `buf[i+3]`을 읽는데 루프 상한이 `len(buf)`였다. 30바이트짜리
   `"0"*29 + "P"` 입력에서 패닉. **퍼즈가 아니었으면 스캐너를 죽였을 것이다.**
2. **짧은 캐시 창.** `window()`가 캐시된 창의 꼬리를 그대로 돌려줘, 호출자가 아카이브가 29바이트
   일찍 끝난 것처럼 보게 만들었다. 패닉이 아니라 **조용한 유실**이라 테스트로 잡기 어려웠다 —
   경계 산술을 종이에 적다 나왔다. 두 경우 모두 회귀 테스트를 붙였다.

수정 후 **2,838만 회 실행, 크래시 0.**

### 5. 파일 복구 — `zip -FF`를 쓰지 않은 이유

`zip -FF`는 로컬 헤더에서 디렉터리를 재구성하되 **엔트리가 온전한지 구분하지 못한다.** 손상 엔트리를
멀쩡한 것과 똑같이 목록에 넣고, 독자가 그 페이지에서 만난다. 그래서 **CRC를 통과한 엔트리만** 담는
재구성기를 썼다. 압축 바이트는 그대로 복사하고 원본 이름 바이트와 플래그를 함께 옮기므로 CP949
이름이 이전과 똑같이 디코드된다(이름 대조 933/933 일치).

검증 3중: python `zipfile.testzip()` · shelf 자신의 리더가 `err=nil` · 이름 전량 일치.
**8건 교체, 원본은 루트 밖 보관함으로 이동, 아무것도 삭제하지 않았다.**

### 6. 그러다 드러난 것 — **`ok`는 페이로드를 본 적이 없다**

`군계(軍鷄) 02권.zip`은 인덱스에 `status=ok`, 201쪽이었다. 실제로는 `군계 02-197.jpg`가 **CRC
불일치**다. FR-IDX-002가 스캔을 중앙 디렉터리 읽기로 한정하므로 **스캐너는 페이로드를 검증하지
않는다** — `ok`는 *"목차가 읽힌다"* 이지 *"페이지가 읽힌다"* 가 아니다.

이 한 건은 마침 압축 푼 디렉터리에 온전한 사본이 있어 수리했다. **모수는 모른다.** §5.7 `bv`로
열어 둔다 — 전량 CRC 스윕은 1.5 TB 읽기이고, 사용자가 요청하지 않았다.

이것도 [[checks-that-watch-the-wrong-thing]]의 한 형태다. 다만 이번엔 검사가 엉뚱한 것을 본 게
아니라, **아예 보지 않기로 한 것**을 `ok`라는 단어가 본 것처럼 읽히게 하고 있었다.

---

## E-53 — **서체 벤더링을 끝낸다: 스택이 시스템 폰트에 닿기 전에 벤더 서체에 닿아야 한다** (28세션차, 2026-08-27)

**요청.** 사용자: *"현재 적용된 폰트가 이 웹페이지에 접속한 모든 디바이스에서 적용되어 보여질 수
있도록"*, 이어서 *"해당 폰트가 설치되어 있지 않았던 디바이스에도"*.

### 1. E-46은 옳았고, 절반만 실행돼 있었다

E-46은 고운바탕을 벤더링하며 **명조가 곧 디자인이고 시스템 산세리프 대체는 다른 제품**이라고
못박았다. 그런데 구멍이 둘 남아 있었다.

- **한자·가나** — 고운바탕엔 한자가 0자다(서브셋 선택이 아니라 원본이 그렇다). 시리즈 제목의 한자는
  `Noto Serif KR` → `Apple SD Gothic Neo` → `serif`로 떨어졌다. 이 리눅스 기계엔 있고 맥엔 있고
  **윈도우와 폰엔 없다** = 두부 상자.
- **`--font-ui`** — `ui-sans-serif, 'Helvetica Neue', Arial, sans-serif`, **네 항목 전부 시스템
  폰트**. 숫자와 대문자 미세 라벨을 그리는 토큰이므로(명조 숫자는 비례폭이라 표에서 안 맞는다),
  쪽수·용량·시각·모든 kicker가 **제품에서 마지막까지 기기마다 다르게 그려지던 텍스트**였다.

### 2. 커버리지는 표본이 아니라 닫힌 집합이다

책·시리즈 이름은 **파일명에서** 오고 `internal/kenc`가 UTF-8 · CP949 · Shift_JIS로 디코드한다.
그러므로 **레거시 인코딩 이름이 담을 수 있는 한자는 그 두 인코딩이 표현 가능한 것 전부**다 —
CP949 4,888자, Shift_JIS 6,356자, 합집합 **7,159자**. 여기에 가나 두 블록(192)을 더해 **7,351자**.

라이브 실측으로 확인: 18,729개 이름에 한자 111자·가나 69자, **전부 그 안에 있다**(당연히, 구성상).
내년에 추가될 책이 커버되는 이유는 우리가 살펴봤기 때문이 아니라 **인코딩이 그 밖을 표현할 수 없기
때문**이다. 남는 구멍은 UTF-8로 저장된 이름이 두 레거시 집합 밖의 한자를 담는 경우뿐이고, 그건
지금까지와 똑같이 폴백한다.

레시피는 `tools/mkfonts/subset.py`다 — 표가 아니라 **코덱을 왕복시켜** 집합을 만들므로 kenc가
디코드할 것과 커버리지가 어긋날 수 없다.

### 3. 3 MB를 감당 가능하게 만드는 것은 `unicode-range`다

선언이 CJK 블록만 주장하므로 브라우저는 **한자나 가나를 실제로 그리는 화면에서만** 이 파일을
받는다. 한글 제목만 있는 라이브러리는 평생 요청하지 않는다. 한글은 의도적으로 범위 **밖**이다 —
고운바탕의 것이고, 본명조가 답하게 두면 스킨의 명조 한글이 조용히 Noto의 것으로 바뀐다.

`--font-ui`는 반대로 `unicode-range`가 없다. 숫자가 있는 모든 화면에 필요하고, Archivo 라틴 컷은
두 굵기 합쳐 **29,208바이트**다.

| | 크기 |
|---|---|
| 본명조 한자·가나 (7,351자, 두 굵기) | 2,997,496 B |
| Archivo 라틴 (두 굵기) | 29,208 B |
| **합계** | **3,026,704 B** |
| 바이너리 | **30,351,544 B** / 예산 33,554,432 B |

### 4. 검사가 없던 절반

`hygiene.test.ts`는 **CDN을 부르는지**는 검사하고 있었다. 검사하지 않던 것은 **스택이 시스템 폰트에
닿기 전에 벤더 서체에 닿는지**다. 그래서 `--font-ui`가 세 스킨 동안 `ui-sans-serif`로 시작한 채
아무 게이트도 울리지 않았다. NFR-OPS-001의 나머지 절반을 테스트로 세웠다: tokens.css의 스택과
fonts.css의 `@font-face`를 **조인**하고, 각 스택의 첫 항목이 양쪽에 다 있으며 디스크에 파일이
있는지 확인한다. 뮤테이션으로 확인했다 — `--font-ui`를 옛 값으로 되돌리면 그 테스트만 죽는다.

---

## E-54 — **손상 배지는 책을 잠그지 않는다: 페이지가 있으면 서빙한다** (28세션차, 2026-08-27)

E-52가 로컬 헤더에서 733쪽을 되찾았고, 유닛 티어는 전부 초록이었다. **그런데 그 733쪽 중
어느 하나도 브라우저에 도달하지 않았다.**

### 1. 이음매에서 죽는다

`internal/httpapi/pages.go`에 이런 게이트가 있었다.

```go
if book.Status != "ok" {
    // The book detail already told the client why; a page of an unreadable
    // book is genuinely absent rather than merely broken.
    return notFound("book %s is not readable (status %q)", bid, book.Status)
}
```

같은 전제가 네 곳에 있었다 — `pages.go`(바이트), `books.go`(페이지 목록), `deps.go`(문서화된
계약 4번), `volume.ts`의 `isOpenable`.

`zipidx`가 엔트리를 돌려주고, 스캐너가 페이지 행을 쓰고, `OpenEntry`가 바이트를 스트리밍한다 —
**티어마다 초록이고 이음매에서 404다.** 격리 서버로 실제 손상 파일에 HTTP를 걸어 보고 나서야
드러났다. [[e2e-catches-what-unit-tiers-cannot]]

### 2. 이건 E-52가 만든 결함이 아니다 — 드러낸 것이다

**스캐너는 WP-04부터 부분 손상 책의 페이지를 저장해 왔다.** `scanner.go`의 주석이 그렇게 말한다:

> A partially readable central directory keeps the pages that parsed: the
> truncated `군계(軍鷄) 07권.zip` still shows most of its volume.

**보여 준 적이 없다.** 전부 404였다. 그 주석은 참인 적이 없는 문장이었다.

**살아남은 이유는 픽스처다.** 유일한 손상 픽스처가 `zipBytes[:12]` — 12바이트, 로컬 헤더 하나가
들어갈 수도 없는 크기다. 그래서 회수 가능한 페이지가 **원리적으로 0**이고, 모든 테스트에서
*"손상"* 과 *"손상돼서 못 읽음"* 이 **같아 보였다**. 프런트도 마찬가지였다: `volume.test.ts`의
`it.each(['error','encrypted','unsupported','empty'])`가 전부 `page_count: 0`을 넘긴다.
[[tests-that-seed-the-cache-prove-nothing]]의 친척 — 픽스처가 만들 수 없는 모양은 영원히 초록이다.

### 3. 근거로 든 조문이 그 말을 하지 않는다

`volume.ts`의 주석은 **"FR-IDX-010: only an `ok` volume with pages may be opened"** 였다.
FR-IDX-010의 전문은 이렇다.

> 암호화된 ZIP, 손상된 ZIP은 **오류 상태로 표시하되** 스캔 전체를 중단시키지 않아야 한다

**스캔 요구사항이다.** 표시하고, 중단하지 마라. 서빙 거부는 어디에도 없다. E-36 §2와 E-37이 이미
두 번 기록한 형태 — **판정을 앞질러 굳은 계약**이 이 파일에서 세 번째로 나왔다.

### 4. 판정 — 상태가 아니라 페이지 유무로 가른다

상태는 **컨테이너가 어떻게 읽혔는지**를 말한다. 페이지를 줄 수 있는지는 다른 질문이고, 인덱스가
이미 답을 갖고 있다: 행이 있거나 없거나.

- `pages.go` · `books.go` · `volume.ts` 모두 **`page_count > 0`** 으로 가른다.
- **`encrypted`는 자기 자격으로 계속 거부한다.** FR-IDX-010이 손상과 암호화를 나란히 두고,
  암호화 쪽 규칙은 *표시하되 절대 복호화하지 않는다* 이다. 페이지 목록이 비어 있긴 하지만 명시적으로 막는다.
- **배지·사유·scan_log 행은 전부 그대로다.** 바뀌는 것은 타일이 링크가 되느냐뿐이다.

### 5. 실증 — 격리 서버, 실제 손상 파일

보관함의 **원본** `타부(Taboo) 01.zip`(중앙 디렉터리 없음) 하나만 담은 루트에 별도 포트로 서버를 띄웠다.

| 검사 | 결과 |
|---|---|
| 색인 | `status=error`, **111쪽**, 사유 문자열 유지 |
| `/api/books/{id}` | 200, `pages` **111개** |
| 111쪽 전량 HTTP GET | **111/111 200 · 전부 실제 JPEG** |
| 독립 검증된 재구성본과 바이트 대조 | **111/111 동일**, 차이 0 |
| 범위 밖 페이지 | 여전히 404 |
| 뮤테이션(옛 게이트로 원복) | 새 테스트가 **죽는다** |

픽스처도 고쳤다: `truncateAtCentralDir()`로 **중앙 디렉터리만 잘라낸** 아카이브를 추가해, 이제
*"손상"* 과 *"손상돼서 못 읽음"* 이 테스트에서 서로 다른 모양이다.

### 6. 되돌리려면

`page_count > 0` 조건을 `Status == "ok"`로 되돌리면 옛 동작이다. 그러면
`TestPage_damagedBookWithPages_servesThem`과 `volume.test.ts`의 E-54 케이스가 죽는다 —
의도적으로, 그 자리에서.

---

## E-55 — **한자는 본명조 TC, 일본어는 본고딕 JP. 코드포인트가 아니라 이름 단위로 가른다** (사용자 요청, 2026-08-28) — BINDING

사용자 요청은 한 줄이었다.

> Noto Serif TC -> 한자, Noto Sans JP -> 일본어 기본폰트로 적용해줘요.

앞의 절반은 파일 두 개를 바꾸면 끝난다. 뒤의 절반은 **CSS가 할 수 없는 일이다.**

### 1. `unicode-range`로는 일본어를 못 가른다

E-53까지 CJK는 벤더 서체 **한 벌**(`Noto Serif KR Han`, 본명조 KR)이 한자와 가나를 모두
그렸고, 스택 분할은 전부 `unicode-range` — 즉 **코드포인트** 기준이었다. Hangul은 고운바탕,
latin은 고운바탕, 숫자는 Archivo. 이 방식이 통하지 않는 유일한 문자가 한자다.

**일본어 제목의 칸지와 한국어 제목의 한자는 같은 코드포인트다.** 「進撃の巨人」과 「三國志」를
가르는 것은 글자가 아니라 그 글자가 놓인 **이름**이다. 코드포인트로만 나누면 결과는 이렇게 된다.

```
進撃 の 巨人
└명조┘└고딕┘└명조┘     한 단어, 두 개의 스킨
```

그래서 판정을 **이름 단위**로 옮긴다. `lib/textLang.ts`가 가나를 가진 이름에 `lang="ja"`를
붙이고, base.css의 `[lang='ja']`가 그 요소의 스택을 `--font-ja`로 돌린다.

### 2. 판정

| | 서체 | 도달 경로 | 담는 것 |
|---|---|---|---|
| 한자 (기본) | **Noto Serif CJK TC** | `--font-heading`의 `unicode-range` | 한자 ∪ 가나 |
| 일본어 이름 | **Noto Sans CJK JP** | `[lang='ja']` → `--font-ja` | 한자 ∪ 가나 |

- **지역 컷이 KR에서 TC로 바뀐다.** 본명조는 같은 코드포인트를 지역마다 다르게 그린다. 한국어
  제목 속 한자는 전통 자형으로 쓰이므로 TC가 그 자형이다.
- **두 서체 모두 고운바탕이 스택 맨 앞이다.** 대칭을 맞추려는 게 아니다 — §3을 보라.
- **두 서체 모두 `unicode-range`가 Hangul에 닿지 않는다.** 같은 이유다.
- 가나를 TC에도 남겨 둔 것은 바닥이다. 태깅을 빠뜨린 이름이나 가나 없는 일본어 제목이
  두부(tofu) 대신 명조로라도 그려진다.

### 3. 실측이 설계를 바꿨다 — 태그는 대개 *한국어* 제목에 붙는다

`resources/shelf/index.db`의 이름 **18 721**개를 전수 분류했다.

| | 건수 | 비율 |
|---|---|---|
| 한자 포함 | 727 | 3.9 % |
| **가나 포함 (→ `ja` 판정)** | **128** | **0.68 %** |
| 한자만 (가나 없음) | 668 | 3.6 % |

128건의 생김새가 핵심이다. **순수 일본어 제목이 아니라, 일본어 조각이 박힌 한국어 제목이다.**

```
나와 그녀의 연애목록 (すかぢ) 1~19화
니노미아 히카루 - アイであそぶ 단편 모음집.zip
바다의 무녀 (완결, 미번) (文月晃, 海の御先)
```

그러니 `lang="ja"`가 붙는 문자열은 **대부분 한글**이다. 만약 본고딕이 스택을 이끌거나 Hangul을
`unicode-range`로 주장했다면, **괄호 하나 때문에 한국어 제목 전체가 고딕이 됐을 것이다.**
고운바탕이 맨 앞인 것과 두 서체가 Hangul을 건드리지 않는 것은 이 측정에서 나온 결론이다.

### 4. 명시된 한계 — 전(全)한자 일본어 제목

「攻殻機動隊」는 가나가 없으므로 `undefined`로 나오고 명조로 그려진다. 이건 이 휴리스틱이 고칠 수
있는 결함이 아니다. 그 문자열에는 「三國志」와 구별될 신호가 **없다.** 이름은 파일명에서 오고
메타데이터가 없다. 자형으로 추측하는 규칙을 쓰면 **한자를 가진 668개의 한국어 이름을 틀리게**
만들면서 소수를 얻는 거래가 된다. `textLang.test.ts`가 이 한계를 단언으로 박아 둔다 — 놀람이
아니라 기록된 판정이 되도록.

### 5. 비용

| | 이전 | 이후 |
|---|---|---|
| 벤더 CJK 서체 | 2 997 496 B | **5,579,784 B** (TC 3,306,136 + JP 2,273,648) |
| 벤더 서체 총계 | 3 936 288 B (3.94 MB) | **6,518,576 B (6.52 MB)** |
| linux/amd64 바이너리 (실측) | 30 351 544 B | **32 936 120 B** |
| `SIZE_BUDGET` 여유 | 3 202 888 B | **618 312 B** |

`unicode-range`가 이걸 감당 가능하게 만든다. 한자도 가나도 없는 화면은 두 파일 중 어느 것도
받지 않고, 한국어만 있는 라이브러리는 JP 쪽을 영원히 받지 않는다 — 이름의 0.68 %가 그 문을 연다.

**예산 여유가 3.2 MB에서 618 KB로 줄었다.** `SIZE_BUDGET`(33 554 432, E-19)은 그대로이고 게이트는
통과하지만, 다음 기능 하나가 이걸 깰 수 있다. 그리고 Makefile 주석이 기본 빌드를
`25 833 656`이라고 적어 둔 것은 **이 변경 전에 이미 4.5 MB 밀려 있던 숫자다** — 실측 HEAD가
30 351 544 B다. 예산 자체는 `release_budget_test.go`가 문서 넷 사이에서 지키지만, *측정치* 를
지키는 것은 아무것도 없다.

> **후속 (2026-10-26, 최종 스냅숏 측정).** 위 618 312 B는 go1.25.0 빌드의 여유였다. 같은 트리를
> go1.26.9로 빌드하면 303 KB 커서 실제 여유는 315 KB였다(`MEASURED_TOOLCHAIN`이 생긴 이유).
> 그 뒤 E-56~E-68을 합치고 E-63(SPA의 JS·CSS gzip-only embed)이 되돌려 준 몫까지 반영한 최종 스냅숏
> (`20261026-182611`)의 기본 빌드는 **33 210 530 B**, 여유 **343 902 B**(go1.26.9)다.
> *측정치*는 이제 지켜진다: `make release`가 `MEASURED_*`와 다시 재 보고, `TestMeasuredSizes_DocsQuoteTheMakefile`이
> README `## Build`와 Makefile 주석을 그 값에 묶는다. 현재 값의 원본은 Makefile `MEASURED_*`다.

### 6. 이 변경이 CSS 유닛 티어를 통째로 통과한 채 틀렸다

`[lang='ja']` 규칙을 처음에 `@layer components`에 넣었다. `.card-title`과 `.btn`을 이기려는
의도였고, 근거도 적어 두었다. **브라우저에서는 졌다.**

`FallbackCover`·`ContinueCard`·`NextVolumeCard`·`ViewerTopBar`는 태그를 다는 바로 그 요소에
`font-heading` **유틸리티**를 함께 붙인다. Tailwind는 유틸리티를 `@tailwind components` **뒤에**
찍고, 명시도가 같으면 뒤가 이긴다. 그래서 네 표면이 `lang="ja"`를 달고도 계속 명조로 그려졌다.

**아무 검사도 죽지 않았다.**

| 티어 | 왜 못 보나 |
|---|---|
| `tokens.test.ts` | 시트를 **텍스트로** 읽는다. 규칙이 있다는 것만 안다 |
| `nameLang.test.tsx` | vitest가 `css: false` — 스타일시트를 **적용하지 않는다** |
| `hygiene.test.ts` | 스택의 선두가 벤더 서체인지만 본다 |

세 티어 전부 "규칙이 존재한다"를 검사하고 있었고, 문제는 **어느 규칙이 이기느냐**였다.
[[checks-that-watch-the-wrong-thing]]

실서버(:9909)에 vite를 프록시로 물려 `getComputedStyle`을 읽고 나서야 드러났다.
규칙을 **모든 레이어 밖, 파일 맨 끝**으로 옮겼다 — `@tailwind utilities` 전개보다 뒤이므로
`font-heading`에 닿는다.

새 검사는 소스가 아니라 **컴파일된 시트**를 본다. `styles/cascade.test.ts`가 실제
PostCSS/Tailwind 파이프라인을 돌려, 출력에서 `[lang='ja']`가 모든 `font-*` 유틸리티보다 **뒤에**
오는지, 그리고 그 뒤에 `font-family`를 설정하는 클래스 규칙이 하나도 없는지 단언한다. 규칙을
`@layer components`로 되돌리는 뮤테이션에서 두 케이스 모두 죽는다 — `tokens.test.ts` 80건은
초록인 채로.

### 7. 부수 발견 — 검사 셋이 각각 엉뚱한 것을 보고 있었다

**(a) `subset.py`는 이 트리에서 한 번도 완주한 적이 없다.** E-53이 "실행 가능한 레시피"로 쓴
스크립트가 `@fontsource/archivo`를 참조하는데, 그 의존성은 **커밋 `97e9782`(서고 리페인트)에서
package.json에서 제거됐다.** 스크립트는 항상 exit 2로 죽었고 `--check`도 마찬가지였다.
의존성을 스크립트가 이미 못박아 둔 버전으로 복구했다 — package.json +1줄, 락파일 +8줄, 다른
패키지 변동 없음. 이제 `--check`가 처음으로 끝까지 통과한다.

**(b) 서브셋은 요청한 글자가 실제로 들어갔는지 확인한 적이 없다.** `pyftsubset`은 원본에 없는
글자를 조용히 버린다. 그래서 원본 서체를 KR → TC로, Serif → Sans로 바꾸는 이번 변경은 원리적으로
**아무 소리 없이 구멍을 낼 수 있었다.** `missing_glyphs()`를 넣어 결과 woff2의 cmap을 다시 읽고
대조한다 — 요청이 아니라 산출물을 본다. 넣자마자 값을 했다: `぀ ゗ ゘`(U+3040, U+3097, U+3098)는
**유니코드 미할당 코드포인트**로 어떤 폰트에도 없다. KR 서브셋에도 없었지만 아무도 몰랐다.

**(c) 새로 쓴 DOM 테스트가 뮤테이션에서 살아남았다.** `SeriesCard`의 `lang`을 떼도 통과했다.
헬퍼가 `getAllByText(name)[0]`을 집었는데 **카드는 이름을 두 번 그린다** — 밑의 `FallbackCover`와
그 위의 제목. `[0]`은 FallbackCover의 태그를 읽고 있었고, 결국 그 단언은 네 개의 다른 이름으로
`FallbackCover` 하나를 네 번 검사한 셈이었다. 이름을 그리는 **모든** 요소를 모아 검사하도록
고치자 네 표면 전부 뮤테이션에서 죽는다.

**(d) 인구조사 정규식이 한글을 통째로 삼켰다 — 동형자 하나 때문에.** 같은 조사를 두 번 돌렸는데
한 번은 1 112개 시리즈 중 **1 100개**가 한자를 가졌다고 나왔다. `豈`가 U+F900(호환 한자)이 아니라
**U+8C48(통합 한자)** 이었고, 그래서 `豈-﫿`가 U+8C48–U+FBFF, 즉 **한글 음절 전체(U+AC00–U+D7A3)를
포함하는 범위**가 됐다. 두 글자는 화면에서 구별되지 않고 diff에도 아무것도 안 보인다.
§3의 숫자는 코드포인트 이스케이프로 다시 재서 확인했다(727 / 128 / 668, 고유 한자 111 · 가나 69,
전부 닫힌 집합 안). **출하되는 `textLang.ts`의 정규식도 리터럴에서 이스케이프로 바꿨고**,
`textLang.test.ts`가 BMP 전역에서 규칙을 **숫자로 쓴 명세**와 대조한다 — 같은 문자 리터럴로 쓴
테스트는 규칙과 구조적으로 합의해 버려서 이 결함을 볼 수 없다.

### 8. 실증 — 실서버, 실제 이름

사용자 서버(:9909)를 재시작하지 않고, 새 프런트를 vite로 띄워 `/api`만 프록시해 읽기 전용으로 확인했다.

| 검사 | 결과 |
|---|---|
| `나와 그녀의 연애목록 (すかぢ) 1~19화` 의 `h2` | `lang="ja"`, computed `--font-ja` 스택 |
| 같은 이름의 `FallbackCover` div (`font-heading` 보유) | 수정 후 `--font-ja` (수정 전 `--font-heading`) |
| `군계 1~25` (대조군) | `lang` 없음, `--font-heading` 스택 |
| 실제 내려받은 woff2 | `noto-serif-tc-400/700`, `noto-sans-jp-700` — 화면이 요구할 때만 |
| 한글 렌더 | 두 경우 모두 고운바탕 — 본고딕이 한글을 가져가지 않는다 |
| 바이너리 | 32 936 120 B, 예산 33 554 432 B 이내 (HEAD 실측 30 351 544 B) |

### 9. 재시작 뒤에 드러난 것 — 낙관 서브셋이 제목의 한자를 가로채고 있었다

사용자가 서버를 재시작한 뒤 라이브에서 다시 재다가, **`完`이 TC가 아니라 두 글자짜리 낙관
서브셋으로 그려지고 있는 것**을 찾았다.

`seal-han-bold`(藏)와 `seal-han-done`(完讀)은 E-46에서 **`Gowun Batang`이라는 이름으로**
선언되고 `unicode-range`로 울타리를 쳐, *"경쟁하지 않고 스택에 합류한다"* 는 설계였다. 그건
고운바탕 뒤에 그 글자를 그릴 수 있는 것이 아무것도 없을 때만 안전한 배치다. **E-55가 그 전제를
깼다** — `--font-heading`의 선두에 있는 패밀리는 자기가 주장하는 모든 문자에 대해 우선권을
가지므로, 손으로 고른 세 글자가 *제목*의 한자를 벤더 본명조보다 먼저 답하고 있었다.

가정이 아니다. **`完`은 이 라이브러리의 완결 표기**이고, 한자를 가진 이름 727개 중 **204개**에
들어 있다. 그 204개는 한자를 **Noto Serif CJK KR**에서 잘라낸 2글자 서브셋으로 그리면서 같은
화면의 다른 이데오그래프는 TC로 그리고 있었고, 낙관에는 400 굵기가 없으므로 **같은 글자가 본문
굵기에 따라 KR과 TC로 갈렸다.** KR과 TC의 `完`은 CID도 아웃라인도 실제로 다르다(`三`·`國`처럼
같은 글자도 있지만 `完`·`志`·`直`·`骨`·`花`는 다르다).

**고침은 전용 패밀리 `Shelf Seal`이다.** 낙관 컷은 `--font-seal`을 통해서만 닿고,
`Wordmark.tsx`와 `DoneSeal.tsx`가 그 유일한 호출자다. **자형은 KR 컷 그대로 둔다** — 이건 제품이
*그리는* 마크이고 E-46이 프로토타입이 찍는 바로 그 글자로 못박았다. 로고가 본문과 같은 지역 컷을
쓸 의무는 없다.

검사는 두 패밀리 이름이 아니라 **규칙**으로 썼다: *개별 코드포인트로 제한된 서체는 산문을 세우는
스택(`--font-heading`·`--font-body`·`--font-ui`·`--font-ja`)이 이름을 부르는 패밀리 아래 선언될
수 없다.* 옛 배치로 되돌리는 뮤테이션에서 죽는다.

**이것도 §6과 같은 이야기다.** 유닛 티어는 규칙이 존재하는지만 보고, 어느 서체가 실제로 그 글자를
그렸는지는 `document.fonts`를 읽어야 알 수 있다. 라이브 서버에서 `Noto Serif TC/700`이 로드
목록에 없다는 한 줄이 단서였다.

### 10. 되돌리려면

`--font-heading`의 `'Noto Serif TC'`를 `'Noto Serif KR Han'`으로 되돌리고, base.css 끝의
`[lang='ja']` 규칙을 지우고, `Shelf Seal`을 다시 `Gowun Batang`으로 합치면 E-53 상태다.
그러면 `tokens.test.ts`의 E-55 케이스 둘, `cascade.test.ts` 2건, `nameLang.test.tsx` 8건이
죽는다 — 의도적으로, 그 자리에서.

## E-56 — **`SeriesDetail.encoding`을 와이어에 싣는다. 어휘는 kenc의 다섯 라벨이다 (AMENDMENT A-16)** (사용자 결정 "계약을 코드 어휘에 맞춤", 2026-10-18) — BINDING

**출처.** HANDOFF §5.7.12 항목 `be`. 16세션차 스펙 감사가 찾았다. `SeriesDetail.encoding`은 출하 이래
**늘 `null`** 이었다. `internal/httpapi/series.go`가 `Encoding: nil`을 하드코딩했고, `index.db`에는 컬럼이
없었고, 스캐너는 `res.nameEncoding`을 만들고 버렸다. 빠진 것은 배선만이 아니었다. 계약(`arch-backend.md`
§7.5)이 약속한 `"utf-8" | "cp949" | "mixed" | null`과 kenc가 실제로 만드는 값은 **어휘부터 달랐다.**

| | 값 |
|---|---|
| kenc가 만드는 것 (`internal/kenc/kenc.go` `Enc*`) | `utf-8` · `utf-8-invalid` · `cp949` · **`cp932`** · `unknown` |
| 옛 계약 | `utf-8` · `cp949` · **`mixed`** · `null` |

### 1. 결론

- **와이어 값은 kenc의 다섯 라벨이고, 판정이 없으면 `null`이다.** `mixed`는 만드는 곳이 없어서 뺀다.
  **사용자 결정은 여기까지다**(어휘를 코드에 맞춤, `mixed` 삭제).
- **계약 개정 A-16이다.** arch §7.5의 `encoding` 타입이 `string | null`에서 닫힌 유니온 `NameEncoding | null`로
  바뀌고, 값 하나(`mixed`)가 빠지고 셋(`utf-8-invalid`·`cp932`·`unknown`)이 더해진다. `impl-plan.md` §0.3의
  A-16 행과 arch의 `AMENDMENT A-16` 표지가 이 판정을 가리킨다.
- `cp932`도 다섯 값에 든다. 이 값은 HANDOFF §5.7.12가 쓰인 뒤에 생겼다(§4.4.1, 아카이브 단위
  Shift_JIS 폴백). 그래서 그 절의 표에는 없지만 코드 어휘이고, 실데이터에 네 권이 있다(`海の御先` 세 권,
  `天上天下 20`). "코드 어휘에 맞춤"에 포함된다고 **메인이 확인했다.**
- 아래 셋(저장 단위, 시리즈 집계 규칙, v3 라벨 다시 읽기)은 사용자 결정이 아니라 **ea의 설계이고, 메인이 확인했다.**
- **저장은 책 단위, 와이어는 시리즈 필드 하나다.** 저장 자리는 `books.name_encoding TEXT`(nullable)이고,
  §4.4가 원래 "recorded per book so the UI can surface it"이라고 쓴 자리다. 와이어는 기존
  `SeriesDetail.encoding` 하나만 쓴다.
- **시리즈 값은 가장 의심스러운 라벨이다.** 순서는 `unknown` > `utf-8-invalid` > `cp932` > `cp949` > `utf-8`이다.
  판정 없는 책(`""`·NULL)은 빼고, 모든 책이 판정 없음이면 `null`이다.
- **schema v3와 한 번만 하는 라벨 다시 읽기.** `ALTER TABLE books ADD COLUMN name_encoding TEXT`를 쓴다.
  `scanner.unchanged`는 라벨 없는 ok 책을 건너뛰지 않고, **재색인 없이 라벨만 다시 읽는다**(`relabel`).
  자리가 그대로인 책은 `Writer.SetBookNameEncoding`으로 그 한 열만 쓴다.

### 2. 근거

- `unknown`이 다섯 값 가운데 가장 중요하다. `kenc.go`가 스스로 "the only value that means 'these characters
  may be wrong'"이라고 적는 값인데, 옛 계약에는 이 값을 실을 이름이 없었다.
- "가장 의심스러운 값"은 새로 만든 규칙이 아니다. 항목을 책으로 접는 `internal/source` `nameEncoding`이
  이미 이 순서였다("The worst outcome wins … the thing an operator most needs to see"). 같은 순서를 한
  단계 위, 책에서 시리즈로 접을 때 쓴다. **순서는 `kenc.suspicion`과 `kenc.MostSuspect` 한 곳에만 있다.**
  `internal/source`와 `internal/httpapi`가 둘 다 이것을 부르므로 두 단계의 순서는 갈라질 수 없다.
- 컬럼만 더하면 기존 라이브러리는 영원히 `null`로 남는다. `unchanged`가 (size, mtime)이 같은 ok 책을
  열지 않기 때문이다. 그러면 `be` 결함이 그대로 산다. 그래서 라벨을 다시 읽어야 한다.
- 다시 읽을 때는 행 전체가 아니라 그 한 열만 쓴다. 행 전체를 다시 쓰면, 읽어 둔 옛 `dims_state`가 썸네일
  워커가 방금 잰 쪽 치수를 덮을 수 있다. 자리가 바뀐 책은 원래대로 행을 통째로 다시 쓴다. 목록 읽기가
  실패하면 일반 경로로 떨어져 사유를 남긴다. 그러지 않으면 "ok인데 라벨 없음"으로 남아 스캔마다 다시 읽힌다.

### 3. 대안과 기각 이유

| 대안 | 기각 이유 |
|---|---|
| 옛 계약(`mixed`)을 유지하고 kenc 값을 거기에 매핑 | `mixed`를 만드는 곳이 없다. `unknown`이 들어갈 자리도 없다. 사용자가 반대 방향을 골랐다 |
| 시리즈 값을 "갈렸으면 `mixed`"로 접기 | `unknown` 한 권을 평균에 묻는다. 진단 필드를 다시 무용하게 만든다 |
| `BookSummary.encoding` 추가 | 쓰는 곳 없는 계약 확장이다. UI 표시는 이번 범위 밖이다. 저장이 책 단위라 나중에 필드 하나로 열린다 |
| v3에서 전체 재색인 | 쪽 행 143만 개를 다시 쓰고 측정된 치수를 지운다(FR-VWR-004가 책을 열 때 다시 잰다). 단어 하나를 얻는 데 낼 비용이 아니다 |

### 4. 검증

- `TestEverySourceKind_labelsASuccessfulListing`이 "한 번만"을 지킨다. source 레지스트리를 돌면서 종류마다
  성공한 목록 읽기가 빈 값 아닌 라벨을 내는지 보고, 케이스 없는 종류가 등록되면 실패한다. 한 종류라도 빠지면
  그 종류의 책은 스캔마다 다시 읽힌다. nopdf 빌드의 PDF는 ok가 될 수 없으므로 E-39에 따라 이미 매번
  다시 검사된다.
- `contractcheck`의 `checkNameEncodings`는 kenc의 `Enc*`와 `types.ts`의 `NAME_ENCODINGS`를 **선언 대 선언**으로
  비교한다. 옛 필드는 `string | null`이라 enum 규칙이 발화할 수 없었다. 골든 `series_detail.json`이 이제
  `"cp949"`를 실으므로 값 쪽 enum 검사도 한 번 돈다. `types.ts`는 `encoding: NameEncoding | null`(닫힌 유니온)이다.
- 비용은 업그레이드 후 첫 스캔 한 번이다. 책마다 중앙 디렉터리를 한 번 읽고, D-70 중첩 권은 안쪽 아카이브를
  한 번 inflate한다(권당 ~500 ms). **쪽 페이로드 0, 쪽 행 쓰기 0**(D-70 중첩 권의 안쪽 아카이브 inflate는 위에 적은 대로 있다). 상한은 쪽 행 쓰기까지 하는 전체 스캔이다.
  실 라이브러리 사본에서 **112초**였다(1,112시리즈 · 17,617권 · 143만 쪽). 두 번째 스캔부터는 평소의 무변경
  재스캔(NFR-PRF-004, 0.50초)과 같다.
- `--rebuild-index`, AC-005(인덱스 삭제 후 복구), AC-006(진행률, `user.db`)은 영향이 없다.

### 5. 남은 공백

- **실서버에서 첫 스캔을 재지 않았다.** 디스크가 사본과 다를 수 있다. 사용자가 처음 재시작하면 첫 스캔이
  최대 ~2분 걸릴 수 있다(추정).
- e2e는 와이어 값을 보는 단언이 없다. `e2e-assert.py`는 Shift_JIS 판정을 라벨이 아니라 쪽 이름으로 단언한다.
  `encoding == "cp932"` 같은 단언은 아직 없다(`e2e-assert.py`의 울프가이 블록). 54가 합친 트리 라운드에서 추가할 예정이다(`be` 단언).
- UI 표시("이름이 틀렸을 수 있음" 같은 진단)는 범위 밖이다. 타입만 맞췄다.
- **되돌리기.** v3 rung은 append-only라 되돌리지 않는다. 컬럼이 남아도 무해하다. 단, **바이너리를 이전 릴리스로
  되돌리면 v3 `index.db`를 `ErrSchemaTooNew`로 거부한다.** 그때는 `index.db*`를 지우거나 `--rebuild-index`로
  다시 만든다. 파생 데이터라 손실은 없다(AC-005). 동작만 되돌리려면 `seriesEncoding`이 nil을 돌려주게 하고
  `unchanged`의 라벨 줄을 지우면 된다.

## E-57 — **썸네일 큐 카운터 넷을 계약으로 올린다 (A-15)** (사용자 결정 "계약 승격", 2026-10-18) — BINDING

**출처.** HANDOFF §5.6.1 항목 `D`. 이 문서의 "what was deliberately NOT ruled" #1이 판정을 남겨 두었다.
`GET /api/health?verbose=1`의 `thumbs.{cover_depth,page_depth,active,inflight}`는 계약인가? 그 사이
`scripts/e2e/e2e-assert.py`의 `wait_for_thumb_quiescence`가 이 넷을 이름으로 기다리는 하드 게이트가 됐다.
반면 `internal/httpapi/dto.go`는 블록 전체를 "diagnostics, not contract"라고 적고 있었다.

### 1. 결론

- **네 필드를 계약으로 올린다.** 개정 번호는 **A-15**(`impl-plan.md` §0.3)이고, 규범 문구는 arch §7.4의
  `GET /api/health` 행에 둔다. 승격은 **사용자 결정**이다.
- 네 값은 0 이상의 정수이고, 한 락 아래에서 읽은 하나의 스냅샷이다.
- **넷이 모두 0이면** 그 시점에 대기 중이거나, 디코딩 중이거나, 아직 쓰는 중인 썸네일 작업이 없다는 뜻이다.
  받은 작업이 성공이든 실패든 전부 끝났다는 것이지, 특정 파일이 있다는 보장은 아니다. 파일 존재는
  호출자(게이트)가 확인한다.
- `verbose`의 나머지는 그대로 진단용이고, 개정 없이 바뀔 수 있다.

### 2. 근거

- 네 값의 논리곱은 `thumbs.Service.idle()`의 `quiet` 조건(`internal/thumbs/worker.go`)과 정확히 같다.
  `idle()`은 여기에 `dimsIdle()`을 더 본다. 그러므로 "넷이 0"은 이미 서비스가 쓰는 정의이지 새 의미가 아니다.
- 승격 전에는 아무것도 이 이름들을 지키지 않았다. 이름을 바꾸면 e2e가 20분 뒤에야 깨졌고, 튜플에서 하나를
  빼면 아무것도 깨지지 않은 채 대기만 일찍 끝났다. 앞의 것은 늦은 실패이고, 뒤의 것은 조용한 실패다.

### 3. 대안과 기각 이유

| 대안 | 기각 이유 |
|---|---|
| 진단으로 두고 게이트를 다른 신호로 옮기기 | 승격보다 큰 변경이다. 서버에 새 신호를 만들고 e2e 대기를 다시 써야 한다 |
| 진단으로 두고 그대로 쓰기 | 위 §2의 두 실패 모양이 그대로 남는다 |
| `verbose` 블록 전체를 계약으로 | 게이트가 읽는 것은 넷뿐이다. 나머지까지 묶으면 바꿀 때마다 개정이 필요해진다 |

### 4. 검증

- `?verbose=1`을 담은 골든도 없고, 이것을 읽는 클라이언트 타입도 없다. 그래서 `tools/contractcheck`의
  `checkThumbFlushFields`가 세 표기를 대조한다. arch §7.4 health 행, `ThumbCounter`의 json 태그(Go AST로 읽음,
  함수 범위), `wait_for_thumb_quiescence` 안의 `keys` 튜플이다. 추출 범위는 health 행으로 한정했다.
- 와이어 이름은 `TestHealthVerbose_thumbCountersMirrorTheServiceFieldForField`(`internal/httpapi/api_test.go`)가
  이미 고정하고 있다.
- 검사기 뮤테이션은 모두 빨강이었다.
  `scripts/e2e/e2e-assert.py`는 바꾸지 않았다.
- 리뷰는 codex 1회였다. 샌드박스(bwrap) 문제로 파일을 읽지 못해, 코드를 지시문에 넣어 돌렸다. 차단 5건은
  모두 수용했고 구현자와 다른 에이전트가 반영했다. 내용은 과장된 보장 문구, "idle()과 같다"는 오기,
  튜플·태그·arch 추출 범위였다.

### 5. 남은 공백

- 값의 의미("넷이 0이면 조용하다")를 단언하는 서버 쪽 테스트는 이 판정이 새로 더하지 않았다. 지키는 것은 이름의
  일치와 서비스 필드와의 일대일 대응이다. 의미는 `idle()`의 정의에 기대고 있다.

## E-58 — **`shelf verify`: 모든 쪽을 끝까지 읽어 컨테이너의 길이·CRC-32와 대조하는 오프라인 검사** (사용자 결정, 2026-10-18) — BINDING

**출처.** HANDOFF §5.7.14 항목 `bv`. 28세션차가 우연히 드러낸 사실에서 시작한다. **인덱스의 `ok`는 페이로드를 본
적이 없다.** 스캔은 중앙 디렉터리만 읽고(FR-IDX-002), 쪽 서빙은 해시를 재지 않는다(`EntryRef.CRC32`는
들고 다닐 뿐 검사하지 않는다). 그래서 `status='ok'`인 책도 쪽이 깨져 있을 수 있고, 그 모수는 잰 적이 없다.
이 검사를 만드는 것은 **사용자 결정**(30세션차 판정 20건)이다. 규범 문구는 `arch-backend.md` §6.4이고,
코드는 `internal/verify`와 `cmd/shelf/verify.go`다.

### 1. 결론

`shelf verify [--config PATH] [--root NAME]...`는 켜진 루트(또는 지정한 루트)의 색인된 모든 책을 대상으로
모든 쪽을 **끝까지** 읽는다. 그리고 컨테이너가 스스로 적어 둔 길이와 CRC-32(IEEE)에 대조한다. ZIP, RAR 4,
HV3이 모두 이 값을 적는다. 서빙 경로는 바뀌지 않는다. 이 명령은 운영자가 오프라인에서 묻는 질문이다.

- **출력**(stdout, 탭 구분): 결함마다 한 줄씩
  `BROKEN⇥book_id⇥root/rel_path[!inner_path]⇥page_no|-⇥page_name|-⇥cause`를 쓴다. 다음으로 검사하지 못한
  루트마다 `UNCHECKED⇥root_name⇥reason`을 쓰고, 마지막에
  `SUMMARY⇥books=⇥pages=⇥defective_books=⇥defective_pages=⇥unverifiable_books=⇥unverifiable_pages=⇥roots_not_checked=`
  한 줄을 쓴다. BROKEN 줄의 순서는 정의하지 않는다.
- **종료 코드는 우선순위 순서로 정한다.** **130**은 중단(SIGINT/SIGTERM)이다. **2**는 설정·`index.db`·플래그
  오류, 루트 선택 오류(설정에 없거나 꺼진 `--root`), 또는 검사하지 못한 루트가 있을 때다. 불완전한 실행이 결함보다 우선하며, 그때도 BROKEN 줄은 출력된다.
  **1**은 결함이 하나 이상일 때, **0**은 깨끗할 때다.
- **쪽마다** 읽기 오류(flate 손상, 로컬 헤더 불량, packed RAR 엔트리 EOF에서 rardecode의 `ErrBadFileChecksum`),
  길이(`short read: N of M bytes`, 또는 size+1에서 끊는 long read), CRC(`crc mismatch: want %08x got %08x`)를
  차례로 본다. 목록 읽기가 오류와 **함께** 돌아오면(zipidx salvage: EOCD 없음, 잘리거나 잘못된 중앙 디렉터리)
  원인을 적은 **책 단위 결함**으로 치고, 회수된 쪽도 마저 검사한다.
- **검증 불가(unverifiable)는 결함이 아니다.** `dir`과 `pdf`에는 무결성 데이터가 없다. 이 빌드가 설계상
  못 읽는 책(미지원 형식·압축 방식, 암호)도 검증 불가로 센다. 쪽 하나만 못 여는 경우는 쪽 단위로 센다.
  다만 열거나 목록을 읽는 것 자체가 실패하면 결함이다. 빈 책은 결함도 검증 불가도 아니다.
- **책 목록은 `index.db`에서 쓰지 않고 읽는다.** `index.Open`은 쓰지 않는다. 그 함수는 데이터 디렉터리를
  만들고, 마이그레이션을 돌리고, `user.db`를 ATTACH한다. 모드는 **디스크의 사이드카 상태로** 고른다.

  | 디스크 상태 | 동작 |
  |---|---|
  | `-wal`에 내용 있음 + `-shm` 있음 | 서버 옆에서 `mode=ro` |
  | `-wal`에 내용 있음 + `-shm` 없음 | 거부, exit 2(서버를 띄우거나, 띄웠다 내려서 체크포인트하라) |
  | `-wal` 없음 또는 비어 있음 | `immutable=1`로 읽고 다시 검사. 내용 있는 `-wal`이 생겼거나 본 파일의 크기·mtime이 바뀌었으면 목록을 버리고 exit 2 |

  목록을 메모리로 읽고 DB를 닫은 다음에야 컨테이너를 연다.
- **쪽은 `pages` 행이 아니라 컨테이너에서** 읽는다. 서버와 같은 배선(`source.OpenRoots` → `openpool` →
  `source.NewFactory`)을 쓰고, PDF 렌더러만 뺀다.
- **동시성.** 책을 `scan.workers` 고루틴에 나눈다. 한 책의 줄은 한 락 아래에서 쓰므로 섞이지 않는다.
  중단하면 새 책을 넣지 않고, 처리 중이던 책은 세지 않고 버린다.
- **읽기 전용 보장.** `internal/verify`는 `scripts/check/check-readonly.sh`의 미디어 패키지 목록에 테스트 파일까지 들어
  있다(FR-CFG-005).

**메인 판단** 셋(정책)은 이렇다.

1. 중단은 **130**으로 끝낸다(128+SIGINT, 셸 관례). 결함 있음(1)과 구별된다.
2. **열 수 없는 루트가 있어도 나머지 루트는 끝까지 검사하고**, 그 루트는 UNCHECKED로 적은 뒤 **exit 2**로 끝낸다.
   불완전한 실행을 0이나 1로 보고하지 않는다.
3. 미지원·암호 책은 **검증 불가**로 센다. 결함이 아니다.

### 2. 근거

- 서빙에 해시를 넣지 않고 따로 검사하는 이유는 이렇다. 쪽 요청마다 전량 CRC를 재면 서빙 비용이 오른다.
  그리고 질문 자체가 "내 라이브러리에 깨진 쪽이 몇 개인가"이므로 요청 단위가 아니라 일괄 단위로 묻는 것이 맞다.
- 사이드카 표는 측정에서 나왔다. **modernc.org/sqlite v1.54는 사이드카 없는 WAL DB를 `mode=ro`로 열면
  `-shm`과 `-wal`을 새로 만든다.** 그래서 `mode=ro`는 "쓰지 않는다"를 보장하지 않는다. 디스크 상태를 먼저 보고,
  `-wal`이 없을 때만 `immutable=1`을 쓴다. `mode=ro`로 여는 데 실패해도 immutable로 다시 시도하지 않는다.
  옆의 WAL이 진짜이기 때문이다.
- **사실 하나는 문구를 바꿨다.** 서버가 도는 동안에는 `mode=ro` 읽기도 `-shm`의 읽기 표시 슬롯에 쓴다(mmap을 통해,
  크기·mtime은 바뀌지 않는다). 이것은 SQLite의 락 테이블이지 데이터가 아니고, 서버 자신의 리더도 같은 일을 한다.
  그래서 README는 "changes neither the index nor your files"라고 쓴다. "아무것도 쓰지 않는다"가 아니다.
- **빈 디렉터리 볼륨(bv-gap).** 마운트되지 않은 볼륨은 빈 마운트 지점을 남기고, 그 디렉터리는 여느 루트처럼
  열린다. 색인된 책을 하나도 찾지 못하는 루트를 BROKEN으로 보고하면 마운트 하나 빠진 것을 라이브러리 전체의
  손상이라고 말하게 된다. 그래서 그런 루트는 **열 수 없는 루트와 똑같이 UNCHECKED + exit 2**로 처리한다.
  디렉터리가 비었는지가 아니라 색인된 책이 하나라도 있는지를 묻기 때문에, 다른 볼륨이 그 자리에 마운트된 경우도
  덮는다. 책이 하나라도 남아 있는 루트는 검사하고, 없어진 책은 그대로 BROKEN이다.
  이 종료 코드 정책은 **메인 판단**(배분 시 지정, ea 구현)이다.
  구현은 `internal/verify/verify.go`의 `anyBookExists`, 테스트는 `TestRun_verify_emptyMountPointIsUncheckedAndExitsTwo`
  · `TestRun_verify_unsearchableBookIsBrokenNotAnUnmountedRoot` 등이다. codex 1회(차단 0, 비차단 3 전부 반영) 뒤
  `make lint` 0(check-readonly clean, contractcheck 44 일치), `make test` 0(두 태그 `-race`, 실패 0)이었다(ea 보고).

### 3. 대안과 기각 이유

| 대안 | 기각 이유 |
|---|---|
| 서빙할 때 CRC 검사 | 요청마다 비용이 든다. 읽은 쪽만 알 수 있고 모수를 주지 않는다 |
| 스캔이 페이로드까지 읽기 | FR-IDX-002(스캔은 중앙 디렉터리만 읽는다)를 뒤집는다. 스캔마다 라이브러리 전량을 읽게 된다 |
| `index.Open`으로 목록 읽기 | 디렉터리 생성, 마이그레이션, ATTACH. 읽기 전용 명령이 쓰게 된다 |
| 그냥 `mode=ro` | 위 측정대로 사이드카를 만든다 |
| `pages` 행으로 쪽 목록 | 인덱스가 아니라 컨테이너가 진실이다. 회수된 쪽(salvage)과 인덱스 이후의 변화를 놓친다 |
| 열 수 없는 루트에서 즉시 exit 2 | 나머지 루트의 결함을 버린다(메인 판단 2) |
| 빈 마운트 지점을 결함으로 | 마운트 누락을 대량 손상으로 보고한다 |

### 4. 검증

- `internal/verify`: `check_test.go`(무결, CRC 불일치, short/long read, RAR 체크섬 오류, 읽기 오류),
  `index_test.go`(사이드카 표의 각 칸, immutable 읽는 중 `-wal` 출현과 본 파일 변화 시 폐기, 인덱스 없음,
  `mode=ro` 직전 서버 종료 시 경고), `verify_test.go`(ZIP·HV3·RAR stored 결함, EOCD 없음에서 회수 쪽 검사,
  dir·PDF 검증 불가, 중첩 권 경로, 워커 수와 무관한 결과, 루트 필터, 비활성 루트, 취소).
- `cmd/shelf/verify_test.go`: 종료 코드 0/1/2/130(인덱스 읽는 중 중단 포함), 열 수 없는 루트는 나머지를
  보고한 뒤 2, 빈 마운트 지점은 UNCHECKED와 2, 검색할 수 없는 책은 마운트 누락이 아니라 BROKEN.
- 리뷰는 codex(gpt-6-astra, reasoning high) 1라운드였고 내부 폴백은 없었다. 샌드박스가 파일을 못 읽어 변경분을
  지시문에 넣어 돌렸다. 차단 0, 지적 F1~F7 일곱 개 가운데 **여섯을 수정**했다(F1 사이드카 재확인 경고는 부분 수용,
  F2 회수된 쪽 CRC, F3 취소 보존, F4 쪽 단위 검증 불가, F6 동시성·취소 테스트, F7 data_dir 스냅숏). **F5는 반박했다.**
  빈 책(`source.ErrNoPages`)을 결함도 검증 불가도 아닌 것으로 두는 것은 `books.status='empty'`와 같은 의도된 정책이다.
  수정은 구현자가 아닌 별도 에이전트가 했다(ea 보고).
- 바이너리 크기: 최종 스냅숏(`20261026-182611`, go1.26.9) 기본 빌드 **33 210 530 B**. bv 전 중간 실측 33 444 002 B보다
  **−233 472 B**다. `shelf verify`의 몫은 **약 50 KB**(ea 10-20, pclntab 패키지별 분해)이고, 같은 기간에 E-63의
  gzip-only embed가 SPA 텍스트 약 315 KB를 걷어 내 순감소가 됐다. 처음 적은 +8 192 B는 뼈대만 잰 값이었다.

### 5. 남은 공백

- ~~**packed RAR 픽스처가 없다.**~~ **닫힘(2026-10-20).** 사용자가 libarchive의 30바이트 packed 샘플(BSD-2,
  풀면 `"test text document\r\n"`, CRC-32 `bec8a242`, METHOD 0x33)을 승인했고, `testutil.RARPackedSample()` ·
  `RARPackedSampleEntry`로 들어왔다(ea). 이제 실제 리더가 그 오류를 그 자리에서 낸다는 것을 세 계층이 각각 검사한다.
  `internal/verify`의 `TestRun_rarPackedEntry_isVerifiedAndClean` · `…WithWrongCRC_isRardecodesChecksumDefect` ·
  `…WithDamagedStream_isAPageDefect`(ea), `internal/archive/rar4/packed_test.go`(정상 디코드·forward-only,
  CRC 변조 시 본문을 끝까지 준 뒤 `ErrBadFileChecksum`), `internal/source/rarsource_packed_test.go`(직접·중첩 RAR
  서빙이 `ReadSeeker`가 아님 = Range 없음, CRC 변조 시 읽기 오류)다(20). 주입 테스트
  `TestCheckStream_rarChecksumErrorAtEOFIsADefect`는 그대로 남는다. 남은 한계는 샘플이 하나뿐이라 압축 스트림
  한 모양만 덮는다는 점이다. 그 밖의 모양은 실 컬렉션이 있을 때만 도는 `TestIntegration_realCollection_matchesUnpacker`
  (packed 229개)에 기댄다.
- **`mode=ro` 분기의 알려진 틈.** 사이드카 검사와 열기 사이에 서버가 내려가면, 열기가 새 `-shm`과 빈 `-wal`을
  만든다. 쓰지 않고는 그 창을 닫을 수 없으므로 감지만 한다. 읽은 뒤 사이드카를 다시 보고 `Loaded.Warning`으로
  알린다. 지우지는 않는다(그때쯤 시작 중인 서버의 것일 수 있다). 파일 동일성 비교라서, 파일시스템이 같은 inode
  번호를 재사용하고 `-wal`이 비어 있지 않은 경우는 놓칠 수 있다.
- **루트의 책을 전부 지운 경우와 마운트 누락은 구별되지 않는다.** 둘 다 UNCHECKED + exit 2다. 가르는 것은
  재스캔의 일이다.
- 실 라이브러리 전량 실행은 이 판정의 검증에 들어 있지 않다. `bv`가 원래 물은 모수는 이 도구를 실 라이브러리에
  돌려야 나온다.

## E-59 — **스캔 로그는 스캔 중에 보인다: 백엔드는 1초마다 유휴 커밋, 화면은 1초마다 증분 폴링** (사용자 결정 "1초 주기", 2026-10-18) — BINDING

**출처.** HANDOFF §5.7.7 항목 `ab`. 로그 패널이 스캔이 끝난 뒤에야 갱신된다는 결함이다. 1초 주기는
**사용자 결정**이다. 이것을 백엔드 (A)와 화면 (B)로 나눈 것은 **메인 판단**이다. 아래 재측정에서 원인이
대부분 클라이언트에 있었고, 백엔드에는 틈 하나만 남아 있었기 때문이다.

**E-38을 일부 대체한다.** E-38 §2-5의 "두 번째 폴링 경로도 만들지 않는다"는 **스캔 중의 로그에 한해** 대체된다.
스캔이 도는 동안에는 status 폴링 옆에 로그 증분 폴링이 하나 더 돈다. E-38 §4가 "실행 중 폴링을 붙이면 D-16의
1초 예산이 초당 두 요청이 되므로 별도 판정"이라고 남긴 그 판정이 이 절이다. 예산은 §5의 D-16 실측으로 답한다.
E-38의 나머지(status 1초 폴링, SSE 없음, 루트별 진행률 없음)는 그대로다.

### 1. 재측정 — 전제가 틀렸다

1. **백엔드는 이미 거의 실시간이었다.** `writeSeries`가 시리즈마다 로그 버퍼를 비워 열린 배치에 넣었다
   (`internal/scanner/scanner.go`, 첫 커밋 `f93984e`부터). 배치는 200권 또는 2초마다 커밋된다
   (`internal/index/write.go`).
2. **패널이 움직이지 않은 원인은 클라이언트다.** `useScanLog`에 `refetchInterval`이 없었다. HANDOFF의 `ab`
   서술("완료 시점에만 갱신")은 화면을 기준으로 한 말이었다.
3. **백엔드에 남은 틈은 하나다.** 배치 나이 검사(`maybeCommit`)는 쓰기가 있을 때만 돈다. 그래서 큰 아카이브
   하나를 읽느라 쓰기가 멈추면, 열린 배치와 그 배치가 쥔 프로세스 쓰기 퍼밋, 걷기 단계의 로그가 다음 쓰기나
   루트 끝까지 그대로 남았다.

### 2. 결론

**(A) 백엔드.** `writeResults`는 1초 티커(`logCommitInterval`)를 둔다. 티커가 울리면 시리즈와 시리즈 사이에서
`commitIdle`을 돌린다. 이 함수는 로그 버퍼를 비우고 열린 배치를 커밋한다.

- 1초는 D-16의 폴링 주기와 같은 값이다. **가시성의 상한이 아니라 주기다.** 느린 `writeSeries`, 퍼밋 대기,
  커밋 자체가 늦어지면 그만큼 늦어진다.
- 부수 효과로, 유휴 상태에서 쓰기 퍼밋을 쥐고 있는 시간이 최대 1초로 줄어든다.
- 와이어 계약은 바뀌지 않는다. `GET /api/scan/log`의 `since_id`는 원래 있었다.

**(B) 화면.** 로그 패널은 **스캔 중일 때만** 1초(`SCAN_POLL_MS`)마다 `since_id`로 증분 폴링한다. 받은 행은
캐시에 이어 붙인다. 스캔이 끝나면 `invalidateAfterScan`이 진행 중인 로그 요청을 **`cancelQueries`로 취소한 뒤**
무효화한다.

### 3. 근거

- 재측정 §1에 따르면 (B) 없이 (A)만 고치면 화면은 여전히 움직이지 않는다. 반대로 (B)만 고치면, 큰 아카이브를
  읽는 동안 걷기 단계의 로그가 다음 쓰기를 기다린다. 둘 다 필요하고, 각각 다른 원인을 막는다.
- (B)의 `cancelQueries`는 리뷰가 찾은 차단 결함 하나를 막는다. 스캔이 첫 요청 도중에 끝나면, TanStack은 무효화된
  쿼리에 대해 **진행 중인 요청을 재사용한다.** 그 요청은 스캔 끝의 행보다 먼저 출발했으므로 마지막 행(tail)이
  빠졌다. 취소하고 무효화하면 새 요청이 나간다. 재현한 뒤 고쳤다.
- 서버의 `since_id=0`은 "없음"으로 취급된다(최신순 응답). 패널은 빈 캐시에서 `since_id` 없이 읽으므로 이 경계에
  닿지 않는다.

### 4. 대안과 기각 이유

| 대안 | 기각 이유 |
|---|---|
| 백엔드가 시리즈마다 커밋 | 배치(200권/2초)가 처리량을 위해 있다. 티커는 쓰기가 멈췄을 때만 일한다 |
| 화면만 고치기 | §1-3의 틈(큰 아카이브 하나 동안 로그가 멈춤)이 남는다 |
| 스캔이 아닐 때도 폴링 | 유휴 서버에 요청을 계속 보낸다. D-16 예산을 쓸 이유가 없다 |
| 매번 전체 페이지 다시 받기 | 증분(`since_id`)이 원래 있다. 전체 페이지는 행이 늘수록 커진다 |

### 5. 검증

- **(A)** `TestScan_anIdleTickMakesLogRowsAndTheOpenBatchReadable`(`internal/scanner/progress_test.go`)는
  `Scanner.commitTicks`를 주입해 틱을 두 번 보낸다. 벽시계를 쓰지 않으므로 결정적이다(`-count=20`).
  티커 무력화(M1)와 `commitIdle`에서 `Flush` 제거(M2) 변형본 둘 다 빨강이다.
  `TestCommitIdle_drainsABufferedRowWithNoBatchOpen`은 열린 배치가 없을 때의 drain 단독 경로를 직접 부른다.
  `drainLogs` 제거와 `Flush` 제거 변형본 둘 다 빨강이다.
- **(A) 처리량.** 6,000권(시리즈 3,000 × 2권) Full 스캔을 4회씩 두 번 돌렸다. 티커 있음 3.48–3.70초,
  없음 3.36–4.55초(이상치 6.56초 한 번)다. 다른 세션이 함께 돌아 잡음이 있지만, 처리량 저하는 측정되지 않았다.
- **(B) D-16 실측.** 6,150권 합성 서고 스캔 중 1초 간격으로 status와 log 요청 두 개의 합이 **7 ms/s 미만**
  (<1 %)이었다. 같은 측정에서 행 id의 중복 0, 빈틈·순서 깨짐 0이었다.
- 리뷰: (A) codex 1회, 차단 0. 비차단 5건 중 테스트 강화와 주석 수정을 수용했고 구현자와 다른 에이전트가 반영했다.
  (B) codex 1라운드, 차단 1건(위 tail 누락)을 수용했다. 두 리뷰 모두 샌드박스(bwrap) 문제로 코드를 지시문에
  넣어 돌렸다.

### 6. 남은 공백

- 실서버(:9909)와 실 라이브러리에서는 재지 않았다. 처리량과 D-16 수치는 모두 합성 서고에서 나왔다.
- e2e에는 "스캔 중에 로그가 늘어난다"는 단언이 없다. 깨끗한 합성 서고는 스캔 로그가 0행이라(info 행은 컨테이너·장
  전개에서만 생긴다) 손상 zip 같은 모양이 있어야 잴 수 있다.

## E-60 — **이어보기 줄의 유무는 카드보다 먼저 정해지고, 스켈레톤에는 공개 뒤까지 남는 것을 그리지 않는다** (2-1·2-2: 45 설계·메인 확인, 사용자 지시 "남은 이슈 모두 해결" 아래 CLS 후속 / 2-3: 사용자 승인 H1, 2026-10-20) — BINDING

ui-spec §4.3은 이어보기 줄에 자리를 예약하지 않는다(진행 중인 책이 없는 사용자에게 130px 빈 직사각형을 보이지 않으려고).
그 대가로 **줄이 카드보다 늦게 나타나면 카드 전체가 줄 높이만큼 밀린다.** 1440폭에서 263px, CLS 0.134.
이 판정은 그 밀림이 생기는 세 경로를 막는다.

### 1. 측정 (Chrome 1440×900 @2x, 스크래치 운영 빌드 + 합성 19시리즈, 이어보기 1개)

| 경로 | 판정 전 | 판정 후 |
|---|---|---|
| a. `/api/series`가 `/api/continue`보다 먼저 옴 (e2e b2-syn1, 01-library 6.1 실패 0.1348) | continue 800ms 지연 5/5 실패 0.1338~0.134, 출처 `library-scroller` y114→377 | 0/5, ≤0.0009 |
| b. 책을 읽고 돌아옴 — 진행률 저장이 continue를 `refetchType:'none'`으로만 무효화해, 빈 캐시로 카드가 먼저 그려지고 갱신된 줄이 나중에 낌 | **지연 없이 2/2 재현, 0.134** | 0.0011 (돌아올 때 스켈레톤 약 65ms) |
| c. 구역 머리글(sticky)이 스켈레톤 위에 그려졌다가 줄이 생기면 밀림 | 같은 DOM 요소가 y=63 → 326 (1100폭은 273px). **layout-shift 기록 0건** | 머리글의 처음 그려진 y = 최종 y — 5폭(1440·1100·900·700·400) × grid·list 전부 |
| d. (판정 a의 부작용) continue만 응답이 멈춤 | — | 서재 데이터 준비 뒤 1초에 줄 없이 공개, 이후 끼어들지 않음 |

자연 상태(지연 없음)에서 a는 이 기계에서 0/20이었다. continue가 series보다 **0~13ms** 먼저 왔기 때문이다
(series는 `/api/roots` 다음에 나간다). 부하가 걸린 첫 테스트에서만 순서가 뒤집혔다.

### 2. 판정

2-1·2-2는 45가 설계하고 메인이 확인했다(사용자 지시 "남은 이슈 모두 해결" 아래 CLS 후속). 2-3만 사용자가 승인했다(H1).

1. **카드는 이어보기 줄의 유무가 정해진 뒤에 공개한다.** 정해지는 조건은 셋 중 먼저 오는 것이다:
   갱신 중이 아닌 응답(신선한 캐시이거나 이 마운트에서 받은 응답) / 첫 실패(재시도를 기다리지 않음) /
   서재 자체 데이터가 준비된 뒤 **1초**(`CONTINUE_GRACE_MS`).
2. **공개 뒤 이 마운트 동안 줄은 사라질 수는 있어도 새로 끼지 않는다. 사라진 뒤 다시 끼지도 않는다.**
   늦은 응답, 재시도 성공, 스캔 무효화 뒤 다시 채워진 목록은 **다음 방문**에 보인다.
3. **스켈레톤 동안 §4.4 구역 머리글을 그리지 않는다(H1).** 스켈레톤은 통째로 교체되고, 그 위에 있던 것은 공개 뒤에 하나도 남지 않는다.
4. **(보충, 메인 판단 — 같은 원칙의 연장) 서버의 보기 방식이 store에 들어오기 전에는 보기 모양의 어떤 것도 그리지 않는다.**
   store의 view는 localStorage `shelf.ui`가 없으면 `grid`로 시작하고, 서버 `library_view`는 `useLibrarySettingsSync`의 effect에서 —
   그려진 프레임 하나 뒤에 — 들어온다. 측정(새 컨텍스트, list 사용자): grid 스켈레톤이 list 스켈레톤으로 바뀌며 CLS 0.012~0.039(5폭),
   설정이 800ms 늦으면 **grid 카드가 공개됐다가 list 행으로 바뀜**(통째 교체라 layout-shift는 0으로 셈). 판정:
   - 정해짐 = store가 view를 **안다**(`libraryViewKnown`: `shelf.ui`에 저장된 유효한 view / 서버 view를 담은 hydrate / 독자의 setView —
     저장하지 않는 플래그, store/ui.ts는 25) ∨ 설정 첫 실패(재시도를 기다리지 않음). 한 번 참이면 고정. 그 전에는 로딩 구역에 스켈레톤을
     그리지 않고, 공개도 기다린다. 첫 판(서버 view = store view 비교)은 **재방문 독자까지 설정 응답을 기다리게 한 회귀**였다(25 분석:
     설정 보류 시 1045ms 빈 칸) — 플래그로 바꿔 저장된 view는 첫 프레임에 그린다.
   - 빈 로딩 구역은 **저장된 view가 없는 브라우저에서만, 최대 1초**: 마운트 1초 뒤에도 정해지지 않으면 store의 view로 스켈레톤을 그린다(codex 비차단 #3 반영).
   - 저장된 view가 서버 값과 다르면(다른 기기에서 바꿈) 저장된 것이 먼저 그려지고 서버 값으로 바뀐다 — 저장값은 예측이고, 같은 원칙(저장된 선호 우선)이다.
     공개 쪽은 1항의 유예(서재 데이터 준비 뒤 1초)가 그대로 끝낸다.
   - 실패나 유예 뒤에 설정이 도착하면 보기 방식이 그때 바뀐다 — **의도된 동작**이다. 저장된 사용자 선호가 이겨야 하고,
     실패·지연 경로에서만 생긴다(codex 비차단 #2, 보류하지 않고 닫음).
   측정(판정 후): 첫 방문 list 5폭 CLS ≤ 0.0014, grid 모양 스켈레톤 프레임 0. 설정 800ms 지연 → list로 바로 공개. 설정 무응답 → 유예 뒤 store view.
   재방문(저장된 list): 첫 프레임에 list 스켈레톤(설정 800ms 지연에서도 t≈300ms).
   바뀐 것: `LibraryPage.tsx`(`viewSettled`, 로딩 구역 `data-testid="library-loading"`), `library.test.tsx` skeleton describe 테스트
   (서버 view 전 스켈레톤 없음 · 설정 전 grid 카드 없음 · 저장된 view는 설정 전에 그림 · 첫 실패에서 정해짐(재시도 보류 중) ·
   설정 무응답 시 store view · 빈 구역 상한), store/ui.ts·ui.test.ts의 `libraryViewKnown`(25), 도우미 `waitForLibrary`는
   `library-loading`이 사라지기를 기다린다(스켈레톤이 없는 로딩 상태가 생겼으므로).

감수하는 것: 768–1023폭(사이드바가 레일로 접힘)에서는 범위 이름이 구역 머리글로 옮겨 가 있으므로, **스켈레톤 동안 범위 이름이 보이지 않는다**.
로딩 중 heading 탐색에서도 h4가 빠진다. 공개는 마운트당 한 번이라 검색·범위·정렬 변경은 다시 스켈레톤으로 돌아가지 않는다 — 이 공백은 첫 로드에만 있다.

**FR-LIB-010(필수, 이어보기 최상단 노출)의 가장자리 동작을 바꾼다 — 메인 판단.** 정상 경로에서는 지금과 똑같이 보인다.
달라지는 것은 continue가 실패하거나 서재 데이터 준비 뒤 1초를 넘겨 답한 방문뿐이고, 그 방문에서는 줄이 나오지 않는다
(다음 방문에 보인다). 근거는 둘이다. ① UI-5.3 / prd 268행 "로딩 상태는 스켈레톤, 레이아웃 이동(CLS) 없음" — 늦게 들어온
줄은 그 방문의 카드 전부를 263px 민다. ② 실패한 방문에는 어차피 보일 것이 없다 — 판정 전에도 실패한 continue는 줄을 그리지 않았고,
판정 전과 달라지는 것은 "1초 넘게 늦었지만 결국 성공한" 방문 하나다. 메인이 사용자에게 보고한다.

### 3. 왜 CLS 게이트가 c를 못 봤나

구역 머리글은 `position: sticky; top: 0`이다. 같은 요소가 263px 움직였는데도 Chrome의 Layout Instability API는
그 프레임에 **layout-shift 항목을 내지 않았다**(요소 동일성은 DOM 식별자로 확인했다). 그래서 6.1의 `__shelfCls`는
판정 전에도 c를 0으로 셌다. c를 지키는 검사는 CLS가 아니라 **머리글의 처음 그려진 `top`과 정착한 `top`을 직접 비교하는 것**이다
(45의 프레임 프로브. e2e 단언은 54에게 제안).

### 4. 기각한 대안

- **현행 유지(스켈레톤에 머리글, 줄은 숨김)** — 이어보기가 있는 사용자는 서재를 열 때마다 머리글이 263px 내려간다.
  기준 스크린샷의 사용자(읽는 중 10권)가 바로 그 경우다. UI-5.3과 정면으로 충돌한다.
- **H2: 지난 방문의 줄 유무를 기억해 스켈레톤에 자리를 예약** — `store/ui.ts`에 상태가 하나 늘고, 예측이 틀린 방문
  (다 읽었거나 다른 기기에서 읽음)에서는 다시 밀린다. H1은 예측하지 않으므로 틀릴 일이 없다.
- **스켈레톤에 줄 자리를 항상 예약** — §4.3이 이미 기각했다(진행 중인 책이 없는 사용자에게 빈 직사각형).
- **(a) 진행률 저장 때 continue를 백그라운드로 갱신(`refetchType:'all'`)해 돌아올 때 보이는 65ms 스켈레톤을 없앰** — 메인이 기각했다.
  읽는 동안 저장할 때마다 비활성 쿼리를 다시 받는 비용이 이득보다 크다. HANDOFF에 기록한다.

### 5. 검증

- 유닛(library.test.tsx, 이어보기 describe): 판정 a(6.1 순서) · 응답 없음 · 한 번 실패 · 빈 캐시로 돌아옴 ·
  사라진 뒤 다시 채워짐 · 스켈레톤 동안 머리글 없음(E-60) — 모두 수정 전 빨강을 확인했다.
  뮤테이션 6종(유예 없음 / failureCount 무시 / isFetching 무시 / 공개 뒤 끼어듦 허용 / 사라진 뒤 회수 제거 /
  머리글을 스켈레톤 위에 그림)이 각각 해당 테스트를 빨강으로 만든다.
- codex: ①②는 2사이클(1사이클 차단 1건 → opus가 수정 → 2사이클 차단 0·비차단 0). H1은 별도 1회 — 차단 0, 비차단 3
  (태블릿 범위 이름 공백 = 위의 감수 항목, "남는 것 없음" 표현이 넓음 = 바깥 컨테이너는 남지만 움직이지 않음, 로딩 중 h4 부재).
- 실브라우저: 위 표. 머리글 단언은 대조군(판정 전 빌드)에서 FAIL `y=[63,326]`, 판정 후 PASS — 1440·1100·900 `y=[326]`, 700 `y=[337]`, 400 `y=[393]`(grid·list), 1440 continue 800ms 지연 `y=[326]`·응답 없음 `y=[63]`(줄 없음). 어느 경우나 DOM 요소 하나, 스켈레톤 위 0건.
- 남은 것(이 판정 밖): **list 보기 첫 스켈레톤이 grid 모양에서 list 모양으로 바뀌며 CLS 0.012~0.039** — store 기본 view와
  설정 반영 시점 문제, localStorage가 빈 첫 방문에서만 생긴다. 25에게 넘김. H1 뒤 1440폭 값이 0.0192 → 0.0204로 조금 커졌다
  (스켈레톤 위의 머리글이 빠져 밀리는 면적이 커짐).

### 6. 바뀐 것

- `web/src/features/library/LibraryPage.tsx` — 공개 조건과 래치, 스켈레톤 동안 `SectionHeader` 생략.
- `web/src/features/library/library.test.tsx` — 이어보기 describe 테스트 6개(신규 5, 수정 1), `renderLibrary(client?)`, `/api/continue` gate.
- `docs/ui-spec.md` — §4.3 amendment, Loading — skeleton 절 문장(이 판정 번호로).
- 기준 스크린샷 `docs/ui-shots/library-skeleton-loading-1440.png`은 아직 머리글을 그리고 있다(다시 찍어야 함, 54 경유).

## E-61 — **뷰어가 떠 있는 동안 셸은 마운트된 채 표시하지 않는다** (45 설계·54 발견, 메인 판단 2026-10-21 — 화면 변화 없음, ui-spec §3의 의도 유지, 접근성 결함 동반 수정) — BINDING

### 1. 문제 (출하 결함)

뷰어에서 서재로 돌아오면(브라우저 뒤로, 모바일 스와이프) laptop-1024와 mobile-400의 CLS가 0.110과 0.062다. 54가 01-library 6.1 return 변형 짝 검사에서 찾았고, E-60 전 빌드에도 있다.
원인은 이렇다. 뷰어 경로(`/series/:sid/books/:bid`)도 `matchPath('/series/:sid/*')`에 걸린다. 그래서 `App.tsx`는 뷰어에 가려진 TopBar에도 '라이브러리' 버튼을 달고,
그 바가 줄바꿈해 서재의 바보다 한 줄 높다. 실측(px, 서재 / 시리즈·뷰어)은 아래와 같다.

| 폭 | 1440 | 1024 | 768 | 400 |
|---|---|---|---|---|
| TopBar 높이 | 63 / 63 | 63 / **111** | 111 / 111 | 130 / **186** |

돌아오는 커밋에서 바와 본문 열이 48·56px 올라간다. 화면에는 보이지 않는다. 뷰어가 `fixed inset-0`에 불투명 `bg-bg`라 바를 다 덮기 때문이다.
그러나 Layout Instability는 가림을 따지지 않으므로 필드 CLS와 e2e가 모두 이 이동을 센다. 768과 1440은 두 경로의 높이가 같아 초록이었다.
같은 구조에서 접근성 결함도 하나 나온다. **뷰어에서 Tab을 누르면 가려진 셸로 포커스가 간다**(1440에서 40회 중 26회가 사이드바 루트, 스캔, 설정 버튼에 떨어짐).

### 2. 판정

1. 뷰어 경로에서 셸(`.shell`: 사이드바, TopBar, 본문 열)은 **마운트된 채 `display:none`** 이다. jsdom 테스트가 볼 수 있도록 인라인 style로 준다.
   뷰어 라우트 요소는 셸 밖, `.app` 바로 아래의 `role="main"` 래퍼 안에서 그려진다. 셸의 `<main>`이 표시되지 않는 동안 뷰어가 랜드마크를 잃지 않게 하려는 것이다.
2. ui-spec §3의 "Viewer (renders over the shell, not instead of it)"는 유지한다. 셸은 교체되지 않는다. 상태와 DOM 노드가 그대로 남고, 뷰어가 떠 있는 동안 보이지 않을 뿐이다.
   화면은 전과 같다. 뷰어가 이미 셸을 완전히 덮고 있었다.
3. 돌아올 때 셸은 새로 표시되는 것이지 이동하는 것이 아니다. 따라서 뷰어→서재와 뷰어→시리즈 상세 모두 이동이 없다.

### 3. 기각한 대안 (스크래치 운영 빌드, 4폭 × 복귀 경로 둘, CLS)

| 안 | 뷰어→서재 1024 / 400 | 뷰어→시리즈 1024 / 400 | 기각 사유 |
|---|---|---|---|
| 현행 | 0.110 / 0.062 | 0 / 0 | — |
| 뷰어에서 `showBack=false` | 0 / 0 | **0.110 / 0.062** | 문제를 다른 복귀 경로로 옮길 뿐 |
| 가려진 TopBar만 `visibility:hidden` | 0.033 / 0.055 | 0 / 0 | 본문 열이 여전히 이동 |
| 뷰어에서 TopBar 미렌더 | 0.047 / 0.151 | 0.083 / 0.216 | 더 나빠짐(768·1440도 빨강) |
| 뷰어에서 셸 언마운트 | 0 / 0 | 0 / 0 | 같은 수치지만 §3 "not instead of it"과 어긋나고, 복귀마다 셸을 다시 마운트 |
| **채택** | **0 / 0** | **0 / 0** | 768·1440의 잔여 0.0011·0.0026도 0 |

### 4. 검증

- 유닛 `appShell.test.tsx`(routing describe의 E-61 두 개, 기존 :222 테스트를 대체):
  - 뷰어 경로에서 셸은 문서에 있고(`hidden: true`로만 찾힘) 보이지 않는다.
  - 뷰어는 보이고 셸 밖에 있으며 main 랜드마크 안에 있다.
  - 서재→뷰어→다음 권→`?page=`→서재로 오가는 동안 사이드바와 검색칸이 같은 노드로 유지되고, 뷰어는 한 번만 마운트된다.
  - 뮤턴트 다섯은 각각 빨강이다: Outlet을 셸 안에 둠 / 셸 언마운트 / 숨기지 않음 / `aria-hidden`만 줌 / 랜드마크 없는 래퍼.
    `key={location.pathname}`로 권마다 다시 마운트하는 것도 빨강이다.
- 게이트: typecheck 0, `eslint .` 0, vitest 47파일 1164/1164, vite build(스크래치 outDir).
- 실브라우저: 스크래치 운영 빌드(메인 트리, 10-23)에서 4폭 × 두 경로 CLS 8건 모두 0.0000(전 0.110·0.062). 뷰어 Tab 40회 중 `.shell` 포커스 0(1440·400; 전 26). 뷰어에서 main 랜드마크 1개이고 뷰어가 그 안에 있다. 돌아온 서재 1024의 바는 y0·63px.
- e2e는 54가 01-library와 04-viewer에 넣는다(4폭 × 두 경로 CLS ≤ 0.01, 뷰어 Tab 40회 중 `.shell` 포커스 0).
- codex 1회: 차단 0. 비차단 4건 중 3건을 수용했다(테스트가 display를 강제하도록, 진입 경로와 권 이동 연속성, 랜드마크).
  1건은 반박했다(숨긴 셸의 측정 의존). 셸·ds·lib에 ResizeObserver나 getBoundingClientRect가 없고, 나갈 때의 포커스는 이번 변경과 무관하다.

### 5. 바뀐 것

- `web/src/App.tsx` — 셸 래퍼의 인라인 style, Outlet 위치, 뷰어 `role="main"` 래퍼, 주석.
- `web/src/components/shell/appShell.test.tsx` — 위 테스트.
- `docs/ui-spec.md` §3 라우팅 표의 Viewer 행에 이 판정 참조.

## E-62 — **숨은 크롬은 inert다. 키보드로 들어간 포커스는 자동숨김을 보류하고, 숨을 때 바 안의 포커스는 뷰어 루트로 간다** (25 설계·45 발견, 메인 판단 2026-10-23 — 포인터 사용자에게 보이는 동작 변화 없음, E-27의 "크롬을 부르는 것" 목록 유지) — BINDING

### 1. 문제 (출하 결함)

45의 접근성 감사(1440·400, Chrome AX 트리와 Tab 순회)에서 나왔다. 크롬이 숨은 동안(`data-chrome="hidden"`, 상·하단 바 `opacity:0; pointer-events:none`)에도
바의 뒤로·라이브러리·입력·페이지 슬라이더·썸네일이 Tab으로 포커스를 받는다. 크롬은 깨어나지 않으므로 포커스는 보이지 않는 컨트롤에 있다(WCAG 2.4.7).
화면낭독기에는 읽는 동안에도 두 바가 그대로 들린다. ui-spec:2135의 숨은 상태는 포인터만 막았고, 키보드와 보조기술 쪽 짝이 없었다.

### 2. 판정

1. 숨은 크롬의 두 바는 **`inert`** 다. 크롬이 보이면 inert를 푼다. React 18이 `inert` prop을 버리므로 바 루트에 DOM 속성으로 준다.
2. 크롬을 부르는 것은 E-27의 목록 그대로다(상·하단 44px 가장자리, 중앙 탭, `H`). 포커스는 크롬을 부르지 않는다.
   키보드 독자의 경로는 `H`다(ui-spec:1862). **텍스트가 아닌 input(radio·range)에 포커스가 있어도 `H`가 먹는다.** 전에는 입력칸으로 보아 무시했고,
   그러면 seg나 슬라이더에 있는 독자는 키로 크롬을 내릴 수 없었다.
3. **키보드가 바 안에 있으면 자동숨김(2 600 ms)이 미뤄진다.** E-30의 포인터 보류(`chromeHeld`, 플래그)와 독립이다. 키보드 쪽은 **플래그가 아니라 질문**이다.
   뷰어가 스토어에 등록한 술어 "마지막 입력이 페이지 넘김이 아닌 키이고 `document.activeElement`가 바 안인가"를 자동숨김 타이머가 **울릴 때** 묻는다.
   예이면 2 600 ms 뒤에 다시 묻고, 아니오이면 숨긴다. 그래서 키보드가 바를 떠나면 떠난 뒤 첫 마감에 숨는다(떠난 순간부터 다시 2 600 ms가 아니다).
   스테이지 위 mousemove(E-30의 셋째 해제 경로)는 포인터 보류만 푼다. 보류가 없으면 `H` → Tab으로 컨트롤을 고르는 동안 2 600 ms가 지나 크롬이 숨고,
   1에 따라 포커스가 사라진다.
   - 질문인 이유(첫 구현은 focusin/focusout으로 켜고 끄는 플래그였고 codex 리뷰가 셋을 막았다): 포커스된 썸네일이 `T`로 사라지면 React가 커밋 중 이벤트를 누르므로
     blur가 오지 않아 보류가 영영 남았다. 클릭으로 포커스된 슬라이더를 키로 조작하면 포커스 이동이 없어 보류가 걸리지 않았다.
     다음 권의 `open()`이 상태를 초기화하며 유효한 보류를 버렸다. 술어는 마감 시점의 DOM을 읽으므로 셋 다 성립하지 않는다.
4. **포인터·터치로 생긴 포커스와 키로 넘긴 페이지는 보류가 아니다.** 바 안의 컨트롤을 클릭하거나 탭해도 포커스는 그 컨트롤에 간다.
   모든 포커스에 보류를 걸면 마우스로 '양면'을 누른 독자의 크롬이 포커스가 떠날 때까지 숨지 않고, 터치에서는 E-30이 고친 결함
   ("400에서 바를 한 번 탭하면 크롬이 영영 고정")이 그대로 돌아온다. 마찬가지로 썸네일을 클릭한 뒤 ←/→/Space로 계속 읽는 독자는 포커스가 바에 남아 있다.
   이 키를 보류로 세면 읽는 내내 크롬이 고정되므로, 페이지 넘김 키는 "읽기"로 기록한다(`readNext`/`readPrev`).
   마지막 입력은 `window` capture 단계의 keydown·pointerdown·pointerup으로 기록한다. 뷰어 루트에 걸면 `body`에서 시작한 첫 Tab이 루트를 지나지 않아 놓친다.
   수정자 키만 누른 keydown(Shift·Control·Alt·Meta·CapsLock 등)은 기록하지 않는다. 클릭한 컨트롤 위에서 Shift 한 번으로 크롬이 고정되지 않게 하려는 것이다.
   pointerup도 포인터로 친다. 슬라이더를 끄는 중 누른 `H`(무시된다)가 놓은 뒤까지 키보드로 남지 않게 하려는 것이다.
   jsdom이 `:focus-visible`을 판정하지 못하므로 그 선택자에는 기대지 않는다.
   - 결과: `H` → Tab으로 바에 들어간 뒤 키로 페이지를 넘기면 보류가 풀린다(읽기로 돌아간 것으로 본다). 슬라이더를 끄는 중에는 `H`가 아무것도 하지 않는다
     (숨으며 포커스가 루트로 가면 슬라이더 blur가 커밋·이동을 일으켜 크롬을 곧바로 다시 깨웠다).
5. **크롬이 숨을 때 포커스가 바 안에 있으면 뷰어 루트로 옮긴다**(`[data-role=viewer]`, `tabIndex=-1`, 포커스 링 없음 — `ds/Dialog` 패널과 같은 이유).
   입력 방식과 상관없이 한다. inert가 포커스를 `body`로 떨어뜨리면 뷰어의 키(←/→/Space/`H`)가 듣지 않기 때문이다. 링이 없으므로 포인터 독자에게는 보이지 않는다.
   `T`가 썸네일 띠를 닫을 때 포커스가 띠 안에 있어도 같다. 띠가 언마운트되기 **전에** 루트로 옮긴다. 사라진 뒤에는 `activeElement`가 이미 `body`다.

### 3. 기각한 대안

- **포커스가 크롬을 깨운다.** E-27의 닫힌 목록에 다섯째 경로를 더하는 개정이다. 그렇게 해도 3·5의 보류와 착지가 똑같이 필요하므로 변경이 더 크다.
  또 화면낭독기 독자는 읽는 동안 두 바를 계속 듣게 된다(ui-spec:1343 "while reading, there is no UI").
- **`aria-hidden`만 준다.** AX 트리에서는 빠지지만 Tab은 여전히 들어간다.
- **포커스 보류를 모든 포커스에 건다.** 2-4의 E-30 회귀다.
- **키보드 보류를 focusin/focusout으로 유지하는 플래그.** 첫 구현이었다. 2-3에 적은 세 경로(사라진 노드, 포커스 이동 없는 키 조작, 다음 권 초기화)에서 상태가 DOM과 어긋난다.
  경로마다 보정을 붙이는 것보다 마감 때 DOM을 읽는 편이 작고 닫혀 있다.

### 4. 검증

- 유닛(vitest, jsdom): 숨은 바의 `inert` 속성, 술어 보류(Tab 진입 3 500 ms 유지 / 떠난 뒤 첫 마감에 숨음), 1사이클 차단 세 경로(`T`로 사라진 썸네일,
  클릭한 슬라이더를 키로 조작, 다음 권 로딩 중 보류 유지), 드래그 중 `H`, 수정자 키·pointerup, 띠를 닫을 때 루트 착지, E-30 회귀 감시(클릭·터치 탭 뒤 숨음,
  썸네일 클릭 뒤 화살표로 읽기). jsdom에는 inert 의미가 없으므로 포커스 위치가 아니라 속성과 전환 로그를 단언한다. 각 테스트는 해당 수정을 되돌린 스크래치 뮤테이션에서 RED였다.
- 리뷰: codex 2사이클. 1사이클 차단 3건 + 비차단 1건 → 술어 모델로 수정. 2사이클 차단 0, 비차단 3건(수정자 키 / 숨은 탭에서 재무장 / 해제 테스트 공백) 중
  수정자 키와 해제 테스트는 후속 묶음에서 반영, 숨은 탭 재무장은 브라우저 스로틀링 아래에서 무해하므로 보류.
- 실브라우저(Chrome, 1440·400, 400은 터치 에뮬레이션): 숨은 상태 Tab ×10이 바에 0회, AX 트리에 뒤로·라이브러리 0. `H` → Tab → 3 500 ms 동안 visible,
  루트로 옮기면 약 2 605 ms 뒤 숨음. 숨을 때 포커스가 `[data-role=viewer]`로 가고 링이 그려지지 않음. 마우스 클릭·터치 탭 뒤 2 525~2 607 ms에 숨음(E-30 회귀 없음).
  라디오·슬라이더에서 `H`가 토글되고, 슬라이더 ←/→는 한 칸씩 움직임. 접근성 감사 도구의 뷰어 Tab 문제 요소 5 → 0.
- e2e(54, `web/e2e/09-viewer-chrome.spec.ts` 끝): 기대값 전부를 4폭에서 단언하고, 바 버튼에서 →로 넘기면 보류하지 않는다는 것도 확인한다. mobile-400 터치 탭 경우도 있다.
  거기에 **E-30 §2 터치 조항의 브라우저 tier 가드**가 생겼다(`a finger resting on a bar does not hold the chrome`). 짧은 탭으로는 `pointerType` 검사를 지운 뮤턴트가 살아남는다.
  지금 구조(`onPointerOver`/`Out`)에서는 명세상 pointerup·pointercancel 뒤 `pointerout:touch`가 반드시 와서 보류가 곧 풀리기 때문이다.
  차이는 손가락이 바 위에 머무는 동안에만 보이므로, CDP `Input.dispatchTouchEvent`로 touchStart를 3 500 ms 유지했다. Chrome 150 실측 순서는
  `pointerover:touch` → `pointerenter` → `pointerdown:touch`이고, touchEnd까지 다른 이벤트는 없다. 이 상태에서 약 2 600 ms에 숨는 것을 단언하고, 뮤턴트에서는 RED다.
  E-30 §6의 "유닛 케이스만 지우면 아무것도 빨개지지 않는다"는 유닛 tier에 대해서는 여전히 맞다.

### 5. 바뀐 것

- `web/src/store/viewer.ts`: `registerChromeFocusHold`(술어 등록·해제), `armAutoHide`가 마감 때 술어를 묻고 예이면 재무장, 드래그 중 `toggleChrome` 무시.
  포인터 보류(`chromeHeld`, 인자 없는 `holdChrome`/`releaseChrome`)는 E-30 그대로다.
- `web/src/features/viewer/ViewerPage.tsx`: 입력 방식 기록(`window` capture), 술어 등록, 페이지 넘김을 "읽기"로 기록, 숨을 때·띠를 닫을 때 루트 착지, 루트 `tabIndex=-1`.
- `ViewerTopBar.tsx`·`ViewerBottomBar.tsx`: 숨으면 바 루트에 `inert`(layout effect, `toggleAttribute`).
- `useViewerKeys.ts`: 텍스트가 아닌 input에서 `H`만 통과.
- `docs/ui-spec.md` §6.1 크롬 표·보류 문단, §8.2·§8.3, §9 12행. §6.1의 소스 줄 번호는 심볼 이름으로 바꿨다(코드가 움직이면 다시 틀어지므로).

## E-63 — **SPA의 JS·CSS는 gzip으로만 embed한다. gzip을 받는 요청에는 그 바이트를, 받지 않는 요청에는 한 번 푼 바이트를 준다** (사용자 채택 B안·ea 설계, 메인 판단 2026-10-26 — 화면 변화 없음, HTTP 계약표(arch §7) 변화 없음) — BINDING

### 1. 문제

릴리스 크기 예산(E-19, `internal/buildinfo/release_budget_test.go`)의 여유가 linux/amd64 기본 변형에서 약 49 KB만 남았다. 새 기능 하나로 넘칠 크기다.
SPA는 JS·CSS(약 475 KB)를 압축 없이 embed하고, 정적 핸들러도 압축 없이 보낸다(`Accept-Encoding`을 보지 않는다).
분석 근거는 `handoffs/precompress-analysis.md`(ea, 2026-10-23, 실제 빌드 세 변형 측정)다.

### 2. 판정

1. 빌드(`make web`, 따라서 `make build`·`make release`)는 `pnpm build` 뒤 `tools/precompress`로 `web/dist/assets/` 아래 `*.js`·`*.css`를
   `*.gz`로 바꾸고 원본을 지운다. Go 표준 라이브러리 `compress/gzip`(BestCompression, 헤더의 시각·이름 비움)이므로 출력 바이트는 입력과 Go 버전에만 묶이고,
   그 버전은 `MEASURED_TOOLCHAIN`이 이미 고정한다. node zlib나 시스템 gzip은 버전마다 바이트가 달라질 수 있어 쓰지 않는다.
2. 폰트(woff2, 이미 brotli 압축)·`index.html`(요청마다 `<base href>`를 끼운다)·그 밖의 파일은 그대로 둔다.
3. 서버(`internal/httpapi/spa.go`)는 `assets/` 아래 이름이 없고 `이름.gz`가 있을 때만 압축 표현으로 다룬다.
   `Accept-Encoding`이 gzip을 허용하면(RFC 9110 §12.5.3: 명시한 `gzip`의 q > 0, 명시가 없으면 `*`의 q > 0) 그 바이트를 `Content-Encoding: gzip`으로,
   아니면 프로세스당 한 번 푼 바이트를 보낸다. 둘 다 `Vary: Accept-Encoding`을 달고, 기존 `immutable`은 성공 응답(200·206·304)에만 단다(§4의 412 수정). `Content-Type`은 원래 확장자로 정한다.
   Range·HEAD는 지금처럼 `http.ServeContent`가 처리하고, Range는 고른 표현에 적용된다. 오류 응답(416 등)에는 `Content-Encoding`을 달지 않는다.
4. 원본이 있으면 지금과 똑같이 보낸다. 그래서 `make web-gates`의 build(검증용, 압축 안 함)로 만든 `web/dist`를 embed한 바이너리도 그대로 동작한다.
   반대로 압축을 거친 `web/dist`는 `vite preview`가 자산을 읽지 못한다. `pnpm build`를 다시 하면 돌아온다.
5. 크기 숫자(`MEASURED_*`, README `## Build`)는 커밋 직전 최종 측정에서 한꺼번에 바꾼다. 분석 때 실측한 절감은 default·nopdf 315 392 B, avif 327 680 B다.

### 3. 기각한 대안

- **현행 유지.** 여유 약 49 KB.
- **brotli만 embed + 해제 폴백.** 표준 라이브러리에 brotli 디코더가 없다. `github.com/andybalholm/brotli` 링크 비용이 +2 281 472 B(실측)로 절감의 여섯 배를 넘는다.
- **brotli + gzip을 둘 다 embed.** 절감이 약 203 KB(계산)로 줄고, 전송은 약 22 KB 줄지만 LAN에서는 의미가 없으며, 빌드에 brotli 인코더가 하나 더 필요하다.
- **원본과 gzip을 둘 다 embed.** 절감이 사라진다.
- **응답 압축 미들웨어.** 바이너리는 줄지 않고 요청마다 CPU를 쓴다.
- `pdfium.wasm` 압축(약 2.8 MB)은 E-19가 제3자 바이너리 vendoring 비용으로 기각한 그대로 둔다(사용자, 2026-10-26).

### 4. 검증

- 유닛: `tools/precompress/main_test.go`는 원본 교체와 왕복, 결정성(사본 둘의 바이트 일치, 헤더 시각·이름 비움, BestCompression), 멱등,
  rename 실패 때 원본 보존과 재실행 수렴, 심볼릭 링크 건너뜀을 본다. `internal/httpapi/spa_precompressed_test.go`는 협상표(q=0, `*`, 대소문자,
  `x-gzip`, 형식 오류 q, `gzip;q=0, identity;q=0`), `Vary`·`Content-Type`·`Content-Length`, HEAD, 단일 Range(양쪽 표현), 다중 Range, 416에 gzip 표시 없음,
  index.html·클라이언트 라우트·평문 자산 불변, 깨진 `.gz`, 동시 첫 요청의 해제 1회, 서버별 캐시, 서버와 함께 수거되는 캐시를 본다.
  테스트를 먼저 써서 수정 전 코드에서 빨갛게 나오는 것을 확인했다. 스크래치 뮤테이션 19개(Vary 제거, q=0 허용, Content-Encoding을 먼저 설정, 416 표시,
  캐시 생략·전역화·잠금 없는 check-then-set, 원본 선삭제 등)가 전부 RED였다.
- 다중 Range: go.mod가 `go 1.25`라 go1.26.9의 GODEBUG 기본값 `httpservecontentmaxranges=1`이 지금은 다중 Range를 막아 결함이 가려진다.
  go.mod를 올리는 순간 드러나므로 테스트가 GODEBUG를 1.26 기본값으로 고정하고 본다.
- 리뷰: codex 1회. 수용(다중 Range + gzip이 multipart 봉투에 gzip을 붙임 / 캐시가 패키지 전역이라 Server가 수거되지 않음 / 동시 첫 해제·두 서버 테스트 / precompress 실패 경로 테스트),
  반박(`identity;q=0`이면 406 — RFC 9110은 헤더를 무시하고 압축 없이 보내는 것을 허용하고, 그쪽이 어느 클라이언트에게도 틀리지 않는다),
  보류(평문 자산에도 있던 동작: `If-Match`에 대한 412가 `immutable`을 그대로 단다). 수정은 구현자가 아닌 에이전트가 했다.
  보류분은 뒤이어 고쳤다(T2, "새 결함 보류 없음"): `assetWriter`가 `Cache-Control`을 상태 코드를 쓰는 순간 200·206·304에만 단다(304는 RFC 9110 §15.4.5).
  ServeContent의 412는 416과 달리 헤더 정리를 거치지 않기 때문이다. 평문 자산도 같은 래퍼를 쓴다. 테스트는 412·416·304·206·200 × gzip·identity·평문 표이고,
  뮤테이션 7개(정책 선설정 ×3 경로, 304 누락, 상태 무관 설정, 평문 래퍼 제거, 304에 gzip 표시)가 전부 RED였다. codex 1회: 차단 0, 비차단 1(304의 Content-Encoding 미검사) 수용.
- 게이트: 합친 트리 사본에서 `make lint`·`make test` exit 0. 좁은 `-race -count=3`도 통과.
- 실바이너리(`make build`, go1.26.9): `precompress: 2 files, 476469 -> 147774 bytes`. curl로 gzip 요청 → `Content-Encoding: gzip`, 본문이 embed된 `.gz`와 바이트 일치.
  `Accept-Encoding` 없음 → 원본 429 076 B를 그대로 보냄. HEAD·Range·`gzip;q=0`도 기대대로이고, `/`에는 `Content-Encoding`·`Vary`가 없다.
  Chrome 156(1440): JS 137 332 B를 받아 429 076 B로 풀고 CSS가 적용된다. 라이브러리가 렌더링되고 콘솔 오류 0.
- e2e 영향(54 확인): 자산 헤더·크기를 단언하는 곳이 없다. 9단계는 web/dist를 prune하고, `--no-build` 신선도 검사(`find web/dist -newer $BIN`)는
  `web`이 `build-go`보다 앞서므로 영향이 없다. 실 e2e 라운드는 이 판정에서 돌리지 않았다.
- 최종 측정(2026-10-26, `20261026-182611`, go1.26.9): `precompress: 2 files, 483955 -> 149380 bytes`. default 33 210 530 B · avif 34 787 593 B · nopdf 22 630 562 B, 예산 여유 343 902 B.

### 5. 바뀐 것

- `tools/precompress/`(새), `Makefile`의 `web:` 레시피.
- `internal/httpapi/spa.go`, `internal/httpapi/spa_precompressed_test.go`(새).
- `docs/arch-backend.md` §2(그림의 `middleware.go`에 있지도 않던 "gzip-exempt"를 정정), §2.1 Serving rules 한 줄, §11 빌드 한 줄.

## E-64 — **가져오기는 `started_at`을 늦추지 않고, `updated_at`이 없는 prefs 행은 merge에서 로컬 설정에 진다 (AMENDMENT A-17)** (사용자 결정 "현재 동작을 명세에 적기"·25 발견, 메인 판단 2026-10-26 — 코드 변화 없음, 와이어 모양 변화 없음) — BINDING

### 1. 문제

arch §7.11은 가져오기를 한 문장으로 정했다. "`book_id`로 합치되 `updated_at`이 더 최신인 행을 남기고, `?strategy=replace`는 무조건 덮는다."
25의 g1 리뷰(차단 2건)가 이 문장과 구현(`internal/userdata/export.go`)이 두 곳에서 어긋남을 찾았다.

- **prefs.** 내보내기 문서의 `prefs` 행에는 `updated_at`이 없다. 그러니 "더 최신인 행"이 정의되지 않는다. 구현은 merge에서 `ON CONFLICT DO NOTHING`(로컬 설정이 이김)이고, replace에서만 덮는다.
- **`started_at`.** 들어온 행이 기록될 때(merge에서 `updated_at`이 이기거나 replace일 때) `started_at`은 `min(로컬, 들어온 값)`으로 남는다. replace도 같은 SQL 문을 쓰므로 똑같다(`export.go:171`, 20 확인). 그래서 "무조건 덮는다"도 이 열에 대해서는 틀리다.
- **`last_page`.** 기록할 때 `clampPage`로 `[1, page_count]`에 맞춘다(`page_count > 0`일 때만 위쪽). 진도 쓰기와 같은 정규화다. 옛 문장은 이것도 말하지 않았다.

### 2. 판정

현재 동작이 맞고, 명세를 그쪽에 맞춘다. arch §7.11에 A-17 문단을 넣고, impl-plan §0.3 표를 먼저 갱신했다(A-7).

1. 가져오기는 어느 전략에서도 `started_at`을 늦추지 않는다. 들어온 항목이 기존 행 위에 기록되면(merge에서 들어온 `updated_at`이 더 최신이거나 replace) 둘 중 이른 값을 남긴다. merge가 로컬 행을 남기면 그 항목은 기록되지 않으므로, 들어온 값이 더 일러도 로컬 `started_at`이 그대로다. `started_at`은 "처음 연 때"이고 어느 한 쓰기에 속하지 않는다. §7.6 A-14(E-45)가 진도 쓰기에서 이미 주는 취급과 같다. 들어온 `started_at`이 0이면 그 행의 `updated_at`으로 읽는다.
2. merge(기본)에서 로컬 설정이 있는 책의 들어온 prefs 행은 버린다. 로컬 설정이 없는 책은 들어온 행을 받는다. replace는 덮는다. 세 필드가 모두 `null`인 행은 두 전략 모두 무시한다(로컬 설정을 지우지 않는다). 저장되는 prefs의 `updated_at`은 가져온 시각이다. `imported`/`skipped`/`conflicts`는 `items`만 센다.
3. `items`에서 `updated_at`이 같으면 merge는 로컬을 남긴다.
4. 기록되는 `last_page`는 `[1, page_count]`로 자른다(`page_count > 0`일 때만 위쪽). 진도 쓰기 경로와 같다.

**개정(amendment)이지 날카롭게 하기(sharpening, E-14/E-15)가 아니다.** 와이어 모양은 그대로다. 그러나 옛 문장을 글자대로 믿은 클라이언트나 테스트는 틀린 것이 된다. replace로 `started_at`을 되돌리거나, merge로 들어온 prefs가 이기기를 기대했다면 그렇다.

### 3. 기각한 대안

- **코드를 옛 문장에 맞추기.** prefs에 시각이 없으니 "최신"을 판정할 근거가 없다. 내보내기 형식(`shelf-progress/1`)에 `updated_at`을 더하면 형식 개정이 된다. `started_at`을 덮으면 처음 연 때가 기기 사이에서 늦어지는 쪽으로만 흔들린다. 사용자는 현재 동작을 명세에 적기로 결정했다.

### 4. 검증

- 코드는 바뀌지 않았다. A-17의 네 항목은 `internal/userdata/userdata_test.go`가 고정한다(25, 판정 뒤 추가·정리, 뮤턴트 15개 전부 빨강):
  - `started_at`: `TestImport_keepsTheEarlierStartedAt` — merge·replace 양쪽, merge가 건너뛴 행(로컬 100/300, 들어온 행 50/200 → 100)까지. 0은 `TestImport_readsAZeroStartedAtAsItsUpdatedAt`.
  - `last_page` clamp: `TestImport_clampsPageNumbersLikeTheWritePath`.
  - prefs: `TestImport_prefsAgainstAnExistingOverride`(가져온 시각, 집계 제외 포함), `TestImport_allNullPrefsRowIsIgnored`.
  - tie: `TestImport_mergeKeepsTheNewerRow_replaceOverwrites`.
  - HTTP 기본 전략이 merge인 것은 `internal/httpapi/progress_import_test.go`가 본다.
- `tools/contractcheck`의 checkAmendments가 impl-plan 행과 arch의 `AMENDMENT A-17` 표지를 대조한다. 초록이다.

### 5. 바뀐 것

- `docs/arch-backend.md` §7 머리말(A-1…A-17, A-17 요약)과 §7.11의 A-17 문단.
- `docs/impl-plan.md` §0.3 A-17 행과 각주, §0.3 참조 범위(A-1 … A-17).

## E-65 — **페이지 끝점은 서빙 시점에 드러난 암호화·손상·미지원 압축에 `422 unprocessable`을 준다 (AMENDMENT A-18)** (20 발견, 메인 판단 2026-10-26 — E-64와 같은 원칙 "서버가 이미 하는 일을 명세에 적는다", 코드·골든 변화 없음) — BINDING

### 1. 문제

암호화된 책의 페이지 요청에 상태 코드가 두 개 있다. `internal/httpapi/pages.go:68`은 `404 not_found`, `sourceError`(`pages.go:393`)의 `archive.ErrEncrypted`는 `422 unprocessable`이다.
arch §7.6 `GET /api/books/{bid}/pages/{n}`의 오류 목록에는 404·409·501·503만 있고, 422는 §7.2 봉투의 일반 정의("understood but cannot be produced")로만 있다.

### 2. 판정

두 코드는 충돌이 아니다. 다른 상황이다. 이름으로 나눈다.

- **`404`: 색인이 `encrypted`로 기록한 책.** 그 상태만으로 거부한다. 페이지 행이나 `page_count`와 무관하다(`pages.go:68`, E-54 §4 "`encrypted`는 자기 자격으로 거부"). `page_count`가 0이어서가 아니다.
- **`404`: `n`이 `[1, page_count]` 안인데 색인에 그 페이지 행이 없는 경우**(`pages.go:85`). 이미 하던 동작이고, 같은 개정에서 목록에 적었다.
- **`422 unprocessable`: 색인은 그 항목을 페이지로 올렸는데, 서빙 시점에 열어 보니 암호화(`ErrEncrypted`)·손상(`ErrCorrupt`)·이 빌드가 풀 수 없는 압축 방식(`ErrUnsupportedMethod`)으로 드러난 경우.** 스캔 뒤 파일이 바뀌었거나, nested 내부 아카이브처럼 스캔이 내용까지 열어 보지 않는 곳에서 생긴다(스캔은 중앙 디렉터리만 읽는다).
  §7.6 목록에 이 한 줄을 넣었다. 404와 가르는 이유: 404는 "색인에 그런 페이지가 없다" 또는 "색인이 `encrypted`로 기록해 상태로 거부한다"이고, 422는 "색인은 페이지로 올렸고 거부 상태도 아닌데, 서빙 시점에 만들 수 없다"이다. 색인이 아직 모르는 손상을 404로 말하면 사용자를 엉뚱한 곳(이동·삭제)으로 보낸다.

**개정이다(A-18).** A-16 스스로의 기준이다. 나열된 집합을 넓히면 옛 집합으로 분기하던 클라이언트의 망라성이 깨진다. 이 끝점의 오류 목록에 422를 더하는(그리고 페이지 행 없음의 404를 적는) 것이 그 모양이다. 서버가 이미 보내던 코드라 코드는 그대로다. impl-plan §0.3 표에 A-18 행을 먼저 넣었다(A-7).

### 3. 검증

- 코드 변화 없음. 이미 고정하는 테스트: `internal/httpapi/params_test.go:267-269`(`sourceError` 매핑 세 개), `internal/httpapi/pages_test.go:843-844`(봉투 코드, 원인 비노출). 색인상 `encrypted`의 404는 `pages_test.go:798` `TestPage_encryptedBookIsRefusedEvenWithPageRows`가 본다.
- SPA: 페이지는 `<img>`로 받고 `PageFrame.tsx`의 `onError`가 상태 코드와 무관하게 같은 실패 상태를 그린다. `features/viewer/bookErrors.ts`는 `GET /api/books/{bid}`용이라 페이지 응답에 닿지 않는다. 어긋남 없음.
- 골든 변화 없음. contractcheck 45 agree.

### 4. 바뀐 것

- `docs/arch-backend.md` §7.6 페이지 오류 목록(404의 `encrypted` 문장, `AMENDMENT A-18` 항목: 페이지 행 없음의 404와 422), §7 머리말(A-1…A-18, A-18 요약).
- `docs/impl-plan.md` §0.3 A-18 행과 각주, §0.3 참조 범위(A-1 … A-18).

## E-66 — **test-int는 gates 5/5에서 실 라운드(e2e)와 함께 돈다. 실 루트에서는 결정적 표본만 돌리고, 전량은 `make test-int-full`로 릴리스 전에 돌린다** (사용자 결정 ②, 2026-10-26 · ea·45 설계, 메인 배분 — 게이트 수 다섯 그대로, 화면·HTTP 계약 변화 없음) — BINDING

### 1. 문제

- `make test-int`(impl-plan §6.2)는 어느 게이트에도 없었다. 사람의 기억에 맡긴 게이트는 돌지 않는다(HANDOFF §6.5, `e2e-synthetic`이 세 세션 동안 깨져 있던 일).
- 실 루트 실측(10-26, ea): 1804 s 만에 zipidx가 30분 타임아웃에 걸렸다(ZIP 11 080개 중 6 178개). hv3 794 s, integration 359 s.
  hv3는 시간 대부분이 탐색이다. 두 테스트가 각자 ZIP 11 080개의 중앙 디렉터리를 연다. 전량은 게이트가 될 수 없다.
- `SHELF_TEST_ROOT` 없이 부르면 루트가 필요한 테스트가 skip하고 exit 0으로 끝난다. 게이트에 묶으면 그 skip이 RAN으로 읽힌다.

### 2. 판정

1. 게이트 5/5는 `make e2e`와 `make test-int`(표본)다. 한 줄에 `&&`로 묶고 기록도 하나다. 둘 다 0일 때만 RAN이다.
   `GATES_E2E=0`이면 둘 다 SKIPPED다. `GATES_TOTAL`은 5 그대로다.
2. 표본은 `SHELF_TEST_SAMPLE`로 정한다. 값은 양의 정수 N이나 `all`이다. unset은 전량이다(go test를 직접 부르는 경우). 그 밖의 값은 실패다.
   Make는 `TEST_INT_SAMPLE`(기본 500, 실측 후 확정)을 넘긴다.
   규칙: 루트 기준 slash 상대 경로마다 sha256("shelf-sample/1"‖0x00‖rel)를 구해 그 순서로 앞 N개를 고르고(bottom-k), 테스트 파일에 적은 고정 표본(pinned)을 더한다.
   등간격과 달리 파일이 하나 늘어도 표본은 많아야 하나만 바뀌고, 마운트 경로와도 무관하다.
   zipidx의 N은 비교할 ZIP 수다. hv3의 N은 중첩 HV3를 찾으려고 열어 볼 ZIP 수다. 느슨한 `.hv3`와 pinned는 항상 들어가고, 탐색은 패키지에서 한 번만 한다.
   rar4(20 s)와 integration(큐레이션 부분집합)은 표본 대상이 아니다. 표본이면 로그에 "sample N of M (…) + k pinned"를 남긴다.
3. `make test-int-full`은 `SHELF_TEST_SAMPLE=all`, `-timeout 120m`이다. 게이트가 아니며, 릴리스 전(커밋 승인 직전)에 돈다.
4. 미디어 루트 경로는 `scripts/e2e/media-root` 한 줄에만 둔다. Makefile의 `SHELF_TEST_ROOT` 기본값과 `scripts/e2e/e2e.sh`·`e2e-config.sh`의 `SHELF_E2E_ROOT` 기본값이 그 파일을 읽는다.
5. `make gates`는 `GATES_E2E`가 0이 아니면, 게이트를 하나도 돌리기 전에 test-int와 e2e가 쓸 루트가 읽을 수 있는 디렉터리인지 본다. 아니면 안내를 출력하고 게이트를 하나도 돌리지 않은 채 실패로 끝낸다(make의 종료 코드는 2).
   `GATES_E2E`는 정확히 `0`일 때만 꺼짐이고, 빈 값을 포함한 그 밖의 값은 켜짐이다. 사전 점검과 5/5가 같은 규칙을 쓴다.
6. 5/5의 test-int는 `TEST_INT_REQUIRE_ROOT=1`로 부르고, 이것이 `SHELF_TEST_REQUIRE_ROOT=1`로 넘어간다. `testutil.MediaRoot`는 이때 루트 부재를 skip이 아니라 실패로 바꾼다.
   루트 없이 skip한 실행은 RAN이 될 수 없다.
7. 목표 시간: 실 루트에서 `make test-int` 전체가 10분 안쪽.
8. 지키는 곳:
   - `scripts/check/check-gates.sh`: GATE_TARGETS에 test-int를 넣고, 개수는 기록 줄 수로 센다. 5/5 줄의 `e2e && test-int`를 단언한다.
   - `internal/buildinfo`: 두 레시피의 env·`-timeout`, `TEST_INT_SAMPLE`이 양의 정수인지, Makefile·`scripts/*.sh`에 경로 리터럴이 없는지 본다.
   - `internal/testutil`의 sample 테스트: 파싱과 결정성을 본다.

### 3. 기각한 대안

- **test-int를 여섯째 게이트로.** 게이트 수는 다섯으로 고정이다(사용자 결정). 둘 다 실 미디어가 있어야 하므로 `GATES_E2E` 하나로 켜고 끄는 것이 맞다.
- **전량을 게이트에.** 한 시간이 넘는다.
- **등간격 표본.** 파일 하나가 늘면 뒤쪽 표본이 통째로 밀린다. **난수 표본**은 실패를 재현할 수 없다.
- **출력에서 SKIP 수 세기.** go test 줄을 파이프로 감싸야 하고, 그 모양(`| tee`)은 buildinfo 가드가 막는다(`|`는 exit status를 넘긴다).
  루트 부재를 Go 쪽에서 실패로 바꾸는 편이 좁고 정확하다.
- **기본 루트 없이 사전 점검만.** 인자 없는 `make gates` 흐름을 깬다(e2e는 이미 기본 경로로 돈다).

### 4. 검증

- 구현은 opus 에이전트가 TDD로 했다. 새 buildinfo 테스트 7개가 바꾸기 전 Makefile에서 모두 빨갛게 나오는 것을 먼저 확인했다.
  테스트는 레시피 문자열만 보지 않고 동작을 돌려 본다. `make gates MAKE=<스텁>`으로 사전 점검만 진짜로 돌리고 나머지 게이트 호출은 기록만 해서 다음을 실행으로 확인한다:
  호출 순서, 루트 부재·잘못된 표본 값이면 게이트를 하나도 부르지 않음, `GATES_E2E=0`이면 SKIPPED, e2e나 test-int가 실패하면 실제 `GATES_LOG`에 5/5 RAN이 없음.
  스크래치 뮤테이션 15개(표본 env 누락, timeout 교환, REQUIRE_ROOT 누락, 기록 분리, `;` 연결, 사전 점검 제거·후행, `?= 0`, 경로 리터럴, GATE_TARGETS 누락, `GATES_TOTAL := 6` 등)가 전부 RED였다.
- 리뷰: codex 1회. 반박 1건: 차단 "사전 점검의 종료 코드가 1이 아니라 2". 레시피가 실패하면 make는 언제나 2를 돌려주므로 이 판정 §2.5의 문구를 고쳤다.
  수용 3건, 수정은 구현자가 아닌 에이전트가 했다:
  - Makefile 경로에 공백이 있으면 기본 루트를 못 찾음 → `$(MAKEFILE_LIST)`를 경로 하나로 읽고, 한계는 주석에 적음.
  - `GATES_E2E=`·`"0 0"`에서 사전 점검과 5/5가 엇갈림 → 술어 `gates_e2e_on` 하나로 통일.
  - 가드가 stdout만 봄 → 실제 로그를 읽고, check-gates는 기록을 출현 횟수로 세며 `||` 뒤 기록을 거부.
  이 수정의 뮤테이션 8개도 전부 RED였다.
- 게이트(합친 트리, heavy.lock): `make lint` exit 0(12 s), `make test` exit 0(763 s). 메인 착지 후 `go test ./internal/buildinfo/ ./internal/testutil/`와 `scripts/check/check-gates.sh` exit 0.
- 실 루트(같은 트리, `make test-int TEST_INT_REQUIRE_ROOT=1`):
  - N=20: 172 s, SKIP 0. 로그에 `sample 20 of 11079 archives … + 6 pinned`, `26 archives: 26 agree`가 남았다.
  - N=500: **206 s**, SKIP 0. 패키지별: zipidx 189 s, integration 204 s, hv3 31 s(794 s에서 줄어듦), rar4 15 s. 목표 10분 안쪽을 지켰으므로 기본 N은 500으로 확정한다.
  - 같은 실행의 FAIL은 이 판정의 결함이 아니다. 표본이 실제로 무엇을 보는지 보여 준다. 소유자에게 넘겼다:
    - zipidx 2개(`우에키의 법칙 13.zip`·`우에키의 법칙＋ 02.zip`, archive/zip `DataOffset` 실패)
    - NFR-PRF-005 유휴 RSS 297 MB(N=20 실행에서는 통과)
    - 스냅숏에 들어간 작업 중 D-6 테스트
  - 10-26 오전 전량 실행에서 "실패 서브테스트 0"으로 보고한 것은 틀린 읽기였다. `-v`는 하위 테스트 결과를 부모가 끝날 때 찍는데, 부모가 타임아웃으로 죽어 아무것도 찍히지 않았다.

## E-67 — **prd §7.2 제외 범위의 다섯 기능을 §9 3차 로드맵에 올린다. 이 빌드의 범위는 그대로이고, 각 기능은 착수 전에 기존 요구사항과의 양립을 판정한다** (사용자 지시 2026-10-26, 메인 배분 · 20 작성 — 코드·화면·HTTP 계약 변화 없음) — BINDING

### 1. 무엇이 바뀌나

- prd §7.2의 다섯 줄을 §9 "3차"로 옮긴다. 외부 메타데이터 서비스 연동, 다중 사용자 계정·권한, 컬렉션 편집(파일 업로드·이름 변경·삭제), OPDS 서버, 이미지 자동 보정이다.
  §7.2의 줄은 지우지 않는다. RAR 줄처럼 취소선을 긋고 "→ §9 3차 로드맵(E-67)"을 붙인다.
- prd §7.1의 두 가정(동시 접속자는 소수, 외부 메타데이터 소스 없음)에는 이 판정을 가리키는 표시만 붙인다. 가정 자체는 현재 빌드의 가정으로 남는다.
- impl-plan §1.3 OUT 표의 해당 행(External metadata, multi-user, …)은 Why 칸만 "prd §9 3차(E-67)"로 바뀐다. 행은 그대로 OUT이다.

### 2. 판정

1. **범위는 바뀌지 않는다.** D-02("stage 3 only where trivially free")가 그대로 선다. 다섯 기능은 모두 착수 전에 기존 요구사항과 양립하는지 판정해야 하므로, 어느 것도 trivially free가 아니다. 그중 컬렉션 편집은 FR-CFG-005와 직접 충돌하고, 이미지 자동 보정은 서버가 보정본을 원본 대신 줄 때 FR-SRV-008과 직접 충돌한다.
   이 판정으로 생기는 구현 의무는 없다. impl-plan §1.3 OUT의 해당 행은 그대로 OUT이다.
2. **착수하기 전에 판정이 먼저다.** 기능 하나에 착수하려면, 아래 표에서 그 기능이 직접 충돌하는 요구사항을 어떻게 바꿀지, 검토 항목을 어떻게 맞출지를 판정(E-n)으로 먼저 적는다.
   HTTP 계약(arch §7)이 움직이면 개정(A-n)도 함께 둔다. 표는 지금 찾은 것이다. 착수할 때 다시 잰다.

| 기능 | 직접 충돌 / 판정에서 검토 |
|---|---|
| 외부 메타데이터 서비스 연동 | **직접 충돌:** §7.1 "외부 메타데이터 소스는 없다". **판정에서 검토:** 런타임 연동이 NFR-OPS-002(런타임 외부 의존성은 설정 파일과 캐시 디렉터리 외에 없음)와 양립하는지. 받은 값의 보존·재구축 정책은 NFR-DAT-001 기준으로 정한다 |
| 다중 사용자 계정·권한 | **직접 충돌:** NFR-SEC-002 "단일 사용자 비밀번호 인증"과 현행 인증 계약(arch §7.12·§8.2). **판정에서 검토:** 진행률·권별 설정(FR-STT-001·FR-VWR-002)과 내보내기(FR-STT-004)를 사용자별로 나누는 방식. §7.1 "동시 접속자는 소수이며 쓰기 경합이 사실상 발생하지 않는다"가 유지되는지 |
| 컬렉션 편집(업로드·이름 변경·삭제) | **직접 충돌:** FR-CFG-005(필수, "미디어 볼륨에 대해 쓰기 작업을 수행하지 않아야 한다 (읽기 전용 마운트에서 동작)"). 이름 변경·삭제는 NFR-DAT-002(원본을 수정·이동·삭제하지 않는다)와도 충돌한다. **판정에서 검토:** 업로드는 새 파일을 더하는 일이라 NFR-DAT-002 문구 밖이지만 FR-CFG-005에는 걸린다. 업로드 대상의 접근이 NFR-SEC-001("모든 파일 접근은 인덱스에 등록된 식별자를 경유")과 양립하는지. 받는 중인 바이트를 둘 자리가 AC-001("열람하는 동안 미디어 볼륨과 캐시 디렉터리 외 어떤 위치에도 임시 파일이 생성되지 않는다")과 맞는지. 시리즈 경로를 바꾸면 FR-CFG-004(series_id = `루트명 + 상대경로` 해시) 때문에 진행률 연결이 끊긴다 |
| OPDS 서버 [E-76으로 판정, 2026-12-20: 읽기 전용 탐색과 쪽 스트리밍] | **직접 충돌:** 없다. prd에 OPDS를 막는 FR은 없다. **판정에서 검토:** 새 끝점은 HTTP 계약(arch §7) 개정 A-n이 필요하다. 인증이 켜졌을 때 OPDS 클라이언트가 쓸 인증 방식(현행은 arch §7.12의 로그인 후 세션 쿠키). 파일 제공 경로에는 NFR-SEC-001이 적용된다 |
| 이미지 자동 보정(업스케일·컬러 보정) [일부 E-77로 판정, 2026-12-20: 브라우저 표시 보정만. 서버 보정본·업스케일은 판정 전] | **직접 충돌:** 서버가 보정본을 원본 대신 줄 때 FR-SRV-008(필수, "원본 이미지는 리사이즈·재인코딩 없이 원본 바이트 그대로 전달함을 원칙으로 한다"). **판정에서 검토:** FR-SRV-003(권장, `stored` 엔트리는 바이트 범위 그대로 전송). 보정본의 캐시 식별(FR-SRV-007의 ETag가 원본과 달라야 한다). 구현 의존성(CON-001 `CGO_ENABLED=0`, §6.1 순수 Go 이미지 처리). 성능 목표(NFR-PRF-001 캐시된 응답 시작 100 ms, NFR-PRF-005 유휴 200 MB). 이 넷은 설계·검증 조건이지 확정 충돌이 아니다 |

3. arch-backend.md는 바뀌지 않는다. impl-plan.md는 §1.3 OUT 표의 해당 행 Why 칸만 "§9 3차(E-67)"로 바뀐다. 행은 그대로 OUT이다.

### 3. 기각한 대안

- **§7.2의 줄을 지운다.** 무엇이 왜 제외였는지가 사라지므로, RAR(D-71)·HV3(E-51) 줄처럼 취소선으로 남긴다.
- **v1 범위로 끌어온다.** D-02와 충돌하고, 다섯 모두 착수 전 판정이 필요하다.
- **충돌하는 요구사항을 지금 풀어 둔다.** 기능 설계 없이 풀면 현재 빌드의 보장(예: FR-CFG-005의 읽기 전용)이 근거 없이 사라지므로, 요구사항은 그 기능의 판정에서 바꾼다.

### 4. 검증

문서만 바뀐다(prd §7.1·§7.2·§9, impl-plan §1.3 한 칸, 이 절). 코드·골든·계약표는 그대로다.

- codex(gpt-6-astra, high, read-only) 1사이클: 차단 5건. 충돌을 과장하거나 잘못 인용했다(외부 메타데이터, 다중 사용자, 컬렉션 편집의 AC-001·NFR-DAT-002·NFR-SEC-001, OPDS의 근거, 이미지 보정 FR-SRV-008의 문구). 모두 수용했고, 표를 "직접 충돌 / 판정에서 검토"로 나눴다.
- 반박: 이미지 보정에 FR-SRV-001·005를 더하라는 지적은 받지 않았다. 001은 임시 해제 금지, 005는 원본 위치에 관한 요구다. 바이트가 바뀌는 문제는 FR-SRV-008 한 곳에 둔다. 인증 위치는 리뷰가 제안한 §7.13이 아니라 §7.12·§8.2다.
- 2사이클: 차단 1건(이미지 보정 요약이 조건부 충돌을 무조건 충돌로 적음). 수용했다. 최대 2사이클이라 3차 리뷰는 없다.
- contractcheck 45 agree.

## E-68 — **진행률 내보내기/가져오기에 화면을 붙인다. 설정 대화상자의 마지막 구역 `읽기 기록`이고, 가져오기는 확인 단계를 거친다** (사용자 지시 "진행률 내보내기/가져오기 화면을 만들어 주세요" 2026-10-26, 메인 배분 · 25 설계 — 화면 추가, HTTP 계약 변화 없음) — BINDING

### 1. 문제

prd §9 3차 로드맵에 "진행률 내보내기/가져오기"가 있다(FR-STT-004, 선택). 그런데 **D-04**는 백엔드 끝점만 들이고 화면은 뺐다("UI out").
impl-plan §1.3도 같은 내용을 적었다. 그래서 백업을 만들려면 주소를 직접 쳐야 했고, 가져오기는 curl 없이는 할 수 없었다.
`web/src/api/client.ts`의 `exportProgress`·`importProgress`도 부르는 곳이 없었다.

### 2. 판정

1. **D-04의 "UI out"을 사용자 지시로 뒤집는다.** 근거는 prd §9 3차의 "진행률 내보내기/가져오기"다. E-67 §2가 요구하는 착수 전 판정은 이 절이다.
   D-02의 "trivially free" 예외에 기대지 않는다. 범위에 넣는 근거는 사용자 지시다. 다른 3차 항목(모바일 제스처, Docker, 포맷 확장)의 범위는 그대로다.
2. **위치는 설정 대화상자의 마지막 구역 `읽기 기록`이다**(ui-spec §8.6 4항). 스캔 로그 뒤에 두면 §8.6 §3을 가리키는 참조(`ScanLogPanel.tsx`, 이 문서 :1598)가 그대로 맞는다.
   데이터를 다루는 기능을 맨 아래에 두는 관례와도 맞는다. 새 라우트는 만들지 않는다. 라우트 셋은 고정이다(impl-plan §5.2).
3. **와이어는 그대로다.** arch §7.11(A-17 포함)을 그대로 쓰고, 화면은 `api/client.ts`의 기존 두 함수만 부른다(D-44).
4. **내보내기는 응답을 받아 `shelf-progress-YYYYMMDD.json`으로 저장한다.** 날짜는 `exported_at`의 로컬 날짜다.
   서버가 `Content-Disposition`에 적는 이름(`shelf-progress.json`)과 다른 이유가 있다. 날짜가 없으면 여러 날의 백업이 브라우저가 붙이는 `(1)`로만 구분된다.
   링크(`<a href download>`) 대신 클라이언트 함수를 거친다. 링크로 받으면 실패 응답(401·503)이 오류 봉투 JSON 파일로 저장되지만, 함수를 거치면 화면 문장이 된다.
5. **가져오기는 파일을 고르는 것만으로는 아무것도 보내지 않는다.** 브라우저가 먼저 읽어 두 가지를 거른다.
   (a) 32 MiB(arch §8의 가져오기 본문 상한)를 넘는 파일. (b) JSON 객체가 아니거나 `items`가 배열이 아닌 파일. 권수를 보여 주려면 `items`를 세야 하므로 이것만 브라우저가 본다.
   그 밖의 검사(`format`·`id_version`·열거값·알 수 없는 필드)는 서버의 것을 그대로 쓴다.
   통과하면 확인 단계를 보여 준다. 파일 이름, 권수, 방식(`병합`이 기본, `덮어쓰기`), `가져오기`·`취소`로 이루어진다.
   확인 단계를 두는 이유: `user.db`는 제품의 유일한 저작 데이터이고, 화면에서 되돌릴 수 없다. 캐시 `전체 삭제`가 확인을 받는 근거와 같다.
6. **결과 문장은 `ProgressImportResult`에서 만든다.** 쓰는 값은 `imported`, 바꾼 권수(`conflicts − skipped`), `skipped`다.
   A-17대로 prefs는 세지 않으므로 문장은 책 기록만 말한다. 성공하면 `books`·`series`·`continue` 질의를 무효화해, 열린 화면이 새 행으로 다시 그려지게 한다.
7. **오류 문장에 봉투의 `message`(영어)를 쓰지 않는다**(`seriesErrors.ts`와 같은 원칙). 상태 코드가 문장을 고른다.
   가져오기가 서버에서 거절되면 "기록은 바뀌지 않았습니다"를 붙인다. 가져오기는 한 트랜잭션이고(`internal/userdata/export.go` `Import`), 인증 거절은 핸들러 앞에서 막히기 때문이다.
   응답 없이 실패한 경우에는 붙이지 않는다. 요청이 서버에 닿았는지 알 수 없다.
8. **리뷰가 더한 세 규칙**(codex 1·2사이클, ui-spec §8.6 4항에 반영).
   (a) 내보내기 중에 대화상자를 닫아도 파일은 저장된다. 닫는 것은 사용자가 요청한 파일을 취소하는 것이 아니다. 가져오기 성공의 무효화도 같은 이유로 대화상자가 닫힌 뒤에 일어난다.
   (b) 마지막 선택만 유효하다. 새 선택은 떠 있는 확인 단계를 즉시 닫고, 더 새 선택이나 `취소` 뒤에 끝난 읽기는 버린다.
   (c) 메시지 줄의 두 live region(`role="status"`·`role="alert"`)은 구역과 함께 마운트되어 남고 글자만 바뀐다. 메시지와 함께 삽입된 영역은 낭독되지 않는 경우가 많다(뷰어의 `ba`와 같은 근거).

### 3. 기각한 대안

- **`<a href="/api/progress/export" download>` 하나.** 가장 짧지만, 실패 응답이 백업 파일 이름으로 저장된다.
- **병합만 두기.** 이 서버의 기록이 더 최근인데도 파일의 값으로 되돌리고 싶을 때 쓸 길이 없어진다. 덮어쓰기를 숨기는 대신, 설명 줄로 무엇이 바뀌는지 밝힌다.
- **브라우저에서 `format`까지 검사.** 서버는 빈 `format`을 받아들인다(`export.go`). 두 곳에서 검사하면 판단이 갈리므로, 서버의 거절 문장 하나로 둔다.

### 4. 검증

- **TDD.** `ProgressPanel.test.tsx` 62건, `progressErrors.test.ts` 18건, `queries.test.tsx`의 E-68 describe(훅 4건, 열린 관찰자 재요청 1건)를 모두 먼저 쓰고, 스텁에서 실패하는 것을 확인했다.
  `SettingsDialog.test.tsx`는 머리글 목록에 `읽기 기록`을 넣고, "마지막 구역" 테스트를 더했다. 늘 마운트된 alert 영역 때문에 대화상자 전체의 alert 조회 9곳은 각 구역 안으로 좁혔다.
- **뮤테이션.** 구현 40개, 1사이클 수정 13개, 2사이클 수정 4개(초기화 제거, `queueMicrotask` 해제, `aria-live="off"` 양쪽·한쪽)가 전부 빨강이다.
- **codex(gpt-6-astra, high).**
  - 1사이클: 차단 3, 비차단 2. 닫힌 뒤 내보내기 유실, 순서가 뒤바뀐 파일 읽기, 메시지와 함께 삽입된 live region이 차단이었다. 비차단은 revoke 순서와 활성 관찰자 없는 무효화 테스트였다.
  - 2사이클: 차단 1, 비차단 2. 새 선택이 앞 확인 단계를 남겼다. 비차단은 마이크로태스크 경계와 `aria-live` 덮어쓰기였다.
  - 전부 수용했고, 수정은 구현자가 아닌 에이전트가 했다.
  - **2사이클의 차단 1건 수정은 3번째 외부 리뷰를 받지 않았다.** 리뷰 상한이 2사이클이기 때문이다. 그 수정은 TDD와 뮤테이션으로만 확인했다.
- **게이트(메인 트리).** `tsc --noEmit` 통과, 바꾼 파일 eslint 통과, 전체 vitest 56파일 1456건 통과.
  `make web-gates`(build 포함)와 e2e는 메인 트리에서 돌리지 않았다. 대신 스크래치 사본에서 `vite build`, precompress, `go build`까지 했다.
- **실브라우저.** 스크래치에서 빌드한 운영 바이너리를 썼다. SPA embed와 CSP `default-src 'self'`가 그대로 적용된 상태다. 스크래치 data_dir, 포트 5621에서 Playwright Chromium으로 1440·400 라이트, 1440 다크를 돌려 **64/64 통과**했다.
  - 내보내기: 실제 download 이벤트가 오고 파일 이름은 `shelf-progress-YYYYMMDD.json`이다. 응답을 붙잡아 둔 채 Esc로 대화상자를 닫아도 파일이 왔다.
  - 가져오기: 사용자 서버 :9909에서 GET으로만 받은 실제 export(223권, prefs 54)를 썼다. 빈 서버에 병합하면 223권을 가져왔다. 같은 파일을 다시 병합하면 동점이라 223권을 건너뛰었다. 덮어쓰기는 `?strategy=replace`로 223권을 바꿨다.
  - 거절: JSON 아님과 `items` 배열 아님은 요청 없이 막혔다. `id_version` 불일치와 알 수 없는 필드는 서버 400의 한국어 문장으로 나왔다. 빈 `items`도 맞는 문장이 나왔다.
  - 영어가 새지 않았고, 400 너비에서 가로 스크롤이 없었다. 긴 파일 이름은 말줄임으로 잘렸다. 의도한 400 두 건 외에 콘솔 오류는 없었고, :9909 등 다른 곳으로 간 요청은 0건이다.
  - 못 한 것: 화면 낭독기로 실제 낭독을 들어 보지는 않았다. live region이 늘 마운트되고 접근성 트리에 들어 있는 것까지만 확인했다.

### 5. 바뀐 것

- `docs/ui-spec.md` §8.6 4항, §9 `SettingsDialog` 행, §10 10행.
- `docs/impl-plan.md` §1.1 FR-STT-004 행, §1.3 FR-STT-004 행.
- `web/src/api/types.ts`·`client.ts`의 §7.11 머리 주석("no UI in this build" → E-68).
- 코드: `web/src/features/overlays/ProgressPanel.tsx`·`progressErrors.ts`(새), `SettingsDialog.tsx`(마지막에 마운트), `web/src/api/queries.ts`(`useExportProgress`·`useImportProgress`).
  테스트: `ProgressPanel.test.tsx`·`progressErrors.test.ts`(새), `SettingsDialog.test.tsx`, `queries.test.tsx`.

## E-69 — **권 표지를 사용자가 고를 수 있게 한다. 고르지 않은 양면 스캔 표지는 읽기 방향의 첫 쪽 절반을 쓰고, 시리즈 읽기 방향은 서버에 둔다** (사용자 지시 "만화책의 thumbnail 편집기능 추가" 2026-10-29와 같은 날 네 가지 답, 메인 배분 · 25 설계 — HTTP 계약·user.db 스키마·내보내기 형식이 바뀐다, 개정 A-19) — BINDING

### 1. 문제

- 권 표지는 늘 1쪽이다(arch §4.10 3단, 화면은 `/thumbs/1`). 사용자가 다른 쪽이나 영역을 고를 길이 없다.
  prd §9 로드맵에 없는 기능이다. 그래서 범위에 넣는 근거는 사용자 지시다(E-68 §2.1과 같은 방식). D-02의 "trivially free"에 기대지 않는다.
- 두 쪽을 한 장으로 스캔한 1쪽은 2:3 칸의 `object-cover`가 가운데를 보여 줘서 책등이 표지가 된다.
  서버는 자르지 않는다(`internal/thumbs/generate.go` `produce`는 `imaging.Resize`만 한다).
- 서버는 시리즈 읽기 방향을 모른다. 시리즈 상세 `.seg`는 localStorage 씨앗이다(C-9, E-33 §2). 그래서 서버가 만드는 표지는 사용자가 시리즈에 정한 방향을 따를 수 없다.

### 2. 판정

1. **사용자 답(2026-10-29).** 지정은 권 표지만 한다(시리즈 표지는 따로 지정하지 않는다). 진입점은 뷰어다. 내보내기에 포함한다.
   방향은 "지정이 없으면 전역 방향, 시리즈 방향을 정하면 전역이 바뀌어도 그 시리즈는 그대로, 그 방향으로 오른쪽·왼쪽을 고른다"이다.
2. **권 표지(book cover)를 둔다. 다음 순서로 정한다.**
   (a) 사용자 지정이 있고 그 쪽이 지금 책에 있으면, 그 쪽의 지정 영역.
   (b) 아니면 1쪽. 1쪽이 가로로 길면(`w > h`, FR-VWR-004와 같은 정의, 비율 임계값 없음) 유효 읽기 방향의 첫 쪽 절반을 쓴다. `rtl`이면 오른쪽 절반, `ltr`이면 왼쪽 절반이다. 가로로 길지 않으면 쪽 전체다.
   절반은 폭을 정확히 둘로 나눈다. 폭이 홀수면 첫 쪽 쪽이 1px 더 갖는다. 책등 감지는 하지 않는다.
   가로 판정의 입력은 뷰어의 펼침 판정과 같은, 기록된 쪽 고유 크기다. 기록된 크기가 없을 때만 디코드하거나 렌더한 크기로 판정한다. PDF도 같다.
   렌더한 픽셀로 판정하면, 거의 정사각인 가로 PDF 쪽이 렌더 반올림으로 `w = h`가 되어 뷰어는 가로로, 표지는 세로로 보게 된다. 같은 값을 두 곳이 다르게 보는 정의가 생긴다(U2 codex 2사이클 보류 항목, 메인 지적으로 25가 고침).
   뷰어도 같은 입력을 쓴다. 지금 뷰어(`fit.ts` `makeDimsLookup`)는 이미지가 로드되면 측정 크기를 기록 크기보다 앞세운다. 기록 크기가 아직 null일 때를 메우려는 것이다.
   그래서 PDF 쪽은 로드 전에는 가로, 로드 뒤에는 렌더 반올림 때문에 정사각이 될 수 있었다. **PDF 쪽은 기록 크기가 있으면 그것을 측정 크기보다 앞세운다.** 렌더 반올림은 측정값을 바꿀 뿐 쪽 모양을 바꾸지 않는다.
   이미지 쪽은 지금처럼 측정 크기가 앞선다. 서버 기록과 같은 디코드 크기이고, 순서를 바꾸면 브라우저가 EXIF 회전을 적용한 실측과 어긋날 수 있다(45 지적, 25 판정).
3. **유효 읽기 방향 = 책 지정 → 시리즈 지정 → 전역 기본.** 필드 단위로 내려간다(`book_prefs.reading_dir`가 NULL이면 시리즈로).
   시리즈 지정은 전역 기본이 바뀌어도 그대로다. 그러려면 시리즈 방향이 서버에 있어야 하므로 **E-33 §2·C-9의 "씨앗은 클라이언트 전용"을 뒤집는다.**
   시리즈 상세 `.seg`는 `PUT /api/series/{sid}/prefs`로 user.db에 쓰고, 뷰어도 같은 사다리로 방향을 연다. D-35의 "권 단위 기억"은 그대로다(책 지정이 시리즈 지정을 이긴다).
   이 `.seg`는 세 값이다: `기본` · `L→R` · `R→L`. `기본`은 시리즈 값이 null인 상태이고, 이름에 지금의 전역 값을 붙인다(예: `기본 (R→L)`). `기본`을 고르면 `{reading_direction: null}`을 PUT한다.
   두 값만 두면 전역과 같은 값은 이미 선택된 radio라서 고정할 수 없다. 선택된 radio를 다시 누르는 동작은 키보드와 스크린리더에 보이지 않는다(메인 권고, 25 결정).
   표시 모드만 바꾼 책이 `is_override` 때문에 씨앗을 잃던 문제는 필드 단위 사다리에서 사라진다.
   기존 씨앗(`shelf.seriesDir`)은 SPA가 첫 부팅 때 서버 값이 null인 시리즈에 한해 한 번 올리고 지운다.
4. **지정 영역은 쪽 원본 기준 정규화 좌표 `{x, y, w, h}`(0~1)다. 화면의 선택 틀은 2:3으로 고정한다.** 카드가 2:3 칸이라 고른 것이 그대로 보인다.
   서버는 비율을 강제하지 않는다(PDF 렌더 폭과 반올림 때문). 서버 검증은 다음과 같고, 어기면 `400 bad_request`다.
   `0 ≤ x`, `0 ≤ y`, `w ≥ 0.05`, `h ≥ 0.05`, `x + w ≤ 1`, `y + h ≤ 1`, `page`는 `[1, page_count]`, 책 `status = ok`.
   경계는 허용오차 없이 부동소수 그대로 비교한다. 그래서 보내는 쪽(편집기)이 `w = min(w, 1 − x)`, `h = min(h, 1 − y)`처럼 맞춰 경계를 넘지 않게 보낸다.
5. **저장은 user.db다.** 지정은 파생 데이터가 아니다(NFR-DAT-001, NFR-DAT-004). 스키마 v3 단계로 두 테이블을 덧붙인다.
   - `book_covers(book_id PK, series_id, root_name, book_path, page_no, page_count, x, y, w, h, updated_at)`. progress처럼 경로를 함께 둬서, 이름이 바뀐 뒤 id를 다시 만들 수 있게 한다.
     `page_count`는 지정할 때의 그 책 쪽 수다. 11(b)의 분할 재부착이 E-48 §3 둘째 관문의 기준선으로 쓴다.
   - `series_prefs(series_id PK, root_name, series_path, reading_dir, updated_at)`.
   index.db로 가는 FK는 두지 않는다. 스캔 뒤 정리(E-49·E-50: 이동 이관 → 재부착 → series_id 교정 → 삭제)에서 두 테이블이 따르는 규칙은 11항이다.
   원본이 바뀌어 cv가 바뀌어도(FR-THM-006) 지정은 지우지 않는다. 지정한 쪽이 없어졌거나 책이 ok가 아니면 2(b)를 쓰고 행은 남긴다. 쪽이 돌아오면 다시 쓰인다.
   행을 지우는 것은 사용자의 `DELETE`와 위 정리뿐이다.
6. **와이어(A-19, arch §7).** 새 본문에도 엄격 디코딩(§7.1)을 적용한다.
   - `GET /api/books/{bid}/cover?w=&v=`(새 끝점)는 권 표지 JPEG다. 응답 의미는 §7.5 시리즈 표지와 같다(200, 202+`Retry-After`, 404, 409 `stale_version`, 422). `v`는 새 `BookSummary.cover_cv`다.
   - `PUT /api/books/{bid}/cover`, 본문 `{page, x, y, w, h}` → `200 {cover_cv, cover}`.
     `DELETE /api/books/{bid}/cover` → `204`(기본 표지로 되돌리기). 지정이 없어도 204다.
   - `BookSummary`에 `cover_cv: string`과 `cover: {page, x, y, w, h} | null`(사용자 지정, null이면 기본)을 더한다.
   - `GET /api/series/{sid}/cover`는 `cover_kind = 'page'`이면 표지 권의 권 표지를 내준다(2의 규칙 그대로). 그래서 첫 권에 지정한 표지가 시리즈 표지가 된다.
     이때 시리즈 `cover_cv`는 표지 권의 `cover_cv`다. `cover_kind = 'file'`(cover.jpg 등)은 지금처럼 파일 그대로이고 절반 규칙도 쓰지 않는다. 사용자가 둔 표지 파일이기 때문이다.
   - `PUT /api/series/{sid}/prefs`, 본문 `{reading_direction: ReadingDir | null}` → `200 {reading_direction: ReadingDir | null}`. `SeriesDetail`에 `reading_direction: ReadingDir | null`을 더한다.
   - `BookPrefs.reading_direction`은 3의 사다리를 거친 유효값이다. `is_override`의 뜻(책 행이 있는가)은 그대로다.
   - 본문 필드는 모두 필수다. `PUT /cover`의 다섯 필드 가운데 하나라도 빠지면 400이다(빠진 `x`가 0으로 통과하지 않게).
     `PUT /series/{sid}/prefs`에서 `reading_direction`이 빠져도 400이다. "지정 없음"은 명시적 `null`뿐이다.
   - 쪽이 하나도 없는 책의 `GET /books/{bid}/cover`는 404다. 쪽이 있으면 `status`가 ok가 아니어도 2(b)의 1쪽 자동 표지를 낸다.
     시리즈 `cover_kind = 'page'`일 때 index의 `cover_page_no`는 스캐너가 고른 1로 남고, 실제 쪽과 영역은 생성할 때 그 권의 지정으로 정한다.
     `cover_cv`의 문자열 형식은 이 판정이 정하지 않는다(arch §5.6).
   - 지정이 적용되지 않을 때(§2.5: 쪽이 없어졌거나 책이 ok가 아님) `BookSummary.cover`는 저장된 행을 그대로 보인다. 사용자 설정이고, 편집기가 `기본 표지로 되돌리기`를 보일 근거다.
     `cover_cv`는 실제로 쓰는 표지의 입력(1쪽 자동, 유효 방향)으로 계산한다. 그래서 쪽이 돌아오면 cv가 바뀌어 카드가 새로 받는다.
7. **캐시 키(FR-THM-002 개정).** 권 표지는 새 도메인 `shelf-cover/1`로 키를 만든다. 입력은 book_id ‖ page_no ‖ 영역(지정이 없으면 `auto-ltr`·`auto-rtl`) ‖ width ‖ format ‖ quality ‖ cv다.
   페이지 섬네일(`shelf-thumb/1`, 뷰어 띠)은 바뀌지 않는다. 그래서 1쪽 섬네일과 권 표지는 이제 다른 파일이다.
   `cover_cv`는 같은 입력(width 제외)의 해시다. 지정이 없으면 1쪽이 가로인지 몰라도 방향을 늘 넣는다.
   쪽 크기는 디코드 전에는 모를 수 있고(§5.8), 생성 뒤에 cv가 바뀌면 409가 돈다. 대가로 방향을 바꾸면 그 책의 표지 URL이 바뀐다. 전역이면 지정 없는 모든 책이고, 그 표지는 다시 만든다.
   옛 시리즈 표지 캐시는 1쪽 섬네일 파일이라 띠가 계속 쓰므로 옮기거나 지울 것이 없다. 스캔 직후 선생성(FR-THM-003)은 표지 권의 권 표지(유효 방향 포함)를 네 폭 만든다.
8. **화면(ui-spec).**
   - 뷰어 상단 바와 명령 팔레트에 `표지로` 동작을 둔다. 지금 쪽으로 표지 편집 대화상자를 연다. 양면이면 두 쪽 가운데 고른다. 새 오버레이 종류 `cover`, `ds/Dialog`다.
   - 대화상자는 쪽 이미지 위의 2:3 틀(포인터로 옮기기·크기 바꾸기, 키보드로는 화살표 이동, Shift+화살표 크기), 결과 미리보기, `표지로 지정`·`기본 표지로 되돌리기`(지정이 있을 때만)·`취소`로 이루어진다.
     틀의 처음 위치는 지금 표지가 이 쪽이면 그 영역이고, 아니면 쪽 안에 들어가는 가장 큰 2:3을 가운데에 둔다.
   - 성공하면 `books`·`series`·`continue` 질의를 무효화한다(E-68 §2.6과 같다). 오류 문장은 상태 코드로 고른다(E-68 §2.7과 같다).
   - 권 카드(`VolumeTile`·`VolumeRow`)는 `/thumbs/1` 대신 권 표지 URL을 쓴다.
   - 크롭 라이브러리는 들이지 않는다. 포인터 이벤트로 직접 만든다(바이너리 예산 여유 343 902 B).
9. **내보내기 형식 `shelf-progress/2`.**
   - 더하는 배열은 둘이다. `covers`는 book_covers 행(book_id, series_id, root_name, book_path, page, page_count, x, y, w, h, updated_at)이고, `series_prefs`는 (series_id, root_name, series_path, reading_direction)이다.
   - 내보내기는 늘 /2를 쓴다. 가져오기는 /1과 /2를 받는다. /1에는 두 배열이 없다.
   - 병합: `covers`는 `updated_at`이 새 쪽이 이기고, 같으면 로컬이다(items와 같다). `series_prefs`는 A-17의 prefs 규칙을 따른다(로컬 지정이 있으면 유지, replace는 덮어씀, null은 무시).
     둘 다 `imported/skipped/conflicts`에 세지 않는다. 영역 검증은 6의 PUT과 같고, 어긋난 행이 하나라도 있으면 400으로 전체를 거절한다(한 트랜잭션).
     가져오기는 책이 이 서버에 있는지 모르므로, `covers` 행은 그 행 안에서만 검사한다: `1 ≤ page ≤ page_count`와 4의 영역 규칙이다.
     `format`이 /1인 파일에 `covers`나 `series_prefs`가 있으면 400이다. 빈 배열(`[]`)이어도 같다. /1에는 없는 필드이므로 엄격 디코딩을 따르고, 엄격 디코딩은 키가 있는지만 본다.
     `?strategy=replace`에서는 `covers`도 items처럼 `updated_at`을 보지 않고 파일 쪽이 덮어쓴다. `series_prefs`는 A-17의 replace 규칙대로 덮어쓴다.
     `format`이 빈 문자열이면 지금처럼 현재 형식(/2)으로 읽는다. 내보내기의 빈 배열은 `null`이 아니라 `[]`다.
     `page_count ≤ 0`인 `covers` 행은 거절한다. 0은 "길이 모름"이라 쪽이 책 안에 있다고 증명할 수 없다.
     `covers` 행은 병합 판단보다 먼저 검증한다. 그래서 로컬이 더 새로워 건너뛸 행이라도 잘못되었으면 파일 전체를 거절한다.
     `covers` 행의 page·page_count·x·y·w·h 가운데 하나라도 없거나 null이면 디코드 단계에서 파일 전체를 거절한다(400, §2.6의 "본문 필드는 모두 필수"와 같다).
     /2 문서에 `covers`·`series_prefs` 배열 자체가 없으면 빈 배열로 읽는다. 엄격 디코딩은 모르는 필드만 거른다.
     저장하는 `updated_at`은 `covers`가 파일의 값 그대로(items와 같다), `series_prefs`가 가져온 시각이다(A-17의 prefs와 같다).
   - E-69 이전 서버는 /2 파일을 거절한다(엄격 디코딩). 되돌려 설치할 때 주의할 점으로 HANDOFF에 적는다.
10. **문서 개정.** prd FR-THM-002는 키 도메인 `shelf-cover/1`을 더한다. FR-THM-003의 "첫 권의 첫 페이지"는 "첫 권의 권 표지(§2.2)"로 읽는다.
    arch A-19는 user.db 스키마, §4.10, §5.6, §7.5, §7.6, §7.11을 고친다. ui-spec은 뷰어 상단 바, 시리즈 상세 `.seg`(쓰기로 바뀜), 새 대화상자를 고친다.
11. **스캔 뒤 정리에서 두 테이블이 따르는 규칙**(E-49·E-50 §2의 순서, ea 안을 받아 정함). 시작할 때는 이동 이관과 삭제를 돌리지 않는다(E-50 §2).
    (a) 이동 이관(E-49, `content_version`으로 증명한 1:1 이동). `book_covers` 행을 새 book_id로 옮기고 series_id·root_name·book_path를 새 값으로 바꾼다.
        쪽과 영역은 그대로다. 내용이 같으므로 쪽도 같다. 목적지에 행이 있으면 `updated_at`이 새 쪽이 이긴다(progress와 같다).
    (b) 분할 재부착(E-48). E-48 §3의 세 관문을 `book_covers.page_count` 기준선으로 그대로 건다. 다 넘으면 쪽 P를, 누적 범위가 P를 포함하는 권 v의 `P − start(v) + 1`쪽으로 옮긴다. 영역은 그대로다.
        하나라도 못 넘으면 손대지 않는다. 이름이나 휴리스틱으로 고르지 않는다. 남은 행은 (d)가 다룬다.
    (c) series_id 교정. `book_covers.series_id`도 같은 단계에서 고친다.
    (d) 삭제. 끝까지 걸은 root에서 사라진 책의 `book_covers` 행을 progress·book_prefs와 같은 트랜잭션에서 지운다. progress 행이 없는 책도 대상이다.
        지울 id는 출처(root·경로 열)가 있는 progress와 `book_covers`에서 모으고, 그 id의 book_prefs도 함께 지운다.
        book_prefs에는 root·경로 열이 없다. 그래서 progress도 표지도 없는 book_prefs 단독 행은 어느 root에서 사라졌는지 증명할 수 없으므로 지우지 않는다.
        "index가 아는 root를 모두 완주했을 때"로 대신하면, root를 설정에서 빼고 index를 다시 만든 뒤 남은 root만 완주했을 때 뺀 root의 행을 지운다(A-11의 비파괴적 root 제거와 E-50 가드 위반, U1 codex 1사이클).
        남는 행은 해가 없다. 같은 경로의 책이 돌아오면 다시 쓰인다(NFR-DAT-004와 같은 원칙).
        한 id의 progress 행과 표지 행이 둘 다 있으면, 둘이 가리키는 root가 모두 완주했을 때만 그 id를 지운다. 한쪽이라도 완주하지 않은 root면 그 id의 행은 모두 남긴다.
    (a)의 관문은 `content_version` 증명 하나다. progress 행의 길이 불일치로 이관이 거절되는 것은 progress에만 걸리고, 표지·prefs·시리즈 1:1 판단을 막지 않는다.
    (e) `series_prefs`. 이동 증거가 책 단위밖에 없으므로 시리즈 수준 1:1일 때만 옮긴다. 옛 시리즈가 스캔 뒤 인덱스에 없고, 그 시리즈에서 이동 이관된 책이 모두 새 시리즈 하나로 갔을 때다.
        목적지에 행이 있으면 `updated_at`이 새 쪽이 이긴다. 1:1이 아니면 그대로 두고, 끝까지 걸은 root에 그 시리즈가 없으면 지운다.
12. **book_prefs 정리 구멍(출하 결함, 17c15c4에 있음)을 11항과 같은 함수에서 고친다.**
    증상: 폴더 이름을 바꾸거나 옮긴 책은 진행률은 따라가는데, 읽기 방향·표시 모드·맞춤은 기본값으로 돌아갔다.
    원인: 이동 이관과 재부착이 progress만 옮겼다.
    판정: 이동 이관은 book_prefs도 옮긴다(옛 행은 progress 이관처럼 은퇴한다). 목적지에 행이 있으면 `updated_at`이 새 쪽이 이긴다.
    분할 재부착은 progress 행이 E-48의 관문을 넘었을 때만, 그 책의 book_prefs를 자기 행이 없는 각 권에 **복사**한다. 원본은 남긴다.
    prefs에는 쪽 수 기준선이 없어서 혼자서는 증명이 안 되고, 재부착은 시작할 때도 돌기 때문이다(E-50 §2: 시작할 때는 지우지 않는다).
    삭제는 11(d)와 같다. 진행 기록도 표지도 없는 책이 사라졌을 때 그 book_prefs 행이 남는 것은 결함으로 보지 않는다(11(d)의 근거).
13. **이동 증거는 이관이 성공할 때까지 남긴다**(U1 보류 ①, E-49부터 있던 구멍). 이동은 스윕 직전에만 증명된다(E-49 §3).
    그래서 이관 쓰기가 실패하면 그 실행의 삭제를 건너뛰어도, 다음 스캔은 같은 이동을 다시 증명하지 못한다. 옛 행은 고아가 되어 다음 정리에서 지워질 수 있었다.
    - 이관 트랜잭션이 실패하면, 증명된 짝(옛 id → 새 id, 새 series_id·root_name·book_path)을 user.db `pending_relocations`(v3 단계에 덧붙이는 테이블)에 적는다. 그 쓰기도 실패하면 프로세스 메모리에 둔다.
    - 다음 스캔 뒤 정리는 새 짝보다 보류 짝을 먼저 적용하고, 성공하면 보류 행을 지운다. 새 id가 그때 index에 없으면 그 짝은 버린다. 옛 행은 일반 규칙을 따른다.
    - 보류 짝이 남은 root는 삭제 단계를 건너뛴다. 시작할 때는 보류 짝을 적용하지 않는다(E-50 §2).
    - 남는 위험: 이관 쓰기와 보류 쓰기가 둘 다 실패한 채 프로세스가 끝나면 짝을 잃는다. 쓰기 실패 두 번이 겹쳐야 일어난다.
14. **행의 book_id를 바꾸는 단계는 그 행의 출처 열도 목적지 값으로 바꾼다**(U1 보류 ②). progress·book_covers 공통이다.
    이동 이관과 분할 재부착이 행을 새 id로 옮기면 root_name·book_path·series_id를 그 id가 가리키는 책의 값으로 쓴다.
    이 열들은 가져오기의 id 재유도(arch §7.11)와 삭제의 출처(§2.11(d))로 쓰이므로, 행이 가리키는 책을 설명해야 한다.
    옛 값을 그대로 두면, 목적지 root를 설정에서 빼고 index를 다시 만든 뒤 옛 root만 완주했을 때 그 행이 지워진다(A-11 위반).
    E-48은 이 열들의 값을 정하지 않았다(관문 1은 재부착 전 고아의 옛 경로를 입력으로 쓸 뿐이다). 그래서 `split_test`가 고정한 옛 값은 이 판정에 따라 목적지 값으로 바뀐다.

### 3. 기각한 대안

- **화면 CSS로만 절반을 보이기**(`object-position: right/left`). 120px 섬네일의 절반을 두 배로 늘려 흐려진다. 사용자 영역은 작은 섬네일에서 잘라 더 흐리다. 시리즈 카드는 방향도 모른다.
- **지정 표지를 index.db `series.cover_*`에 두기.** 재구축 때 사라진다(NFR-DAT-001).
- **영역을 `/thumbs/{n}`의 쿼리로 받기.** 띠와 캐시가 섞이고, 아무 영역이나 요청할 수 있어서 캐시가 끝없이 는다.
- **비율 임계값(예: 1.2).** 제품 안에 "가로 페이지" 정의가 둘이 된다. FR-VWR-004의 `w > h` 하나로 둔다.
- **시리즈 방향은 클라이언트에 두고 표지 방향만 클라이언트가 고르기.** 서버 선생성, 다른 브라우저와 어긋난다.
- **책등 감지로 절반 경계를 찾기.** 가로 표본이 하나(`군계`, E-23)뿐이라 근거가 없다.

### 4. 검증

단위별로 적는다(분할 `handoffs/e69-split.md`). U3 이후는 단위마다 따로 남긴 검증 기록이 없고, 다섯 작업 트리를 합친 통합 검증(`docs/progress/2026-11-08T19-34-48+0900--e69-integration.md`, 커밋 b3468ab)과 독립 검증(2026-11-08, 아래 마감)으로 대신했다. 단위별 뮤테이션·codex 사이클 수는 기록이 없어 적지 않는다.

- **U2 표지 생성(45, 2026-10-29).**
  - TDD: `ids`의 기지 답 벡터는 §2.7의 해시 입력을 python hashlib로 따로 계산했다. `thumbs`는 합성 가로 이미지의 왼쪽·오른쪽·가운데 색으로 rtl은 오른쪽, ltr은 왼쪽임을 단언한다. 가운데를 자르거나 자르지 않으면 실패한다.
    홀수 폭(401→201, 1203 JPEG의 rtl 오프셋 601), 세로·정사각(`w > h`만 가로), 지정 영역, §2.4 경계값(w=0.05 통과·0.0499 거절, x+w=1 통과, NaN·Inf 거절)을 다룬다.
    잘라도 기록되는 쪽 크기는 전체 크기다(FR-VWR-004). 띠 키(`shelf-thumb/1`)는 그대로이고 표지와 다른 파일이다. PDF는 렌더 폭을 넓혀 요청 폭을 내고, 상한에 걸려도 생성된다.
  - 뮤테이션 22종이 모두 빨강이었다: 자르지 않음, 방향 뒤바꿈, 홀수 여분 반대쪽, `w >= h`, 잘린 크기 기록, 키에서 영역 뺌, cv에 width, PDF 미확대, 픽셀 상한 제거, 폭 맞춤 올림 생략 등.
  - codex 2사이클: 1사이클 MAJOR 2·MINOR 2 수용. 2사이클 차단 0, MAJOR 1·MINOR 1 보류. 보류한 MAJOR(거의 정사각인 가로 PDF 쪽)는 §2.2 끝 문장대로 기록된 고유 크기로 판정하도록 고친다. 그 새 사이클의 단위 기록은 없다(통합 검증으로 대신함: `docs/progress/2026-11-08T19-34-48+0900--e69-integration.md`). 통합에서 PDF는 기록된 고유 크기를 먼저 쓰도록 들어갔고(`internal/bookcover/resolve.go`, 뷰어 `fit.ts`), 독립 검증이 PDF 기록 크기와 렌더 반올림 경계를 Go 테스트로 확인했다.
  - 게이트: worktree에서 `make lint`, `make test`(0/3~3/3) 통과.
- **U1 user.db v3(ea, 2026-10-29).**
  - TDD: 먼저 쓴 테스트가 RED인 것을 확인했다(`TestOpen_schemaV3_*`, `TestValidateCoverRegion_boundariesOfE69`, `TestImport_v1RefusesTheV2KeysWhateverTheyHold`, `TestImport_aCoverRowMissingARegionFieldIsRefused` 등).
    정리 단계는 app 수준의 `TestAfterScan_*`가 지킨다. 실제 index·user.db에 `os.Rename`·`Remove`와 `--rebuild-index`를 쓰고, root 행을 손으로 심지 않는다.
  - 뮤테이션 45개(구현 18, 수정 1차 18, 수정 2차 9)가 모두 RED였다. E-48 관문 2·3·4를 하나씩 지우면 표지 테스트도 RED다(관문은 `repair.gate` 한 곳에 있다).
    허용오차 1e-9를 넣어도 RED, "모든 root 완주"로 prefs를 지우는 규칙을 되살려도 RED다. `repair/split_test.go`와 기존 이동 이관 테스트는 바꾸지 않고 통과한다.
  - codex 2사이클(gpt-6-astra high, 저장·정리 두 관점). 1차: 차단 6건 모두 수용, 판정이 필요한 셋은 §2.11(d)·§2.12로 정했다.
    2차: 차단 3건 가운데 2건 수용(표지 행 필드 누락·null은 400, 삭제 전 progress·표지 출처 교차 확인), 1건 반박(/2 문서에 배열이 없는 경우 — §7.1은 모르는 필드만 거른다). 수정은 구현자가 아닌 에이전트가 했다.
  - 게이트(worktree): 테스트 세 벌 `-race`에서 U1 패키지 다섯 개 ok, 레이스 0. 남은 실패는 다른 단위를 기다리는 것뿐이다: `make lint`의 contractcheck 2건(types.ts, U4a 대기), httpapi 골든 `progress_export`·`TestProgressExportImport`(U3 대기).
  - §2.12 출하 결함을 지키는 테스트: `TestAfterScan_prefsFollowAMovedBookThatWasNeverRead`, `TestAfterScan_prefsFollowAMovedBookAlongWithItsProgress`, `TestApp_startup_reattachesAnOrphanedCoverAndPrefs`(`internal/app/cleanup_test.go`).
- **U3 HTTP·앱 배선(20).** 기록 없음(통합 검증으로 대신함: `docs/progress/2026-11-08T19-34-48+0900--e69-integration.md`).
  - 코드: `internal/httpapi/bookcover.go`(새), `series.go`, `books.go`, `dto.go`, `router.go`, `internal/app/app.go`·`covers.go`. 골든 `book_cover`·`book_detail_cover`·`series_prefs`가 새로 생겼고 `progress_export` 등이 바뀌었다.
  - 통합 기록: 저장·정리 독립 리뷰가 이동 실패 재시도·분할 출처·제거 root 보존·이동 표지 네 폭 선생성 200을 확인했다. 독립 검증은 202+`Retry-After`→200 JPEG, 409, 404/400/422, 엄격 디코딩(필드 누락·null·미지 필드), 무인증 PUT/DELETE 401·무변경을 직접 실행했다.
- **U4a SPA 데이터(25).** 기록 없음(통합 검증으로 대신함: 같은 진행 기록).
  - 코드: `web/src/api/`(`types.ts`·`client.ts`·`queries.ts`·`urls.ts`·`settingsWriter.ts`), `web/src/store/seriesDir.ts`(서버 값 사다리·씨앗 한 번 올리기), 테스트 서버 `web/src/test/msw.ts`.
  - 통합 기록: `make lint`의 계약 검사 48개와 `make web-gates`(타입·eslint·Vitest 59파일/1598개·빌드)가 통과했다.
- **U4b 편집기 화면(45).** 기록 없음(통합 검증으로 대신함: 같은 진행 기록).
  - 코드: `web/src/features/viewer/CoverDialog.tsx`·`coverGeometry.ts`(새), `ViewerPage.tsx`·`ViewerTopBar.tsx`·`fit.ts`, `features/overlays/CommandPalette.tsx`, 시리즈 상세 `SeriesHeader.tsx`·`VolumeTile.tsx`·`VolumeRow.tsx`.
  - 통합 기록: UI 독립 리뷰가 Chrome에서 EXIF JPEG의 미리보기와 서버 픽셀 일치(blue, 267×400), 최소 크기 저장, 손상책의 상단·팔레트 초기화(204, `cover=null`, 불필요 이미지 요청 0)를 재현했다. 독립 검증은 키보드·포인터 이동과 크기 변경, 저장 뒤 권 카드 픽셀 비교를 실제 Chrome에서 확인했다.
- **U5 e2e·픽스처(54).** 기록 없음(통합 검증으로 대신함: 같은 진행 기록).
  - 코드: `web/e2e/12-cover.spec.ts`(새), `tools/mkfixture/`(합성 픽스처 19→20), `scripts/e2e/e2e-assert.py`·`e2e-config.sh`, `integration/`의 I-6 확장.
  - 통합 기록: 실 컬렉션 첫 실행이 낡은 테스트 대상(책 이름의 `.zip`, 손상책 시리즈)과 `cover_cv=null`을 문자열로 보내는 테스트 오류, 카드/bitmap 축소 입력 차이로 실패했다. 제품 코드가 아니라 테스트를 고쳤고 서버 표지의 원본 크롭을 독립 확인했다. I-6은 표지 준비의 409 반환값을 검사하지 않던 것을 고쳐, 인덱스·캐시 삭제와 재시작 뒤에도 지정 표지와 시리즈 방향이 남는지 검사한다.
- **마감(U6): 크기, `make gates`, 실브라우저.**
  - 통합(b3468ab 작업 트리): `make lint` 0, `make test` 세 구성 `-race` 통과, `make web-gates` 0, `make e2e-synthetic` 브라우저 266 통과·6 건너뜀(115개 watched 픽셀 byte-exact), `make e2e` 실 컬렉션 258 통과·14 건너뜀, `make test-int TEST_INT_REQUIRE_ROOT=1` 최상위 232개 통과. 정규 빌드는 33 411 234 B(32 MiB 이내, noavif, CGO=0)였다.
  - 전체 `make gates`와 `make test-int-full`(전량 ZIP 비교)은 통합 기록에서 실행하지 않았다. 구성 명령을 따로 돌렸을 뿐이다.
  - 독립 검증(2026-11-08, head b3468ab): `make gates` 5/5 RAN/PASS, `herdr-check` PASS b3468ab. 제품 파일 변경 없는 overlay 테스트 6개와 뮤테이션 2개(예상대로 RED)를 더했다. 차단 결함 없음. 기록은 `/tmp/verify-e69/2026-11-08T20-58-01+0900--verify-e69.md`이며 /tmp라 재부팅하면 사라진다. 실제 컬렉션 검증은 선별 e2e와 500개 표본이고 전수가 아니다.
  - 합성 픽셀 기준선: 115개 watched·10개 제외는 그대로 두고 106개 digest와 썸네일만 갱신했다(허용오차·제외 목록·console guard 불변). `docs/ui-shots/built/`는 다시 만들지 않았다.
  - 병행 수정: `Makefile`의 media-root 읽기를 GNU Make 4.4.1의 `$(file <)` 공백 절단에 맞춰 `cat --`로 바꿨다(`TestMediaRootFoundNextToTheMakefile`이 main에서도 실패하던 것).

### 5. 바뀐 것

- 코드: 권 표지 생성·캐시 키(`shelf-cover/1`)·`GET/PUT/DELETE /api/books/{bid}/cover`·`PUT /api/series/{sid}/prefs`, user.db v3(`book_covers`·`series_prefs`·`pending_relocations`), 내보내기 `shelf-progress/2`, 스캔 뒤 이동 이관·분할 재부착·삭제 규칙의 표지·prefs 확장(§2.11~14), 뷰어 표지 편집 대화상자, 시리즈 상세 `기본`/`L→R`/`R→L`.
- 문서: arch(A-19), prd(FR-THM-002·003), ui-spec, impl-plan, HANDOFF가 같은 커밋에서 고쳐졌다.
- 호환: E-69 이전 서버는 `/2` 내보내기 파일을 거절한다. 되돌려 설치할 때 주의한다.
- 남은 일: `make test-int-full` 미실행, 옛 작업 트리 정리와 푸시는 사용자 승인 대기(HANDOFF 맨 앞).

## E-74 [일부 E-79로 개정: 허용 목록 원천·관리자·user.db v5] [일부 E-80으로 개정: scope·표시용 프로필] [일부 E-81로 개정: 이용 신청·로그인 방식 버튼] — **계정은 uni-auth에 맡긴다. `auth.mode: oidc`는 허용 목록에 든 소수 사용자가 각자 진행률을 갖게 하고, 컬렉션 전체에 닿는 쓰기는 관리자만 재인증 뒤에 한다** (사용자 결정 "계정 시스템은 이 기계에서 돌고 있는 uni-auth를 쓴다" 2026-11-08 23:2x, 추천안 Q1~Q12와 프로젝트 경계 변경 승인 2026-11-09 01:4x, Q9 보정 "운영 주소를 Cloudflare 터널로 공개" 2026-11-09 01:5x, 운영 주소 변경 "https://books.betterax.net" 2026-11-09 17:3x(작업 계획 시작 계약 3), 모두 Commander t1h 경유 · worker-2 초안 — 인증·HTTP 계약·user.db 스키마가 바뀐다, 개정 A-20) — BINDING

### 1. 문제

- 인증은 단일 비밀번호 하나뿐이다(NFR-SEC-002, arch §8.2). 누가 읽었는지 구별하지 않으므로, 가족이 함께 쓰면 진행률·이어보기·책별 설정이 한 사람 것처럼 섞인다.
- prd §9 3차의 "다중 사용자 계정 및 권한 관리"는 착수 전에 기존 요구사항과의 양립을 판정해야 한다(E-67). 부딪히는 문구는 NFR-SEC-002("단일 사용자"), NFR-OPS-002("런타임 외부 의존성 없음"), intent 핵심 가치 5와 경계 표다.
- 계정 저장·가입·비밀번호 재설정을 직접 만들면 보안 검토 범위가 크게 는다. 같은 기계에 OIDC 공급자 uni-auth(issuer `https://auth.betterax.net`)가 이미 돌고 있다.
- uni-auth는 누구나 가입하는 B2C 공급자이고, 서비스별 역할을 부여하는 API가 아직 없다. "uni-auth에 로그인했다"를 "이 서재를 볼 수 있다"로 치면 가입자 누구나 컬렉션 전체를 본다.
- 조사와 계약 초안: `docs/progress/2026-11-08T23-31-21+0900--e74-uni-auth-contract-draft.md`(uni-auth 커밋 6fc19d2 문서 인용, 디스커버리·JWKS GET 결과, 독립 리뷰 20건 반영). 이 판정은 그 초안의 e절 추천안을 승인한 결과다.

### 2. 판정

1. **사용자 결정.** [Q2·Q4는 E-79로 개정] [Q7의 `scope=openid`는 E-80으로 개정: 설정으로 `email`·`profile`을 더할 수 있다] 계정은 uni-auth를 쓴다(2026-11-08). 초안 e절 Q1~Q12의 추천안과 프로젝트 경계 변경을 승인한다(2026-11-09). 승인안: Q1 비밀번호 모드와 배타 선택, Q2 설정 허용 목록, Q3 짧은 TTL과 `prompt=none` 재인가, Q4 관리자는 설정 목록만, Q5 관리자 쓰기 전 재인증, Q6 별도 파일 `auth.db`의 서버 측 세션, Q7 `sub` 축약 표시와 `scope=openid`, Q8 표지·시리즈 방향은 공유하고 누구나 고치며 스캔 로그·설정 경로는 관리자만, Q9 LAN 전용 https(아래 보정으로 바뀜), Q10 uni-auth 클라이언트 등록은 별도 작업(2026-11-09 등록됨, §2.19), Q11 계정 삭제는 허용 목록에서 빼서 처리, Q12 역복사 명령을 둔다.
   **Q9 보정(2026-11-09 01:5x).** 운영 주소는 `https://books.betterax.net`이고 Cloudflare 터널로 인터넷에 공개한다(01:5x에 승인한 주소는 `library` 하위 도메인이었고, 2026-11-09 17:3x 사용자 요청으로 `books`로 바꿨다. 바뀐 것은 주소뿐이다). LAN 전용 가안을 공개 터널로 바꾸는 명시적 승인이다. 나머지 승인안은 그대로다(§2.18). **3차 로드맵의 다른 기능(E-70~E-73, E-75~E-77 초안)은 이 승인에 들지 않는다.**
2. **모드는 셋이고 설정으로 하나를 고른다.** `auth` 블록이 없으면 인증 없음(지금과 같다). `auth.mode: "password"`(생략하면 `password`)는 지금의 단일 비밀번호다. `auth.mode: "oidc"`는 uni-auth 로그인이다. 두 방식을 함께 켜지 않는다. 로그인 경로가 둘이 되고, 비밀번호 사용자에게 줄 `sub`가 없기 때문이다. uni-auth 장애 때의 비상 경로는 운영자가 `mode: password`로 바꿔 재시작하는 것이다. **단, 공개 터널은 oidc 모드 서버에만 잇는다.** password 모드나 인증 없음으로 바꾸려면 먼저 터널을 끊고 LAN에서만 쓴다(§2.18 공개 금지 조건). password 모드에는 같은 출처 검사가 없고, 터널 뒤에서는 비밀번호 시도 제한이 전체 버킷 하나가 되며, `Secure`도 빠지기 때문이다.
3. **zip-viewer 서버가 BFF가 된다.** 인가 코드와 PKCE(S256)로 로그인하고, 토큰은 서버만 본다. 브라우저에는 세션 ID 쿠키만 간다. uni-auth 연동 클라이언트는 `client_secret`이 없는 public 클라이언트다.
4. **oidc 모드는 서버 측 세션을 쓴다.** 세션 표는 새 파일 `<data_dir>/auth.db`(모드 `0600`)의 `oidc_sessions`다. 열은 `id_hash`(쿠키 값의 SHA-256, 원문은 저장하지 않는다)·`user_sub`·`uni_sid`·`id_token`·`created_at`·`last_seen_at`·`reauth_at`·`expires_at`·`logged_out_at`이다.
   - 쿠키는 모드마다 다르다. oidc 모드는 세션 쿠키(무작위 32바이트, base64url)만 읽고 `shelf_session`을 거부한다.
   - oidc 모드 쿠키 이름: `server.base_path`가 빈 값이면 `__Host-shelf_sid`·`__Host-shelf_login`(`Path=/`, `Domain` 없음)이다. 같은 등록 도메인의 이웃 하위 도메인이 `Domain=betterax.net` 쿠키로 덮어쓰는 것을 브라우저가 막는다. `base_path`가 있으면 `__Host-` 접두사를 쓸 수 없으므로(`Path=/`가 조건) `shelf_sid`·`shelf_login`이고, 이웃 하위 도메인의 쿠키 주입 위험이 남는다. 이 판정에서 `shelf_sid`·`shelf_login`은 두 이름을 함께 가리킨다. 운영 배포는 `base_path`가 빈 값이다. password 모드는 지금의 `shelf_session`(HMAC, `v:1`)만 읽는다. 그래서 모드를 바꿔 재시작해도 다른 모드의 쿠키가 통과하지 못한다.
   - `shelf_sid` 속성: `Path={base_path}/; HttpOnly; Secure; SameSite=Lax; Max-Age=2592000`(30일, 아래 만료 행 보관 기간). oidc 모드는 https가 전제이므로 `Secure`를 늘 붙인다(루프백 http 예외에서도 붙인다. 브라우저는 `localhost`·`127.0.0.1`을 안전한 출처로 본다).
   - 허용 여부와 관리자 여부는 쿠키에도 세션 행에도 싣지 않는다. **매 요청 현재 설정으로 판정한다.** [E-79로 개정: 현재 설정과 회원 표로 판정, 재계산 원칙은 유지]
   - `auth.db`는 user.db와 다른 파일이다. user.db는 잃으면 안 되는 사용자 데이터이고(NFR-DAT-004), 세션은 지워도 모두 로그아웃될 뿐이다. 두 파일에 걸친 트랜잭션은 두지 않는다.
5. **로그인 시작** `GET {base_path}/api/auth/oidc/start?return=<경로>[&reauth=1]`. [E-81로 개정(A-24): `method=<id>`·`apply=1`·`withdraw=1`을 더한다. 방식은 소셜만 `idp_hint`로 싣고 틀린 값·재인증은 힌트 없음, 신청 의사는 같은 출처 이동만 받는다] [E-80으로 개정: `scope`는 `auth.oidc.scopes`의 값이고 기본은 `openid`]
   - 무작위 `state`·`nonce`·`code_verifier`와 사전 인증 ID를 만든다. 사전 인증 ID는 쿠키 `shelf_login`으로 준다: `HttpOnly; Secure; SameSite=Lax; Max-Age=600`, `Path`는 `__Host-` 이름이면 `/`, 아니면 `{base_path}/api/auth/oidc/`.
   - 서버 메모리에 사전 인증 항목 `{state, 사전 인증 ID의 해시, code_verifier, nonce, return, reauth, prompt 폴백 플래그, 만료}`를 둔다. 기본 상한: 항목 10분 만료와 주기 정리, 전체 1 000개, 클라이언트 IP별 분당 20회(비밀번호 로그인 버킷과 별도). 상한에 닿으면 `429 rate_limited` + `Retry-After`다. 재기동하면 진행 중이던 로그인만 실패한다.
   - 클라이언트 IP는 `RemoteAddr`다. `server.trusted_proxy_headers`는 **끈 채로 둔다.** 이 키는 출처를 가리지 않고 `X-Forwarded-*`를 믿으므로, 공개된 서버에서 켜면 아무나 IP를 꾸며 IP별 제한을 피한다.
     Cloudflare 터널을 거치면 모든 요청이 터널 커넥터라는 같은 출발지로 보일 수 있다. 그때 IP별 버킷은 사실상 전체 버킷 하나다(비밀번호 로그인 버킷도 같다). 소수 사용자에게는 받아들이고, 상한에 닿은 공격은 로그인만 막을 뿐 메모리를 늘리지 않는다.
     `CF-Connecting-IP`는 믿지 않는다. 믿으려면 그 헤더를 붙일 수 있는 출발지를 신뢰 프록시 CIDR로 제한하는 설정 키가 있어야 하고, 그 키는 이 판정에 없다(필요하면 따로 판정한다).
   - `return`은 `{base_path}/`로 시작하는 경로만 받는다. `//`·`/\`·스킴·제어 문자가 있거나, 비어 있거나, `{base_path}/api/`로 시작하면 `{base_path}/`로 바꾼다. 값은 사전 인증 항목에 묶어 서버에 둔다.
   - `reauth=1`은 유효한(만료 전, 로그아웃 표시 없는) 세션이 있을 때만 받는다. 없으면 `401 unauthorized`다. 받으면 사전 인증 항목에 그 세션의 `id_hash`를 묶고, `prompt=login`만 붙인다(`prompt=none`보다 우선).
   - 디스커버리의 `authorization_endpoint`로 302한다. 파라미터는 `response_type=code`, `client_id`, `redirect_uri`(설정값 문자열 그대로), `scope=openid`, `state`, `nonce`, `code_challenge`, `code_challenge_method=S256`이다. `reauth=1`이면 `prompt=login`, 만료된 세션 행에서 온 재인가면 `prompt=none`을 붙인다(§2.7). 첫 진입에는 `prompt=none`을 붙이지 않는다.
6. **콜백** `GET {base_path}/api/auth/oidc/callback?code&state`. [E-81로 개정: 가입 신청이 켜져 있으면 허용 목록 밖 `sub`는 403 대신 신청 상태에 따라 신청·대기·거절·상한 화면을 받는다. 세션은 여전히 만들지 않는다] [E-80으로 개정: 프로필 수집을 켜면 허용된 `sub`의 세션을 만든 뒤 userinfo를 한 번 부른다. 이메일·이름·사진 주소도 로그에 남기지 않는다] 순서대로 검사하고, 하나라도 실패하면 세션을 만들지 않는다.
   1. `state`와 `shelf_login` 쿠키가 같은 사전 인증 항목을 가리켜야 한다. 다른 브라우저가 시작한 로그인을 이 브라우저에서 끝내는 login CSRF를 막는다. 맞지 않으면 아무 상태도 바꾸지 않는다. 그때 이 브라우저에 유효한 세션이 있으면 `{base_path}/`로 302하고(이미 끝난 로그인의 재시도·프리페치), 없으면 처음부터 다시 시작하는 화면을 보인다.
   2. 그다음에 `error` 파라미터를 처리한다(§2.7의 폴백, §2.9의 재인증 실패). 묶음이 확인된 항목에만 적용하므로 위조한 `?error=`는 흐름을 바꾸지 못한다.
   3. 항목을 1회용으로 표시한다. 같은 항목으로 다시 온 콜백은 1의 "맞지 않음"과 같이 처리한다.
   4. `/token` 교환: `grant_type=authorization_code`, `code`, `client_id`(본문), `code_verifier`, `redirect_uri`(5의 문자열과 같다).
   5. ID 토큰 검증: 서명(EdDSA/Ed25519만, JWKS의 `kid`), `iss`가 설정 `issuer`와 같음, `aud`에 `client_id`, `exp`·`nbf`·`iat`(허용 오차 ±60초), `nonce`, `tid == "default"`.
   6. 액세스 토큰 검증: 서명·`iss`·시각·`tid`는 같고, `aud`에 설정 `audience`가 있어야 한다. **ID 토큰과 액세스 토큰의 `sub`가 같아야 한다.** 액세스 토큰은 이 검증에만 쓰고 저장하지 않는다.
   7. `sub`가 `allowed_subs`에 있어야 한다(§2.8). 없으면 세션을 만들지 않고, 서버가 그린 403 안내 화면에 그 `sub`를 보인다. 운영자가 설정에 넣을 수 있게 하려는 것이다.
   8. 세션 행을 만들고 `shelf_sid`를 발급한다. `shelf_login`을 지우고 `return`으로 302한다. 이미 `shelf_sid`가 있었으면 옛 행을 지운다(세션 ID 회전).
   - 디스커버리 문서의 `issuer`가 설정 `issuer`와 문자열로 같지 않으면 로그인을 거부하고 로그를 남긴다.
   - 디스커버리는 1시간, JWKS는 30분 메모리에 캐시한다. 모르는 `kid`가 오면 JWKS를 다시 받되, 다시 받기는 60초에 한 번으로 묶는다.
   - 콜백 URL의 `code`·`state`, 모든 토큰, 쿠키 값은 로그에 남기지 않는다. 요청 로그(`log.http_requests`)는 `/api/auth/oidc/` 경로의 쿼리를 지우고 남긴다.
   - 서버 시계가 ±60초 안에 맞아야 토큰 검증이 된다(NTP). 운영 문서에 적는다.
7. **세션 만료와 재확인.** oidc 모드의 `auth.session_ttl` 기본값은 `12h`다(password 모드는 지금처럼 `720h`). 세션은 마지막 인가 시각부터 `session_ttl`이 지나면 만료된다.
   - 매 요청: `shelf_sid` 행이 있는가 → 만료 전인가 → `user_sub`가 현재 `allowed_subs`에 있는가. 행이 없으면 `401 unauthorized`다. 만료됐으면 `401 unauthorized` + `detail.reason: "session_expired"`이고 행은 남긴다. 허용 목록에 없으면 행을 지우고 `403 forbidden` + `detail.reason: "not_allowed"`다. `last_seen_at`은 1분에 한 번만 쓴다.
   - SPA는 `detail.reason`이 `session_expired`인 401을 받으면 `start?return=<현재 경로>`로 top-level 이동한다. 서버는 쿠키가 가리키는 만료 행이 있을 때만 `prompt=none`을 붙인다. reason 없는 401(로그아웃한 세션, 쿠키 없음, 다른 탭의 로그아웃)은 자동 재인가하지 않는다. `{base_path}/`로 top-level 새로고침해 서버가 그린 로그인 화면을 보이고, 사용자가 직접 로그인한다. 자동 재인가가 §2.12의 로컬 로그아웃("다른 서비스에는 계속 로그인되어 있습니다")을 조용히 되돌리지 않게 하기 위해서다(U-D 검증 지적, Commander 판정 2026-11-09).
   - `login_required`·`consent_required`·`interaction_required`가 오면 `prompt` 없는 요청으로 **한 번만** 폴백한다. 폴백했다는 표시는 사전 인증 항목에 둔다. 폴백 뒤의 오류는 로그인 화면에 보인다.
   - `prompt=none`이 성공하면 새 세션 행을 만들고 옛 행을 지운다. `reauth_at`은 옮기지 않는다.
   - 만료된 행은 만료 30일 뒤 지운다(정리는 기동 때와 하루 한 번). 쿠키 `Max-Age` 30일이 이 기간과 같다.
   - refresh token은 받지 않는다(`offline_access`를 요청하지 않는다). uni-auth 쪽 차단은 세션 TTL 안에 반영된다. 허용 목록에서 빼는 차단은 매 요청 판정이라 TTL과 무관하다.
8. **접근 허용과 관리자.**
   - `auth.oidc.allowed_subs`에 든 `sub`만 들어온다. 기본값은 빈 목록이고, 빈 목록이면 아무도 들어오지 못한다.
   - `auth.oidc.admin_subs`에 든 `sub`가 관리자다. uni-auth의 전역 `platform_admin`은 관리자로 치지 않는다. `admin_subs`는 `allowed_subs`의 부분집합이어야 하고, 아니면 기동 실패(exit 2)다.
   - **[E-79로 개정: 실효 허용 = 설정 목록 ∪ DB 회원, 실효 관리자 = 설정 `admin_subs` ∪ DB 관리자 표시. 아래는 설정 목록에 대해서만 유효.]** 설정은 지금처럼 기동 때 읽는다. 그래서 허용 목록 변경은 재시작 뒤에 반영된다. 반영된 뒤에는 기존 세션도 다음 요청부터 거부된다.
   - intent "쓰지 않을 사람: 여러 사용자에게 계정을 나눠 서비스하려는 운영자"와 양립한다. 대상은 여전히 본인 또는 소수 가족이고, 허용 목록이 그 크기를 지킨다. 가입자 누구나에게 서비스하는 배치는 이 판정이 막는다.
   - 사용자에게 알릴 것: 가족 구성원은 각자 uni-auth에 가입해야 한다. 가입은 이메일 검증까지 끝나야 완료된다. 자신의 `sub`는 첫 로그인의 403 화면에서 보고 운영자에게 알린다. [E-81로 개정: 또는 가입 신청이 켜진 서재에서는 이용 신청을 한다. 승인은 허용 목록에 한 사람을 더하는 일이라 앞 항목은 그대로다]
9. **관리자 쓰기 전 재인증.** 아래 표의 "관리자 + 재인증" 끝점은 세션 행의 `reauth_at`이 15분 안일 때만 통과한다. 아니면 `403 forbidden` + `detail.reason: "reauth_required"`다.
   - 클라이언트는 `start?reauth=1&return=<현재 경로>`로 top-level 이동하고, 서버는 `prompt=login`을 붙인다.
   - **오류 없이 돌아오고, 돌아온 `sub`가 세션의 `sub`와 같고, 사전 인증 항목에 묶인 `id_hash`가 지금 쿠키의 세션일 때만** 그 세션 행의 `reauth_at`을 지금으로 쓰고 `expires_at`도 지금 + `session_ttl`로 늘린다(새 인가이므로). `sub`가 다르면 세션을 바꾸지 않고 403 화면을 보인다. `prompt=none` 재인가와 첫 로그인은 `reauth_at`을 쓰지 않는다.
   - `auth_time`·`max_age`에는 기대지 않는다. `auth_time`은 uni-auth 클레임 계약에 없다.
   - 오류로 돌아오거나 콜백이 오지 않으면 보류 중이던 동작은 버린다. 사용자가 다시 누른다.
10. **인가 표**(oidc 모드. 인증 없음·password 모드는 지금과 같다). [E-81로 개정(A-23·A-24): 신청 목록·신청자 사진은 관리자, 승인·거절·거절 해제는 관리자 + 재인증, 알림은 본인 행을 더한다] 403의 `detail.reason`은 `admin_only`다.

    | 끝점 | 일반 사용자 | 관리자 |
    | --- | --- | --- |
    | `GET` 목록·상세·쪽·썸네일·표지, `/api/continue`, `/api/scan/status`, `/api/roots`, `/api/cache/usage`, `/api/health` | 허용(경로 필드는 아래) | 허용 |
    | `PUT/DELETE /api/books/{bid}/progress`, `GET/PUT /api/books/{bid}/prefs`, `GET/PUT /api/settings`의 사용자 값 | 자기 데이터 | 자기 데이터 |
    | `PUT/DELETE /api/books/{bid}/cover`, `PUT /api/series/{sid}/prefs` | 허용(공유 데이터) | 허용 |
    | `GET /api/progress/export`, `POST /api/progress/import` | 자기 데이터 + 공유 절(§2.15) | 같다 |
    | `GET /api/scan/log` | 거부 | 허용 |
    | `POST /api/scan`, `POST /api/scan/cancel`, `POST /api/series/{sid}/rescan`, `DELETE /api/cache` | 거부 | 관리자 + 재인증 |
    | `POST /api/roots`, `DELETE /api/roots/{name}`, `GET /api/browse` | 거부 | 관리자 + 재인증(기존 `allow_root_editing` 관문도 그대로) |

    서버의 절대 경로는 관리 정보다(Q8 (가)의 이유). 일반 사용자에게는 `Settings.server.config_path`·`Root.path`·`CacheUsage.cache_dir`를 빈 문자열로, 경로를 담을 수 있는 `Root.last_scan_error`와 `ScanStatus.last_error`(같은 오류 문자열이 들어간다)를 `null`로 준다. 관리자에게는 지금처럼 채운다. 모양은 바뀌지 않는다.
11. **같은 출처 검사.** [E-81로 개정: 신청·알림의 새 `POST`·`DELETE` 끝점도 대상이다(규칙 불변)] oidc 모드에서는 상태를 바꾸는 모든 요청(`POST`·`PUT`·`DELETE`)에 `Origin`이 서버 자신의 출처(설정 `redirect_url`의 스킴·호스트·포트)와 같아야 한다. `Origin`이 없으면 `Sec-Fetch-Site`가 `same-origin`이어야 한다. 둘 다 없으면 거부한다. 거부는 `403 forbidden` + `detail.reason: "cross_origin"`이다. 같은 등록 도메인 아래 이웃 서비스가 보내는 요청은 `SameSite=Lax`로 막을 수 없기 때문이다. 이 검사는 인증보다 먼저 한다.
12. **로그아웃은 버튼 둘이다**(uni-auth 로그아웃 UI 계약). 둘 다 SPA에서 **top-level 폼 POST**(`application/x-www-form-urlencoded`)로 보낸다. `모든 서비스에서 로그아웃`은 다른 출처로 302하므로 `fetch`로는 동작하지 않는다.
    - `로그아웃` = `POST {base_path}/api/auth/logout`(지금 경로). 세션 행에 `logged_out_at`을 쓰고 쿠키 `Max-Age`를 600으로 줄인다. 그 행은 더는 인증에 쓰이지 않는다(그 쿠키의 요청은 reason 없는 `401`이고, `/start`는 그 행에 `prompt=none`을 붙이지 않는다). 행은 완료 화면의 `모든 서비스에서 로그아웃`이 `id_token`을 쓸 수 있게 10분 동안만 남은 뒤 지워진다.
      응답은 지금 로그인 폼과 같은 규칙이다: 폼 POST에는 `200`과 서버가 그린 완료 화면(`다른 서비스에는 계속 로그인되어 있습니다.`와 `모든 서비스에서 로그아웃` 폼 버튼), JSON·`fetch`에는 `204`.
    - `모든 서비스에서 로그아웃` = `POST {base_path}/api/auth/oidc/end-session`. 쿠키가 가리키는 행(로그아웃 표시가 있어도 된다)의 `id_token`을 꺼내고, 행과 쿠키를 지운 뒤, 그 `id_token`을 `id_token_hint`로 실어 디스커버리의 `end_session_endpoint`로 302한다. ID 토큰은 만료돼도 된다. 행이 없으면 `id_token_hint`를 만들 수 없으므로 로컬 완료 화면만 보인다.
      `auth.oidc.post_logout_redirect_url`이 있을 때만 `post_logout_redirect_uri`를 붙이고, 없으면 uni-auth 완료 화면에서 끝난다. 기본값은 빈 값이다.
      **운영 주의:** uni-auth는 등록된 `post_logout_redirect_uris`와 문자열이 완전히 같은 값만 받는다. 2026-11-09 등록에서는 이 값이 게이트웨이 레코드에는 있지만 Hydra에 투영되지 않아(uni-auth 쪽 결함 추정) 값을 넣으면 end-session이 거절될 수 있다. 값을 넣기 전에 uni-auth에서 투영을 확인하고, 거절되면 빈 값으로 되돌린다.
    - 두 버튼은 디스커버리에 `end_session_endpoint`가 있으면 늘 보인다. 상태를 바꾸는 GET은 두지 않는다.
    - back-channel logout은 없다(uni-auth P1). 다른 서비스에서 로그아웃해도 이 서버의 세션은 TTL까지 남는다.
13. **데이터 분리 — user.db v4.** [E-79로 개정: v5로 올려 `members`·`member_audit`를 더한다] [E-80으로 개정: "이름·이메일은 저장하지 않는다"는 user.db에 한정된다. 표시용 프로필은 auth.db `user_profiles`에 둔다] 스키마 `'3'` → `'4'` 단계는 기존 규칙대로 `CREATE TABLE/INDEX IF NOT EXISTS`만 한다. 기존 테이블은 고치지 않는다.
    - 사용자별(새 테이블): `user_progress(user_sub, book_id, …progress의 열…, PRIMARY KEY(user_sub, book_id))`와 이어보기 인덱스, `user_book_prefs(user_sub, book_id, …)`, `user_settings(user_sub, …settings의 열…)`, `user_view_state(user_sub, …view_state의 열…)`(옛 테이블의 열을 그대로 따르고 `user_sub`만 앞에 더한다. `updated_at`도 그대로 있다), `users(user_sub PRIMARY KEY, first_seen_at, last_login_at)`. 이름·이메일은 저장하지 않는다.
    - 공유(그대로): `series_seen`, `book_covers`, `series_prefs`, `pending_relocations`.
    - **공유 권 표지의 방향(oidc 모드).** 사용자 지정 없는 권 표지의 절반 규칙(E-69 §2.2(b))은 유효 방향을 쓰는데, oidc 모드에서 `book_prefs`·`settings`는 사용자별이다. 공유 표지가 요청자마다 달라지지 않도록 oidc 모드의 권 표지와 그 캐시 키·`cover_cv`·선생성은 `series_prefs.reading_dir` → 설정 파일 `reader.reading_direction` 순서만 본다. 사용자별 책 방향과 사용자별 기본값은 표지에 쓰지 않는다(뷰어의 읽기 방향에는 그대로 쓴다). 선생성과 `GET /api/books/{bid}/cover`가 같은 규칙을 쓴다.
    - 인증 없음·password 모드는 지금 테이블을 그대로 쓴다. oidc 모드만 `user_*` 테이블을 쓴다. 진행률을 읽는 질의(시리즈 목록의 `progress`·정렬·`scope`, `/api/continue`, `BookSummary.progress`)는 oidc 모드에서 요청한 사용자의 행만 본다.
    - 스캔 뒤 정리(이동 이관·분할 재부착·series_id 교정·삭제, E-48~E-50·E-69 §2.11~§2.14)는 `user_progress`·`user_book_prefs`에도 같은 규칙을 사용자마다 적용한다.
    - v4 파일은 옛 빌드가 열지 않는다(`ErrSchemaTooNew`).
14. **기존 데이터 이관과 되돌리기.**
    - `auth.oidc.legacy_owner_sub`에 적힌 `sub`가 **처음 로그인할 때 한 번** 기존 `progress`·`book_prefs`·`settings`·`view_state`를 `user_*`로 복사한다. 완료는 user.db `meta.legacy_migrated_to = <sub>`로 적는다(다시 돌지 않는다). 기존 테이블은 지우지 않는다. `legacy_owner_sub`가 비어 있으면 이관하지 않는다.
    - 이관이 실패하면 그 로그인은 세션을 만들지 않고 `잠시 후 다시 시도` 화면(`503`)으로 끝난다. 다음 로그인에 다시 시도한다(2026-11-09 Orchestrator 결정, U-B 검증 UB-4: 세션을 주면 재시도가 그 사이 사용자가 지운 진행률을 되살린다).
    - 기동 때 `legacy_owner_sub`가 있고 `meta.legacy_migrated_to`가 없으면 auth.db에서 그 `sub`의 세션을 모두 지운다. 이관 전에 만든 세션으로 바꾼 것이 이관으로 되살아나지 않도록, 소유자는 다시 로그인해 이관을 받은 뒤에야 새 세션을 얻는다(2026-11-09 Orchestrator 결정, U-B 재검증).
    - 되돌리기용 일회성 명령 `shelf auth restore-owner --sub <sub>`를 둔다. 그 사용자의 `user_*` 행을 기존 테이블로 복사한다. 같은 키는 `updated_at`이 새 쪽이 이긴다(`updated_at`이 없는 행은 사용자 행이 이긴다). 서버가 멈춘 상태에서 돌린다.
15. **내보내기·가져오기**(FR-STT-004). 형식은 `shelf-progress/2` 그대로다. 모양이 같으므로 버전을 올리지 않는다.
    - oidc 모드에서 `items`·`prefs`는 호출한 사용자의 행만 내보내고, 가져오기도 그 사용자의 행에 쓴다. 파일에는 사용자 키를 넣지 않는다. 그래서 다른 사용자에게 옮겨 넣을 수 있다.
    - `covers`·`series_prefs`는 공유 데이터다. Q8 (가)에 따라 누구나 고칠 수 있으므로 지금 규칙(A-19) 그대로 내보내고 병합한다.
16. **장애 동작.**
    - 이미 만든 세션은 `auth.db`로 확인하므로 uni-auth가 멈춰도 계속 동작한다. 세션이 만료되면 재인가가 실패한다. 새 로그인은 실패하고, 로그인 화면은 `인증 서버에 연결할 수 없습니다`와 다시 시도를 보인다.
    - 기동 때 디스커버리를 받지 못해도 서버는 뜬다(AC-007). 디스커버리는 첫 로그인 때 다시 받는다.
    - `/api/health`는 uni-auth 상태와 무관하다.
    - 계정 삭제(uni-auth의 `user.deleted` webhook)는 받지 않는다. 운영자가 `allowed_subs`에서 빼면 접근이 끊긴다[E-79로 개정: 회원관리에서 제거해도 끊긴다]. 그 사용자의 `user_*` 행은 남는다.
17. **세션 없이 보이는 화면은 서버가 그린다.** [E-79로 개정: 세션 도중 제거된 경로의 403도 같은 `sub` 표기] [E-81로 개정: 신청·대기·거절·상한 화면과 로그인 화면의 방식 버튼·가입 진입·다시 시작 안내를 더한다. 프로필은 넣지 않고 `sub`만. 신청이 켜져 있으면 세션 도중 제거된 사람은 403 대신 신청 화면] 인증 관문이 정적 자산까지 막으므로(§8.2 all-or-nothing) SPA는 세션 없이 뜨지 않는다. 로그인 화면(`uni-auth로 로그인` 버튼), 403 안내(`sub` 표시), 로그아웃 완료 화면은 지금의 비밀번호 로그인 화면처럼 서버가 렌더하는 HTML이다(`internal/httpapi/loginpage.go`). 문구는 한국어다.
18. **노출 — 공개 터널.** [E-81로 개정: 세션 없이 닿는 경로 목록은 그대로다. 콜백 응답에 신청 관련 서버 화면이, start에 인자가 더해진다] 운영 주소는 `https://books.betterax.net`이고, Cloudflare 터널이 TLS를 끝내고 zip-viewer로 넘긴다(zip-viewer는 TLS를 내장하지 않는다, impl-plan §1.3). uni-auth는 `https://` 콜백만 받으므로 이 주소가 콜백 호스트다. oidc 모드에서 `http://NAS:포트`로 직접 쓰는 길은 없다(`Secure` 쿠키, https 콜백).
    - **터널은 검증 뒤에만 켠다.** oidc 모드 서버에서 인증, 허용 목록 403, 관리자·재인증 403, 같은 출처 403, 아래 "세션 없이 닿는 표면" 밖으로 새는 길이 없음(정적 자산·`/api/*` 우회, `/api/auth/../` 같은 경로 조작, password 모드 쿠키, 만료·로그아웃 세션)을 확인하기 전에는 `books.betterax.net`을 이 서버에 잇지 않는다. 공개 URL을 거쳐서도 확인한다: 인증된 상태로 받은 정적 자산·쪽·썸네일 URL을 세션 없이 다시 요청하면 `401`이어야 하고 응답의 `cf-cache-status`가 `HIT`가 아니어야 한다. 이 확인은 마감 작업(U-E)의 수용 기준이고, 터널을 잇는 일 자체는 외부에 보이는 작업이라 사용자 승인을 받는다.
    - **세션 없이 닿는 표면**(oidc 모드, 이것이 전부다). 인증 예외는 정확한 경로 일치로만 정한다(접두어 일치는 우회가 된다).
      - `GET /api/health`: `ok`·`version`·`commit`·`started_at`·`uptime_ms`·`pdf_enabled`·`avif_enabled`. oidc 모드에서 세션 없는 `?verbose=1`은 `verbose`를 빼고 답한다(풀·큐 카운터는 내부 상태다).
      - `GET /api/auth/status`: `auth_required`·`authenticated`·`mode`·`end_session_available`. 세션이 없으면 `user`가 없다.
      - `POST /api/auth/login`: `400 bad_request`(`detail.reason: "oidc_mode"`). `POST /api/auth/logout`: `204`, 세션이 없으면 아무것도 바꾸지 않는다.
      - `GET /api/auth/oidc/start`: 302(속도 제한 §2.5). `GET /api/auth/oidc/callback`: 302 또는 서버 렌더 오류·403 화면. `POST /api/auth/oidc/end-session`: 같은 출처 검사 뒤 302 또는 완료 화면.
      - 그 밖의 모든 경로: `/api/*`는 `401` JSON(§7.2), 브라우저 탐색(`Accept: text/html`)은 서버가 그린 로그인 화면(`401`, 자산 없음, SPA 경로를 드러내지 않음), 나머지는 `401` JSON이다. `index.html`·해시된 JS·CSS·폰트·이미지 같은 정적 자산은 하나도 세션 없이 나가지 않는다. [E-76으로 추가] `opds.enabled`가 켜져 있으면 토큰이 없거나 틀린 `/opds/` 요청은 401이고 `WWW-Authenticate: Basic`이 붙는다.
      - **공유 캐시에 남기지 않는다.** 지금 해시된 자산은 `public, max-age=31536000, immutable`, 쪽·썸네일·표지는 `public, …`로 나간다(arch §5.3). Cloudflare 같은 공유 캐시는 쿠키를 캐시 키에 넣지 않으므로, 한 사용자가 받은 응답을 세션 없는 방문자에게 줄 수 있다. 그래서 oidc 모드에서는 세션이 필요한 응답의 `public`을 `private`로 바꾼다(`private, max-age=31536000, immutable`, `private, max-age=60, must-revalidate` 등, 나머지 지시어는 그대로). 인증 없음·password 모드는 지금 그대로다.
      - [E-76으로 추가] `GET`·`HEAD /opds/v1.2/*`: `opds.enabled`가 켜져 있고 허용된 회원의 유효한 앱 토큰이 있으면 세션 없이 피드, 표지, 쪽을 준다. 공개 전 점검에도 이 경로를 넣는다: 토큰이 없거나 폐기된 요청이 401인지, 토큰으로 받은 URL을 토큰 없이 다시 요청하면 401이고 `cf-cache-status`가 `HIT`가 아닌지 확인한다.
      - `POST /api/auth/logout`의 폼 POST 응답은 서버가 그린 완료 화면이다(§2.12).
      - 서버 렌더 화면(로그인·403·로그아웃 완료·오류)은 인라인 스타일만 쓰고 SPA 자산을 참조하지 않는다. 403 화면은 그 브라우저가 방금 로그인한 `sub` 하나만 보인다.
    - **NFR-PRF-001("로컬 네트워크 기준 100ms")은 로컬 측정 그대로다.** 공개 터널을 거친 응답 시간은 따로 재는 대상이다. 기준값은 정하지 않고, 마감 작업에서 재어 기록한다.
    - 로그인 때 브라우저와 zip-viewer 서버는 `auth.betterax.net`에 닿아야 한다.
    - **운영 배치 잠정 기준**(Commander 지시, 2026-11-09): oidc 모드 인스턴스 **하나**만 둔다. `server.listen: "127.0.0.1"`로 루프백에만 바인드해 터널 커넥터만 닿게 한다. LAN용 무인증 인스턴스는 두지 않는다. 같은 데이터 디렉터리·컬렉션을 무인증으로 내주는 두 번째 서버는 이 판정의 접근 제한을 통째로 우회한다.
    - **공개 금지 조건.** 다음 중 하나라도 참이면 터널을 잇지 않는다(이미 이어져 있으면 끊는다): oidc 모드 서버가 `0.0.0.0`이나 LAN 주소에 바인드되어 있다 · 같은 미디어·데이터를 내주는 무인증 또는 password 모드 인스턴스가 있다 · `server.trusted_proxy_headers`가 켜져 있다. 공개 전 점검(U-E)은 이 셋을 실제 프로세스·설정에서 확인한다(`ss -ltnp`의 바인드 주소, 실행 중인 `shelf` 프로세스와 설정 파일).
    - **설정 검사는 경고만 한다.** `mode: oidc`인데 `server.listen`이 루프백(`127.0.0.0/8`, `::1`, `localhost`)이 아니면 기동 때 `warn` 로그를 한 줄 남긴다. `mode: oidc`인데 `trusted_proxy_headers: true`이면 같은 방식으로 경고한다(이것은 공개 금지 조건이므로 점검에서 걸린다). 기동 실패로 막지는 않는다. LAN 리버스 프록시 뒤에 두는 배치(프록시가 다른 기계에 있는 경우)를 막지 않기 위해서다. 다른 인스턴스의 존재는 서버가 알 수 없으므로 점검 절차로만 확인한다.
19. **설정**(arch §3.2 `auth:` 블록). [E-80으로 개정: `scopes`·`picture_hosts` 키를 더하고, 운영에서 `email`·`profile`을 켜려면 uni-auth 등록 scope에 먼저 더한다]

    ```yaml
    auth:
      mode: "oidc"                 # "password"(생략 시) | "oidc"
      session_ttl: "12h"           # oidc 기본 12h, password 기본 720h
      oidc:
        issuer: "https://auth.betterax.net"
        client_id: "zip-viewer"    # 필수. uni-auth 등록값
        audience: "https://books.betterax.net/api"   # 필수. 등록값
        redirect_url: "https://books.betterax.net/api/auth/oidc/callback"   # 필수. 등록값(base_path ""일 때)
        post_logout_redirect_url: ""   # 선택. 기본값 빈 값(§2.12 운영 주의)
        allowed_subs: []
        admin_subs: []             # allowed_subs의 부분집합
        legacy_owner_sub: ""       # 선택. §2.14
    ```

    기동 실패(exit 2): `mode: oidc`인데 `issuer`·`client_id`·`audience`·`redirect_url` 중 하나가 비었을 때, `issuer`나 `redirect_url`이 `https://`가 아닐 때, `post_logout_redirect_url`이 있는데 `https://`가 아닐 때, `redirect_url`의 경로가 `{base_path}/api/auth/oidc/callback`이 아닐 때, `password`·`password_hash`와 `mode: oidc`를 함께 줬을 때, `admin_subs`가 `allowed_subs` 밖일 때, `legacy_owner_sub`가 있는데 `allowed_subs` 밖일 때, oidc 모드의 `session_ttl`이 `24h`보다 길 때(짧은 TTL이 Q3의 전제다), 모르는 `mode` 값일 때.
    **루프백 http 예외.** `issuer`·`redirect_url`·`post_logout_redirect_url`은 호스트가 `127.0.0.1`·`::1`·`localhost`일 때만 `http://`를 받는다(uni-auth의 `dev_mode` 루프백 예외와 같은 모양). 테스트와 합성 e2e가 TLS 없이 가짜 공급자로 실제 바이너리를 돌리기 위한 것이다. 같은 출처 검사는 이때도 `redirect_url`의 출처로 한다. 운영 설정은 https다. `password`·`password_hash`·`session_key_file`은 password 모드만 쓴다.
    **세 키는 코드 기본값이 없다(설정 파일에 적어야 한다).** 운영 값은 uni-auth 등록(2026-11-09, uni-auth 커밋 c2fe475, 기록 `docs/progress/2026-11-09T02-17-19+0900--e74-uni-auth-tunnel-env.md`)으로 확정됐다: `client_id = zip-viewer`, `redirect_url = https://books.betterax.net/api/auth/oidc/callback`(운영 `base_path`는 빈 값), `audience = https://books.betterax.net/api`. 처음 등록은 `library` 하위 도메인 값이었고, 주소 변경(2026-11-09 17:3x)에 맞춘 등록 갱신은 묶음 U-R3(작업 계획 시작 계약 3)이 한다. 클라이언트는 public·PKCE다. 등록된 scope는 `openid`·`offline_access`지만 요청은 `scope=openid`만 한다(§2.5, §2.7: refresh token을 받지 않는다). `base_path`를 바꾸면 `redirect_url`도 바뀌므로 uni-auth 등록을 고쳐야 한다. 등록 항목은 `client_id`·`name`·`redirect_uris`·`post_logout_redirect_uris`(쓸 때)·`audiences`·`scopes`(`openid`)다. 등록은 uni-auth에 쓰는 일이라 따로 승인받는다.
20. **HTTP 계약 — 개정 A-20.** 새 끝점: `GET /api/auth/oidc/start`, `GET /api/auth/oidc/callback`(302 또는 서버 렌더 HTML), `POST /api/auth/oidc/end-session`(302). 셋 다 `/api/auth/*` 인증 예외에 든다.
    바뀌는 것:
    - `GET /api/auth/status`에 `mode: "none" | "password" | "oidc"`, `user?: {sub: string, is_admin: boolean}`(oidc 모드에서 인증됐을 때), `end_session_available: boolean`을 더한다.
    - oidc 모드의 `POST /api/auth/login`은 `400 bad_request` + `detail.reason: "oidc_mode"`다. 경로를 지우면 405·404가 되어 "기능 꺼짐"과 "옛 서버"를 구별할 수 없다.
    - `403 forbidden`의 `detail.reason`에 `not_allowed`·`admin_only`·`reauth_required`·`cross_origin`, `401 unauthorized`의 `detail.reason`에 `session_expired`를 더한다. 새 에러 코드는 없다.
    - `Settings.server`에 `auth_mode`를 더한다. 서버 경로 필드(`server.config_path`·`Root.path`·`CacheUsage.cache_dir`·`Root.last_scan_error`·`ScanStatus.last_error`)는 §2.10대로 채운다.
    - 세션이 필요한 응답의 `Cache-Control`은 `public` 대신 `private`다(§2.18). 세션 없는 `/api/health?verbose=1`은 `verbose`가 없다.
    - `POST /api/auth/logout`은 폼 POST에 `200` 완료 화면, 그 밖에는 `204`다(§2.12).
    - 진행률을 담는 응답은 oidc 모드에서 요청한 사용자의 값이다. 모양은 같다.
    - 쿠키 `shelf_sid`·`shelf_login`(oidc 모드).
    - **arch §7.8의 `Settings` TS 블록과 `web/src/api/types.ts`의 `Settings`·`AuthStatus`는 Go 구조체를 고치는 커밋(U-B)에서 함께 고친다.** contractcheck가 arch 블록·types.ts·Go 태그를 서로 대조하므로(`tools/contractcheck/fields.go`), 어느 한쪽만 먼저 고치면 게이트가 빨개진다. U-B가 types.ts의 이 두 타입을 고치고, U-D는 그 타입을 쓴다. 그때까지 정본은 arch §7.8·§7.12의 A-20 절이다.
21. **구현 제약.** 새 Go 모듈을 들이지 않는다. EdDSA 검증은 `crypto/ed25519`, JWT·JWKS 파싱은 `encoding/json`으로 한다(EdDSA 하나만 받으므로 범용 JOSE 라이브러리가 필요 없다). `auth.db`는 이미 쓰는 `modernc.org/sqlite`다. CGO 없음, 릴리스 크기 예산은 그대로다. 테스트는 테스트용 Ed25519 키로 토큰을 발급하는 가짜 OIDC 공급자(`httptest`)로 하고, 실제 uni-auth를 쓰지 않는다.

### 3. 기각한 대안

- **로그인한 uni-auth 사용자 누구나 허용.** 공개 가입이라 가입자 누구나 컬렉션 전체를 본다.
- **uni-auth 서비스 역할(`<client_id>:reader`)로 허용.** 문서상 정석이지만 역할을 부여하는 API가 아직 없다. 생기면 허용 목록의 대안으로 다시 판정한다.
- **전역 `platform_admin`을 관리자로 인정.** 플랫폼 관리자가 서재 관리자일 이유가 없고, 설정만 보고 관리자를 알 수 없게 된다.
- **비밀번호와 OIDC 병행.** 로그인 경로가 둘이고, 비밀번호 사용자에게 사용자 키가 없다.
- **무상태 HMAC 쿠키에 `sub`·관리자 여부를 싣기.** 즉시 차단·서버 측 로그아웃·ID 토큰 보관이 안 된다. 같은 키로 서명한 다른 모드의 쿠키가 통과할 수 있다.
- **세션을 user.db에 두기.** 지워도 되는 데이터와 잃으면 안 되는 데이터가 한 파일에 섞인다.
- **refresh token 보관(15분마다 갱신).** 회전과 재사용 탐지(재사용하면 토큰 패밀리 전체 폐기) 때문에 동시 갱신을 직렬화해야 하고, 토큰을 저장해야 한다.
- **표지·시리즈 방향을 사용자별로.** 컬렉션의 성질이고 가족이 함께 고친다(Q8). 서버 선생성과 캐시 키(E-69 §2.7)도 사용자 수만큼 는다.
- **내보내기 형식을 `/3`으로 올리기.** 모양이 그대로이므로 옛 서버가 새 파일을 거절하게 만들 이유가 없다.
- **LAN 전용 https(01:4x 승인안의 Q9).** 사용자가 01:5x에 공개 터널(지금 주소 `books.betterax.net`)로 바꿨다. 그래서 공개 노출의 대가(터널 활성화 관문, 세션 없는 표면의 명시, 터널 경유 응답 시간 측정)를 §2.18에 둔다.
- **`CF-Connecting-IP`로 IP별 제한.** 그 헤더를 붙일 수 있는 출발지를 제한하는 키가 없으면 누구나 꾸밀 수 있다.
- **계정 삭제 webhook 처리.** 수신 끝점과 서명 검증이 새로 필요하고 uni-auth 쪽도 P1 기능이다. 허용 목록 제거로 충분하다.

### 4. 검증

- 문서 판정이다. 코드는 바뀌지 않았다.
- 초안 인용 126건을 uni-auth 6fc19d2와 zip-viewer 22af509에 대조했다(초안 b절). 초안 독립 리뷰 1회(20건 수용)가 초안 끝 "리뷰" 절에 있다.
- 판정·개정 문서 독립 리뷰 1회(서브에이전트 opus, effort high, 2026-11-09): 높음 2(공유 캐시의 `public` 응답, 비상 경로와 터널), 중간 7, 낮음 12. 반영: 높음 둘(§2.18 `private`·공개 URL 확인, §2.2 터널 먼저 끊기), 중간 여섯(§2.12 로그아웃, §2.10 경로 필드, §2.13 공유 표지 방향, §2.4 `__Host-` 쿠키, §2.19 루프백 http 예외, §2.20 types.ts는 U-B), 낮음 열둘(콜백 순서·재시도, `reauth=1` 경계, 참조 오류, 없는 `/api/roots/browse`, v4 열, `return`의 `/api/`, intent 해석, prd §7.1, `legacy_owner_sub`·`session_ttl` 검사, arch §7.4, impl-plan RAR 행 기록). 반영하지 않음: `trusted_proxy_headers`를 기동 실패로 막자는 지적 — Commander 지시(2026-11-09, LAN 리버스 프록시 배치를 막지 않는다)에 따라 경고와 공개 금지 조건으로 둔다.
- `make lint` 0(contractcheck 48 agree). impl-plan §0.3의 A-20 행을 지우면 contractcheck가 `AMENDMENT A-20 has no row`로 실패하는 것을 확인했다.
- 구현 검증(가짜 공급자 테스트, 보안 회귀, 합성 e2e, 크기)은 U-B~U-E가 이 절에 더한다.

### 5. 바뀐 것

- 문서: intent.md(핵심 가치 5의 예외, 사용자 승인, 경계 표), prd(NFR-SEC-002, NFR-OPS-002, §7.1·§7.2, §9 3차), arch(A-20: §3.2, §3.6, §5.3, §7.2, §7.4, §7.8, §7.11, §7.12, §7.13, §8.2), impl-plan(§0.3 A-20, §1.3). 같은 커밋에서 impl-plan §1.3의 RAR 행을 D-70·D-71·D-72에 맞게 고쳤다(배정 지시, E-74와는 무관한 낡은 문장).
- 코드: 아직 없다. 작업 U-B(인증 코어), U-C(user.db v4·사용자별 저장소), U-D(SPA), U-E(e2e·마감), U-R(uni-auth 클라이언트 등록)이 `docs/status/work-plan.md`에 있다.
- 호환: 설정에 `mode`가 없으면 지금과 같다. v4 user.db는 옛 빌드가 열지 못한다. oidc 모드에서 쌓인 진행률은 `shelf auth restore-owner` 없이는 password 모드에서 보이지 않는다.

## E-70 — **뷰어에 모바일 제스처를 더한다: 단면·양면의 핀치 줌, 확대 중 한 손가락 팬, 더블탭 확대/복귀. 확대 중 가로 스와이프는 팬이고 배율 1에서만 페이지를 넘긴다** (사용자 승인 2026-11-09 02:5x, Commander 경유 "모바일 제스처(E-70)… 먼저 진행해도 좋다. 세 기능 착수와 필요한 기존 경계 변경 승인" · 근거 초안 `docs/progress/2026-11-08T22-43-17+0900--phase3-decision-drafts.md` E-70 (b) — 클라이언트만 바뀐다, HTTP 계약·스키마 변화 없음) — BINDING

### 1. 무엇이 바뀌나

- intent 경계 표의 "하지 않는다"에서 "모바일 제스처 최적화"를 빼고 "한다" 칸에 E-70 범위로 넣는다. impl-plan §1.3 OUT 표의 "Mobile gesture optimisation" 행을 IN으로 옮긴다. prd §9의 "모바일 제스처 최적화"는 3차 로드맵에 그대로 남고 이 판정이 착수 근거다.
- **D-06을 이 범위만큼 뒤집는다**("gesture optimisation out" → 핀치 줌·팬·더블탭은 in). D-06의 나머지(관성·가장자리·감도 등 미세조정)는 out으로 남는다.
- 범위는 초안의 (b) 최소안이다. 초안의 (c) 확장안(관성 스크롤 조정, 화면 가장자리 스와이프, 스와이프 감도 설정)과 설정 스키마 변경(A-20 후보)은 하지 않는다. 사용자 승인이 최소안만 덮고, 감도 설정은 서버 스키마를 바꾸기 때문이다.

### 2. 결정

1. **제스처.** 단면·양면 모드에서 (a) 두 손가락 핀치로 배율을 바꾼다, (b) 배율 > 1일 때 한 손가락 드래그는 화면을 옮긴다(팬), (c) 더블탭은 배율 1에서는 **가운데 36% 영역**에서만 확대하고(양옆 32% 영역의 연속 탭은 지금처럼 쪽을 두 번 넘긴다 — E-28 회귀 방지, `web/e2e/07-responsive.spec.ts`가 연타를 쓴다), 배율 > 1에서는 어디서든 1로 되돌린다.
2. **스와이프 우선순위.** 배율 > 1에서 가로 스와이프는 팬이고 페이지를 넘기지 않는다. 페이지 넘김(E-28: ≥44px, `|dy| ≤ |dx|`, 600ms 안)은 배율 1에서만 한다. 이유: 확대한 쪽을 훑으려는 손과 쪽을 넘기려는 손이 같은 동작이라, 한쪽을 정하지 않으면 훑을 때마다 쪽이 넘어간다. 팬이 가장자리에 닿은 뒤에도 넘기지 않는다(우연한 넘김을 막는 쪽이 싸다). 배율 1로 돌아오려면 핀치 아웃이나 더블탭을 쓴다.
3. **탭 영역은 그대로.** 단면·양면 무대에는 `touch-action`을 지정해 브라우저가 핀치·팬을 가져가지 않게 하고(세로 모드는 기본 스크롤을 유지한다), 핀치·팬이 끝나는 손가락 뗌은 쪽 넘김이나 탭으로 세지 않는다(손가락이 둘 이상이었거나 배율이 1이 아니면 제외; 배율 1에서 끝난 핀치도 쪽을 넘기지 않는다). 현행 훅은 마우스·터치 이벤트를 쓰므로(`useTouchZones.ts`) 포인터 이벤트로 옮길지는 구현이 정하되 위 규칙이 수용 기준이다. 왼쪽 32%·오른쪽 32% 쪽 넘김, 가운데 36% 크롬 토글(E-28)은 배율 1에서 지금과 같다. 배율 > 1에서 탭 영역은 쪽을 넘기지 않는다(2번과 같은 이유). 가운데 탭의 크롬 토글은 유지하되 더블탭의 첫 탭이 토글을 일으키지 않게 판정한다(더블탭 창은 구현이 정하고 테스트로 고정한다).
4. **세로(웹툰) 모드는 제외한다.** 세로 모드의 스크롤은 브라우저 기본 동작이고 이 판정이 건드리지 않는다. 쪽을 넘기면 배율은 1로 돌아간다.
5. **배율 범위·원본 크기.** 배율은 맞춤 크기를 1로 두고 상한을 둔다(상한 값은 구현이 정하고 상수와 테스트로 고정한다). 확대는 서버가 준 원본 바이트를 CSS 변환으로 키우는 것이라 원본 바이트를 그대로 준다는 원칙(FR-SRV-008)과 충돌하지 않는다. 원본 크기 맞춤(FR-VWR-005)은 맞춤 모드의 한 값이고, 제스처 배율은 그 위에 곱해지는 일시 상태로 저장하지 않는다.
6. **구현.** 제스처 라이브러리 없이 포인터 이벤트로 직접 구현한다. 이유: 새 런타임 의존성은 사용자 승인 항목이고(intent.md), `web/src/router.tsx`가 뷰어에 무거운 의존성이 들어오면 라우트 분할을 다시 보라고 적어 두었으며, 필요한 동작이 셋뿐이다. 서버 코드·HTTP 계약·user.db는 바뀌지 않으므로 개정 A-n은 없다.
7. **데스크톱 입력은 그대로.** 마우스·키보드 동작은 바뀌지 않는다. 터치 판정은 `pointerType === 'touch'`(E-30과 같은 기준)로 한다.

### 3. 기각한 대안

- **(a) 하지 않음.** 사용자가 착수를 승인했다.
- **(a') 실기기에서 브라우저 기본 핀치 줌을 먼저 확인.** 이 환경에는 실기기가 없어 확인할 수 없다. 기본 줌이 되더라도 확대 중 스와이프가 쪽을 넘기는 문제는 남으므로 (b)로 간다. 실기기 확인은 사용자 확인 항목으로 둔다.
- **(c) 확장안.** 1번 참조.
- **제스처 라이브러리.** 2번 6항 참조.

### 4. 검증

- 문서 판정이다. 코드는 바뀌지 않았다.
- 구현 묶음(P-70)의 수용 기준: Playwright 터치 에뮬레이션으로 (a) 핀치로 배율 > 1(Playwright에는 핀치 API가 없어 CDP `Input.dispatchTouchEvent`로 두 손가락을 보낸다; 터치가 켜진 mobile-400 프로젝트에서 `make e2e-synthetic`으로 실행), (b) 확대 중 가로 드래그는 쪽이 안 넘어가고 화면이 옮겨짐, (c) 더블탭 확대·복귀, (d) 배율 1의 스와이프·배율 1에서 끝난 핀치가 쪽을 안 넘김·양옆 영역 연타 쪽 넘김·가운데 탭 크롬 토글·탭 영역(E-28) 회귀 없음, (e) 데스크톱 마우스 입력 회귀 없음. `make web-gates` PASS, SPA 크기 증가를 기록한다.
- **실기기(태블릿·폰) 확인은 이 환경에서 못 한다.** Playwright 터치 에뮬레이션이 대신하고, 실기기 동작은 "미확인"으로 보고하며 사용자 확인 항목으로 남긴다.

### 5. 바뀐 것

- 문서: intent.md 경계 표, impl-plan §1.3, ui-spec §8.3(뷰어 입력 표 제스처 행).
- 코드: 아직 없다. 작업 P-70(`web/src/features/viewer/**`)이 `docs/status/work-plan.md`에 있다.
- 호환: 서버·저장 형식 변화 없음. 되돌리기는 클라이언트만 되돌리면 된다.

## E-72 — **Docker 이미지를 부가 배포 경로로 둔다: 저장소에 `Dockerfile`과 로컬 빌드 타깃 `make docker`를 둔다. 레지스트리 게시는 하지 않는다** (사용자 승인 2026-11-09 02:5x, Commander 경유 "Docker(E-72)… 먼저 진행해도 좋다. Docker는 로컬 빌드·실행까지, 게시 금지" · 근거 초안 같은 파일 E-72 (b) — 코드·HTTP 계약·스키마 변화 없음) — BINDING

### 1. 무엇이 바뀌나

- intent 경계 표의 "하지 않는다"에서 "Docker 이미지"를 빼고 "한다" 칸에 E-72 범위(로컬 빌드, 게시 제외)로 넣는다. impl-plan §1.3 OUT 표의 NFR-OPS-004 행을 IN으로 옮긴다. arch §11(`arch-backend.md` Docker 문장)을 2번의 확정 문구로 바꾼다. prd NFR-OPS-004는 이미 "제공한다"여서 바뀌지 않는다.
- **D-05를 이 범위만큼 뒤집는다**("Docker image out of scope" → 로컬 빌드는 in, 게시는 out으로 남는다).
- 초안의 (c) 확장안(다중 아키텍처 이미지의 레지스트리 게시, compose 예시)은 하지 않는다. 게시는 외부에 보이고 되돌릴 수 없어 별도 사용자 승인이 필요하다(intent.md 승인 항목).

### 2. 결정

1. **이미지 모양.** `FROM scratch`에 **기본(정적, `noavif`, CGO=0) 바이너리**와 `/etc/ssl/certs/ca-certificates.crt`를 넣는다. `-avif` 변형은 동적 링크라 `scratch`에서 돌지 않으므로 이미지에 쓰지 않는다. 이유: 핵심 가치 5(단일 실행 파일)를 이미지가 그대로 감싸고, E-21이 기본 빌드를 정적으로 만든 것이 전제다.
2. **CA 인증서를 넣는다.** 초안은 바깥으로 나가는 HTTP 호출이 없어 빼도 된다고 했으나, E-74의 `oidc` 모드가 uni-auth(HTTPS)로 나가므로(발급자 검색·JWKS) 넣는다. 인증서가 없으면 `scratch` 컨테이너에서 oidc 모드가 TLS 검증에 실패한다.
3. **볼륨과 포트.** `VOLUME /config /data /cache`, `EXPOSE 8080`. 의미: `/config`는 `shelf.yaml`과 상태(`data_dir`: index.db·user.db) 둘 다 두는 곳이고, `/data`는 읽기 전용 미디어, `/cache`는 `cache_dir`이다. 이유: arch가 정한 세 볼륨을 그대로 쓰고, 백업할 것(user.db)을 `/config` 하나로 모은다. 컨테이너용 `shelf.yaml`은 `server.listen: "0.0.0.0"`, 루트를 `/data` 아래로, `storage.data_dir: /config/data`, `storage.cache_dir: /cache`로 쓴다(README에 예시).
4. **설정 경로.** 코드 확인: 설정 탐색은 `--config` → `$SHELF_CONFIG` → … 이고(arch §3.1, `internal/config/config.go`의 `SHELF_CONFIG`), 컨테이너에 `/config`가 탐색 순서에 없다. 새 코드 없이 `ENV SHELF_CONFIG=/config/shelf.yaml`과 `ENTRYPOINT ["/shelf"]`로 정한다. 사용자는 `-e SHELF_CONFIG=…`나 인자 `--config …`로 덮어쓸 수 있다. `--init-config`는 컨테이너 안의 XDG 위치에 쓰므로 이미지의 시작 파일 만들기에는 쓰지 않고, README는 예시 설정 파일을 직접 만들라고 안내한다.
5. **미디어는 `:ro`.** FR-CFG-005(미디어 볼륨에 쓰지 않는다)에 따라 README가 `-v <미디어>:/data:ro`를 문서화하고 스모크가 이것으로 돈다.
6. **사용자(P-72에서 정정: 2026-11-09 Orchestrator 지시로 root 실행을 피한다).** 이미지는 `USER 65532:65532`로 돌고, `/config`·`/cache`는 이미지 안에서 그 UID 소유로 만들어 둔다. 이유: 미디어를 읽기만 하는 서버가 root일 이유가 없고, 이름 있는 볼륨은 첫 사용 때 이미지 디렉터리의 소유권을 물려받아 추가 설정 없이 쓸 수 있다. 호스트 디렉터리를 bind mount하면 소유자가 호스트마다 달라 쓰기 실패가 나므로 README가 두 길을 안내한다: 디렉터리를 `chown 65532:65532` 하거나 `docker run --user $(id -u):$(id -g)`로 덮어쓴다. `/data`는 읽기 전용이라 UID와 무관하게 읽히는 모드의 미디어면 된다(읽기 권한이 없으면 `--user`로 맞춘다). 처음 안이던 "USER 없음"은 root 실행이라 기각했다.
7. **빌드.** `make docker`는 로컬 이름의 이미지(`shelf:local`)만 만든다. 이미 만든 SPA 포함 정적 바이너리를 복사하는 단순 단계를 우선하고(빌드 단계 안에서 Go 도구를 받지 않는다), `.dockerignore`로 `node_modules`·`.git`·`.worktrees`·`web/dist` 등을 빌드 문맥에서 뺀다(바이너리는 `dist/shelf`이므로 `dist/`는 뺄 수 없다). CA 번들은 빌드 문맥에 사본을 두지 않고 다단계 빌드의 기준 이미지에서 복사하며, 기준 이미지 태그는 Dockerfile에 고정한다. `docker push`·`login`·원격 태그는 어떤 타깃도 하지 않는다.

### 3. 기각한 대안

- **(a) 하지 않음.** 사용자가 착수를 승인했고 prd NFR-OPS-004가 이미 요구한다.
- **(a') README 예시만.** NFR-OPS-004의 "제공한다"를 채우지 못하고, 검증 가능한 산출물이 없다.
- **(c) 레지스트리 게시.** 1번 참조.
- **`-avif` 변형 이미지, distroless 기반.** 정적 기본 빌드면 `scratch`로 충분하고 이미지가 가장 작다.

### 4. 검증

- 문서 판정이다. 코드는 바뀌지 않았다.
- 구현 묶음(P-72)의 수용 기준(실행 확인): `make docker` 성공과 이미지 크기 기록, 임시 포트·임시 미디어(`:ro`)·임시 설정으로 `docker run`해 `/api/health` 200, 읽기 전용 미디어에서 스캔 성공, 기본 UID 65532로 이름 있는 볼륨 `/config`·`/cache`에 쓰기 성공, `--user $(id -u):$(id -g)`+bind mount로도 기동, PDF 한 쪽 렌더(`scratch`에서 wazero/pdfium), 컨테이너 안 CA 번들 존재, 컨테이너 정리. :9909 사용자 서버와 사용자 데이터 디렉터리는 마운트하지 않는다.

### 5. 바뀐 것

- 문서: intent.md 경계 표, impl-plan §1.3, arch §11 Docker 문장.
- 코드: 아직 없다. 작업 P-72(`Dockerfile`·`.dockerignore`·Makefile·README)가 `docs/status/work-plan.md`에 있다.
- 호환: 바이너리 경로는 그대로다. 게시하지 않으므로 외부에 남는 것이 없다.

## E-71 — **RAR 5를 RAR 4와 같은 조건(비solid·단일 파일·비암호화)으로 들인다. 7z와 분할 볼륨은 들이지 않고, solid·암호화는 계속 이유를 밝혀 거부한다** (사용자 승인 "포맷 확장(E-71) 착수와 필요한 기존 경계 변경 승인. 포맷은 실제 사례와 프로젝트 핵심 seek 제약을 조사해 구체 범위를 정하고, 수용 기준으로 결정 가능한 선택은 자율 결정" 2026-11-09 02:5x, Commander t1h 경유 · worker-4 측정·초안 — HTTP 계약·`books.kind`·user.db 변화 없음, 개정 없음) — BINDING

### 1. 문제

- prd §9 3차의 "아카이브 포맷 확장"은 착수 전에 판정이 필요하다(E-67). 부딪히는 문구는 intent 경계 "7z, RAR 5, solid·분할·암호화 RAR 열람"을 하지 않음, prd §7.2의 "solid·분할볼륨·암호화·RAR 5는 여전히 거부", D-71의 "RAR 5 … refused by name"이다.
- 받아들일 기준은 intent 핵심 가치 3(한 쪽 = 한 번의 seek, FR-SRV-002)·5(순수 Go, 새 런타임 의존성은 사용자 승인)와 FR-IDX-002(스캔은 헤더만)다.
- 초안([phase3-decision-drafts](progress/2026-11-08T22-43-17+0900--phase3-decision-drafts.md) E-71 절)은 7z 수요가 미측정이라 측정을 먼저 하자고 했다. 측정 기록: [e71-format-census](progress/2026-11-09T03-10-22+0900--e71-format-census.md).

### 2. 측정 (2026-11-09, roots 세 곳 읽기 전용)

- 26,970 파일 중 `.7z`·`.cb7`·`.cbr`·분할 볼륨 이름 **0**. `.rar` 14개는 모두 RAR 4·비solid·비볼륨·비암호화(D-71과 같다).
- ZIP 11,149개의 엔트리 1,343,794개 중 `.rar` 9(모두 RAR 4·비solid), `.7z` 5. 그 5개는 모두 next header 크기가 0인 **32 B 빈 아카이브**라 담긴 쪽이 없다.
- 고정 의존성 `nwaples/rardecode/v2 v2.3.0`이 실제 RAR 5 표본을 푼다. RAR 5 디코더(심볼 23개, 19,153 B)는 이미 바이너리에 링크되어 있다. 7z에 필요한 LZMA 디코더는 고정 목록에 없다.
- 미확인: deflate된 내부 ZIP 670개 안(중앙 디렉터리에 닿으려면 전량 해제가 필요하다).

### 3. 판정

| 후보 | 판정 | 이유 |
| --- | --- | --- |
| RAR 5 비solid·단일 파일·비암호화 | **들인다** | 실사례 0이지만 접근 모양이 RAR 4와 같아 seek 제약이 성립하고, 블록 헤더가 크기를 스스로 밝혀 헤더만으로 색인된다. 새 의존성 0, 추가 비용은 헤더 파서 하나다 |
| 7z | 들이지 않는다 | 실사례 0, 새 의존성(LZMA)과 D-08 변경이 필요하고, 헤더가 보통 압축되어 스캔 때 해제가 필요하다. 들이려면 새 의존성 승인이 먼저다 |
| 분할 볼륨 RAR | 들이지 않는다 | 실사례 0, 책 하나가 파일 여럿이 되어 스캔·인덱스 모델이 바뀐다 |
| solid RAR | 거부 유지 | N쪽에 1..N-1쪽 해제가 필요하다(핵심 가치 3) |
| 암호화 RAR | 거부 유지 | 비밀번호 보관이 새 보안 표면이다 |

1. RAR 5는 RAR 4와 같은 `kind`(`rar`, 컨테이너 안이면 `nestedrar`)다. 확장자가 아니라 파일 앞 8바이트 시그니처로 두 리더 중 하나를 고른다. HTTP 계약의 열거, `books.kind` 값, `web/src/api/types.ts`는 바뀌지 않는다.
2. 저장(무압축) 엔트리는 컨테이너 위의 구간 읽기로 주므로 Range가 산다(FR-SRV-003). 압축 엔트리는 D-71과 같이 `시그니처 + 컨테이너의 main 헤더 + 이 엔트리의 블록`을 한 파일 아카이브로 이어 `rardecode`에 준다. 비solid라 이 엔트리의 압축 창은 앞 엔트리에 의존하지 않는다.
3. RAR 5에서도 이름을 밝혀 `unsupported`로 거부한다: solid(아카이브 플래그 또는 엔트리의 solid 비트), 볼륨 세트, 볼륨에 걸친 엔트리, 헤더 암호화, 엔트리 암호화. 암호화는 RAR 4와 같이 `encrypted`다.
4. RAR 5에서 새로 생기는 거부 둘:
   - **CRC-32가 없는 엔트리**(BLAKE2만 기록, `rar -htb`). `shelf verify`는 모든 아카이브 엔트리가 CRC-32를 기록한다고 전제한다(arch §6.4, E-58). CRC 없이 들이면 온전한 쪽을 손상으로 보고하게 되므로, 쪽 단위 무결성 정보를 따로 둘 때까지 거부한다.
   - **압축 창이 64 MiB를 넘는 엔트리.** 비solid에서 창은 엔트리 크기로 줄어들지만 헤더의 크기 값은 파일이 주장하는 값이다. 300바이트 파일이 4 GiB 창을 요구하면 `rardecode`의 기본 상한(4 GiB)까지 메모리를 잡는다. 색인 때 거부하고, 쪽을 열 때도 컨테이너의 헤더로 같은 검사를 다시 한다(인덱스가 아니라 컨테이너가 기준이다). 창 계산은 `rardecode`와 같게 엔트리 크기로 줄인 값이라, 큰 창을 적은 작은 엔트리는 들어온다. 이미지 한 장의 RAR 5 기본 창(32 MiB)도 들어온다.
5. 7z와 분할 볼륨을 나중에 다시 볼 때 먼저 확인할 수치는 위 측정의 0이다.

### 4. 기각한 대안

- **RAR 5도 실사례가 0이니 하지 않는다.** 배정 기준("실사례가 0인 포맷도 seek 제약이 성립하고 비용이 작으면 넣을 수 있다")을 채우고, 디코더가 이미 바이너리에 있어 들이지 않아도 아끼는 것이 없다. 다른 도구로 새로 묶은 만화가 RAR 5로 오면 지금은 `unsupported`가 된다.
- **확장안(7z 비solid + 분할 RAR)까지 한다.** 둘 다 실사례 0이고, 7z는 새 의존성, 분할은 인덱스 모델 변경이 필요하다.
- **RAR 5에 새 `kind`(`rar5`)를 준다.** 서빙 경로가 같아 구별할 이유가 없고, 열거를 넓히면 A-16·A-18의 기준대로 계약 개정이 된다.

### 5. 바뀐 것

- 문서: intent.md 경계 표, prd §7.2, D-71 행 메모, impl-plan §1.3, arch §1.1 `rardecode` 행, 이 절. 개정(A-n)은 없다.
- 코드(P-71b): 새 패키지 `internal/archive/rar5`(RAR 5 리더와, 시그니처로 rar4·rar5를 고르는 `Any`), `internal/source/source.go`의 RAR 리더 결선, `internal/testutil/rar5build.go`(RAR 5 작성기와 실제 패커 출력 표본 221 B, MIT), `tools/mkfixture`의 `울프가이` v04(RAR 5), `scripts/e2e/e2e-assert.py`의 v04 단정.
- 새로 안 것: 고정 `rardecode v2.3.0`의 RAR 5 디코더는 손상된 압축 데이터에서 패닉한다(`decode_reader.go:125` 범위 밖 슬라이스, `FuzzReadIndex`가 찾음, 말뭉치 `internal/archive/rar5/testdata/fuzz/FuzzReadIndex/a0a9f6957c8296a8`). 쪽은 백그라운드 썸네일 작업자도 읽으므로, `rar5`는 해제 경로의 패닉을 `ErrDecode`(손상)로 바꾸고 그 스트림을 실패 상태로 둔다. RAR 4 압축 경로(`rar4`)에는 같은 방어가 없다 — 이 판정 범위 밖이라 후속으로 남긴다.
- 크기: `-s -w`, go1.26.10, linux/amd64, 같은 트리에서 결선만 바꿔 비교 28,123,401 → 28,160,265 B(**+36,864 B**). RAR 5 디코더는 이미 링크되어 있었다.
- 의존성: 새 Go 의존성 0(`go.mod` 변화 없음).

## E-78 — **릴리스 크기 예산을 33,554,432 B(32 MiB)에서 33,816,576 B(32.25 MiB)로 올린다. 이후 예산이 67,108,864 B(64 MiB) 미만인 범위의 조정은 아래 조건을 채우면 Orchestrator가 정하고, 64 MiB 이상은 사용자 승인을 받는다** (사용자 승인 2026-11-09, Commander t1h 경유 원문 "릴리스 바이너리 크기는 기존 32 MiB 기준에서 100% 이상 증가하지 않는 범위(64 MiB 미만)라면 필요한 예산 조정을 자율적으로 해도 됩니다. 이번에는 추천한 32.25 MiB로 조정하고 정확한 최종 측정·검증을 진행하세요. 사용자 승인 및 향후 판단 기준을 프로젝트 규칙에 적절히 기록하세요." · `docs/status/decisions.tsv` 2026-11-09T11:35:06 행 · worker-4 기록 — 코드·HTTP 계약·스키마 변화 없음, E-19·E-21 §4의 32 MiB를 대체) — BINDING

### 1. 문제

- 예산 `SIZE_BUDGET` 33,554,432 B는 E-19(오케스트레이터 행)와 E-21 §4가 정했고, intent.md는 "릴리스 크기 예산 상향"을 사용자 승인 항목으로 묶었다. 게이트는 `make release`가 linux/amd64 기본 변형(정적, `noavif`)의 크기로 비교한다.
- 3차 기능이 이 변형을 예산 위로 밀었다. E-74 U-B(oidc 인증 코어)의 정식 측정은 분기점 41c5e04 33,472,674 B → f7a4c1b 33,632,418 B(**+159,744 B**)이고, 기존 예산보다 77,986 B 크다([verify-ub2](/tmp/verify-ub/2026-11-09T07-57-36+0900--verify-ub2.md) UB-6, go1.26.9, `pnpm build` + `tools/precompress`). 같은 시기 E-71 P-71b가 +36,864 B(E-71 §5, go1.26.10 결선 비교), F-1(화살표 서브셋 웹폰트)이 +4,096 B를 더한다(decisions.tsv 2026-11-09T07:09:31 행). 세 값의 단순 합으로 본 초과는 약 119 KB이고, 정식 측정이 아니다.
- U-B의 증가는 계약 기능의 코드 자체라 더 줄일 수 없다고 판단했다(decisions.tsv 2026-11-09T07:49:44 행, nm·readelf). E-19는 기능을 빼서 맞추는 것과 게이트를 지우는 것을 금지한다.

### 2. 판정

1. **예산을 33,816,576 B(32 MiB + 256 KiB)로 올린다.** 위 단순 합(약 33,673,378 B)에 대한 여유는 약 143 KB다. 숫자는 U-E(worker-2)가 `Makefile` `SIZE_BUDGET`, `docs/impl-plan.md`(§7.3과 `make release`를 말하는 줄), `README.md`의 `SIZE_BUDGET` 문장 세 곳에 함께 넣고, 최종 정식 측정(`MEASURED_*`)도 그 작업에서 한다. 이 판정의 추정과 U-E의 측정이 다르면 측정이 기준이다.
2. **이후 판단 기준.** 조정한 뒤의 예산이 **67,108,864 B 미만**이면 사용자 승인 없이 Orchestrator가 정한다. 올리는 것과 내리는 것 모두 해당하고, 아래 세 조건을 모두 채워야 한다.
   - **정식 측정이 근거다.** `make release`가 게이트로 비교하는 산출물과 같은 조건이어야 한다: 그 커밋의 `web`을 `pnpm build`하고 `tools/precompress web/dist`를 적용한 뒤, `Makefile`의 `MEASURED_TOOLCHAIN`으로 `CGO_ENABLED=0 go build -tags noavif -trimpath -ldflags '-s -w'` 한 linux/amd64 바이너리 크기. 다른 툴체인, precompress를 거치지 않은 빌드, 결선만 바꾼 비교, 여러 측정의 합산은 추정이며 근거로 쓰지 않는다.
   - **아래 §5 조정 기록에 한 줄을 더한다:** 날짜, 전 값, 후 값, 이유(어떤 변경이 얼마를 더했고 왜 줄일 수 없는가, 또는 왜 내리는가), 측정(툴체인, 크기, 명령 출력이나 기록의 경로).
   - **세 곳을 한 커밋에서 함께 바꾼다:** `Makefile` `SIZE_BUDGET`, `docs/impl-plan.md`, `README.md`. 그 커밋에서 `internal/buildinfo/release_budget_test.go`가 통과해야 한다.
3. **67,108,864 B 이상은 사용자 승인을 받는다.** 이 상한은 E-19의 32 MiB에서 100% 늘어난 값으로 고정이며, 예산을 거듭 조정해도 움직이지 않는다.
4. **E-19·E-21과의 관계.** E-19 두 행과 E-21 §4가 정한 33,554,432 B(32 MiB)를 이 판정이 대체한다. 그 절들의 측정, 이유, "게이트는 단단히 둔다", "기능을 빼서 맞추지 않는다", "게이트를 지우지 않는다"는 그대로다. 그 본문은 고치지 않는다. 판정 당일의 기록이고, `release_budget_test.go`가 `docs/decisions.md`를 일부러 검사하지 않는 이유도 같다. 예산의 지금 값은 `Makefile` `SIZE_BUDGET`이 원천이고, 이력은 §5다.

### 3. 기각한 대안

- **34,078,720 B(32.5 MiB).** 결정 요청 때 함께 냈고, 사용자가 추천안 33,816,576 B를 골랐다.
- **기능 축소로 예산 안에 맞춘다.** E-19가 금지하고, U-B의 증가는 계약 기능의 코드다.

### 4. 바뀐 것

- 문서(R-B): 이 절, `intent.md` 사용자 승인 항목과 핵심 가치 5의 판정 참조, `AGENTS.md` 프로젝트 규칙 한 줄.
- 숫자(U-E): `Makefile` `SIZE_BUDGET`·주석, `docs/impl-plan.md`, `README.md`. 이 판정을 기록한 커밋에는 들어 있지 않다.

### 5. 조정 기록

| 날짜 | 전 (B) | 후 (B) | 이유 | 측정 |
| --- | ---: | ---: | --- | --- |
| 2026-11-09 | 33,554,432 | 33,816,576 | 사용자 승인(이 판정). E-74 U-B +159,744, E-71 P-71b +36,864, F-1 +4,096 | U-B만 정식 측정(verify-ub2 UB-6, go1.26.9, 33,632,418 B). 세 변경을 합친 정식 측정은 U-E가 `MEASURED_DEFAULT`로 남긴다 |
| 2026-11-27 | 33,816,576 | 34,078,720 | SZ-1(Orchestrator, §2.2). 정식 측정이 예산을 16,546 B 넘었다. MB-2~MB-4 +73,728(go1.26.9의 `MEASURED_DEFAULT` 33,726,626 → 8e96f56 go1.26.10 33,800,354, 툴체인 변경 몫을 따로 재지 않았다), SGI-1 +32,768(8e96f56 → b51fe65, 같은 툴체인). 둘 다 계약 기능(다른 탭 로그아웃 처리, 가입 신청 `internal/auth/signup`)의 코드이고 E-19가 기능을 빼서 맞추는 것을 금지한다. 값은 §3에서 사용자에게 함께 냈던 다음 단계(32.5 MiB) | go1.26.10, b51fe65 위 SZ-1 커밋, default 33,833,122 · `-avif` 35,406,089 · nopdf 23,306,402 B, 여유 245,598 B. `~/.claude/herdr/handoff/zip-viewer/evidence/sz-1-release-1.log`(8e96f56)·`-3.log`(be1cce1 — b51fe65 위 첫 SZ-1 커밋, 예산 초과 rc=2)·최종 `make release` rc=0 로그 |
| 2026-11-28 | 34,078,720 | 34,078,720 | MB-6(Orchestrator 답 11-28): 예산은 그대로 두고 `MEASURED_*` 기록값만 정식 측정으로 갱신. MB-6(헤더 계정 영역, `AuthStatus.profiles_collected`) +40,960. 기록값과 어긋나 `make release`가 rc=2로 끝났기 때문이다 | go1.26.10, 제품 코드가 마지막으로 바뀐 c41b7b0에서 측정: default 33,874,082 · `-avif` 35,451,145 · nopdf 23,351,458 B, 여유 204,638 B. `~/.claude/herdr/handoff/zip-viewer/evidence/mb-6/release.log`(c41b7b0, 기록값 불일치로 rc=2)와 갱신 커밋의 `make release` rc=0 로그 `release-final.log` |
| 2026-12-20 | 34,078,720 | 34,078,720 | OP-4: 예산은 그대로 두고 `MEASURED_*` 기록값만 정식 측정으로 갱신(+53,248). IC-2의 표시 보정(E-77) 4,096과, 나머지 49,152는 OP-3·OP-4의 OPDS 피드·쪽·HTTP Basic(E-76 1단계)이다. 기록값과 어긋나 `make release`가 rc=2로 끝났기 때문이다 | go1.26.10, b630bda에서 측정: default 33,980,578 · `-avif` 35,561,737 · nopdf 23,462,050 B, 여유 98,142 B. `~/.claude/herdr/handoff/zip-viewer/evidence/op-4/release-1.log`(b630bda, 기록값 불일치로 rc=2)와 갱신 커밋의 `make release` rc=0 로그 `release-final.log` |
| 2026-12-20 | 34,078,720 | 34,078,720 | OP-6: 예산은 그대로 두고 `MEASURED_*` 기록값만 정식 측정으로 갱신(+28,672). 앱 토큰의 표, API, `/opds/` 토큰 확인(E-76 2단계 서버)이다. 기록값과 어긋나 `make release`가 rc=2로 끝났기 때문이다 | go1.26.10, 79d95a8에서 측정: default 34,009,250 · `-avif` 35,586,313 · nopdf 23,486,626 B, 여유 69,470 B. `~/.claude/herdr/handoff/zip-viewer/evidence/op-6/release-1.log`(기록값 불일치로 rc=2)와 갱신 커밋의 `make release` rc=0 로그 `release-final.log` |

## E-79 [일부 E-81로 개정: 신청 목록·감사 동작] — **`auth.mode: oidc`의 허용 목록을 앱 안에서 관리한다: 설정 파일의 목록은 부트스트랩으로 남기고, 회원은 user.db에 두며, 관리자 UI·API로 재시작 없이 추가·제거한다. E-74 §2.8·§2.18의 "허용 목록은 설정 파일뿐, 재시작 뒤 반영"을 개정한다** (사용자 결정 "회원관리 확장 C" 2026-11-12, Commander 경유 · worker-2 초안 · 상태: **BINDING** — 승인 2026-11-12, 사용자 결정 "회원관리 확장 C" + 스펙 추천안 A 그대로(접근 요청 버튼 없음), 개정 A-21)

### 1. 문제

- E-74는 허용 목록을 설정 파일에만 두고 기동 때 읽는다(§2.8, decisions.md:4601-4603). 가족 한 명을 늘리려면 새 사용자의 로그인 시도 → 403 화면의 `sub` 전달 → 설정 편집 → 서버 재시작이 필요하다. 재시작은 접속 중인 모두를 끊는다.
- 사용자가 11-12에 "앱 안 회원관리"(관리자 UI·API, DB에 허용 목록, 재시작 없이 반영)를 선택했다. 이는 E-74 §2.8·§2.14가 정한 범위 밖이므로 판정을 바꾼다(회원 관리 UI는 E-74 범위 밖이라는 근거: `~/.claude/herdr/handoff/zip-viewer/member-access-report-2026-11-09.md` §7, 줄 번호는 main 3c39705 기준).
- 같은 보고가 지적한 빈틈 둘을 이 판정의 수용 기준에 넣는다: 세션 도중 제거된 사용자의 403 화면이 `sub`를 보이지 않는다(`internal/httpapi/middleware.go:276`), "빈 허용 목록이면 전원 거부"를 직접 검사하는 테스트가 없다.
- 새 권한 경로(관리 API)가 생기므로 권한 상승과 허용 목록 손상이 새 위험이다.

### 2. 판정

스펙: [앱 내 회원관리](service-plan/member-management.md)(갈림길 G1~G8의 추천안·대안·이유, 수용 기준 MC-1~MC-16). 요지만 적는다.

1. **신뢰의 뿌리.** 설정의 `admin_subs`는 부트스트랩 관리자이고 DB로 지우거나 강등할 수 없다. 실효 허용 = 설정 `allowed_subs` ∪ 설정 `admin_subs` ∪ DB 회원, 실효 관리자 = 설정 `admin_subs` ∪ DB의 관리자 표시 회원. 기동 때 설정 값을 DB로 복사하지 않는다. 설정 검사(`admin_subs ⊆ allowed_subs`, 빈 항목 오류)는 그대로다.
2. **권한 상승 방지.** 회원 추가·제거는 실효 관리자, 관리자 지정·해제는 설정 관리자만 한다. 마지막 실효 관리자와 자기 자신은 제거·강등할 수 없다. 변경은 모두 관리자 + 15분 재인증(E-74 §2.9)이고 같은 출처 검사(§2.11)를 받는다.
3. **반영 시점.** 추가는 재시작 없이 다음 요청부터, 제거는 기존 세션의 다음 요청에서 `403 not_allowed`다(매 요청 판정 유지). 설정 목록을 바꾸는 일은 여전히 재시작 뒤 반영된다.
4. **저장.** user.db 스키마 `'4'`→`'5'`에 `members`·`member_audit`를 `CREATE TABLE IF NOT EXISTS`로 추가한다. 진행률 내보내기·가져오기에는 넣지 않는다.
5. **감사.** [E-81로 개정: 동작 `approve_signup`·`reject_signup`·`clear_signup_rejection`을 더한다. 신청 승인으로 회원이 되면 `add`] 모든 변경을 추가 전용 `member_audit`와 서버 로그에 남기고, 관리자가 화면에서 최근 100건을 본다.
6. **403 화면.** [E-81로 개정: 가입 신청이 켜진 설치에서는 신청 목록이 접근 요청의 자리를 맡고 403 대신 신청 화면이다. 꺼진 설치는 그대로. 거절된 사람을 회원 추가로 넣으면 그 거절은 다시 신청을 막지 않는다] 콜백 경로와 세션 도중 제거 경로 모두 `sub`를 같은 표기로 보인다. 접근 요청 대기 목록은 만들지 않는다. 이 판정의 화면 단계(MB-2)가 둔 사이드바·서랍 본인 행의 "기본 아바타 + ID 축약"은 사용자 2026-11-28 요청으로 바뀌었다: 본인 표시는 상단 헤더 오른쪽이고 ID를 보이지 않는다(E-80 §2.12). 회원 행과 403 화면의 `sub` 표기는 그대로다.
7. **모드.** `password`·무인증 모드에는 회원 끝점이 없다(`404`).
8. **구현 제약.** 새 Go 모듈·새 런타임 의존성 없음(E-74 §2.21 유지). 구현 전에 arch-backend §7 계약(끝점·응답·`detail.reason`)을 개정 A-21 초안으로 먼저 쓴다.
9. **크기.** 추정(미측정) +40~80 KB. 구현 뒤 `make release`로 정식 측정하고, 예산 조정은 E-78 기준을 따른다(64 MiB 미만은 자율, 이상은 사용자 승인).

### 3. E-74에서 바뀌는 문단

줄 번호는 이 초안을 쓴 시점의 `docs/decisions.md` 기준이다. E-74 본문의 해당 문단에는 "E-79로 개정" 표시를 더했다(제목·§2.1·§2.4·§2.8·§2.13·§2.16·§2.17).

| E-74 줄 | 내용 | 바뀌는 점 |
| --- | --- | --- |
| 4549(제목) | 허용 목록에 든 소수 사용자 | 목록의 원천이 설정 + DB가 된다 |
| 4561 §2.1 | 승인안 Q2 "설정 허용 목록", Q4 "관리자는 설정 목록만" | Q2는 설정 + DB, Q4는 설정 관리자(부트스트랩) + DB 관리자(설정 관리자만 지정)로 개정 |
| 4569 §2.4 | 허용·관리자 여부를 "현재 설정으로" 매 요청 판정 | "현재 설정과 회원 표로" 판정(재계산 원칙은 유지) |
| 4587 §2.6-7 | 콜백이 `allowed_subs`로 판정, 403 화면에 `sub` | 실효 허용으로 판정. 화면 표기는 유지 |
| 4594·4599 §2.7 | 매 요청 `allowed_subs`로 판정, 허용 목록 제거는 TTL과 무관 | 실효 허용으로 판정. 제거 효과 시점은 같다 |
| 4600-4604 §2.8 | 목록은 설정에만, 기동 때 읽음, 재시작 뒤 반영, `admin_subs`는 설정만 | DB 회원과 관리자 표시를 더한다. 설정 목록은 부트스트랩으로 남고 재시작 뒤 반영(4603은 설정 목록에만 해당) |
| 4611-4621 §2.10 | 인가 표 | 회원 끝점 행 추가: 목록 조회는 관리자, 변경은 관리자 + 재인증, 관리자 지정·해제는 설정 관리자 |
| 4624 §2.11 | 같은 출처 검사 | 회원 변경 끝점도 대상에 든다(규칙 불변) |
| 4633-4639 §2.13 | user.db v4 | v5로 올리고 `members`·`member_audit` 추가(`'4'` 파일은 열어서 올린다). 4639 "v4 파일은 옛 빌드가 열지 않는다"는 "v5"로 |
| 4641 §2.14 | `legacy_owner_sub` | 변경 없음(설정 소관) |
| 4645 §2.15 | 내보내기·가져오기 | 변경 없음. 회원 목록은 대상이 아님을 명시 |
| 4652 §2.16 | "운영자가 `allowed_subs`에서 빼면 접근이 끊긴다" | "설정에서 빼거나 회원관리에서 제거하면" |
| 4653 §2.17 | 403 안내(`sub` 표시) | 세션 도중 제거 경로도 같은 표기(빈틈 해소) |
| 4682-4684 §2.19 | `allowed_subs: []`, `admin_subs: []` | 의미만 "부트스트랩"으로 바꾸고 키는 그대로 |
| 4706 §3 | 서비스 역할(`reader`) 허용 | 변경 없음 |

### 4. intent.md 변경 초안(intent.md는 승인 전까지 고치지 않는다)

- 경계 표 "한다" 칸, "선택적 인증(…)" 항목의 "(허용 목록의 소수, 사용자별 진행률, E-74)"를 **"(허용 목록의 소수 — 설정 파일의 부트스트랩 목록과 앱 안 회원관리로 관리 —, 사용자별 진행률, E-74·E-79)"**로 바꾼다.
- "사용자 승인" 절의 "다중 사용자 계정은 E-74로 승인되었다(2026-11-09)." 뒤에 **"앱 안 회원관리(허용 목록의 DB 관리, 관리자 UI·API)는 E-79로 승인되었다(승인 일시 기입)."**를 더한다.
- 경계 표 "하지 않는다" 칸의 "자체 계정 저장·가입·비밀번호 관리, 허용 목록 없이 가입자 누구나 들이기"는 그대로 둔다. 회원관리는 `sub` 허용 목록만 다루고 계정은 uni-auth에 맡긴다.

### 5. 기각한 대안

- **B(설정 파일을 스크립트가 편집하고 재시작).** 사용자가 C를 선택했다. 재시작이 남는다.
- **설정 목록을 DB로 이관해 DB만 원천으로.** 복구 경로가 없고 이관 규칙이 는다(스펙 G1).
- **`auth.db`에 저장.** 세션 저장소는 지워도 되는 파일이다(E-74 §2.4). 회원 목록은 아니다(G4).
- **접근 요청 대기 목록.** 허용 전 계정이 DB에 쓰는 표면이다(G6).
- **관리자 누구나 관리자 지정.** 탈취 한 번이 관리자 복제로 이어진다(G2).

### 6. 검증

- 구현 검증은 구현 묶음(M-C2) 완료 보고에 있다. 스펙의 MC-1~MC-16이 구현 묶음의 수용 기준이다. 독립 보안 검토를 구현 묶음에 배정한다(새 권한 경로).
- 이 초안의 줄 번호 인용은 작성 시점의 파일을 직접 읽고 확인했다.

### 7. 바뀐 것

- 문서: 이 항목과 `docs/service-plan/member-management.md`, `docs/service-plan/index.md` 색인 한 줄만 추가했다. intent·prd·arch·E-74 본문은 그대로다.
- 코드: 없다.
- 승인 뒤 한 일: E-79를 BINDING으로 바꾸고 intent.md(§4)·prd NFR-SEC-002·arch-backend 개정 A-21을 고쳤다(M-C2 첫 커밋).

## E-80 [일부 E-81로 개정: 신청자 프로필] — **`auth.mode: oidc`에서 운영자가 설정으로 켰을 때만 로그인한 사용자의 이메일·이름·사진을 uni-auth userinfo에서 받아 표시용으로 저장하고, 본인과 관리자에게 같은 출처 API로 내준다. 권한 판정·진행률은 계속 `sub`만 쓴다. E-74 Q7·§2.5·§2.6·§2.13·§2.19를 개정한다** (사용자 승인 2026-11-27 12:38, Commander 경유: D1 예, D2 b, D3 다 · `docs/status/decisions.tsv` 같은 날 행 · worker-2 초안·구현(MB-3) — HTTP 계약에 필드·끝점 추가, auth.db 새 표, user.db 무변경) — BINDING

### 1. 문제

- 회원 관리 화면에는 `sub`만 보여서 누가 누구인지 운영자가 알 수 없다. 기본 UI에도 로그인한 사람의 이름·아바타가 없다.
- E-74는 `scope=openid`만 요청하고(Q7·§2.5) 이름·이메일을 저장하지 않는다(§2.13). 표시용 값을 받으려면 이 조항을 바꿔야 한다.
- userinfo와 사진은 서버가 바깥에서 받는 새 입력이다. 사진 주소를 따라가는 다운로드는 SSRF 표면이다.

### 2. 판정

1. **사용자 결정.** D1 예: `openid email profile`을 요청하고 userinfo로 받은 값을 표시용으로 저장한다. 이를 위한 E-74 개정, books DB 백업·스키마 변경, uni-auth books 클라이언트 등록 scope 추가를 승인한다. D2 b: 실제 로그인 제공자 이름은 uni-auth가 새 claim으로 줄 때 표시한다(uni-auth 쪽 작업, 계약 미정). D3 다: 사진은 서버가 신뢰하는 호스트에서 제한된 다운로드로 받아 다시 인코딩해 같은 출처로 내준다. CSP에 외부 출처를 더하지 않는다. 승인하지 않은 것: uni-auth 관리 API, 이메일 검색으로 회원 추가. 조건: 권한 판정과 진행률은 `sub` 그대로, 기존 로그인 호환, 개인정보를 로그에 남기지 않음, 임의 계정 생성·인증 완화 없음.
2. **켜는 방법.** `auth.oidc.scopes`(기본 `[openid]`)에 `email`이나 `profile`을 더하면 켜진다. 허용 값은 `openid`(필수)·`email`·`profile`뿐이고 다른 값·중복은 기동 오류다. 키가 없으면 인가 요청·콜백·외부 요청·응답 본문·DB 쓰기가 이 결정 전과 같다(`user_profiles` 표도 만들지 않는다).
3. **userinfo.** [E-81로 개정: 신청을 기록하거나 대기 상태를 확인하는 콜백에서도 부른다(세션 없음). 그 밖의 규칙은 같다] 콜백에서 토큰 검증과 허용 판정이 끝나고 세션을 만든 뒤 discovery의 `userinfo_endpoint`를 access token으로 한 번 부른다. 끝점이 issuer와 같은 출처가 아니면 부르지 않는다(issuer가 https이므로 운영에서는 https만, 시험용 http 루프백 issuer는 E-74 §2.19의 조건 그대로). 5초, 본문 64 KiB 상한. 응답의 `sub`가 id_token의 `sub`와 다르면 전부 버린다. `email`·`email_verified`·`name`·`picture`만 읽는다. 이메일·이름은 제어·서식 문자를 지우고, 이메일이 254 B를 넘으면 버리고 이름은 글자 경계에서 256 B로 자른다. 사진 주소는 공백·제어 문자·비ASCII가 있거나 2048 B를 넘으면 버린다. 요청 scope는 설정 순서와 관계없이 `openid email profile` 순서로 보낸다. 재인증(`prompt=login`)과 만료 세션의 재인가(`prompt=none`) 콜백에서도 매번 갱신한다.
4. **실패.** userinfo가 실패(연결·시간 초과·비 200·형식 오류·`sub` 불일치)하면 로그인은 그대로 성공하고 저장된 값을 유지한다. 성공했는데 없는 필드는 없음으로 덮어쓴다. 허용되지 않은 `sub`(not_allowed)는 userinfo를 부르지 않고 저장하지 않는다. [E-81로 개정: 가입 신청이 켜져 있고 신청을 기록·확인하는 콜백은 예외다. 신청 화면만 보고 신청하지 않은 사람은 지금처럼 부르지 않는다]
5. **표시용 캐시이고 판정에 쓰지 않는다.** 허용·관리자 판정, 세션, 진행률 연결은 `sub`만 쓴다. 이메일이 같은 다른 `sub`는 다른 사람이고, 이메일이 바뀐 같은 `sub`는 같은 사람이다.
6. **사진.** `auth.oidc.picture_hosts`(기본 빈 목록 = 다운로드 없음)에 든 호스트와 정확히 같은(소문자 ASCII, 부분·접미 일치 아님) `https`·포트 443·2048 B 이하·자격 증명 없는 주소만 받는다. 리다이렉트는 같은 규칙을 통과하는 주소로 최대 3번이다. 연결하는 순간의 IP가 거부 대역에 들면 거부한다(이름 해석 뒤 연결 시점에 검사해 DNS 재바인딩을 막는다). 거부 대역은 IANA IPv4·IPv6 Special-Purpose Address Registry의 전체 항목(루프백·사설·링크 로컬과 메타데이터 169.254.169.254·CGNAT·문서용·벤치마크·6to4·Teredo·NAT64·ORCHID·discard 등)에 멀티캐스트, 폐기된 IPv6 site-local, IPv4 호환·변환 형식을 더한 것이다. 목록은 `internal/auth/oidc/picture.go`의 `blockedPrefixes` 한 곳에만 있다. 등록표 대조의 기준은 손으로 옮긴 표가 아니라 IANA 원본 CSV 두 파일(`internal/auth/oidc/testdata/`, 받은 날짜·출처는 같은 곳 README, 테스트 전용이라 바이너리에 넣지 않는다)이다. `TestPicture_registryIsRefused`가 그 CSV의 모든 대역에서 첫·가운데·마지막 주소가 연결 검사에서 거부되는지 보고(IPv4 매핑 대역 `::ffff:0:0/96`만은 거부 대신 담긴 IPv4 주소와 같은 판정인지를 본다), 읽지 못한 줄이 있거나 읽은 대역이 0이면 실패한다. 등록표 밖의 거부 대역과 허용 대조군(공인 주소, 거부 대역 바로 앞·뒤)은 `TestPicture_blockedAddresses`의 표가 본다. IPv4 매핑 주소는 담긴 IPv4 주소로 판정한다. 쿠키·인증 헤더·Referer를 보내지 않고, 전체 10초·본문 1 MiB 상한이다. 받은 바이트는 매직 바이트로 JPEG·PNG·WebP만 받고, 디코드 전에 머리 정보로 한 변 4096 px·전체 2048² px 이하를 확인한 뒤 디코드해 256 px 이하 JPEG로 다시 인코딩한 것만 `<cache_dir>/avatars/`에 둔다. 파일 이름은 `sub`의 해시이고 `sub` 원문이 아니다. 다운로드는 콜백 응답을 기다리게 하지 않고 동시 2개, 서버 종료 때 기다린다. 주소가 같고 파일이 있으면 다시 받지 않고, 주소가 바뀌거나 없어지면 지우고 새로 받는다. 실패해도 로그인은 성공하고 기본 아바타가 된다. 완화용 설정 키는 없다. 실바이너리 시험을 위해 issuer가 http 루프백일 때(E-74 §2.19가 허용하는 조건) issuer와 같은 출처의 주소에만 https·443·IP 대역 규칙을 풀고, https issuer에서는 이 경로에 닿지 않는다.
7. **저장 위치와 되돌리기.** [E-81로 개정: 회원 제거 뒤 행을 남기는 규칙은 그대로이고, 거절·철회·만료된 신청자의 행과 사진은 그때 지운다] auth.db(지워도 모두 로그아웃될 뿐인 파일, E-74 §2.4)의 새 표 `user_profiles`(`user_sub` 키: 이메일, 검증 여부, 이름, 사진 원격 주소, 로그인 제공자, 갱신 시각)에 둔다. user.db 스키마는 그대로 `'5'`, auth.db `schema_version`도 그대로다. 옛 바이너리는 auth.db의 모르는 표를 무시하지만, 설정의 `scopes`·`picture_hosts`는 모르는 키라 기동 오류(종료 코드 2)로 거부한다. 그래서 되돌릴 때는 두 키를 설정에서 먼저 지우고 바이너리를 바꾼다. 진행률 내보내기·가져오기에 들어가지 않는다. 회원을 제거해도 프로필 행은 `user_*` 행과 같이 남긴다(E-74 §2.16·E-79).
8. **노출.** [E-81로 개정(A-24): 관리자의 신청 목록(대기 신청만)과 신청자 사진 끝점 `GET /api/signups/{sub}/avatar`를 더한다. 서버 화면 규칙은 그대로] `GET /api/auth/status`의 `user`에 본인의 `email`·`name`·`avatar_url`·`login_provider`, `GET /api/members`의 각 회원에 `email`·`email_verified`·`name`·`avatar_url`·`login_provider`·`profile_updated_at`(프로필 행이 없으면 필드 없음), 아바타 끝점 `GET /api/auth/avatar`(세션)·`GET /api/members/{sub}/avatar`(관리자)를 더한다. 원격 사진 주소는 어떤 응답에도 나가지 않는다. 세션 없이 서버가 그리는 화면에는 프로필을 넣지 않는다. 계약은 arch §7.12 E-80 문단.
9. **로그인 제공자.** uni-auth가 계약을 정했다(2026-11-27 회신): `profile` scope의 userinfo에 '이번 로그인에 쓴 제공자'를 `login_provider`로 준다. 소셜이면 제공자 식별자(`google`·`kakao`, `idp_hint`·`linked_providers`와 같은 문자열), 이메일·비밀번호면 `password`, 모르면 키가 없다. 그래서 §2.3의 네 필드에 더해 `profile` scope를 요청하는 설치에서 같은 userinfo 답의 `login_provider`를 읽는다(요청을 더하지 않는다). 키는 정확히 `login_provider`만 본다(대소문자가 다른 키는 다른 클레임이다). `email`만 요청하는 설치는 읽지 않고, `profile`을 뺀 설치는 이미 저장된 값도 내보내지 않는다. `^[a-z0-9][a-z0-9_-]{0,31}$`에 맞는 문자열만 받고, 그 밖(문자열 아님·빈 값·대문자·공백·마크업·33자 이상)은 키가 없는 것으로 다루며 로그인은 그대로 성공한다. 받는 값을 아는 제공자 목록으로 좁히지 않는다. 로그인마다 §2.4의 다른 필드처럼 덮어쓰고, 키가 없는 답이면 저장된 값을 지운다(옛 값은 틀린 값이다). 거부한 값은 로그에 종류와 길이만 쓴다. 화면은 식별자를 그대로 보인다(사람이 읽는 이름으로 바꾸지 않는다). `linked_providers`는 읽지 않는다.
10. **개인정보.** 이메일·이름·사진 주소는 서버 로그, `member_audit`, 진행률 내보내기, 오류 응답 본문에 나가지 않는다. 실패 로그는 사유와 `sub`까지만 쓴다.
11. **운영 반영 순서.** (1) books 상태 디렉터리(auth.db·user.db) 백업 (2) uni-auth books 클라이언트 등록 scope에 `email`·`profile` 추가(uni-auth 쪽, 별도 승인된 선행 작업) (3) 사진 호스트 값을 정해 `picture_hosts`에 적음 (4) `scopes`를 켜고 재시작. 등록 전에 켜면 uni-auth가 scope를 조용히 빼면 프로필 없이 로그인되고, `invalid_scope`로 거부하면 로그인이 실패 화면으로 끝난다(우회·재시도 없음). 그래서 (2)가 먼저다. 되돌리기는 `scopes`·`picture_hosts` 키를 지우고 재시작하면 수집이 멈춘다. 바이너리까지 옛것으로 바꿀 때는 두 키를 지운 설정으로 띄워야 하고(남아 있으면 옛 바이너리가 기동하지 않는다), 그러면 세션·진행률은 그대로 읽힌다.
12. **본인 표시와 자리(사용자 2026-11-28, MB-6).** 사용자 요청 두 건으로 MB-2·MB-4가 정한 본인 행 규칙을 바꾼다. (가) 02:30 "이미지에 sub값이 나오는건 좀 아닌것 같아... 이름 또는 email 같이 사람이 알아볼수 있는값을 보여줘.." (나) 02:33 "로그아웃과 사용자아바타 및 이름정보는 상단 헤더 오른편에 우치시켜주세요." 그래서 본인 계정의 사진·표시·로그아웃은 서재 상단 바와 뷰어 상단 바의 오른쪽 끝에 있고, 사이드바·서랍·레일에는 없다. 본인 표시는 이름 → 이메일 → 상태이고 `sub`나 축약 `sub`로 대체하지 않는다. 상태는 수집하는 서버면 `계정 정보 확인 필요`(안내 `다시 로그인하면 이름·이메일이 표시됩니다.`), 수집하지 않는 서버면 `로그인됨`이다. 둘을 가르려고 `GET /api/auth/status`에 `profiles_collected`(세션이 있고 수집할 때만 `true`, 아니면 없음)를 더한다. 수집을 끈 서버의 status 본문은 이 조항 전과 바이트가 같다. 설정 › 계정의 사용자 ID는 `사용자 ID 보기`를 누른 뒤에만 보인다. 회원 행(설정 › 회원)의 축약 ID·전체 보기·복사는 그대로다. password·무인증 모드는 그대로다(계정 표시도 로그아웃 조작도 없다). 헤더 오른쪽 끝의 순서는 알림 아이콘 자리 → 계정 표시 → 로그아웃이다(사용자 2026-11-28, MB-6). 화면 규칙은 ui-spec §4.2 7번·§6.6 7번·§8.7, 계약은 arch §7.12 E-80 문단.

### 3. E-74에서 바뀌는 문단

E-74 본문의 해당 문단에는 "E-80으로 개정" 표시를 더했다.

| E-74 | 내용 | 바뀌는 점 |
| --- | --- | --- |
| 제목 | — | 표시 추가 |
| §2.1 Q7 | `sub` 축약 표시와 `scope=openid` | scope는 설정이고 기본이 `openid`. 본인 표시에는 `sub`를 쓰지 않는다(§2.12, 사용자 2026-11-28 — 프로필이 없으면 상태 문구). 회원 행은 프로필이 없을 때 축약 `sub` 그대로 |
| §2.5 | 인가 요청 `scope=openid` | `auth.oidc.scopes` 값 |
| §2.6 | 콜백 순서, 로그에 남기지 않는 값 | 세션 생성 뒤 userinfo 한 번(§2.3). 이메일·이름·사진 주소도 로그에 남기지 않는다 |
| §2.13 | user.db에 이름·이메일을 저장하지 않는다 | user.db는 그대로. 표시용 프로필은 auth.db `user_profiles` |
| §2.19 | 등록 scope는 `openid`·`offline_access`, 요청은 `openid`만 | `scopes`·`picture_hosts` 키 추가, `email`·`profile`은 등록에 먼저 더한 뒤 켠다 |

### 4. 기각한 대안

- **id_token claim만 쓰기.** uni-auth id_token에는 이메일·이름이 없다(조사 `~/.claude/herdr/handoff/zip-viewer/research/mb-1-member-identity.md`). userinfo가 필요하다.
- **user.db에 저장(스키마 6).** 되돌리면 옛 바이너리가 v6 파일을 열지 않는다(E-74 §2.13). 표시용 캐시에 그 비용을 쓸 이유가 없다.
- **CSP에 사진 출처 허용.** 사용자가 D3 다를 골랐다. 방문자 브라우저가 외부 주소를 부르고 주소가 응답에 나간다.
- **완화용 설정 키(사설 IP 허용 등).** 운영 설정 실수 한 줄이 SSRF가 된다. 시험은 기존 루프백 issuer 조건에 묶는다.

### 5. 검증

- 구현·실행 근거는 MB-3 기록 `docs/progress/*--mb-3-member-profile.md`에 있다.

### 6. 바뀐 것

- 코드: `internal/config`(키 둘), `internal/auth/oidc`(userinfo·저장·사진), `internal/httpapi`(필드·끝점), `tools/fakeoidc`·`oidctest`(scope·userinfo·사진), `web/src/api/types.ts`(`AuthUser` 선택 필드 넷, 계약 검사용).
- 문서: 이 항목, E-74 개정 표시, arch §3.2 설정·§7.12 E-80 문단·§7.13 표.

## E-81 — **`auth.mode: oidc`에서 운영자가 켜면, 허용 목록 밖의 uni-auth 사용자가 이 서재 이용을 신청하고 관리자가 신청자 정보를 보고 승인·거절한다. 승인은 회원 추가와 같다. 관리자에게는 신청 도착, 신청자에게는 결과를 본인 알림으로 알리고, 알림 해제는 본인 목록에서만 숨긴다. 계정·비밀번호는 계속 uni-auth 몫이다. E-74 §2.6·§2.8·§2.10·§2.17·§2.18, E-79 §2.5·§2.6, E-80 §2.3·§2.4·§2.7·§2.8을 개정한다** (사용자 승인 2026-11-27 20:40, Commander t15f 경유: 범위 (1) 정식 로그인·가입 화면 (2) 승인 대기와 관리자 승인 (3) 알림 아이콘·목록·이동 (4) 알림 해제는 본인 목록 숨김, "진행해주세요. 기기능은 기획서에도 추가해주세요" · 기획서 반영·운영 반영 승인 같은 날 20:44 Orchestrator 안내 · 갈림길 S1~S5 사용자 확정 2026-11-29 "1~4 추천안, 5번 함께 구현"(Orchestrator 경유, `docs/status/decisions.tsv` 2026-11-29T16:35 행 — 기획·기능·검증 뒤 운영 반영까지 승인) · worker-2 초안(SG-1)·확정 반영(SG-1-CONFIRM) · 상태: **확정 — BINDING** · 개정 A-22(저장, SGI-1)·A-23(관리자 신청·본인 알림 API, SGI-2)·A-24(로그인 방식·신청자 경로, SGI-3) 반영됨 — HTTP 계약에 끝점·필드·설정 키 추가, auth.db 새 표 둘, user.db 무변경)

### 1. 문제

- 지금 새 가족을 들이려면 그 사람이 403 화면의 사용자 ID를 복사해 관리자에게 전하고, 관리자가 설정 › 회원에 넣어야 한다(E-79, `internal/httpapi/loginpage.go:240-241`). 사용자가 2026-11-27에 "정식 로그인 화면, 최초 회원가입 때 관리자 허가 후 접근, 알림 아이콘 → 목록 → 처리 화면 이동, 알림 해제"를 요청했고 범위 (1)~(4)를 승인했다.
- 이 요청은 E-79가 두지 않기로 한 접근 요청 대기 목록(E-79 §2.6·§5, 회원관리 G6)을 들인다. intent 경계 표의 "자체 계정 저장·가입·비밀번호 관리, 허용 목록 없이 가입자 누구나 들이기"(하지 않는다)의 문구에도 닿는다. 계정은 uni-auth가 만들고 books는 접근 신청만 저장하므로 경계의 뜻은 유지된다. 문구는 2026-11-29에 고쳤다(스펙 부록 A).
- 승인 전 사람의 이메일·이름·사진을 서버가 받게 된다. E-80은 허용된 사용자의 것만 받는다(E-80 §2.4).

### 2. 판정(확정 조항)

스펙: [가입 신청·관리자 승인·알림](service-plan/signup-approval.md)(확정 항목 D1~D20, 확정 갈림길 S1~S5, 수용 기준 SG-1~SG-24, 계약 목록 §9, 구현 분할 §10). 요지만 적는다.

1. **역할.** uni-auth는 계정 가입·이메일 검증·비밀번호·인증 코드·약관·인증, books는 그 계정의 이 서재 접근 신청·승인·알림이다(사용자 2026-11-29). books는 비밀번호를 받지 않고 계정을 저장하지 않는다. books의 가입 진입과 방식 버튼은 지금의 로그인 시작과 같은 uni-auth `/authorize`로 보내고, 사용자는 uni-auth 화면의 가입 링크·소셜 버튼으로 계정을 만든다. books가 싣는 인자는 연동 계약의 `idp_hint`·`login_hint`뿐이다. 가입 직접 진입 인자는 계약에 없다: `prompt=create`는 무시되고 `prompt=registration`은 계약이 아니라 쓰지 않는다(uni-auth 답 보충 2·3, 저장소 밖 `~/.claude/herdr/handoff/uni-auth/answers/books-profile-claims-2026-11-27.md`).
   - 가입을 마치면 uni-auth가 같은 인가 요청으로 같은 `redirect_uri`에 `code`·`state`를 돌려보낸다(uni-auth e2e로 고정).
   - 이미 있는 이메일로 가입하려 하거나 인가 요청 15분 안에 끝내지 못하면(중간 동작으로 늘지 않는다) 콜백이 오지 않는다. books는 uni-auth 화면의 문구·자동 복귀를 가정하지 않고, 로그인 화면에 다시 시작 안내와 링크를 둔다(스펙 D20).
2. **화면.** 로그인(방식 버튼 포함)·가입 신청·승인 대기·거절 결과는 모두 서버가 그리는 화면이다. 스크립트를 넣지 않고 CSP를 넓히지 않는다(E-74 §2.17 유지).
3. **스위치.** 설정 키 하나로 켜고 기본은 꺼짐이다. 꺼져 있으면 화면·API·DB가 이 판정 전과 같다(SG-1).
4. **승인 = 회원 추가.** E-79의 회원 추가와 같은 권한(실효 관리자)·15분 재인증·같은 출처 검사·저장(user.db `members`)·감사(`member_audit` `add`)를 따른다. 거절도 같은 권한·재인증·출처 검사를 받고 `member_audit`에 `reject_signup`으로 남는다. 이미 처리된 신청의 재처리는 `409`다.
5. **알림.** 종류는 가입 신청 도착(그 시점의 실효 관리자 모두에게), 승인됨·거절됨(신청자에게)뿐이다. 한 관리자가 처리하면 다른 관리자의 알림은 "처리됨"으로 바뀌고 개수에서 빠진다. 해제는 본인 목록에서만 숨기고 신청 상태를 바꾸지 않으며 재시작 뒤에도 남는다. 새 알림은 앱을 열 때, 탭이 다시 보일 때, 보이는 동안 60초마다 확인한다. 보존은 90일, 사람당 200건이다.
6. **남용 상한.** 한 `sub`에 신청 하나, 대기 신청 서버 전체 50건, 대기 30일 만료, 신청 의사는 같은 출처에서 연 이동만 받는다, 로그인 시작의 기존 속도 제한을 그대로 받는다.
7. **신청자 개인정보.** 신청자 프로필은 대기 중에만 두고 거절·철회·만료 때 행과 사진 파일을 바로 지운다. 로그·감사·오류 응답·내보내기·서버 화면에 나가지 않는다(E-80 §2.10 유지).
8. **저장과 되돌리기.** 회원과 감사는 user.db의 기존 표(스키마 `'5'` 그대로), 신청과 알림은 auth.db의 새 표 둘(`schema_version` `'1'` 그대로, 기능을 켰을 때만 만든다)이다. auth.db의 버전 값은 쓰기만 하고 읽는 코드가 없어(`internal/auth/oidc/store.go:37`) 옛 바이너리는 새 표를 무시한다. 되돌릴 때는 설정에서 새 키를 먼저 지우고 바이너리를 바꾼다. 백업 복원은 필요 없다(E-80 §2.7과 같은 절차).
9. **모드.** `password`·무인증 모드에는 이 기능이 없다. API는 `404`, 화면 요소 없음, 픽셀 기준선 불변이다.
10. **다른 탭.** MB-4 r2 규칙을 따른다. 서버가 그린 화면은 다른 탭이나 서버의 변화를 스스로 반영하지 않는다. 로그아웃 신호를 받은 탭은 알림 값을 그리지 않는다. 회원 제거 뒤의 탭은 다음 API 요청에서 `403 not_allowed`다(E-79 §2.3 그대로).
11. **구현 제약.** 새 Go 모듈·새 런타임 의존성 없음(E-74 §2.21). 구현 전에 arch §7 계약을 개정 A-n으로 먼저 쓴다. 크기 추정 +60~120 KB(추론, 미측정)이고, 예산 조정은 E-78 기준을 따른다.

### 3. 사용자 확정 조항(S1~S5)

사용자 결정 원문(2026-11-29): **"1~4 추천안, 5번 함께 구현"**. S1~S4는 결정 요청서(저장소 밖 `~/.claude/herdr/handoff/zip-viewer/requests/sg-1-user-decisions-2026-11-27.md`)의 추천안, S5는 대안 (B)다. 같은 결정으로 기획·기능·검증 뒤 운영 반영까지 승인됐고, 추가 승인 없이 진행한다. 상세 규칙은 스펙 §4다.

- **S1 신청 시점.** 허용 목록 밖 사람이 로그인을 마치면 신청 화면을 보이고, "이용 신청"을 눌러 uni-auth를 한 번 더 거쳐 돌아온 확인된 콜백에서만 신청을 기록한다.
- **S2 대기자가 결과를 보는 곳.** 대기·거절 상태의 사람에게는 세션을 주지 않는다. 대기 화면은 안내와 "상태 다시 확인"을 보인다. 상태 확인은 로그인 시작을 다시 거쳐 서버 화면으로 본다. 승인됐으면 세션을 만들어 서재로 들이고 알림 목록에 "승인됨"이 있다. 거절됐으면 거절 안내 화면이다. 세션 없이 닿는 표면(E-74 §2.18)에 경로가 늘지 않는다.
- **S3 신청자 정보.** 프로필 수집(E-80)이 켜진 설치에서만 가입 신청을 켤 수 있다. 수집이 꺼진 채 켜면 기동 오류다. 관리자는 uni-auth가 준 이메일과 인증 여부·이름·사진·전체 사용자 ID·신청 시각을 보고, 빠진 값은 대체 표시를 본다(스펙 §4.1).
- **S4 재신청.** 거절된 계정은 관리자가 거절을 해제하거나 직접 회원으로 추가할 때까지 다시 신청할 수 없다. 해제는 `member_audit`에 `clear_signup_rejection`으로 남는다. 회원에서 제거된 사람은 다시 신청할 수 있다. 거절 사유는 보이지 않는다. 신청자 프로필은 거절 때 지우므로 해제가 되살리는 개인정보는 없다(스펙 §4.2, D15).
- **S5 로그인 방식 버튼.** 사용자 결정: 이번 정식 로그인 화면에 Google·카카오 등 방식별 직접 선택 버튼을 함께 구현한다. 사용자가 정한 것은 여기까지다.
  - **프로젝트가 채택한 설계 선택**(사용자 결정이 아님, SG-1-CONFIRM 2026-11-29): 목록은 설정 `auth.oidc.login_methods`(비면 화면이 지금과 같음), 이메일 버튼은 힌트 없이, 틀린 방식 값은 무시, "다른 방법으로 로그인" 링크를 둔다(스펙 D19). 11-22 초안(§6)의 Q1~Q4 추천안을 근거로 삼았고, 그 Q1~Q4를 사용자가 선택한 사실은 없다. 이 선택을 바꾸는 것은 S5를 어기지 않는 한 사용자 결정의 변경이 아니다.

### 4. E-74·E-79·E-80에서 바뀌는 조항

각 본문의 "E-81로 개정" 표시는 해당 조항을 구현하는 작업이 그 개정과 함께 더한다(SG-1-CONFIRM은 E-81만 고쳤고, SGI-3이 아래 표의 E-74·E-79·E-80 조항에 표시를 더했다). 스펙 기준은 확정 S1~S5다.

| 조항 | 지금 | 바뀌는 점 |
| --- | --- | --- |
| E-74 §2.6-7 | 허용 목록 밖 `sub`는 세션 없이 403 화면에 `sub`를 보인다 | 기능이 켜져 있으면 그 `sub`의 신청 상태에 따라 신청·대기·거절·상한 화면을 보인다. 세션은 여전히 만들지 않는다. 꺼져 있으면 지금 그대로 |
| E-74 §2.5 | start 인자 `return`, `reauth` | `method=<id>`(방식 버튼, uni-auth에는 `idp_hint`로만 싣고 틀린 값은 무시, `reauth=1`이면 보지 않음)와 `apply=1`·`withdraw=1`을 더한다. `apply`·`withdraw`는 같은 출처에서 연 이동일 때만 받고, 확인된 콜백에서만 상태를 바꾼다 |
| E-74 §2.8 끝 두 항목 | 가입자 누구나에게 서비스하는 배치는 막는다. 자신의 `sub`는 403 화면에서 보고 운영자에게 알린다 | 앞 문장은 그대로(승인은 허용 목록에 한 사람을 더하는 일이다). 뒤 문장에 "또는 가입 신청이 켜진 서재에서는 이용 신청을 한다"를 더한다 |
| E-74 §2.10 | 인가 표 | 신청 끝점(목록·사진은 관리자, 승인·거절·거절 해제는 관리자 + 재인증), 알림 끝점(본인) 행 추가 |
| E-74 §2.11 | 같은 출처 검사 | 새 `POST`·`DELETE` 끝점도 대상이다(규칙 불변) |
| E-74 §2.17 | 서버 렌더 화면: 로그인·403·로그아웃 완료 | 신청·대기·거절·상한 화면 추가, 로그인 화면의 방식 버튼·가입 진입·다시 시작 안내. 프로필은 넣지 않고 `sub`만 |
| E-74 §2.18 | 세션 없이 닿는 표면의 목록, 콜백은 "302 또는 서버 렌더 오류·403 화면" | 경로 목록은 그대로. 콜백 응답에 신청 관련 서버 화면이 더해지고, start에 두 인자가 더해진다 |
| E-79 §2.5 | 감사 동작은 회원 변경 | `reject_signup`·`clear_signup_rejection`을 더한다. 승인은 `add` |
| E-79 §2.6 | 접근 요청 대기 목록은 만들지 않는다. 403 화면에 접근 요청 버튼이 없다(MC-10) | 가입 신청이 켜진 설치에서는 이 판정의 신청 목록이 그 자리를 맡는다. 꺼진 설치는 그대로(MC-10 유지). 거절된 사람을 회원 추가(E-79 §2.2)로 넣으면 그 거절은 더는 다시 신청을 막지 않는다 |
| E-80 §2.3 | 허용 판정이 끝나고 세션을 만든 뒤 userinfo를 부른다 | 신청을 기록하거나 대기 상태를 확인하는 콜백에서도 부른다(세션 없음). 그 밖의 규칙(출처·시간·상한·`sub` 일치)은 같다 |
| E-80 §2.4 | 허용되지 않은 `sub`는 userinfo를 부르지 않고 저장하지 않는다 | 가입 신청이 켜져 있고 신청을 기록·확인하는 경우는 예외다. 신청 화면만 보고 신청하지 않은 사람은 지금처럼 부르지 않는다 |
| E-80 §2.7 | 회원을 제거해도 프로필 행은 남긴다 | 그대로. 거절·철회·만료된 신청자의 프로필 행과 사진은 그때 지운다 |
| E-80 §2.8 | 본인·관리자에게 프로필 노출, 서버 화면에는 넣지 않음 | 관리자의 신청 목록·신청자 사진 끝점을 더한다. 서버 화면 규칙은 그대로 |

### 5. 기각한 대안

- **books가 이메일·비밀번호 가입 폼을 직접 받는다.** uni-auth 계약(서비스는 비밀번호를 받지 않는다, 연동 가이드 §9-2)과 E-74(계정은 uni-auth)에 어긋난다.
- **신청을 user.db에 둔다(스키마 6).** 옛 바이너리가 user.db를 열지 못해 되돌리기에 백업 복원이 필요해진다(E-80 §4와 같은 이유). 지워져도 다시 신청하면 되는 데이터에 그 비용을 쓸 이유가 없다.
- **실시간 알림(SSE·WebSocket).** 소수 사용자에 60초 확인이면 충분하고, 연결 유지는 터널·프록시 뒤에서 새 장애 지점이다.
- **승인을 회원 추가와 다른 권한으로.** 같은 결과(허용 목록에 한 사람)를 두 규칙으로 지키게 된다.

### 6. svc-login-z 초안과의 관계

- 브랜치 `work/svc-login-z`의 커밋 `933fc17`(2026-11-22)은 "E-80 초안: oidc 자체 로그인 화면의 방식 버튼과 start 방식 인자(`idp_hint`·`login_hint`) — 사용자 확정 전"이다. main의 E-80(로그인 프로필, BINDING)과 번호가 겹친다. 그 초안은 병합하지 않는다. 사용자 S5(2026-11-29)로 방식 버튼은 이 판정에 들어왔고, 그 초안은 참고자료로만 쓴다. 이 판정은 그 브랜치와 worktree를 바꾸거나 지우지 않는다(보존).
- 그 초안의 Q1~Q4는 사용자가 고르지 않았다. S5를 충족하는 설계로 프로젝트가 그 추천안을 채택했다(§3 S5). 그 초안에서 프로젝트가 **받아들인 내용**
  - 방식 목록이 비면 화면이 지금과 바이트 단위로 같다(그 초안 LM-2). 두 스위치(방식 목록, 가입 신청)가 모두 꺼지면 화면은 지금과 같아야 한다(스펙 SG-1).
  - 틀린 `method`·`email`은 400 없이 무시한다. `reauth=1`이면 보지 않는다.
  - `prompt=none` 실패 뒤 화면 있는 재시도에 힌트를 넘긴다(그 초안 §2.2). 이 판정의 `apply`·`withdraw` 의사도 같은 재시도에서 넘겨야 한다. 같은 결함이 두 번 생기지 않게 한다.
  - 이메일 힌트는 로그·디스크에 쓰지 않는다. 302 목적지는 디스커버리의 `authorization_endpoint`뿐이다.
- **그 초안과 달라진 점**
  - 그 초안은 `pageNotAllowed`를 "그대로"라고 적었다. 이 판정은 가입 신청이 켜졌을 때 그 자리에 신청 화면을 보이고, 신청·대기·거절 화면에는 방식 버튼을 두지 않는다(스펙 D19).
  - 그 초안이 인용한 줄 번호(`service.go:325-352, 479-487` 등)와 §4 작업 겹침 표는 2026-11-22 기준이라 지금 코드와 다르다(추론. 그 파일들은 MB-3에서 바뀌었다). 구현은 지금 main의 코드를 기준으로 한다.
  - 그 초안의 개정 번호 A-22는 쓰지 않는다. 2026-11-27에 이 판정을 쓸 때의 문장 "arch-backend는 이미 A-25까지 썼다"는 **오기**였다. 그 grep은 `SHA-256`의 `A-25`를 셌을 뿐이고, 그때(main `349967a`) 쓰인 개정의 끝은 A-21이었다. A-22·A-23은 이 판정의 저장·API에 쓰였다(SGI-1·SGI-2). 방식 인자의 개정은 그 구현 커밋에서 다음 빈 번호를 쓴다.

### 7. 검증

- 초안의 코드·문서 인용은 작성 시점(main `349967a`, uni-auth 로컬 사본 `5d0aa80`)의 파일을 직접 읽어 확인했다. 확정 반영(2026-11-29)의 uni-auth 사실은 위 답 문서에서 옮겼다. 실행 확인은 없다. 근거 목록은 `docs/progress/2026-11-27T20-50-24+0900--signup-approval.md`에 있다.
- 구현 검증은 구현 작업이 스펙 SG-1~SG-22로 한다. 새 권한 경로(승인 전 사람의 상태 변화, 관리자 신청 API)가 생기므로 독립 보안 검토를 구현 작업에 배정한다.

### 8. 바뀐 것

- 문서(SG-1, 2026-11-27): 이 항목과 `docs/service-plan/signup-approval.md`, `docs/service-plan/index.md` 한 줄. 코드 없음.
- 문서(SG-1-CONFIRM, 2026-11-29): 이 항목의 S1~S5 확정과 §6, 스펙 확정(§4·D19·D20·SG-23·SG-24), `docs/ui-spec.md` §8.8, `intent.md`(스펙 부록 A), `docs/service-plan/index.md`. prd·arch·impl-plan·member-management·E-74·E-79·E-80 본문은 그대로다. 코드 없음.

## E-76 — **운영자가 설정으로 켜면 OPDS 1.2 읽기 전용 피드로 컬렉션을 탐색하고 OPDS-PSE로 쪽을 원본 바이트 그대로 받는다. 기본은 꺼짐이다** (사용자 승인 2026-12-20 02:27 "승인."(Commander 경유), 착수 지시 2026-12-19 21:27 "E-76,77 진행합니다". HTTP 계약 개정 A-26, 2단계는 A-27) — BINDING

근거: [조사·프로토타입·초안](progress/2026-12-19T21-59-02+0900--opds-e76-decision-draft.md). 승인 요청서(저장소 밖 `~/.claude/herdr/handoff/zip-viewer/requests/e76-e77-decisions-2026-12-19.md`)의 추천안 전부가 승인됐다.

| 결정 | 사용자 선택 |
| --- | --- |
| D1 OPDS 리더 사용자를 대상에 넣을까 | (가) intent를 바꾸고 진행한다 |
| D2 운영 서버(oidc)에서도 쓸까 | (가) 사용자별 앱 토큰을 2단계로 구현한다. 공개 주소에 오래 사는 자격 증명이 생기는 것이 대가다 |
| D3 password 모드에서 로그인 비밀번호를 리더에 넣게 할까 | (가) 허용한다. https나 믿는 LAN에서만 쓰라고 README에 적는다 |
| D4 기준 리더 | (가) KOReader |

**단계.** 1단계는 무인증과 password 모드(A-26), 2단계는 oidc 앱 토큰(A-27)이다. 운영 서버에서 켜는 일은 이 승인에 없고 따로 승인받는다.

### 1. 무엇이 바뀌나

1. `opds.enabled`(기본 `false`)를 켜면 `/opds/v1.2/` 아래에 읽기 전용 끝점이 열린다. 순서는 컬렉션(설정의 root), 시리즈, 권이다.
2. 권 항목에는 표지 링크와 PSE 링크만 둔다. 원본 파일 링크는 없다.
3. 쪽은 기존 쪽 서빙 경로를 그대로 쓴다. `/opds/` 경로는 0부터 세는 번호를 1부터 세는 번호로 바꾸기만 한다.
4. 인증을 켠 서버에서는 `/opds/`에만 HTTP Basic을 받는다. password 모드는 로그인 비밀번호, oidc 모드는 사용자가 발급한 앱 토큰이다.

### 2. 판정

1. **끝점(A-26).** 모두 GET과 HEAD만 받는다.

   | 경로 | 내용 |
   | --- | --- |
   | `/opds/v1.2/catalog` | 컬렉션 목록 |
   | `/opds/v1.2/roots/{name}?offset=` | 시리즈 목록. 50개씩, 다음이 있으면 `rel=next` |
   | `/opds/v1.2/series/{sid}` | 권 목록 |
   | `/opds/v1.2/series/{sid}/cover`, `/opds/v1.2/books/{bid}/cover` | 표지 JPEG |
   | `/opds/v1.2/books/{bid}/pages/{n}` | 쪽. `n`은 0부터 |

2. **원본 바이트(FR-SRV-001·002·008).** 쪽을 다시 인코딩하거나 줄이지 않는다. PDF만 지금처럼 그리고 `{maxWidth}`를 너비로 쓴다. PSE `type`은 `image/jpeg`로 적고 실제 형식은 응답의 `Content-Type`이 알린다. 쪽마다 형식이 다를 수 있어 권 단위로 정확히 적을 수 없기 때문이다. bmp처럼 PSE가 허용하지 않는 형식도 원본 그대로 준다.
3. **표지.** 아직 없으면 생성 대기열에 넣고 최대 10초 기다린다. 그래도 없으면 지금처럼 202다. HTTP 계층에서 표지를 직접 만들지 않는다.
4. **못 여는 권.** 암호화됐거나 쪽이 없는 권은 싣지 않는다.
5. **주소.** href는 base path를 붙인 절대 경로이고 호스트는 넣지 않는다. 쪽 주소에 `?v=`를 넣지 않는다. 리더가 주소를 저장하므로, 파일이 바뀌면 409가 나기 때문이다.
6. **password 모드.** 비밀번호가 맞으면 결과를 메모리에 캐시한다. 평문은 저장하지 않고 프로세스마다 새로 만든 키의 HMAC만 둔다. 실패는 로그인과 **다른** 버킷으로 제한한다. 리더의 반복 실패가 웹 로그인을 막지 않게 하려는 것이다.
7. **oidc 모드.** 앱 토큰은 256비트 난수이고 서버에는 sha256만 둔다. `/opds/`에서만 통하고 관리자 권한은 주지 않는다. 요청마다 허용 여부를 확인한다. 앱 안에서 회원을 제거하면 그 사람의 토큰도 지운다. 설정 파일의 허용 목록에서 빼면 토큰은 막히기만 하고 지워지지 않는다. 추측할 수 없는 길이이므로 IP 제한은 걸지 않는다. 앱 토큰이 구현되기 전에는 oidc 모드에서 `opds.enabled: true`면 시작을 거부한다.
8. **401.** `/opds/`의 401에는 `WWW-Authenticate: Basic`을 붙인다. 자격 증명이 없는 요청은 지금처럼 401이다. **유효한 앱 토큰을 실은 요청은 세션 쿠키 없이도 `/opds/`의 피드, 표지, 쪽을 받는다.** 그래서 E-74 §2.18의 "세션 없이 닿는 표면" 목록에 이 경로와 조건(`opds.enabled`가 켜짐, 유효한 토큰, 허용된 회원, GET·HEAD)을 더한다.
9. **XML.** `encoding/xml` 대신 작은 작성기를 쓴다(+40,960 B 대 +126,976 B). 이스케이프와 XML에 쓸 수 없는 문자의 치환은 테스트로 강제한다.

### 3. 기존 요구사항과의 관계

prd와 직접 충돌하는 것은 없다(E-67 §2). 충돌하던 것은 intent의 대상 문구와 경계 표이고, D1 (가)에 따라 이 판정과 함께 고쳤다(§7).

### 4. 하지 않는 것

원본 파일 다운로드, 검색, 진행률 연동, OPDS 2.0, OPDS를 통한 쓰기, 쪽 변환, URL에 넣는 API 키, Digest, 프록시 위임.

### 5. 되돌리기

`opds.enabled: false`로 바꾸고 재시작하면 경로와 Basic이 함께 닫힌다. 1단계는 저장 형식을 바꾸지 않는다. 2단계는 `auth.db`에 표 하나를 더할 뿐이고, 이전 판은 그 표를 읽지 않는다. 새는 토큰은 발급한 사용자가 폐기한다.

### 6. 수용 기준

[초안 5절](progress/2026-12-19T21-59-02+0900--opds-e76-decision-draft.md#5-수용-기준)의 표를 그대로 쓴다. 1단계는 1~14, 2단계는 15~19다. 표 아래에 적힌 토큰 세부(만료 없음, 사용자마다 10개까지, 관리자도 남의 토큰은 만들지 못함)도 같다.

### 7. 바뀐 것과 남은 것

- 문서(JD-1, 2026-12-20): 이 항목과 E-67 표의 표시, intent.md(대상 사용자, 사용자 승인, 경계), prd(NFR-SEC-002, §7.2, §9), impl-plan(§0.3 A-26, §1.3), arch(A-26: §3.2, §7.12, §7.13, §7.14, §8.2).
- 코드: 1단계는 구현했다([피드·표지·쪽](progress/2026-12-20T03-14-50+0900--opds-e76-stage1-catalogue.md), [HTTP Basic](progress/2026-12-20T04-16-41+0900--opds-e76-stage1-basic.md)). README.md의 사용법과 범위 밖 목록, `shelf.example.yaml`의 `opds:` 블록도 함께 고쳤다.
- 코드, 2단계 서버([앱 토큰](progress/2026-12-20T18-30-08+0900--opds-e76-stage2-app-tokens.md)): 표, 발급·목록·폐기 API, `/opds/`의 토큰 확인을 구현했다. 계약은 A-27(arch §3.6·§7.12·§8.2)이다.
- 코드, 2단계 화면([토큰 화면](progress/2026-12-20T20-10-00+0900--opds-e76-stage2-token-screen.md)): 설정 › 리더용 앱 토큰에서 만들고 폐기한다(기준 15). 화면 명세는 ui-spec §8.9이고, 켜짐은 `/api/auth/status`의 `app_tokens`로 안다(A-27).
- 2단계에서 고친 자리: impl-plan §0.3 A-27 행과 arch의 앱 토큰 계약, E-74 §2.18의 아래 두 곳.
  - "세션 없이 닿는 표면": `GET`·`HEAD /opds/v1.2/*`는 `opds.enabled`가 켜져 있고 허용된 회원의 유효한 앱 토큰이 있으면 세션 없이 피드, 표지, 쪽을 준다. 공개 전 점검에도 이 경로를 넣는다.
  - "그 밖의 모든 경로": 토큰이 없거나 틀린 `/opds/` 요청은 401이고 `WWW-Authenticate: Basic`이 붙는다.

## E-77 — **뷰어가 밝기·대비·자동 레벨을 화면 표시에만 적용한다. 서버는 원본 바이트를 그대로 주고, 설정은 권별로 그 브라우저에만 둔다** (사용자 승인 2026-12-20 02:27 "승인."(Commander 경유), 착수 지시 2026-12-19 21:27 "E-76,77 진행합니다" — 클라이언트만 바뀐다, HTTP 계약·스키마·CSP·의존성 변화 없음) — BINDING

근거: [측정·프로토타입·초안](progress/2026-12-19T22-13-00+0900--image-display-correction-e77-decision-draft.md). 승인 요청서는 E-76과 같다.

| 결정 | 사용자 선택 |
| --- | --- |
| 1 경계 문구 | (가) "하지 않는다: 페이지 리사이즈·재인코딩·자동 보정"을 서버가 주는 바이트로 좁힌다 |
| 2 자동 레벨 방식 | (가) 버튼을 누르면 현재 쪽과 뒤 4쪽으로 계산해 권 전체에 고정한다 |

### 1. 무엇이 바뀌나

1. 뷰어에서 권별로 표시 보정을 켤 수 있다. 기본은 꺼짐이다. 켜면 밝기(50~150%), 대비(50~150%), 자동 레벨을 쓴다.
2. 자동 레벨은 누를 때 한 번 계산한다. 현재 쪽과 뒤 4쪽(권 끝이면 있는 만큼)에서 검정점·흰점을 얻어 그 중앙값을 권 전체에 고정한다. 쪽을 넘겨도 값은 바뀌지 않는다. 고칠 것이 없으면 바꾸지 않고 그렇게 알린다.
3. 종이가 없는 쪽(상위 10% 밝기 160 미만)과 잉크가 없는 쪽(검정점 64 초과)은 계산에서 뺀다. 흰점은 192 밑으로 내리지 않는다.
4. 보정 중에는 컨트롤이 보이든 숨었든 적용 표시가 있다. `원본 보기`와 `초기화`는 패널에서 각각 한 번의 조작이다.
5. 구현은 `<img>`의 CSS `filter`다. 히스토그램은 같은 출처 이미지를 캔버스에 작게 그려 읽는다.
6. 경계의 "자동 보정"은 서버가 주는 바이트를 가리킨다. 브라우저 표시 단계의 보정은 그 경계 밖이다.

### 2. 기존 요구사항과의 관계

충돌하던 것은 intent 경계 표의 "자동 보정" 문구이고, 결정 1 (가)에 따라 이 판정과 함께 고쳤다(§6).

바꾸지 않는 것: 핵심 가치 1 "페이지는 원본 바이트 그대로 준다", FR-SRV-008, FR-SRV-003, FR-SRV-007, CSP(arch §8.4). E-67 §2 표의 직접 충돌 조건은 "서버가 보정본을 원본 대신 줄 때"이고, 이 판정은 거기에 닿지 않는다. NFR-PRF-002는 쪽마다 계산하지 않는 것으로 지킨다.

### 3. 하지 않는 것

- 서버 보정본, 재인코딩, 업스케일, 얼룩 제거, 잘림 복원. 설정의 서버 저장과 기기 간 동기화.
- 쪽마다 다시 계산하는 자동 레벨(근거: 초안 3절).
- 썸네일·표지·서재 화면의 보정.
- 후속 후보: 샤프닝, 감마, 채도, 시리즈 전체 적용.

### 4. 되돌리기

커밋을 되돌리면 된다. 서버에 남는 것이 없다. 브라우저의 `shelf.display` 항목은 읽는 코드가 없어져 무해하다.

### 5. 설계와 수용 기준

[초안 6절](progress/2026-12-19T22-13-00+0900--image-display-correction-e77-decision-draft.md#6-설계와-수용-기준)의 설계(저장, 상태, 자리, 단축키, 접근성)와 수용 기준 표 IC-01~IC-17을 그대로 쓴다. 화면은 ui-spec §6.1·§6.7·§8.2·§8.5다.

### 6. 바뀐 것

- 문서(JD-1, 2026-12-20): 이 항목과 E-67 표의 표시, intent.md(사용자 승인, 경계), prd(FR-VWR-013, §7.2, §9), impl-plan §1.3, ui-spec(§6.1, §6.7, §8.2, §8.5).
- 코드: 아직 없다. 구현과 e2e·픽셀 기준 갱신은 따로 배정한다.
