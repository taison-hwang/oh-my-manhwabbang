#!/usr/bin/env python3
# 편집 직후 빠른 검사(PostToolUse). Claude Edit·Write·MultiEdit·NotebookEdit와 Codex apply_patch가 고친 파일만
# HERDR_CHECK_FILE_CMD로 검사하고, 실패하면 끝 코드 2와 stderr로 에이전트에게 돌려줘 그 자리에서 고치게 한다.
# 테스트는 돌리지 않는다(편집마다 돈다). 전체 검사는 [완료] 관문(herdr-report)이 맡는다.
# 검사 명령이 없거나 hook 자체가 실패하면 조용히 넘어간다. 에이전트에게 돌려주는 것은 herdr-check의 끝 코드 1(검사 실패, 볼 파일을 고르지 못함)뿐이다.
# 이름은 설치된 프로젝트의 hook 설정이 부르는 경로라 .sh를 그대로 둔다.
import os
import subprocess
import sys

sys.dont_write_bytecode = True
sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "bin"))
import herdr_lib as h  # noqa: E402

h.shell_stdio()

HERE = os.path.dirname(os.path.abspath(__file__))


def main():
    if os.environ.get("HERDR_ROLE", "") in ("commander", "orchestrator"):
        return 0
    d = h.hook_input()
    tool, cwd = h.jq_text(d.get("tool_name")), h.jq_text(d.get("cwd")) or h.pwd()
    ti = d.get("tool_input") if isinstance(d.get("tool_input"), dict) else {}
    files = []
    if tool in ("Edit", "Write", "MultiEdit", "NotebookEdit"):
        f = h.jq_text(h.jq_alt(ti.get("file_path"), ti.get("notebook_path")))
        if f:
            files.append(f)
    elif tool == "apply_patch":
        # patch 본문은 tool_input.command(문자열 또는 배열)에 있다. 추가·수정·이동 대상만 고른다.
        patch = h.jq_join(h.jq_alt(ti.get("command"), ti.get("patch")), "\n")
        for line in patch.split("\n"):
            for p in ("*** Add File: ", "*** Update File: ", "*** Move to: "):
                if line.startswith(p) and line[len(p):]:
                    files.append(line[len(p):])
                    break
    else:
        return 0
    if not files:
        return 0
    files = [f if f.startswith("/") else cwd + "/" + f for f in files]
    try:
        p = subprocess.run([os.path.join(HERE, "..", "bin", "herdr-check"), "--files"] + files,
                           stdout=subprocess.PIPE, stderr=subprocess.STDOUT)
    except OSError:
        return 0
    if p.returncode != 1:
        return 0
    sys.stderr.flush()
    with h.external():  # 표준 오류를 쓰지 못해도 끝 코드 2로 돌려준다(bash-guard.sh의 deny와 같은 이유)
        sys.stderr.buffer.write(p.stdout.rstrip(b"\n") + "\n이 편집에서 생긴 문제면 지금 고친다.\n".encode("utf-8"))
    return 2


if __name__ == "__main__":
    try:
        rc = main()
    except Exception:  # hook 자체가 실패하면 조용히 넘어간다
        rc = 0
    sys.exit(rc)
