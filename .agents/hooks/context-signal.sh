#!/usr/bin/env python3
# 소프트 신호(Claude PostToolUse·UserPromptSubmit): 맥락이 HERDR_SOFT_SIGNAL_TOKENS를 넘으면 세션에 알린다.
# 강제 종료도 마무리 지시도 아니다. 워커는 지금 작업을 계속하고, 정리는 작업 경계에서 Orchestrator가 정한다(managing-session-context 스킬).
# 비율이 아니라 토큰 수로 잰다. 같은 30%도 창 크기에 따라 양이 다르기 때문이다.
# 항상 0으로 끝내고 오류는 출력하지 않는다. 신호가 빠져도 작업을 막아서는 안 된다.
# 이름은 설치된 프로젝트의 hook 설정이 부르는 경로라 .sh를 그대로 둔다.
import json
import os
import re
import sys

sys.dont_write_bytecode = True
sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "bin"))
import herdr_lib as h  # noqa: E402

h.shell_stdio()

HOME = os.path.expanduser("~")


def tokens_of(transcript):
    for size in (1048576, 8388608):
        try:
            with open(transcript, "rb") as f:
                f.seek(0, 2)
                f.seek(max(0, f.tell() - size))
                data = f.read()
        except OSError:
            return None
        lines = [x for x in data.split(b"\n") if b'"type":"assistant"' in x and b'"usage"' in x]
        if not lines:
            continue
        try:
            usage = (json.loads(lines[-1].decode("utf-8", "replace")).get("message") or {}).get("usage")
            # advisor 같은 서버 도구를 부른 메시지의 usage는 호출(iterations)마다의 입력을 더한 값이다. 맥락 크기는 마지막 본 호출이다
            its = [i for i in ((usage or {}).get("iterations") or []) if isinstance(i, dict) and i.get("type") == "message"]
            u = its[-1] if its else usage
            u = u if isinstance(u, dict) else {}
            n = sum(u.get(k) or 0 for k in ("input_tokens", "cache_read_input_tokens", "cache_creation_input_tokens"))
            return n if isinstance(n, int) and n >= 0 else None
        except (ValueError, AttributeError, TypeError):
            return None
    return None


def main():
    role = os.environ.get("HERDR_ROLE", "")
    if not role:
        return
    threshold = os.environ.get("HERDR_SOFT_SIGNAL_TOKENS") or "300000"
    step = os.environ.get("HERDR_SOFT_SIGNAL_STEP") or "100000"
    if not re.fullmatch(r"[0-9]+", threshold) or not re.fullmatch(r"[0-9]+", step):
        return
    d = h.hook_input()
    sid, transcript = h.jq_text(d.get("session_id")), h.jq_text(d.get("transcript_path"))
    event = h.jq_text(d.get("hook_event_name"))
    if h.jq_text(d.get("agent_id")):  # 서브에이전트에는 알리지 않는다
        return
    if not re.fullmatch(r"[A-Za-z0-9_-]+", sid) or not os.path.isfile(transcript):
        return
    tokens = tokens_of(transcript)
    if tokens is None:
        return

    # herdr-report가 보고에 붙이도록 현재 크기를 남긴다.
    project = os.environ.get("HERDR_PROJECT", "")
    if project:
        p = os.path.join(HOME, ".claude", "herdr", "handoff", project)
        os.makedirs(p, exist_ok=True)
        with open(os.path.join(p, ".%s.ctx" % role), "w") as f:
            f.write("%d\n" % tokens)

    state_dir = os.path.join(HOME, ".claude", "herdr", "ctx-signal")
    state = os.path.join(state_dir, sid)
    os.makedirs(state_dir, exist_ok=True)
    if tokens < int(threshold):
        try:
            os.remove(state)  # compact·clear로 내려가면 다음에 다시 알린다
        except OSError:
            pass
        return
    try:
        last = open(state).read().strip()
    except OSError:
        last = ""
    if re.fullmatch(r"[0-9]+", last) and tokens < int(last) + int(step):
        return
    with open(state, "w") as f:
        f.write("%d\n" % tokens)

    if role == "commander":
        todo = "사용자에게 보고할 내용을 마무리하고 컨텍스트 정리를 사용자에게 요청한다."
    elif role == "orchestrator":
        todo = ("처리 중인 보고까지 마치고, 상태판과 세션 장부를 고친 뒤 herdr-report \"[CLEAR 요청] <이유>\"를 보낸다. "
                "정리를 기다리는 동안에도 이미 계획한 같은 묶음의 배정과 [병합] 지시는 계속한다. 새 묶음의 계획만 정리 뒤로 미룬다. "
                "Commander가 없거나 처리하지 않으면 감시자가 쉴 때 대신 정리한다.")
    else:
        todo = ("지금 작업은 수용 기준까지 계속한다. 맥락이 차면 자동 compact가 처리하므로 이 신호 때문에 서두르거나 "
                "미완성 작업을 [완료]로 보고하지 않는다. 신호만으로 /clear를 요청하지 않는다.")
    message = "[컨텍스트 소프트 신호 %dk] %s 규칙: managing-session-context 스킬." % (tokens // 1000, todo)
    with h.external():
        print(h.jq_json({"hookSpecificOutput": {"hookEventName": event, "additionalContext": message}}, compact=True))


if __name__ == "__main__":
    try:
        main()
    except Exception:  # 신호가 빠져도 작업을 막지 않는다
        pass
    sys.exit(0)
