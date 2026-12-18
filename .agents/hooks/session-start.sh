#!/usr/bin/env python3
# 세션 시작·/clear·compact 직후(Claude·Codex SessionStart): 역할과 읽을 파일을 주입한다.
# 전역 지침이 다른 스킬을 가리켜도 모델의 기억이나 탐색에 맡기지 않고 프로젝트 규칙으로 시작하게 한다.
# compact 직후에는 작업 상태 파일과 스냅샷도 함께 주입한다. 이후 모든 턴이 다시 읽으므로 길이를 제한한다.
# JSON으로 낸다. Codex 0.166은 이 시점의 평문 출력을 컨텍스트에 넣지 않는다(실측 2026-11-06).
# 이름은 설치된 프로젝트의 hook 설정이 부르는 경로라 .sh를 그대로 둔다.
import os
import re
import sys
import time

sys.dont_write_bytecode = True
sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "bin"))
import herdr_lib as h  # noqa: E402

h.shell_stdio()


def head(path, n=None, nbytes=None):
    """head -n·-c. 줄은 \n으로만 나눈다. 읽지 못하면 빈 값"""
    try:
        with open(path, "rb") as f:
            data = f.read(nbytes) if nbytes else f.read()
    except OSError:
        return ""
    s = data.decode("utf-8", "replace")
    return "".join(x + "\n" for x in s.split("\n")[:n])[:len(s)] if n else s


def main():
    role, project = os.environ.get("HERDR_ROLE", ""), os.environ.get("HERDR_PROJECT", "")
    if not role or not project:
        return
    d = h.hook_input()
    source = h.jq_text(d.get("source"))
    dirp = os.path.join(os.path.expanduser("~"), ".claude", "herdr", "handoff", project)
    try:
        os.makedirs(dirp, exist_ok=True)
    except OSError:
        pass
    compacts = os.path.join(dirp, ".%s.compacts" % role)
    if source == "compact":
        try:
            n = int(open(compacts).read().strip())
        except (OSError, ValueError):
            n = 0
        try:
            with open(compacts, "w") as f:
                f.write("%d\n" % (n + 1))
        except OSError:
            pass
    elif source != "resume":
        for f in (compacts, os.path.join(dirp, ".%s.ctx" % role)):
            try:
                os.remove(f)
            except OSError:
                pass

    # 사용량 집계(herdr-usage)가 세션을 역할에 잇도록 세션 장부를 남긴다. /clear마다 session_id가 바뀌므로
    # 시작·clear·compact 때마다 한 줄씩 쓴다. 메타데이터만 쓰고, 실패해도 역할 주입은 계속한다.
    # 끝 칸은 터미널이다: 같은 역할의 세션이 둘일 때 herdr-clear가 /clear를 친 터미널의 줄만 가린다(/clear 전후로 같은 것은 터미널뿐이다).
    sid = h.jq_text(d.get("session_id"))
    if re.fullmatch(r"[A-Za-z0-9_.-]+", sid):
        try:
            transcript, model = h.jq_text(d.get("transcript_path")), h.jq_text(d.get("model"))
            tool = os.environ.get("HERDR_TOOL", "")
            if not tool:
                tool = "codex" if "/.codex/" in transcript else ("claude" if transcript else "")
            ledger = os.path.join(dirp, "sessions.tsv")
            row = "\t".join([str(int(time.time())), time.strftime("%Y-%m-%dT%H:%M:%S%z"), role, tool, model, sid, source,
                             transcript, os.environ.get("HC_TERMINAL_ID", "")]).replace("\r", "") + "\n"
            with open(ledger, "a", encoding="utf-8") as f:
                if f.tell() == 0:
                    f.write("epoch\ttime\trole\ttool\tmodel\tsession_id\tsource\ttranscript\tterminal\n")
                f.write(row)
            with open(os.path.join(dirp, ".%s.session" % role), "w") as f:
                f.write(sid + "\n")
        except OSError:
            pass

    role_file = role if role in ("commander", "orchestrator") else "worker"
    home = os.environ.get("HERDR_HOME") or "."
    skill = home + "/.agents/skills/running-herdr-autopilot"
    out = ["[herdr 역할] 이 세션의 역할은 %s, 프로젝트는 %s 다." % (role, project),
           "먼저 %s/SKILL.md 와 %s/references/%s.md 를 끝까지 읽고 따른다. 세션·보기 패널·메시지·검사·검증은 그 SKILL.md의 "
           "\"작업별 호출\" 표의 명령으로만 한다." % (skill, skill, role_file),
           "같은 일을 다루는 전역 스킬(~/.agents/skills/operating-herdr-sessions, 다른 터미널·에이전트 관리 도구의 스킬)은 이 "
           "프로젝트에 적용되지 않으므로 목록에 보여도 쓰지 않는다. 표에 없는 herdr·hc 명령은 --help로 인자와 출력 형식을 확인한 뒤 부른다."]
    pdir = home + "/.agents/project"
    notes = "".join(" %s/%s.md" % (pdir, f) for f in ("instructions", role_file)
                    if os.path.isfile("%s/%s.md" % (pdir, f)) and os.path.getsize("%s/%s.md" % (pdir, f)) > 0)
    if notes:
        out.append("[프로젝트 지침] 이 프로젝트에만 해당하는 지침이다. 역할 문서 다음에 읽고 따른다:%s . 하네스 규칙과 다르면 진행 방식은 "
                   "하네스 규칙을, 도메인·코드 규약과 검사 명령은 이 지침을 따른다." % notes)
    pending = os.path.join(dirp, "pending-decisions.md")
    if role == "commander" and os.path.isfile(pending) and os.path.getsize(pending) > 0:
        n = sum(1 for x in head(pending).split("\n") if x.startswith("- "))
        out.append("[전하지 못한 보고] Commander가 없는 동안 Orchestrator가 남긴 보고가 %d 건 있다(%s)." % (n, pending))
        out.append("먼저 그 파일을 읽어 [승인요청]을 사용자에게 전하고, [차단]은 실제 진행 불가로 구분해 알린다. 전한 줄은 "
                   "pending-decisions.done.md 끝으로 옮긴다(감시자가 이 파일이 비어 있지 않으면 계속 알린다).")
    update = os.path.join(dirp, "harness-update.md")
    if role == "commander" and os.path.isfile(update) and os.path.getsize(update) > 0:
        out.append("[하네스 수정판] 이 프로젝트가 보고한 하네스 고장을 원본에서 고쳤다(%s). 읽고 Orchestrator에 그 파일 경로와 함께 "
                   "작업 경계에서 harness sync를 하라고 전한다." % update)
    if role == "commander" and os.path.isfile(os.path.join(dirp, "watch", "poll")):
        goal = head(os.path.join(dirp, "watch", "poll.goal"), nbytes=200).rstrip("\n")
        out.append("[상태 주기 조회 켜짐] 사용자 입력이 없는 동안 감시자가 [상태 조회]를 보낸다(목표: %s). 받으면 상태판과 hc ls로 읽고 "
                   "사용자가 알아야 할 변화만 짧게 알린다. Orchestrator에 상태를 묻지 않는다." % goal)
        out.append("Orchestrator의 최종 [완료]를 시작 계약 전체로 확인하면 .agents/bin/herdr-watch --poll done \"<근거>\" 로 끝낸다. "
                   "상태: .agents/bin/herdr-watch --poll status")
    if role_file == "worker":
        out.append('모든 턴은 herdr-report "[완료] <내용>" 로 끝낸다. 화면에 쓴 글은 아무도 읽지 않는다.')
    body = "".join(x + "\n" for x in out)
    if source == "compact":
        body += ("[compact 복구] 아래로 위치를 확인하고 수용 기준을 다시 읽은 뒤 이어 간다. 기억나지 않는 결정은 추측하지 말고 파일과 "
                 "커밋에서 확인한다. 규칙: managing-session-context 스킬.\n")
        state = os.path.join(dirp, role + ".md")
        if os.path.isfile(state):
            body += "--- 작업 상태(%s)\n" % state + head(state, 40)
        else:
            body += "--- 작업 상태 파일 없음. Orchestrator는 상태판과 세션 장부를 읽고, 워커는 상태 파일을 지금 만든다.\n"
        snap = os.path.join(dirp, role + ".snapshot.md")
        if os.path.isfile(snap):
            body += "--- compact 직전 스냅샷\n" + head(snap, 40)
    with h.external():
        print(h.jq_json({"hookSpecificOutput": {"hookEventName": "SessionStart", "additionalContext": body}}))


if __name__ == "__main__":
    main()
