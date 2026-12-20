#!/usr/bin/env python3
"""Orchestrator가 워커의 일(코드·문서 편집, 검사·테스트·빌드 실행, 병합·이력 변경)을 하지 못하게 막는다.

PreToolUse hook(Claude: Edit·Write·MultiEdit·NotebookEdit·Bash, Codex: apply_patch·셸). HERDR_ROLE=orchestrator일 때만 본다.
막으면 끝 코드 2와 stderr로 이유와 맡길 곳을 돌려준다. 읽지 못하는 명령은 막지 않는다.
hook이 고장 나면(입력을 읽지 못함 포함) 하네스 보고함에 남기고 편집과 git 변경만 막는다.
herdr-usage --audit가 같은 규칙(classify_*)으로 지난 대화 기록을 센다. 규칙은 이 파일 한 곳에만 둔다.

Orchestrator가 직접 써도 되는 곳(references/orchestrator.md 첫 문단):
  <저장소>/docs/status/ (작업 계획·상태판·결정 기록, 그 커밋), docs/progress/ (개발 과정 기록), docs/harness-errors/ (하네스 오류 기록),
  ~/.claude/herdr/ (세션 장부·배정 원문), ~/.claude/projects/*/memory/ (세션 자신의 메모리), /tmp(macOS의 /private/tmp 포함), /dev
HERDR_ROLE_GUARD=0(harness.env)이면 막지 않는다.
"""
import os
import sys

if __name__ == "__main__" and os.environ.get("HERDR_ROLE") != "orchestrator":
    sys.exit(0)  # 다른 역할의 세션도 도구 호출마다 이 hook을 띄운다. 아래 import에 드는 시간(전체의 절반 이상)을 치르기 전에 끝낸다

import json  # noqa: E402
import re  # noqa: E402
import shlex  # noqa: E402
import subprocess  # noqa: E402
from types import SimpleNamespace  # noqa: E402

sys.dont_write_bytecode = True
HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(HERE, "..", "bin"))
# verify-agent.py와 herdr-usage가 이 파일을 모듈로 읽어 여기서 보이는 이름(쪼개기 함수와 상수 포함)을 쓴다
from herdr_shell import EDIT_TOOLS, REDIRECTS, SEPARATORS, WRAPPERS, report_broken, segments, strip_heredocs, tokens_of  # noqa: E402,F401
import herdr_lib  # noqa: E402

EDITING = EDIT_TOOLS | {"apply_patch"}
CODE_EXT = re.compile(r"\.(go|ts|tsx|js|jsx|mjs|cjs|py|rs|java|kt|kts|swift|dart|rb|php|c|cc|cpp|h|hpp|cs|sql|css|scss|vue|svelte)$")

# 검사·테스트·빌드: (명령 이름, 그 뒤 첫 인자가 이 중 하나일 때만. None이면 언제나)
RUNNERS = {
    "go": {"test", "build", "vet", "run", "generate", "install"},
    "npm": {"test", "t", "run", "run-script", "ci", "install", "i", "exec", "x"},
    "pnpm": {"test", "t", "run", "install", "i", "exec", "dlx", "build", "lint"},
    "yarn": {"test", "run", "install", "build", "lint", "exec", "dlx"},
    "bun": {"test", "run", "install", "x"},
    "cargo": {"test", "build", "check", "clippy", "run", "nextest"},
    "flutter": {"test", "analyze", "build", "run"},
    "dart": {"test", "analyze", "run"},
    "deno": {"test", "task", "run", "lint", "check"},
    "docker": {"build", "compose", "run"},
    "uv": {"run"},
    "poetry": {"run"},
    "npx": None, "pnpx": None, "bunx": None, "make": None, "pytest": None, "tox": None, "nox": None,
    "vitest": None, "jest": None, "playwright": None, "tsc": None, "eslint": None, "prettier": None,
    "golangci-lint": None, "ruff": None, "mypy": None, "gradle": None, "gradlew": None, "mvn": None,
}
GIT_WRITE = {"merge", "rebase", "cherry-pick", "revert", "am", "apply", "reset", "push", "pull", "checkout",
             "switch", "restore", "stash", "worktree", "rm", "mv", "clean", "branch", "tag"}
GIT_READ_SUB = {"worktree": {"list"}, "branch": {"--list", "-l", "-a", "-r", "--show-current", "-v", "-vv", "--contains", "--merged"},
                "stash": {"list", "show"}, "tag": {"-l", "--list"}}


def home():
    return os.path.expanduser("~")


def repo_root(cwd):
    d = os.path.abspath(cwd) if cwd else None
    while d and d != "/":
        if os.path.exists(os.path.join(d, ".git")):
            return d
        d = os.path.dirname(d)
    return None


STATE_DOCS = re.compile(r"/docs/(status|progress|harness-errors)(/|$)")


def allowed_path(path, cwd=None):
    """Orchestrator가 써도 되는 경로인가. 정할 수 없으면(변수가 남음) None."""
    if not path or "$" in path or "`" in path:
        return None
    p = os.path.expanduser(path)
    if not os.path.isabs(p):
        if re.match(r"^docs/(status|progress|harness-errors)(/|$)", os.path.normpath(p)):  # `..`를 먼저 풀어야 docs/status/../../ 로 넘지 못한다
            return True
        if not cwd:
            return None
        p = os.path.join(cwd, p)
    p = os.path.normpath(p)
    root = repo_root(cwd)
    if root and (p + "/").startswith(root + "/"):  # 저장소 안은 그 위치(/tmp 등)와 상관없이 상태 문서만
        return bool(STATE_DOCS.search(p[len(root):])) and "/.worktrees/" not in p
    tmp = os.environ.get("TMPDIR", "/tmp").rstrip("/") or "/tmp"
    # macOS는 /tmp와 TMPDIR 폴더가 /private 아래로 가는 링크이고, Claude Code의 scratchpad는 /private/tmp/claude-<uid>/에 있다
    if p.startswith(("/dev/", "/proc/", "/tmp/", "/private/tmp/", tmp + "/", os.path.realpath(tmp) + "/")):
        return True
    if p.startswith(os.path.join(home(), ".claude", "herdr") + "/"):
        return True
    if re.match(re.escape(os.path.join(home(), ".claude", "projects")) + r"/[^/]+/memory(/|$)", p):
        return True
    return bool(STATE_DOCS.search(p)) and "/.worktrees/" not in p and "/worktrees/" not in p


ASSIGNMENT = re.compile(r"([A-Za-z_]\w*)=(.*)", re.S)
ALL_FILES = "<전체>"


def expand(word, env):
    def sub(m):
        return env.get(m.group(1) or m.group(2), m.group(0))
    return re.sub(r"\$\{(\w+)\}|\$(\w+)", sub, word)


def py_writes(text):
    """파이썬 코드(히어독·-c)에서 문자열로 적힌 쓰기 대상을 찾는다."""
    found = re.findall(r"open\(\s*['\"]([^'\"]+)['\"]\s*,\s*['\"][wax]", text)
    found += re.findall(r"Path\(\s*['\"]([^'\"]+)['\"]\s*\)\.write_(?:text|bytes)", text)
    return found


def outside(path, scan):
    """Orchestrator가 쓰면 안 되는 경로인가. 정할 수 없는 경로(변수가 남음)는 아니라고 본다"""
    return allowed_path(expand(path, scan.env), scan.cwd) is False


def redirect_edits(seg, scan):
    return [("edit", f"> {target}") for t, target in zip(seg, seg[1:])
            if t in REDIRECTS and not re.fullmatch(r"&?\d", expand(target, scan.env)) and outside(target, scan)]


def command_of(seg):
    """구획 → (명령 이름, 인자). 리다이렉트와 그 대상, 앞의 대입, 래퍼와 그 옵션을 뗀다. 명령이 없으면 ("", [])"""
    words = [w for i, w in enumerate(seg) if w not in REDIRECTS and (i == 0 or seg[i - 1] not in REDIRECTS)
             and not (re.fullmatch(r"\d", w) and i + 1 < len(seg) and seg[i + 1] in REDIRECTS)]
    while words and ASSIGNMENT.match(words[0]):
        words.pop(0)
    while words and os.path.basename(words[0]) in WRAPPERS:
        wrapper = os.path.basename(words.pop(0))
        while words and (words[0].startswith("-") or ASSIGNMENT.match(words[0])
                         or (wrapper == "timeout" and re.fullmatch(r"[\d.]+[smhd]?", words[0]))):
            words.pop(0)
    return (os.path.basename(words[0]), words[1:]) if words else ("", [])


def git_subcommand(args):
    """git의 인자에서 하위 명령 앞의 전역 옵션(--no-pager, -C <폴더> 등)을 뗀 것"""
    a = list(args)
    while a and a[0].startswith("-"):
        a = a[2:] if a[0] in ("-C", "-c", "--git-dir", "--work-tree", "--namespace") else a[1:]
    return a


def change_dir(name, args, scan):
    if args:
        new = os.path.expanduser(expand(args[0], scan.env))
        scan.cwd = new if os.path.isabs(new) else (os.path.join(scan.cwd, new) if scan.cwd and "$" not in new else None)
    return []


def inner_shell(name, args, scan):
    if "-c" not in args[:-1]:
        return []
    return classify_command(args[args.index("-c") + 1], scan.cwd, scan.staged, scan.changed)


def scoped(name, args, scan):
    if "--" not in args:
        return []
    return classify_command(shlex.join(args[args.index("--") + 1:]), scan.cwd, scan.staged, scan.changed)


def python_edits(texts, scan):
    return [("edit", f"python 쓰기 {target}") for text in texts for target in py_writes(text) if outside(target, scan)]


def python_run(name, args, scan):
    if "-c" in args:
        return python_edits(args[args.index("-c") + 1:][:1], scan)
    bodies, scan.bodies = scan.bodies, []
    return python_edits(bodies, scan) + ([("check", "python -m pytest")] if args[:2] == ["-m", "pytest"] else [])


def check_run(name, args, scan):
    if name == "herdr-check":
        run = not any(a in ("--status", "--status-of") for a in args)
        what = "herdr-check " + " ".join(args)
    elif name == "herdr-verify":
        run = not any(a in ("--status", "--cancel") for a in args) and any(not a.startswith("-") for a in args)
        what = "herdr-verify " + " ".join(args)
    elif name == "herdr-queue":
        run, what = args[:1] == ["run"], "herdr-queue run"
    else:
        subs = RUNNERS[name]
        first = next((a for a in args if not a.startswith("-")), "")
        run = (subs is None or first in subs) and not (name == "make" and first in ("-n", "--dry-run")) \
            and not (name == "docker" and first == "compose" and not set(args) & {"up", "build", "run", "exec"})
        what = " ".join([name] + args[:3])
    return [("check", what)] if run else []


def git_change(name, args, scan):
    a = git_subcommand(args)
    if not a:
        return []
    sub, rest = a[0], a[1:]
    if sub == "add":
        paths = [x for x in rest if not x.startswith("-")]
        scan.added += [x for x in paths if x not in (".", ":/")]
        if "." in paths or ":/" in paths or (not paths and set(rest) & {"-A", "--all", "-u", "--update"}):
            scan.added.append(ALL_FILES)
        return []
    if sub == "commit":
        if any(x == "--all" or re.fullmatch(r"-[a-zA-Z]*a[a-zA-Z]*", x) for x in rest):
            scan.added.append(ALL_FILES)
        files = scan.added + (scan.staged or [])
        if ALL_FILES in files:
            files = [f for f in files if f != ALL_FILES] + (scan.changed or [])
        bad = [f for f in files if allowed_path(f, scan.cwd) is False]
        return [("git", "git commit (상태 문서 밖: " + ", ".join(bad[:3]) + ")")] if bad else []
    if sub not in GIT_WRITE:
        return []
    reads = GIT_READ_SUB.get(sub)
    if reads is not None and (not rest or rest[0] in reads):
        return []
    if sub == "checkout" and rest and rest[0] in ("--help",):
        return []
    return [("git", "git " + " ".join([sub] + rest[:2]))]


def sed_files(args):
    """sed -i 가 고치는 파일. -e·-f로 준 스크립트가 없으면 첫 낱말이 스크립트다"""
    files, scripted, skip = [], False, False
    for x in args:
        if skip:
            skip = False
        elif x in ("-e", "-f", "--expression", "--file"):
            scripted = skip = True
        elif x and not x.startswith("-"):  # BSD sed -i '' 의 빈 백업 접미사는 파일이 아니다
            files.append(x)
    return files if scripted else files[1:]


def file_edits(name, args, scan):
    if name == "gofmt":
        return [("edit", "gofmt -w")] if "-w" in args else []
    words = [x for x in args if not x.startswith("-")]
    if name == "sed":
        if not any(x.startswith("-i") or x == "--in-place" for x in args):
            return []
        label, files = "sed -i", sed_files(args)
    elif name == "perl":
        if not any(re.match(r"^-\w*i", x) for x in args):
            return []
        label, files = "perl -i", words[1:]
    else:
        label, files = name, words[-1:] if name in ("cp", "mv", "install", "ln") else words
    return [("edit", f"{label} {f}") for f in files if outside(f, scan)]


# 명령 이름 → 그 명령에서 찾은 것을 내는 함수(이름, 인자, scan)
RULES = {
    "cd": change_dir, "bash": inner_shell, "sh": inner_shell, "zsh": inner_shell, "herdr-scope": scoped,
    "python": python_run, "python3": python_run, "git": git_change,
    **dict.fromkeys(("herdr-check", "herdr-verify", "herdr-queue", *RUNNERS), check_run),
    **dict.fromkeys(("sed", "perl", "gofmt", "tee", "cp", "mv", "rm", "truncate", "install", "ln"), file_edits),
}


def classify_command(cmd, cwd=None, staged=None, changed=None):
    """셸 명령 → [(종류, 내용)]. 종류: edit(범위 밖 쓰기), check(검사·테스트·빌드), git(병합·이력 변경).
    staged·changed: git commit 때 스테이징된 파일과 바뀐 모든 파일(hook만 안다). None이면(지난 기록) 같은 명령의
    git add에 적힌 경로만 보고, 전체를 넣는 커밋(add -A, commit -a)은 무엇이 들어갔는지 모르므로 세지 않는다."""
    body_cmd, bodies = strip_heredocs(cmd)
    try:
        toks = tokens_of(body_cmd)
    except ValueError:
        return []
    env = {"HOME": home()}
    for m in filter(None, map(ASSIGNMENT.match, toks)):
        env[m.group(1)] = expand(m.group(2), env)
    # 명령을 앞에서부터 읽으며 바뀌는 것: cd가 바꾸는 cwd, git add가 쌓는 added, 첫 python 명령이 가져가는 히어독 본문(bodies)
    scan = SimpleNamespace(cwd=cwd, env=env, bodies=bodies, added=[], staged=staged, changed=changed)
    found = []
    for seg in segments(toks):
        found += redirect_edits(seg, scan)
        name, args = command_of(seg)
        if name in RULES and not any(a in ("-h", "--help", "help") for a in args[:2]):
            found += RULES[name](name, args, scan)
    return found


def patch_files(text):
    return re.findall(r"\*\*\* (?:Update|Add|Delete) File: ([^\n\\]+)", text)


def classify_edit(tool, tool_input, cwd=None):
    """편집 도구 호출 → [(edit, 경로)]. Claude 편집 도구와 Codex apply_patch."""
    if tool in EDIT_TOOLS:
        paths = [tool_input.get("file_path") or tool_input.get("notebook_path") or ""]
    elif tool == "apply_patch":
        paths = patch_files(tool_input.get("command") or tool_input.get("input") or tool_input.get("patch") or "")
    else:
        return []
    return [("edit", p.strip()) for p in paths if allowed_path(p.strip(), cwd) is False]


def is_code_read(tool, tool_input):
    """코드 파일을 직접 읽었나(측정용, 막지 않는다)."""
    if tool == "Read":
        return bool(CODE_EXT.search(tool_input.get("file_path", "")))
    cmd = tool_input.get("command") if tool in ("Bash", "shell") else None
    if not isinstance(cmd, str):
        return False
    try:
        segs = list(segments(tokens_of(strip_heredocs(cmd)[0])))
    except ValueError:
        return False
    for seg in segs:
        if seg and os.path.basename(seg[0]) in ("cat", "sed", "head", "tail", "nl", "less", "bat") \
                and any(CODE_EXT.search(x) for x in seg[1:]):
            return True
    return False


HINT = {
    "edit": "Orchestrator는 작업 계획·상태판·결정 기록(docs/status/), 하네스 오류 기록(docs/harness-errors/), 세션 장부(~/.claude/herdr/)만 고친다. 코드·문서 수정은 [배정]으로 워커에게 맡긴다.",
    "check": "Orchestrator는 검사·테스트·빌드를 돌리지 않는다. 근거가 부족하면 같은 세션에 보완을 배정하고, 기록은 herdr-check --status-of <SHA>, herdr-verify --status <작업 ID>로 읽는다.",
    "git": "Orchestrator는 병합·rebase·push 같은 이력 변경을 하지 않는다(상태 문서 커밋만). 병합은 [병합]으로 워커에게 지시한다.",
}


def git_files(cwd, *args):
    try:
        out = subprocess.run(["git", *args], cwd=cwd or None, capture_output=True, text=True, timeout=5)
        return [f for f in out.stdout.splitlines() if f]
    except (OSError, subprocess.SubprocessError):
        return []


def guard_off():
    if os.environ.get("HERDR_ROLE_GUARD") is not None:
        return os.environ["HERDR_ROLE_GUARD"] == "0"
    return bool(herdr_lib.env_file_zero("HERDR_ROLE_GUARD"))


def merge_acts(cmd):
    """명령 → (git commit이 있나, [병합] 지시가 있나, 읽을 수 없는 hc send가 있나)"""
    commit = order = unreadable = False
    try:
        toks = tokens_of(strip_heredocs(cmd)[0])
    except ValueError:
        return False, False, False
    for seg in segments(toks):
        words = [w for w in seg if not ASSIGNMENT.match(w)] or [""]
        while words and os.path.basename(words[0]) in WRAPPERS:
            words = words[1:] or [""]
        name, args = os.path.basename(words[0]), words[1:]
        if name == "git":
            commit = commit or git_subcommand(args)[:1] == ["commit"]
        elif (name == "hc" and args[:1] == ["send"]) or name == "herdr-tell" or (name == "xargs" and "hc" in args):
            msgs = [x for x in args[1:] if not x.startswith("-")] if name != "xargs" else ["$"]
            order = order or any(x.lstrip().startswith("[병합]") for x in msgs)
            unreadable = unreadable or any("$" in x or "`" in x for x in msgs)
    return commit, order, unreadable


def merge_rule(cmd):
    """병합 방식이 막는 Orchestrator 명령 → 막는 이유, 없으면 None"""
    commit, order, unreadable = merge_acts(cmd)
    if not (commit or order or unreadable):
        return None
    mode = herdr_lib.merge_mode(herdr_lib.ENV_FILE, quiet=True, timeout=5)
    if mode is None:
        return "harness.env의 HERDR_MERGE_MODE가 모르는 값이라 커밋과 [병합] 지시를 막는다. auto·approve·user 중 하나로 고친다." \
            if (commit or order) else None
    if mode == "user" and commit:
        return "병합 방식이 user라 하네스는 기본 브랜치에 커밋하지 않는다. 상태 문서는 고치기만 하고 커밋은 사용자가 정한다."
    if mode == "approve" and order and "승인:" not in cmd:
        return "병합 방식이 approve라 [병합]에 \"승인: <사용자 승인 근거>\" 줄이 있어야 한다. 먼저 [승인요청]으로 사용자 승인을 받는다."
    if mode == "approve" and unreadable:
        return "병합 방식이 approve라 hc send의 메시지를 변수·명령 치환 없이 글로 적는다([병합]에 승인 줄이 있는지 봐야 한다)."
    return None


def main():
    if guard_off():
        return 0
    raw = sys.stdin.read()
    try:
        return judge(json.loads(raw))
    except Exception as e:
        # 고장 나면 지키던 동작(편집, 커밋·병합·이력 변경)만 막고 나머지는 통과시킨다. 고장은 보고함으로 하네스 원본에 알린다
        report_broken("role-guard", e, raw)
        if re.search(r'"tool_name"\s*:\s*"(%s)"' % "|".join(EDITING), raw) or \
                re.search(r"\bgit\b.*\b(commit|merge|rebase|push|reset|worktree)\b", raw):
            print("role-guard: hook이 고장 나 이 편집·git 변경을 확인하지 못했다. 고장은 하네스 보고함에 남겼다. "
                  "하네스가 고쳐질 때까지 워커에게 맡기고, 꼭 필요하면 [차단]으로 Commander에 올린다.", file=sys.stderr)
            return 2
        return 0


def judge(data):
    if not isinstance(data, dict):
        raise ValueError("입력이 JSON 객체가 아니다")
    tool = data.get("tool_name") or ""
    ti = data.get("tool_input") or {}
    cwd = data.get("cwd") or os.getcwd()
    found = classify_edit(tool, ti, cwd)
    if not found and tool not in EDITING:
        cmd = ti.get("command")
        if isinstance(cmd, list):
            cmd = " ".join(cmd)
        if isinstance(cmd, str) and cmd:
            staged = changed = None
            if re.search(r"\bgit\b.*\bcommit\b", cmd):
                staged = git_files(cwd, "diff", "--cached", "--name-only")
                changed = git_files(cwd, "ls-files", "--modified", "--others", "--exclude-standard") + staged
            found = classify_command(cmd, cwd, staged, changed=changed)
            if not found:
                why = merge_rule(cmd)
                if why:
                    print(f"role-guard: {why}", file=sys.stderr)
                    return 2
    if not found:
        return 0
    kind, what = found[0]
    print(f"role-guard: {what} — {HINT[kind]} 정말 필요하면 [차단]으로 Commander에 올린다.", file=sys.stderr)
    return 2


if __name__ == "__main__":
    sys.exit(main())
