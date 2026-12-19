#!/usr/bin/env python3
# 셸 명령 직전(PreToolUse) 되풀이된 함정을 막는다. 막으면 끝 코드 2와 stderr로 고치는 방법을 돌려준다.
# 규칙 문구로는 막지 못한 것만 담는다(jobtailor 워커 세션 측정, docs/dreaming/measurement.md).
#   zsh에서 따옴표 없는 '='로 시작하는 낱말(echo ====, [ a == b ]): zsh가 명령 경로로 바꾸려다 "not found"로 실패.
#     Claude Code에는 막지 않고 '\='로 고친 명령(updatedInput)을 돌려준다. permissionDecision을 주지 않아 권한 판단은 고친
#     명령으로 그대로 돈다. Codex는 updatedInput에 allow를 함께 요구해 승인을 건너뛰므로, Codex와 어느 쪽인지 모르는 입력은 막는다
#   timeout으로 감싼 herdr-report: 관문 검사 도중 죽어 보고가 가지 않는다
#   백그라운드 herdr-report(도구의 run_in_background, 끝의 &): 보고 시각이 다음 턴으로 밀려 Stop hook이 미보고로 본다
#   커밋 검사 건너뛰기(core.hooksPath=/dev/null, --no-verify, commit -n. push의 -n은 dry-run이라 막지 않는다)
#   git merge·rebase 출력을 파이프로 넘긴 뒤 &&로 잇기: 파이프가 실패를 가려 다음 단계가 이어진다
#   화면 평문(herdr pane read, --json 없는 hc read)을 jq로 파싱: 평문이라 jq가 실패한다(ohmystock Commander 2026-11-21)
#   하네스 세션(HERDR_PROJECT)이 무거운 명령(브라우저 e2e, 전체 테스트·빌드)을 herdr-queue 밖에서 실행: 대기열과 메모리 가드를
#     거치지 않아 여러 세션의 실행이 겹치고 OOM으로 세션·GNOME이 함께 죽는다(2026-11-29~30 oomd 기록 9건). 실행할 스크립트
#     파일(bash x.sh, ./x.sh)의 본문도 본다. HERDR_HEAVY_GUARD=0(환경 또는 harness.env)이면 보지 않는다
# 따옴표 안 글자와 히어독 본문은 보지 않는다. 명령을 읽지 못하면 막지 않는다.
# 이름은 설치된 프로젝트의 hook 설정이 부르는 경로라 .sh를 그대로 둔다.
import json
import os
import re
import sys

sys.dont_write_bytecode = True
sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "bin"))
import herdr_lib as h  # noqa: E402

h.shell_stdio()

HERE = os.path.dirname(os.path.abspath(__file__))
SP = " \t\r\f\v"


def ere(p):
    """grep -E 식의 문자 부류를 Python 식으로(줄 단위로 맞추므로 공백에 줄바꿈은 넣지 않는다)"""
    return re.compile(p.replace("[[:space:]]", "[" + SP + "]").replace("[:space:]", SP).replace("[:alnum:]_", r"\w"))


ZSH_EQ = ere(r"(^|[[:space:];|&(])=[^[:space:]]")
TIMEOUT = ere(r"(^|[^[:alnum:]_-])timeout[[:space:]][^;|&]*herdr-report")
BG = ere(r"herdr-report[^;|&]*[^>&]&([^&>]|$)")
SKIP_HOOKS = ere(r"core\.hooksPath=/dev/null|git[[:space:]][^;|&]*(commit|push)[^;|&]*[[:space:]]--no-verify|"
                 r"git([[:space:]]+(-[Cc][[:space:]]+[^[:space:]]+|--[a-z][^[:space:]]*))*[[:space:]]+commit[[:space:]]"
                 r"([^;|&]*[[:space:]])?-[aeiopqsvz]*n[a-zA-Z]*([[:space:]]|$)")
MERGE_PIPE = ere(r"git[[:space:]]+(-C[[:space:]]+[^[:space:]]+[[:space:]]+)?(merge|rebase)([[:space:]]([^;&|]|>&[0-9])*)?"
                 r"\|[^|;&][^;&|]*&&")
# 이 구문 안에서는 plain_map이 따옴표·괄호의 짝을 셸처럼 읽지 못한다("$(echo " =a ")", ${(j: =:)a}, (( (1) == 1 )), =(cmd)).
# 고치면 뜻이 바뀌거나 문법 오류가 나므로, 명령 어디에든 있으면 고치지 않고 막는다
NO_FIX = re.compile(r"\$\(|`|\$\{|\(\(|\[\[|=\(")
READ_JQ = ere(r"(herdr[[:space:]]+pane|hc)[[:space:]]+read([^;&|]|>&[0-9])*\|[[:space:]]*jq")
# 무거운 명령: 브라우저를 띄우는 e2e, 경로를 고르지 않은 전체 테스트, 전체 빌드·검사. 몇 개 파일만 고른 집중 실행은 통과한다
OPTS = r"([[:space:]]+(-[^[:space:];&|]+|[0-9]*>&?[^[:space:];&|]*))*[[:space:]]*($|[;&|)])"
HEAVY = ere(r"(^|[^[:alnum:]_.-])(playwright[[:space:]]+test|go[[:space:]]+test[^;&|]*(\./\.\.\.|[[:space:]]-race)|"
            r"(npm|pnpm|yarn|bun)[[:space:]]+(run[[:space:]]+)?(test|e2e|build)" + OPTS + "|"
            r"make[[:space:]]+([^;&|]*[[:space:]])?(check|test|e2e|build)([[:space:]]|$|[;&|)])|"
            r"flutter[[:space:]]+test" + OPTS + r"|vitest([[:space:]]+run)?" + OPTS + r"|gradlew?[[:space:]])")
PW_LIST = ere(r"playwright[[:space:]]+test[^;&|]*--list[^;&|]*")
SCRIPT = ere(r"((^|[[:space:];&|(])(ba|z)?sh[[:space:]]+|(^|[[:space:];&|(])\./)[^[:space:];&|)]+\.sh")
SCRIPT_HEAD = ere(r"^[[:space:];&|(]*((ba|z)?sh[[:space:]]+)?")


def plain_of(cmd):
    o = plain_map(cmd)[0]
    o = re.sub(r"\$?\(\([^)]*\)\)", "", o)
    return re.sub(r"\[\[[^\]]*\]\]", "", o).rstrip("\n")


def plain_map(cmd):
    """(평문, 평문 각 글자의 원래 명령 위치). 평문은 아래처럼 만들고 $(( ))·[[ ]]는 아직 지우지 않는다.
    히어독이 있으면 그 줄 뒤는 보지 않는다. 따옴표 구간은 한 글자(_)로, 주석은 지운다(구간을 통째로 지우면 git -C "$wt" commit의
    commit이 -C의 인자로 보인다). 명령 전체를 셸처럼 한 글자씩 읽는다: 줄마다 지우면 여러 줄에 걸친 '…' 안의 글자(awk의 $1 == "x")가
    밖으로 보이고, 정규식으로 한 번에 지우면 주석·\\' 의 짝 없는 작은따옴표가 다음 줄의 따옴표와 짝을 이뤄 명령을 가린다"""
    lines = []
    for line in cmd.split("\n"):
        lines.append(line)
        if "<<" in line:
            break
    s = "\n".join(lines) + "\n"
    o, at, i, prev, n = [], [], 0, " ", len(s)
    while i < n:
        c = s[i]
        if c == "\\":
            o.append("_")
            at.append(i)
            i += 2
            prev = "_"
            continue
        if c == "'":
            at.append(i)
            if prev == "$":
                i += 1
                while i < n:
                    if s[i] == "\\":
                        i += 2
                        continue
                    if s[i] == "'":
                        break
                    i += 1
            else:
                j = s.find("'", i + 1)
                i = n if j < 0 else j
            i += 1
            o.append("_")
            prev = "_"
            continue
        if c == '"':
            at.append(i)
            i += 1
            while i < n:
                if s[i] == "\\":
                    i += 2
                    continue
                if s[i] == '"':
                    break
                i += 1
            i += 1
            o.append("_")
            prev = "_"
            continue
        if c == "#" and prev in " \t\n\r\f\v;&|(":
            j = s.find("\n", i)
            i = n if j < 0 else j
            continue
        o.append(c)
        at.append(i)
        prev = c
        i += 1
    return "".join(o), at


def zsh_eq_fixed(cmd):
    """따옴표 밖에서 '='로 시작하는 낱말의 첫 '=' 앞에 \\를 넣은 명령. zsh·bash 모두 그 낱말을 글자 그대로 읽는다.
    NO_FIX 구문이 없는 명령에만 쓴다(그 구문이 없으면 plain_map의 따옴표 구간이 셸과 같다)"""
    t, at = plain_map(cmd)
    hits, start = set(), 0
    for line in t.split("\n"):
        for m in ZSH_EQ.finditer(line):
            hits.add(at[start + m.start() + len(m.group(1))])
        start += len(line) + 1
    for k in sorted(hits, reverse=True):
        cmd = cmd[:k] + "\\" + cmd[k:]
    return cmd


def from_claude(d):
    """Codex 입력에는 turn_id가 있고 기록이 ~/.codex 아래다. 어느 쪽인지 모르면 Claude로 보지 않는다"""
    return "turn_id" not in d and "/.claude/" in h.jq_text(d.get("transcript_path"))


def any_line(rx, text):
    return any(rx.search(line) for line in text.split("\n"))


def is_heavy(text):
    """목록 조회(--list)는 브라우저를 띄우지 않는다"""
    return any(HEAVY.search(PW_LIST.sub("", line)) for line in text.split("\n"))


def deny(msg):
    # 표준 오류를 쓰지 못해도 막는다. 끝 코드가 2가 아니면 Claude Code가 명령을 그대로 실행한다
    with h.external():
        sys.stderr.write("bash-guard: %s\n" % msg)
    sys.exit(2)


def heavy_guard_on():
    if not os.environ.get("HERDR_PROJECT"):
        return False
    if os.environ.get("HERDR_HEAVY_GUARD"):
        return os.environ["HERDR_HEAVY_GUARD"] != "0"
    try:
        with open(os.path.join(HERE, "..", "harness.env"), encoding="utf-8", errors="replace") as f:
            return not any(re.match(r"^HERDR_HEAVY_GUARD=['\"]?0['\"]?[" + SP + "]*$", x.rstrip("\n")) for x in f)
    except OSError:
        return True


def main():
    d = h.hook_input()
    # Codex는 셸 도구 이름을 확인하지 못해 matcher 없이 등록한다. patch 본문은 명령이 아니다.
    if h.jq_text(d.get("tool_name")) in ("apply_patch", "Edit", "Write", "MultiEdit", "NotebookEdit"):
        return
    ti = d.get("tool_input") if isinstance(d.get("tool_input"), dict) else {}
    cmd = h.jq_join(ti.get("command"), " ")
    if not cmd:
        return
    bg = h.jq_text(h.jq_alt(ti.get("run_in_background"), False)) == "true"
    plain = plain_of(cmd)

    fixed = None
    if os.path.basename(os.environ.get("SHELL", "")) == "zsh" and any_line(ZSH_EQ, plain):
        if from_claude(d) and isinstance(ti.get("command"), str) and not NO_FIX.search(cmd):
            fixed = zsh_eq_fixed(cmd)
        if fixed is None:
            deny("zsh는 따옴표 없이 '='로 시작하는 낱말(예: echo ====, [ \"$a\" == b ])을 명령 경로로 바꾸려다 실패한다. 구분선은 따옴표로 "
                 "감싸고(echo '===='), 비교는 [ \"$a\" = b ] 또는 [[ $a == b ]]를 쓴다.")
    if any_line(TIMEOUT, plain):
        deny("herdr-report를 timeout으로 감싸지 않는다. 관문 검사 도중 죽으면 보고가 가지 않는다. 검사가 오래 걸리면 "
             "herdr-report --bg \"[완료] …\"를 쓴다(곧바로 돌아온다).")
    if "herdr-report" in plain and (bg or any_line(BG, plain)):
        deny("herdr-report를 백그라운드로 돌리지 않는다. 보고 시각이 다음 턴으로 밀려 Stop hook이 보고 없는 턴으로 본다. 앞에서 실행하고, "
             "검사가 오래 걸리면 herdr-report --bg \"[완료] …\"를 쓴다.")
    if any_line(SKIP_HOOKS, plain):
        deny("커밋 검사(pre-commit 등)를 건너뛰지 않는다. 중간(WIP) 커밋이라도 검사를 통과시킨다. 실패 테스트만 따로 커밋하지 말고 고친 "
             "코드와 함께 커밋한다. 검사가 틀렸다고 보면 [차단]으로 올린다.")
    if any_line(MERGE_PIPE, plain):
        deny("git merge·rebase 출력을 파이프(| tail 등)로 넘긴 뒤 &&로 잇지 않는다. 파이프의 끝 코드는 tail의 것이라 병합이 실패해도 "
             "다음 단계가 돈다. 병합을 따로 실행하고 끝 코드를 본 뒤 잇는다.")
    if any("--json" not in m.group(0) for line in plain.split("\n") for m in READ_JQ.finditer(line)):
        deny("화면 읽기(herdr pane read, hc read)는 평문을 낸다. jq로 파싱하지 않는다. 구조화된 값이 필요하면 hc read --json, "
             "hc get <t> --json, herdr pane get·process-info --pane <ID>(JSON)를 쓴다. 인자와 출력 형식은 <명령> --help로 확인한다.")

    if heavy_guard_on() and "herdr-queue" not in plain:
        hit = ""
        if is_heavy(plain):
            hit = "이 명령"
        else:
            cwd = h.jq_text(d.get("cwd"))
            scripts = [SCRIPT_HEAD.sub("", m.group(0), count=1) for line in plain.split("\n") for m in SCRIPT.finditer(line)]
            for s in scripts:
                if not s.startswith("/"):
                    s = (cwd or h.pwd()) + "/" + s
                if not os.path.isfile(s):
                    continue
                try:
                    with open(s, encoding="utf-8", errors="replace") as f:
                        body = "\n".join(line.rstrip("\n").split("#")[0] for _, line in zip(range(300), f))
                except OSError:
                    continue
                if "herdr-queue" in body:
                    continue
                if is_heavy(body):
                    hit = "스크립트 " + os.path.basename(s)
                    break
        if hit:
            deny(hit + "은(는) 무거운 실행(브라우저 e2e, 전체 테스트·빌드·검사)이다. 공용 대기열로 돌린다: herdr-queue run --role "
                 "\"${HERDR_ROLE:-$HERDR_PROJECT-verify}\" -- <명령>. 대기열 밖에서 돌리면 같은 기계의 다른 세션 실행과 겹쳐 메모리 부족으로 "
                 "세션들이 함께 죽는다. 몇 개 파일만 고른 집중 실행(vitest run <경로>, go test ./pkg -run X, flutter test <파일>)은 "
                 "그대로 돌려도 된다.")

    if fixed is not None:
        update = dict(ti, command=fixed)
        with h.external():
            sys.stdout.write(json.dumps({"hookSpecificOutput": {
                "hookEventName": "PreToolUse", "updatedInput": update,
                "additionalContext": "bash-guard: zsh가 명령 경로로 바꾸려다 실패하는 따옴표 없는 '=' 낱말을 \\=로 고쳐 실행했다. "
                                     "다음부터 구분선은 따옴표로 감싸고(echo '===='), 비교는 [ \"$a\" = b ]를 쓴다."}},
                ensure_ascii=False) + "\n")


if __name__ == "__main__":
    try:
        main()
    except Exception:  # 명령을 읽지 못하면 막지 않는다
        pass
    sys.exit(0)
