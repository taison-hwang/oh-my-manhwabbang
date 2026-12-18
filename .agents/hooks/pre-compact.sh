#!/usr/bin/env python3
# compact 직전(Claude·Codex PreCompact): git 상태를 스냅샷으로 남기고, 요약 지시를 출력한다.
# Claude는 표준 출력을 요약 지시로 쓰고 Codex는 무시한다. compact를 막지 않도록 항상 0으로 끝낸다.
# 이름은 설치된 프로젝트의 hook 설정이 부르는 경로라 .sh를 그대로 둔다.
import datetime
import os
import subprocess
import sys

sys.dont_write_bytecode = True
sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "bin"))
import herdr_lib as h  # noqa: E402

h.shell_stdio()


def git(cwd, *args):
    try:
        p = subprocess.run(["git", "-C", cwd] + list(args), stdout=subprocess.PIPE, stderr=subprocess.DEVNULL,
                           encoding="utf-8", errors="replace")
    except OSError:
        return None
    return p.stdout if p.returncode == 0 else None


def main():
    role, project = os.environ.get("HERDR_ROLE", ""), os.environ.get("HERDR_PROJECT", "")
    if not role or not project:
        return
    cwd = h.jq_text(h.hook_input().get("cwd"))
    d = os.path.join(os.path.expanduser("~"), ".claude", "herdr", "handoff", project)
    try:
        os.makedirs(d, exist_ok=True)
    except OSError:
        return
    at = cwd or "."
    text = "시각: %s\n위치: %s\n" % (datetime.datetime.now().astimezone().isoformat(timespec="seconds"), cwd or h.pwd())
    if git(at, "rev-parse", "--git-dir") is not None:
        text += "브랜치: %s\n" % (git(at, "branch", "--show-current") or "").strip()
        text += "최근 커밋:\n" + (git(at, "log", "--oneline", "-5") or "")
        text += "미커밋 변경:\n" + "".join(x + "\n" for x in (git(at, "status", "--short") or "").split("\n")[:25] if x)
    try:
        with open(os.path.join(d, role + ".snapshot.md"), "w", encoding="utf-8") as f:
            f.write(text)
    except OSError:
        pass
    with h.external():
        print("요약에 반드시 남긴다: 배정받은 작업 ID와 수용 기준, 사용자·Orchestrator의 결정과 이유, 지금까지 실패한 시도와 원인, 해결되지 않은 오류, 바로 다음 행동.")
        print("요약에서 뺀다: 도구 출력 원문, 파일 전문, 이미 해결된 오류의 경위. 코드와 git에서 알 수 있는 내용은 경로만 남긴다.")


if __name__ == "__main__":
    main()
