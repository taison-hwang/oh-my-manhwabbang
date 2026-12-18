#!/usr/bin/env python3
# 워커의 보고 누락을 막는다. 워커 화면은 아무도 읽지 않으므로 보고 없이 턴이 끝나면 자율 진행이 조용히 멈춘다.
#   worker-turn.sh start   UserPromptSubmit: 턴 시작 시각을 기록한다. 입력이 [배정]·[병합]이면
#                          받은 시각, 작업 ID, 등급(`등급: 경량`이면 경량, 없으면 일반), 독립 검증(`독립 검증:` 항목이
#                          있으면 필요)을 received.tsv에 남긴다. [배정]은 원문도 assign/<역할>/<작업>.txt에 남긴다.
#                          herdr-flow가 흐름을 재고, herdr-report가 등급·독립 검증으로 관문을 고르고,
#                          herdr-verify가 원문을 검증 서브에이전트에 넘긴다(작성자의 설명 대신 Orchestrator가 쓴 기준)
#                          [병합완료]를 보낸 작업의 하네스 알림 턴은 보고한 턴으로 친다.
#   worker-turn.sh stop    Stop: 이 턴에 herdr-report를 보내지 않았으면 한 번 막는다.
#                          그래도 보내지 않으면 Orchestrator에 [미보고]를 직접 보내고 끝낸다.
# 이름은 설치된 프로젝트의 hook 설정이 부르는 경로라 .sh를 그대로 둔다.
import os
import re
import sys
import time

sys.dont_write_bytecode = True
sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "bin"))
import herdr_lib as h  # noqa: E402

h.shell_stdio()

TASK_END = re.compile(r"[,.:;—)(]")  # herdr-report가 [병합] 원문 파일을 찾을 때 같은 규칙으로 자른다
NOTE = re.compile(r"(<hc[^>]*>)?\s*\[(판정|검사[^\]]*|검증 취소)\]\s+(\S+)")
ORDER = re.compile(r"(^|\n|>)\s*\[(배정|병합)\]")
ASSIGN = re.compile(r"\[(배정|병합)\]\s+(\S+)")


def last_row(path, match):
    """match에 맞는 마지막 줄의 칸(TSV). 없으면 None"""
    found = None
    try:
        with open(path, encoding="utf-8", errors="replace", newline="\n") as f:  # awk처럼 \n으로만 줄을 나눈다
            for line in f:
                c = line.rstrip("\n").split("\t")
                if match(c):
                    found = c
    except OSError:
        return None
    return found


def start(full, role, d, start_file, reported_file):
    os.makedirs(d, exist_ok=True)
    h.write(start_file, "%d\n" % time.time())
    # 원문을 자르지 않는다. 길이 상한을 두면 뒤쪽 독립 검증 항목이 잘려 검증이 그 항목을 놓친다(ohmystock AU-14, 22161바이트)
    prompt = h.cut_bytes(full, 2000)
    # [병합완료]를 보낸 작업에 늦게 온 하네스 알림([판정]·[검사 …]·[검증 취소])은 보고할 새 내용이 없다. 이 턴은 보고를 요구하지
    # 않는다(root-kms-ingest R-05 2026-12-06: 알림마다 새 내용 없는 [진행]을 되풀이). 지시([배정]·[병합])나 다른 메시지(<hc 둘 이상)가
    # 함께 왔거나, 병합 뒤 같은 작업을 다시 [배정]받았으면 면제하지 않는다
    m = NOTE.match(prompt)
    if m and not ORDER.search(full) and full.count("<hc") <= 1:
        t = m.group(3)
        rep = last_row(os.path.join(d, "reports.tsv"), lambda c: len(c) > 5 and c[2] == role and c[5] == t)
        merged = rep[0] if rep and rep[4] == "병합완료" else ""
        got = last_row(os.path.join(d, "received.tsv"),
                         lambda c: len(c) > 5 and c[2] == role and c[4] == "배정" and c[5] == t)
        assigned = got[0] if got else "0"
        try:
            if merged and int(float(assigned or 0)) < int(merged):
                h.write(reported_file, "%d\n" % time.time())
        except ValueError:
            pass
    m = ASSIGN.search(prompt)
    if not m:
        return
    tag, task = m.group(1), TASK_END.split(m.group(2))[0]
    grade = "경량" if re.search(r"등급:\s*경량", prompt) else "일반"
    verify = ""
    if tag == "배정" and re.search(r"독립\s*검증\s*:", full):
        verify = "" if re.search(r"독립\s*검증\s*:\s*(없음|안\s*함|하지\s*않음|-)", full) else "필요"
    tsv = os.path.join(d, "received.tsv")
    with open(tsv, "a", encoding="utf-8") as f:
        if f.tell() == 0:
            f.write("epoch\ttime\trole\tsession_id\ttag\ttask\tgrade\tverify\n")
        f.write("\t".join([str(int(time.time())), h.now_iso(), role, h.read(os.path.join(d, ".%s.session" % role)),
                           tag, task, grade, verify]) + "\n")
    adir = os.path.join(d, "assign", role)
    if tag == "병합":  # approve 방식의 [병합완료] 관문이 승인 줄을 본다
        os.makedirs(adir, exist_ok=True)
        h.write(os.path.join(adir, h.safe(task) + ".merge.txt"), full + "\n")
    else:
        os.makedirs(adir, exist_ok=True)
        assignment = os.path.join(adir, h.safe(task) + ".txt")
        if os.path.isfile(assignment) and os.path.getsize(assignment) > 0:
            h.append(assignment, "\n\n--- 보완 배정 (%s) ---\n%s\n" % (h.now_iso(), full))
        else:
            h.write(assignment, full + "\n")


def stop(d, role, project, start_file, reported_file, active):
    if not os.path.isfile(start_file):
        return
    try:
        if h.test_int(h.read(reported_file)) >= h.test_int(h.read(start_file)):
            return
    except ValueError:
        pass
    if active:
        # Orchestrator가 둘이면(교체 중) 가장 최근에 띄운 세션에 보낸다
        seen = [(h.created_ms(a), a) for a in h.hc_addresses(project, "orchestrator")]
        if seen:
            h.hc_send(max(seen)[1], "[미보고] %s %s: 보고 없이 턴을 끝냈다. hc read로 화면을 확인한다."
                      % (role, os.environ.get("HC_TERMINAL_ID", "")))
        h.write(reported_file, "%d\n" % time.time())
        return
    reason = ('보고 없이 턴을 끝낼 수 없다. 화면에 쓴 글은 아무도 읽지 않는다. 작업을 끝냈으면 herdr-report "[완료] <작업 ID> <변경 파일, '
              '커밋, 검증 결과, 위험>", 병합을 끝냈으면 "[병합완료] <작업 ID> <병합한 SHA>"(병합 방식 user면 브랜치를 올리고 "[병합대기] '
              '<작업 ID> <PR 또는 브랜치>"), 질문에 답하는 턴이면 "[답변] <내용>"을 보낸다. 끝나지 않았으면 [진행](기다릴 대상과 다시 움직일 '
              '조건), [승인요청](사용자 승인 대기), [차단](실제 진행 불가 원인) 중 상태에 맞게 보낸다. 다른 말머리로 대신하거나 hc send로 '
              '직접 보내지 않는다.')
    with h.external():
        print(h.jq_json({"decision": "block", "reason": reason}, compact=True))


def main():
    role, project = os.environ.get("HERDR_ROLE", ""), os.environ.get("HERDR_PROJECT", "")
    if role in ("", "commander", "orchestrator") or not project:
        return
    sys.stderr = open(os.devnull, "w")
    d = h.hook_input()
    hd = h.handoff(project)
    start_file, reported_file = os.path.join(hd, ".%s.turn-start" % role), os.path.join(hd, ".%s.reported" % role)
    cmd = sys.argv[1] if len(sys.argv) > 1 else ""
    if cmd == "start":
        start(h.jq_text(d.get("prompt")), role, hd, start_file, reported_file)
    elif cmd == "stop":
        stop(hd, role, project, start_file, reported_file, h.jq_text(h.jq_alt(d.get("stop_hook_active"), False)) == "true")


if __name__ == "__main__":
    try:
        main()
    except Exception:  # hook이 실패해도 턴을 막지 않는다(셸 판의 exec 2>/dev/null)
        pass
    sys.exit(0)
