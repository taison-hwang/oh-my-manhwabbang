#!/usr/bin/env python3
"""워커가 Claude Code이고 검증 도구도 claude일 때, 독립 검증을 Claude Code 내장 Agent(herdr-verifier)로 돌린다.

herdr-verify가 요청 파일(<handoff>/agent-verify/<요청 ID>.json)을 만들고 워커에 부를 방법을 알린다.
워커는 Agent 도구를 subagent_type "herdr-verifier", prompt "herdr-verify <요청 ID>" 한 줄로 부른다.

  pre   PreToolUse hook(Claude: Agent·Edit·Write·MultiEdit·NotebookEdit·Bash).
        Agent: 요청 ID를 확인하고 prompt·model·effort를 요청에 준비된 값으로 바꿔 넣는다(updatedInput).
        prompt가 그 한 줄이 아니거나(덧붙임), 모르는·이미 시작한·만료된 요청이거나, 서브에이전트 안에서 부르면 거부한다.
        주 세션(agent_id 없음)이 판정 기록·verdicts.tsv·요청·검증 worktree·서브에이전트 기록을 직접 쓰는 것을 막는다.
  stop  SubagentStop hook. herdr-verifier가 응답을 끝내면 마지막 메시지에서 판정 줄을 찾아 기록 파일과 verdicts.tsv 줄
        (도구 칸 claude-agent, 실제 모델·effort)을 만든다. 받은 프롬프트가 준비된 것과 다르면 ERROR. 마지막 메시지는
        hook 입력의 last_assistant_message, 없으면 서브에이전트 기록의 마지막 행동인 SubagentHandback 호출의 message
        (최종 보고), 그것도 아니면 기록의 마지막 글이다. 일반 글로 끝내며 판정 줄 없이 멈추면 닫지 않고 돌려보내고
        (decision block), INTERIM_STOPS_MAX번 돌려보낸 뒤에도 그러면 ERROR. 최종 보고에 판정 줄이 없으면 바로 ERROR.
  fail  PostToolUseFailure hook. 주 세션의 Agent 호출 실패가 요청의 세션·tool_use_id와 맞으면 ERROR 한 줄로 끝낸다.
  check <기록> <판정> <작업> <패치>   claude-agent 줄의 증거(요청·서브에이전트 기록·프롬프트 해시·마지막 메시지)가 맞으면 끝 코드 0.
  pending <요청 폴더> <역할> <작업> <패치> [원문 해시 [모델 effort]]   같은 역할·작업의 열린 요청을 표대로 정리하고
        "OPEN <ID>"(같은 패치·같은 [배정] 원문) 또는 "BUSY <ID>"(다른 패치·바뀐 원문이 실행 중)를 낸다. 실행 중인 요청의
        Agent 호출이 오류로 끝난 것이 주 세션 기록에 남아 있으면 ERROR 한 줄로 닫고 열린 요청으로 치지 않는다.
        모델·effort를 주면 OPEN으로 답하는 시작 전 요청의 값을 그것으로 바꾼다(설정을 바꾼 뒤 다시 부른 경우).
  reclaim <요청 파일> [dry]   herdr-clean: 검증 worktree를 지워도 되면 FREE, 쓰는 중이면 KEEP.

요청 상태 표 — 상태와 그것을 바꾸는 사건은 여기 한 곳에 적는다(README·정책 문서는 이 표를 가리킨다).
검증은 작성 세션이 전경에서 herdr-verify를 부르는 것으로만 시작한다(--bg도 같다). 스크립트는 세션에 검증 요청을 보내지 않고,
요청의 시작·종료를 기다리며 뒤에 남지 않는다(그래서 보내기·재알림·뒤에서 기다리기에 딸린 사건이 없다).
상태: pending(만들고 부르기 전) · running(PreToolUse에서 Agent 호출을 접수함) · done · expired · superseded. 뒤의 셋은 끝 상태로 다시 바뀌지 않는다.
running은 SubagentStart나 모델 응답을 보장하지 않는다. 호출 접수와 종료·실패는 별개 사건이다.
수명 = created + max_age(HERDR_VERIFY_TIMEOUT + HERDR_VERIFY_WAIT_MAX). 수명은 사용 기한이다: 지나도 저절로 바뀌지 않고,
그 요청을 다음에 다루는 사건(S-B·S-D·S-L·S-E·S-J)이 닫는다. "닫기"는 pending이면 줄 없이 expired, running이면 ERROR 기록·
verdicts.tsv 줄을 남기고 expired. 끝 상태가 되면 검증 worktree를 지운다(.herdr-owner가 그 요청일 때만).
모든 사건은 요청 폴더의 잠금(agent-verify/.lock, flock) 안에서 상태를 다시 읽고 판단해 바꾼다. 잠금을 풀고 나서 앞서 본 상태로
닫거나 지우지 않는다. 시험 이름(tests/smoke.sh)의 [S-x]가 칸이다.

  사건(누가)                                   pending                          running                          끝 상태
  S-A herdr-verify 새 요청(작업 잠금 안,         -                                -                                (없음→pending)
      그 작업의 열린 요청이 없을 때)
  S-B 맞는 Agent 호출(pre)                      수명 안: running, 바꿔 넣기       거부(이미 시작: 기다린다)          거부
                                               수명 밖: 닫기, 거부(다시 실행)
  S-C 다른 프롬프트·모르는 ID·서브에이전트 안(pre)  거부, 그대로                      거부, 그대로                      거부
  S-D 에이전트 종료(stop, 세션·tool_use_id 일치) -                                done: 판정 줄(수명 밖·프롬프트 다름·    무시
                                                                                 판정 줄 없는 최종 보고는 ERROR 줄)
  S-L 일반 글로 끝낸 판정 줄 없는 멈춤(stop,      -                                INTERIM_STOPS_MAX번까지: 그대로,     무시
      일치는 S-D와 같고 프롬프트가 맞음)                                             돌려보냄(block). 그 뒤·수명 밖:
                                                                                 done: ERROR 줄
  S-H Agent 호출 실패(fail, 세션·tool_use_id 일치) 무시                            done: ERROR 줄, 자기 worktree 정리   무시
  S-M herdr-verify 호출이 본 Agent 호출 오류      -                                수명 안: done: ERROR 줄, 자기         -
      (pending. 주 세션 기록에 그 tool_use_id의                                     worktree 정리 → S-A(패치·원문이
      tool_result가 is_error이거나 API 오류 문구)                                   같든 다르든. ERROR가 상한에 닿으면
                                                                                 만들지 않고 rc 7)
  S-E herdr-verify 재호출·같은 패치·같은 원문     수명 안: 그대로 → S-G(모델·effort는  수명 안: 그대로 → S-G(S-M이 아니면)  (새로 만든다: S-A)
      (pending)                                지금 설정으로 바꾼다)
                                               수명 밖: 닫기 → S-A               수명 밖: 닫기(ERROR, 수명 상한)
  S-F herdr-verify 호출·패치나 [배정] 원문이       superseded(줄 없음) → S-A         그대로, 보류 rc 7(S-M이 아니면. 줄   (S-A)
      바뀜(pending)                                                              없음. 그 판정은 --status --sha <앞 SHA>)
  S-G herdr-verify 안내(바꾸지 않음, --bg 같음)    Agent 부를 방법, rc 8             --status 안내, rc 8               그 판정을 알림(부르라고 않음)
  S-K herdr-verify --status(읽기만)             NONE                             NONE                             done의 판정(증거가 맞을 때만)
  S-J herdr-clean(reclaim)                     수명 안: KEEP. 밖: 닫기, FREE      수명 안: KEEP. 밖: 닫기, FREE     FREE
      (--dry-run이면 바꾸지 않고 수명 밖은 FREE)

불변식: 접수한 요청은 그 에이전트의 종료(S-D), 돌려보낸 뒤에도 판정 줄 없는 멈춤(S-L), 호출 실패(S-H·S-M), 수명 상한(S-E·S-J의 '수명 밖',
S-D·S-L의 수명 밖 종료)으로만 끝나고, 그때 verdicts.tsv에 판정 또는 ERROR 줄이 꼭 하나 남는다. SubagentStop은 에이전트가 자기 백그라운드
작업을 기다리며 응답을 끝낼 때도 오고 그 에이전트가 깨어나 끝나면 또 온다. 일반 글로 끝낸 멈춤은 둘을 가르는 입력이 없어, 판정 줄이
없으면(S-L) 요청과 검증 worktree를 그대로 두고 뒤에 온 판정 줄(S-D)을 기록한다. 최종 보고를 SubagentHandback 호출로 넘긴 멈춤은
실행이 끝난 것이라 판정 줄이 없으면 돌려보내지 않고 닫는다(S-D).
Claude Code 2.1.339에서 관찰(2026-12-12, 헤드리스 claude -p의 general-purpose 서브에이전트): 서브에이전트는 최종 보고를 글이 아니라
SubagentHandback 호출로 넘기고, 그렇게 끝난 SubagentStop 입력에는 last_assistant_message가 없으며, 그때의 decision block은 이어 가게
하지 못한다. 일반 글로 끝낸 멈춤에는 last_assistant_message가 오고 block이 먹힌다. 시작하지 않은 요청을 닫을 때는 줄을 남기지 않는다("횟수·오류에 세지 않음"). 패치나 원문이
바뀌면 앞의 시작 전 요청을 다시 쓰지 않는다(S-F). herdr-verify는 [배정] 원문을 작업 잠금을 쥔 뒤에 읽어(S-A·S-E·S-F), 잠금을 기다리는
사이 재배정되어도 옛 원문의 해시로 새 요청을 닫거나 옛 원문으로 요청을 만들지 않는다. 안내(S-G)는 그때의 상태 하나로 고른다. 다만 안내를 고른 뒤 다른 호출이
그 요청을 시작하거나 끝내면(전경 herdr-verify 둘이 겹쳐 같은 안내를 받고 한쪽이 먼저 부른 경우), 안내대로 한 다른 호출은 S-B로
거부되고 그 이유가 "이미 시작했다, 판정을 기다린다"·"끝났다, --status"다(판정은 하나만 남는다).
S-G를 뒤 실행(codex 실패로 넘어온 --bg 자식·[완료] 관문이 띄운 검증)이 만나면 pending·running이어도 Agent 호출문을 내지 않고
보류(rc 7, 줄 없음)로 전경 호출을 안내한다(Agent는 작성 세션만 부른다).

한계: 실패 이벤트(S-H)는 오지 않을 수 있다(root-auth 2026-12-05: API 사용 한도로 끝난 Agent의 요청이 running으로 남음). 그때는
주 세션 기록에 그 호출의 오류 결과나 실패 알림이 남아 있어야 닫고(S-M), 닫는 때는 그 역할·작업의 다음 herdr-verify 호출이다. 그것도
남지 않으면(세션 강제 종료, 돌려보낸 에이전트가 다시 멈추지 않음) 수명 상한 전에는 닫지 않는다. herdr-clean(S-J)은 주 세션 기록을
보지 않는다(새 검증을 막는 것은 S-M이 풀고, S-J에서는 worktree 하나가 수명까지 남을 뿐이다). herdr-verify --cancel은 잠금을 쥔
herdr-verify 프로세스를 끄는 것이라, 요청만 남기고 끝난 내장 Agent 검증에는 쓸 수 없다. last_assistant_message도, 기록의
SubagentHandback 호출도, 글도 없는 멈춤은 S-L로 가므로 돌려보내기가 먹히지 않으면 S-M이나 수명 상한까지 running이다.
판정 줄로 끝낸 글 뒤에 에이전트가 최종 보고를 따로 넘기면 증거 대조(check)는 그 최종 보고의 마지막 줄을 본다: 거기에 판정 줄이
없으면 기록된 판정이 --status에서 NONE이 된다. SubagentStart·StopFailure에는 tool_use_id가 없어
다른 요청의 실패로 추측해 닫지 않는다. 같은 OS 사용자가 hook을 끄거나 서브에이전트 기록까지 꾸미면 구분할 수 없다.
"""
import collections
import contextlib
import fcntl
import functools
import glob
import hashlib
import json
import os
import re
import shutil
import subprocess
import sys
import time

AGENT_TYPE = "herdr-verifier"
TOOL = "claude-agent"
ID_RE = re.compile(r"herdr-verify ([A-Za-z0-9._-]+)")
VERDICT_RE = re.compile(r"판정:\s*(PASS|ISSUES|BLOCKED)")
VERDICT_LINE = re.compile(r"[*_`\s]*판정:\s*(PASS|ISSUES|BLOCKED)[*_`\s.]*")  # 마지막 줄 전체가 판정 줄일 때만
EVIDENCE = "herdr-agent-evidence:"
ERROR_HEAD = "판정 없음(ERROR, 검증 횟수에 세지 않음)\n\n"
HANDBACK = "SubagentHandback"  # 서브에이전트가 최종 보고를 넘기는 도구. 이 호출이 그 실행을 끝낸다
API_ERROR = "Agent terminated early due to an API error"  # Claude Code가 API 오류(사용 한도 등)로 끝난 Agent의 결과 앞에 붙이는 문구
EDIT_TOOLS = {"Edit", "Write", "MultiEdit", "NotebookEdit"}
# 판정 줄 없는 멈춤을 돌려보내는 횟수. 첫 번째는 전경에서 기다리라는 지시를 처음 받는 것이고, 두 번째는 긴 대기열 대기를
# (Bash 한 번의 시간 제한 때문에) 여러 번 나눠 기다리다 한 번 더 놓친 경우를 받아 준다. 그 뒤는 지시를 따르지 않는 것으로 보고 닫는다
INTERIM_STOPS_MAX = 2
OPEN = ("pending", "running")
HANDOFF = os.path.join(os.path.expanduser("~"), ".claude", "herdr", "handoff")


def sha256(text):
    # 받은 프롬프트에 UTF-8로 쓸 수 없는 문자(단독 대리 문자)가 있어도 해시는 낸다. 바꿔 쓰면 다른 글이 같은 해시가 될 수 있어 그대로 넣는다
    return hashlib.sha256(text.strip().encode("utf-8", "surrogatepass")).hexdigest()


def text_file(path, mode):
    """기록·요청·판정 줄 파일과 검증 에이전트의 판정 파일·대화 기록을 여는 한 자리. 바깥에서 온 글(오류 문구, 에이전트의 메시지·판정 파일)에
    UTF-8로 쓰거나 읽을 수 없는 문자가 있어도 그 문자만 바꾸고 계속한다. 여기서 멈추면 요청이 수명 동안 running으로 남는다."""
    return open(path, mode, encoding="utf-8", errors="replace")


def load(path):
    try:
        with open(path, encoding="utf-8") as f:
            return json.load(f)
    except (OSError, ValueError):
        return None


def save(path, obj):
    tmp = f"{path}.tmp.{os.getpid()}"
    with text_file(tmp, "w") as f:
        json.dump(obj, f, ensure_ascii=False, indent=1)
    os.replace(tmp, path)


@contextlib.contextmanager
def locked(folder):
    """요청 폴더의 잠금. 상태를 읽고 바꾸는 일은 모두 이 안에서 한다(표 참조)."""
    os.makedirs(folder, exist_ok=True)
    with open(os.path.join(folder, ".lock"), "a") as f:
        fcntl.flock(f, fcntl.LOCK_EX)
        try:
            yield
        finally:
            fcntl.flock(f, fcntl.LOCK_UN)


def alive(r):
    return time.time() <= r.get("created", 0) + r.get("max_age", 0)


def request_files():
    proj = os.environ.get("HERDR_PROJECT")
    pattern = os.path.join(HANDOFF, proj if proj else "*", "agent-verify", "*.json")
    return glob.glob(pattern)


def find_request(rid):
    for p in request_files():
        if os.path.basename(p) == f"{rid}.json":
            return p
    return None


def deny(reason):
    print(json.dumps({"hookSpecificOutput": {"hookEventName": "PreToolUse", "permissionDecision": "deny",
                                             "permissionDecisionReason": f"herdr: {reason}"}}, ensure_ascii=False))
    sys.exit(0)


def protected_path(p):
    p = os.path.realpath(os.path.expanduser(p)) if p else ""
    if "/.claude/herdr/handoff/" in p and ("/verify/" in p or p.endswith("/verdicts.tsv") or "/agent-verify/" in p):
        return True
    if "/herdr/verify/" in p:  # 검증 전용 worktree(XDG_CACHE_HOME/herdr/verify/…)
        return True
    return "/.claude/projects/" in p and "/subagents/" in p


PROTECTED_CMD = re.compile(r"verdicts\.tsv|agent-verify|\.herdr-verdict|herdr/verify/|handoff/[^ ]*/verify/|/subagents/")
CALL_HOOK = re.compile(r"verify-agent\.py\S*\s+(pre|stop|fail|pending|reclaim)\b")  # 주 세션이 hook을 직접 불러 판정을 만드는 것
WRITERS = {"tee", "mv", "cp", "rm", "ln", "touch", "truncate", "dd", "install", "perl", "ruby", "node", "jq"}


@functools.lru_cache(maxsize=None)
def _role_guard():
    """명령 분해(heredoc 떼기, 따옴표를 아는 토큰 나누기)는 role-guard.py와 같은 것을 쓴다"""
    import importlib.util
    spec = importlib.util.spec_from_file_location("herdr_role_guard", os.path.join(os.path.dirname(os.path.abspath(__file__)), "role-guard.py"))
    mod = importlib.util.module_from_spec(spec)
    sys.dont_write_bytecode = True  # 설치된 프로젝트의 .agents/hooks에 __pycache__를 남기지 않는다
    spec.loader.exec_module(mod)
    return mod


def writes(cmd, depth=0):
    """셸 명령이 파일을 쓰는가. 따옴표 안 글자와 heredoc 본문(명령에 넘기는 글)은 명령으로 보지 않는다"""
    rg = _role_guard()
    try:
        toks = rg.tokens_of(rg.strip_heredocs(cmd)[0])
    except ValueError:
        return True  # 나누지 못하는 명령은 지키는 쪽으로 본다
    for seg in rg.segments(toks):
        for i, t in enumerate(seg):
            if t in rg.REDIRECTS and i + 1 < len(seg) and seg[i + 1] != "/dev/null" and not re.fullmatch(r"&?\d", seg[i + 1]):
                return True
        words = [w for w in seg if not re.match(r"^[A-Za-z_]\w*=", w)]
        while words and os.path.basename(words[0]) in rg.WRAPPERS:
            words = words[1:]
        if not words:
            continue
        name, args = os.path.basename(words[0]), words[1:]
        if name in WRITERS or re.fullmatch(r"python[0-9.]*", name):
            return True
        if name == "sed" and any(x.startswith("-i") or x == "--in-place" for x in args):
            return True
        if name in ("awk", "gawk") and "-i" in args:
            return True
        if name in ("bash", "sh", "zsh", "eval") and depth < 3:
            inner = args[args.index("-c") + 1:args.index("-c") + 2] if "-c" in args else (args if name == "eval" else [])
            if any(writes(x, depth + 1) for x in inner):
                return True
    return False


def start_request(path, d):
    """표 S-B. 잠금 안에서 부른다. 시작 전이고 수명 안인 요청이면 running으로 바꾼다.
    낸 값은 (요청, 거부 이유). 읽지 못한 요청은 (None, "")."""
    req = load(path)
    if not req:
        return None, ""
    if req.get("status") == "running":
        return req, "이미 시작한 검증 요청이다(같은 요청 안내를 두 번 받았을 수 있다). 다시 부르지 않고 판정을 기다린다: herdr-verify --status."
    if req.get("status") != "pending":
        return req, f"끝난 검증 요청이다(상태 {req.get('status')}). herdr-verify --status로 판정을 보거나 herdr-verify를 다시 실행한다."
    if not alive(req):
        close(path, req, "부르기 전에 요청 수명이 지났다")
        return req, "만료된 검증 요청이다. herdr-verify를 다시 실행한다."
    if sha256(req["prompt"]) != req.get("prompt_sha256"):
        return req, "요청 파일의 프롬프트가 만든 뒤 바뀌었다. herdr-verify를 다시 실행한다."
    req.update(status="running", tool_use_id=d.get("tool_use_id"), session_id=d.get("session_id"),
               main_transcript=d.get("transcript_path"), started=time.time())
    save(path, req)
    return req, ""


def pre_agent(d, ti):
    """표 S-B·S-C. 검증 요청 호출이면 접수하고 prompt·model·effort를 요청에 준비된 값으로 바꿔 넣는다."""
    prompt = (ti.get("prompt") or "").strip()
    m = ID_RE.fullmatch(prompt)
    if ti.get("subagent_type") != AGENT_TYPE:
        if ID_RE.match(prompt):
            deny(f"herdr-verify 요청은 subagent_type \"{AGENT_TYPE}\"로만 부른다.")
        return
    if "agent_id" in d:
        deny("서브에이전트 안에서 검증 에이전트를 부르지 않는다.")
    if not m:
        deny("prompt는 'herdr-verify <요청 ID>' 한 줄만 넘긴다. 설명·근거를 덧붙이지 않는다(작성자 맥락을 넘기지 않게). "
             "요청 ID는 herdr-verify가 알린 값이다.")
    path = find_request(m.group(1))
    req, why = None, ""
    if path:
        with locked(os.path.dirname(path)):
            req, why = start_request(path, d)
    if not req:
        deny(f"모르는 검증 요청이다: {m.group(1)}. herdr-verify를 다시 실행해 받은 ID를 쓴다.")
    if why:
        deny(why)
    new = {"subagent_type": AGENT_TYPE, "description": f"herdr 독립 검증 {req['task']} {req['sha'][:12]}",
           "prompt": req["prompt"], "model": req["model"], "effort": req["effort"], "run_in_background": False}
    print(json.dumps({"hookSpecificOutput": {"hookEventName": "PreToolUse", "permissionDecision": "allow",
                                             "permissionDecisionReason": f"herdr: 검증 요청 {req['id']}",
                                             "updatedInput": new}}, ensure_ascii=False))


def guard_writes(tool, ti):
    """판정 기록·verdicts.tsv·검증 요청·검증 worktree·서브에이전트 기록을 직접 쓰는 호출을 거부한다."""
    if tool in EDIT_TOOLS:
        if protected_path(ti.get("file_path") or ti.get("notebook_path") or ""):
            deny("판정 기록·verdicts.tsv·검증 요청·검증 worktree는 하네스와 검증 에이전트만 쓴다. 판정은 herdr-verify로 받는다.")
    elif tool == "Bash":
        cmd = ti.get("command") or ""
        if CALL_HOOK.search(cmd) or (PROTECTED_CMD.search(cmd) and writes(cmd)):
            deny("판정 기록·verdicts.tsv·검증 요청·검증 worktree는 하네스와 검증 에이전트만 쓴다(읽기만 한다). 판정은 herdr-verify로 받는다.")


def pre(d):
    tool, ti = d.get("tool_name"), d.get("tool_input") or {}
    if tool == "Agent":
        pre_agent(d, ti)
    elif not ("agent_id" in d and d.get("agent_type") == AGENT_TYPE):
        # 검증 에이전트는 검증 worktree에 기록을 쓴다. 다른 서브에이전트는 주 세션과 같이 막는다
        guard_writes(tool, ti)


Transcript = collections.namedtuple("Transcript", "first last model reported")


def transcript_messages(path):
    """서브에이전트 기록의 첫 사용자 메시지(first), 마지막 메시지(last), 마지막 assistant 모델(model), 최종 보고로 끝났는가(reported).
    마지막 assistant 행동이 SubagentHandback 호출이면 그 message(최종 보고)가 마지막 메시지고, 아니면 마지막 assistant 글이다."""
    first, last, model, report = None, "", "", None
    try:
        with text_file(path, "r") as f:
            for line in f:
                try:
                    d = json.loads(line)
                except ValueError:
                    continue
                msg = d.get("message") or {}
                c = msg.get("content")
                text = c if isinstance(c, str) else "".join(
                    x.get("text", "") for x in (c or []) if isinstance(x, dict) and x.get("type") == "text")
                if d.get("type") == "user" and first is None:
                    first = text
                elif d.get("type") == "assistant":
                    if text:
                        last, report = text, None
                    for x in c if isinstance(c, list) else []:
                        if isinstance(x, dict) and x.get("type") == "tool_use":
                            m = x["input"].get("message") if x.get("name") == HANDBACK and isinstance(x.get("input"), dict) else None
                            report = m if isinstance(m, str) else None
                    if msg.get("model") and not str(msg.get("model")).startswith("<"):
                        model = msg["model"]
    except OSError:
        return Transcript(None, "", "", False)
    return Transcript(first, last if report is None else report, model, report is not None)


def verdict_in(text):
    """마지막 메시지의 마지막 줄이 판정 줄이면 그 판정. 본문 중간의 인용·설명은 판정이 아니다."""
    lines = [x for x in (text or "").splitlines() if x.strip()]
    m = VERDICT_LINE.fullmatch(lines[-1]) if lines else None
    return m.group(1) if m else None


def append_tsv(req, result, model, effort, secs):
    tsv = os.path.join(os.path.dirname(os.path.dirname(req["record"])), "verdicts.tsv")
    head = "epoch\ttime\trole\ttask\tbase\tsha\tpatch\tresult\trecord\ttool\tmodel\teffort\tseconds\n"
    new = not os.path.exists(tsv) or os.path.getsize(tsv) == 0
    with text_file(tsv, "a") as f:
        if new:
            f.write(head)
        f.write("\t".join(str(x) for x in (int(time.time()), time.strftime("%Y-%m-%dT%H:%M:%S%z"), req["role"], req["task"],
                                         req["base"], req["sha"], req["patch"], result, req["record"], TOOL, model, effort,
                                         int(secs + 0.5))) + "\n")


def remove_worktree(req):
    wt = req.get("wt", "")
    try:
        with open(os.path.join(wt, ".herdr-owner"), encoding="utf-8") as f:
            if f.read().strip() != f"agent:{req['id']}":
                return  # 같은 경로를 다른 검증이 새로 만들었다
    except OSError:
        return
    if subprocess.run(["git", f"--git-dir={req['common']}", "worktree", "remove", "--force", wt],
                      capture_output=True).returncode != 0:
        shutil.rmtree(wt, ignore_errors=True)
    subprocess.run(["git", f"--git-dir={req['common']}", "worktree", "prune"], capture_output=True)


def subagent_transcript(path):
    """Claude Code가 남기는 서브에이전트 기록 자리(~/.claude/projects/<프로젝트>/<세션>/subagents/agent-<id>.jsonl)인지."""
    p = os.path.realpath(path) if path else ""
    root = os.path.realpath(os.path.join(os.path.expanduser("~"), ".claude", "projects")) + os.sep
    return p.startswith(root) and "/subagents/agent-" in p and p.endswith(".jsonl") and os.path.isfile(p)


def elapsed(req):
    return time.time() - req.get("started", time.time())


def record_error(req, text):
    """접수한 요청이 판정 없이 끝났다: ERROR 기록 파일과 verdicts.tsv 줄을 남긴다. 낸 값은 접수 뒤로 지난 초."""
    secs = elapsed(req)
    with text_file(req["record"], "w") as f:
        f.write(ERROR_HEAD + text)
    append_tsv(req, "ERROR", req["model"], req["effort"], secs)
    note_limit(text)
    return secs


def note_limit(text):
    """모델의 사용 한도로 끝났으면 적어 둔다: 다음 herdr-verify가 바로 아래 모델로 요청을 만든다. 적지 못해도 ERROR 기록은 남는다"""
    sys.dont_write_bytecode = True  # 설치된 프로젝트의 .agents/bin에 __pycache__를 남기지 않는다
    sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "bin"))
    try:
        import herdr_lib
        limited = herdr_lib.limited_model(text)
        if limited:
            herdr_lib.note_model_limit(limited)
    except (ImportError, OSError):
        pass


def settle(path, req, **changes):
    """잠금 안에서 부른다. 요청에 끝 상태를 적고 그 요청의 검증 worktree를 지운다. 판정·ERROR 줄은 이보다 먼저 남긴다."""
    req.update(**changes)
    save(path, req)
    remove_worktree(req)


def close(path, r, why):
    """잠금 안에서 부른다. pending은 줄 없이, running은 ERROR 줄을 남기고 expired."""
    if r.get("status") == "running":  # 에이전트를 띄웠는데 판정이 오지 않았다(수명 상한): 도구 원인이라 ERROR로 센다
        record_error(r, f"검증 에이전트를 띄웠지만 판정이 기록되지 않았다: {why}\n")
        settle(path, r, status="expired", finished=time.time(), why=why, result="ERROR")
    else:
        settle(path, r, status="expired", finished=time.time(), why=why)


def close_failed(path, req, why, details=""):
    """표 S-H·S-M. 잠금 안에서 부른다. 접수한 Agent 호출이 판정 없이 실패로 끝났다: ERROR 기록·줄을 남기고 done, 자기 worktree 정리."""
    secs = record_error(req, f"{why}\n" + (details + "\n" if details else "")
                        + f"\n요청: {req['id']}\n세션: {req.get('session_id')}\n도구 호출: {req.get('tool_use_id')}\n")
    settle(path, req, status="done", result="ERROR", seconds=int(secs + 0.5), finished=time.time(), why=why)


def fail(d):
    if d.get("hook_event_name") != "PostToolUseFailure" or d.get("tool_name") != "Agent" or d.get("agent_id"):
        return
    event, tuid = d["hook_event_name"], d.get("tool_use_id")
    if not tuid or not d.get("session_id"):
        return
    for path in request_files():
        with locked(os.path.dirname(path)):
            req = load(path)
            if not req or req.get("status") != "running" or req.get("tool_use_id") != tuid or req.get("session_id") != d["session_id"]:
                continue
            close_failed(path, req, f"{event}: {d.get('error') or '검증 Agent 호출 실패'}", str(d.get("error_details") or ""))
            return


def failed_notice(d, tuid):
    """주 세션 기록 한 줄이 그 호출의 실패 알림이면 그 내용, 아니면 None. 알림 글은 사람이 보낸 메시지에도 인용될 수 있어,
    Claude Code가 알림으로 전달했다고 표시한 줄(queued_command attachment의 commandMode·origin.kind가 task-notification)만 본다."""
    attachment = d.get("attachment")
    origin = attachment.get("origin") if isinstance(attachment, dict) else None
    note = attachment.get("prompt") if isinstance(origin, dict) else None
    if not (isinstance(note, str) and attachment.get("type") == "queued_command"
            and attachment.get("commandMode") == "task-notification" and origin.get("kind") == "task-notification"):
        return None
    for block in re.findall(r"<task-notification>(.*?)</task-notification>", note, re.S):
        call, status = (re.search(rf"<{tag}>(.*?)</{tag}>", block, re.S) for tag in ("tool-use-id", "status"))
        if call and status and call.group(1) == tuid and status.group(1) == "failed":
            summary = re.search(r"<summary>(.*?)</summary>", block, re.S)
            return (summary.group(1).strip() if summary else "") or "내용 없는 실패 알림(task-notification failed)"
    return None


def error_result(d, tuid):
    """주 세션 기록 한 줄에 그 호출의 결과(tool_result)가 있고 오류면 그 내용, 아니면 None."""
    message = d.get("message")
    content = message.get("content") if isinstance(message, dict) else None
    for x in content if isinstance(content, list) else []:
        if not isinstance(x, dict) or x.get("type") != "tool_result" or x.get("tool_use_id") != tuid:
            continue
        body = x.get("content")
        text = body if isinstance(body, str) else "".join(
            y["text"] for y in (body if isinstance(body, list) else [])
            if isinstance(y, dict) and y.get("type") == "text" and isinstance(y.get("text"), str))
        if x.get("is_error") is True or text.lstrip().startswith(API_ERROR):
            return text.strip() or "내용 없는 오류 결과(is_error)"
    return None


def call_error(req):
    """주 세션 기록에 남은 그 Agent 호출의 결과(tool_result)가 오류이거나, 그 호출의 실패 알림(task-notification, status failed)이
    있으면 그 내용. 결과가 없거나 오류가 아니거나(정상 결과, 에이전트가 자기 백그라운드 작업을 기다린다는 중간 안내) 기록을 읽지
    못하면 빈 값. 기록은 Claude Code가 쓰는 파일이라 꼴을 믿지 않는다: 기대한 꼴이 아닌 줄·조각은 건너뛴다.
    Claude Code 2.1.332의 실제 기록(2026-11-30 kms-ingest, 사용 한도 429)에서는 Agent 호출이 띄웠다는 결과만 돌려주고 실패는
    알림으로 남았다."""
    tuid, path = req.get("tool_use_id"), req.get("main_transcript")
    if not isinstance(tuid, str) or not tuid or not isinstance(path, str):
        return ""
    try:
        with open(path, "rb") as f:
            for line in f:
                if tuid.encode("utf-8") not in line:  # 주 세션 기록은 수십 MB일 수 있어 그 호출이 든 줄만 JSON으로 푼다
                    continue
                try:
                    d = json.loads(line)
                except (ValueError, RecursionError):
                    continue
                if not isinstance(d, dict):
                    continue
                found = failed_notice(d, tuid) or error_result(d, tuid)
                if found:
                    return found
    except (OSError, ValueError):
        return ""
    return ""


def stop(d):
    if d.get("agent_type") != AGENT_TYPE:
        return
    atp = d.get("agent_transcript_path") or ""
    if not subagent_transcript(atp):
        return
    meta = load(re.sub(r"\.jsonl$", "", atp) + ".meta.json") or {}
    tuid = meta.get("toolUseId")
    if not tuid or not d.get("session_id"):
        return
    for p in request_files():
        r = load(p)
        if r and r.get("tool_use_id") == tuid and r.get("session_id") == d["session_id"]:
            with locked(os.path.dirname(p)):  # 표 S-D: 잠금 안에서 다시 읽고 running일 때만 끝낸다
                r = load(p)
                if r and r.get("status") == "running" and r.get("tool_use_id") == tuid and r.get("session_id") == d["session_id"]:
                    finish_stop(d, meta, p, r)
            return
    # herdr-verify가 만들지 않은 호출이거나, 수명 상한으로 이미 닫힌 뒤 끝났다


def send_back(path, req, last):
    """표 S-L. 잠금 안에서 부른다. 요청과 검증 worktree를 그대로 두고 에이전트가 계속 일하게 한다."""
    n = req.get("interim_stops", 0) + 1
    req.update(interim_stops=n, interim_at=time.time(), interim_message=last)
    save(path, req)
    print(json.dumps({"decision": "block", "reason": (
        f"herdr: 마지막 줄에 판정 줄 없이 멈췄다({n}번째. {INTERIM_STOPS_MAX}번을 넘기면 ERROR로 닫는다). 검증은 아직 끝나지 않았다. "
        "백그라운드로 넣은 실행(herdr-queue 등)은 전경에서 끝까지 기다린다. 한 번의 Bash가 시간 제한에 걸리면 다시 불러 이어 기다린다. "
        "기다리는 동안 응답을 끝내지 않는다. 더 진행할 수 없으면 이유를 적고 마지막 줄에 \"판정: BLOCKED\"를 남기고 끝낸다. "
        "끝낼 때 최종 보고(SubagentHandback으로 넘기면 그 message)의 마지막 줄은 판정 줄(판정: PASS, 판정: ISSUES, 판정: BLOCKED 중 하나)이다.")}, ensure_ascii=False))


def judge(req, t, last, agent_type):
    """표 S-D·S-L. 멈춘 검증 에이전트의 (판정, ERROR 이유). 둘 다 없으면 판정 줄 없는 멈춤이라 돌려보낼 차례다."""
    result = verdict_in(last)
    if t.first is None or sha256(t.first) != req["prompt_sha256"]:
        return None, "검증 에이전트가 받은 프롬프트가 준비된 것과 다르다(서브에이전트 기록의 첫 메시지)."
    if agent_type != AGENT_TYPE:
        return None, f"서브에이전트 종류가 {AGENT_TYPE}가 아니다."
    if not result:
        # 최종 보고를 넘긴 실행은 끝났다: 돌려보내도 이어 가지 않는다(Claude Code 2.1.339에서 관찰)
        if not t.reported and alive(req) and req.get("interim_stops", 0) < INTERIM_STOPS_MAX:
            return None, ""
        return None, "검증 에이전트가 마지막 메시지의 마지막 줄에 판정 줄을 남기지 않았다."
    if not alive(req):
        return None, (f"요청 수명(만든 때부터 {int(req.get('max_age', 0))}초, HERDR_VERIFY_TIMEOUT + HERDR_VERIFY_WAIT_MAX)을 "
                      "넘겨 끝나 판정을 채택하지 않았다.")
    return result, ""


def finish_stop(d, meta, path, req):
    """표 S-D·S-L. 잠금 안에서 부른다. 세션·tool_use_id가 맞는 running 요청에 판정 또는 ERROR를 남기거나 돌려보낸다."""
    atp = d["agent_transcript_path"]
    t = transcript_messages(atp)
    last = d.get("last_assistant_message") or t.last
    result, why = judge(req, t, last, meta.get("agentType"))
    if not result and last.startswith("You've hit your"):
        note_limit(last)
    if not result and not why:
        send_back(path, req, last)
        return
    model = t.model or meta.get("model") or req["model"]
    effort = meta.get("effort") or req["effort"]
    secs = elapsed(req)
    body = ""
    try:
        with text_file(req["out_file"], "r") as f:
            body = f.read()
    except OSError:
        pass
    final = result or "ERROR"
    with text_file(req["record"], "w") as f:
        if not result:
            f.write(f"{ERROR_HEAD}{why}\n\n")
        elif not VERDICT_RE.match(body.lstrip()):
            f.write(f"판정: {result}\n\n")
        if body:
            f.write(body.rstrip("\n") + "\n\n")
        f.write("--- 검증 에이전트의 마지막 메시지\n" + (last or "(없음)").rstrip("\n") + "\n\n")
        if req.get("prior"):
            f.write(f"--- 앞서 codex가 판정 없이 끝나 내장 Agent로 다시 돌렸다. codex 기록: {req['prior']}\n\n")
        f.write(f"--- 하네스 기록(내장 Agent {AGENT_TYPE}, {model}/{effort}, {int(secs + 0.5)}초)\n")
        f.write(EVIDENCE + " " + json.dumps({"request": req["id"], "agent": d.get("agent_id", ""),
                                             "tool_use_id": req["tool_use_id"],
                                             "result": final, "task": req["task"], "patch": req["patch"],
                                             "prompt_sha256": req["prompt_sha256"], "transcript": atp},
                                            ensure_ascii=False) + "\n")
    append_tsv(req, final, model, effort, secs)
    settle(path, req, status="done", result=final, agent_id=d.get("agent_id"), transcript=atp, model_used=model,
           effort_used=effort, seconds=int(secs + 0.5), finished=time.time())


def check(record, result, task, patch):
    """claude-agent 판정 줄의 증거가 맞는지(그 작업·패치의 요청에서 나온 판정인지). 맞으면 0."""
    try:
        with open(record, encoding="utf-8") as f:
            lines = [x for x in f.read().splitlines() if x.startswith(EVIDENCE)]
    except OSError:
        return 1
    if not lines:
        return 1
    raw = lines[-1][len(EVIDENCE):].strip()
    try:
        ev = json.loads(raw)
    except ValueError:  # 앞 판(1c0edb6)의 "키=값 … transcript=<경로>" 형식. 경로에 공백이 있을 수 있어 transcript는 줄 끝까지
        head, _, tr = raw.partition(" transcript=")
        ev = dict(kv.split("=", 1) for kv in head.split() if "=" in kv)
        ev["transcript"] = tr
        ev.setdefault("task", task)  # 앞 판에는 작업·패치가 없다. 아래에서 요청 원본과 대조한다
        ev.setdefault("patch", patch)
    if not isinstance(ev, dict):
        return 1
    rid = str(ev.get("request", ""))
    path = find_request(rid) if ID_RE.fullmatch(f"herdr-verify {rid}") else None
    req = load(path) if path else None
    if not req or req.get("status") != "done" or req.get("result") != result or ev.get("result") != result:
        return 1
    if req.get("task") != task or req.get("patch") != patch or ev.get("task") != task or ev.get("patch") != patch:
        return 1
    if os.path.realpath(req.get("record", "")) != os.path.realpath(record) or req.get("tool_use_id") != ev.get("tool_use_id"):
        return 1
    if sha256(req["prompt"]) != req.get("prompt_sha256") or ev.get("prompt_sha256") != req["prompt_sha256"]:
        return 1
    atp = req.get("transcript", "")
    if not subagent_transcript(atp):
        return 1
    meta = load(re.sub(r"\.jsonl$", "", atp) + ".meta.json") or {}
    if atp != ev.get("transcript") or meta.get("agentType") != AGENT_TYPE or meta.get("toolUseId") != req.get("tool_use_id"):
        return 1
    t = transcript_messages(atp)
    if t.first is None or sha256(t.first) != req["prompt_sha256"] or verdict_in(t.last) != result:
        return 1
    return 0


def pending(folder, role, task, patch, spec="", model="", effort=""):
    """표 S-E·S-F·S-M: 같은 역할·작업의 열린 요청을 잠금 안에서 정리한다. 같은 패치·같은 [배정] 원문(spec 해시)이면 OPEN <ID>,
    다른 패치나 바뀐 원문의 요청이 실행 중이면 BUSY <ID>. Agent 호출이 오류로 끝난 실행 중 요청은 닫고 둘 다 내지 않는다."""
    reopened, busy = [], []  # 요청의 id가 null로 깨져 있어도 "찾았다"와 구별되게 목록으로 든다
    with locked(folder):
        for p in sorted(glob.glob(os.path.join(folder, "*.json")), key=os.path.getmtime):
            r = load(p)
            if not r or r.get("role") != role or r.get("task") != task or r.get("status") not in OPEN:
                continue
            running = r.get("status") == "running"
            same = r.get("patch") == patch and (not spec or r.get("spec_sha256") == spec)
            err = call_error(r) if running and alive(r) else ""
            if not alive(r):
                close(p, r, "검증 요청 수명(실행·대기 상한)이 지났다")
            elif err:  # 표 S-M
                close_failed(p, r, f"주 세션 기록에 남은 Agent 호출 결과가 오류다(실패 이벤트는 오지 않았다): {err}")
                print(f"앞 검증 요청 {r['id']}은 Agent 호출이 오류로 끝나 ERROR로 닫았다(기록 {r['record']}).", file=sys.stderr)
            elif same and not reopened:
                if model and not running and (r.get("model"), r.get("effort")) != (model, effort):
                    r.update(model=model, effort=effort)
                    save(p, r)
                reopened.append(r["id"])
            elif running:  # 시작한 요청은 다른 호출이 닫지 않는다(그 에이전트의 판정을 기다린다)
                busy.append(r["id"])
            else:
                settle(p, r, status="superseded", finished=time.time())
    if reopened:
        print(f"OPEN {reopened[0]}")
    elif busy:
        print(f"BUSY {busy[-1]}")


def reclaim(path, dry=""):
    """표 S-J(herdr-clean): 열린 요청이 수명 안이면 KEEP. 아니면(수명 밖은 닫고) FREE."""
    with locked(os.path.dirname(path)):
        r = load(path)
        if r and r.get("status") in OPEN:
            if alive(r):
                print("KEEP")
                return
            if not dry:
                close(path, r, "검증 요청 수명(실행·대기 상한)이 지났다(herdr-clean)")
        print("FREE")


def main():
    cmd = sys.argv[1] if len(sys.argv) > 1 else ""
    handlers = {"pre": pre, "stop": stop, "fail": fail}
    if cmd in handlers:
        try:
            d = json.load(sys.stdin)
        except ValueError:
            return 0
        try:
            handlers[cmd](d)
        except SystemExit:
            raise
        except Exception as e:  # hook 오류로 워커의 다른 도구 호출을 막지 않는다. 검증 요청이면 판정이 오지 않아 수명 상한에서 ERROR로 닫힌다
            print(f"herdr verify-agent {cmd}: {e}", file=sys.stderr)
        return 0
    if cmd == "check" and len(sys.argv) == 6:
        return check(*sys.argv[2:])
    if cmd == "pending" and len(sys.argv) in (6, 7, 9):
        pending(*sys.argv[2:])
        return 0
    if cmd == "reclaim" and len(sys.argv) in (3, 4):
        reclaim(*sys.argv[2:])
        return 0
    print(__doc__, file=sys.stderr)
    return 2


if __name__ == "__main__":
    sys.exit(main())
