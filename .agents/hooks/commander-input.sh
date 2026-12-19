#!/usr/bin/env python3
# Commander가 사용자 입력을 받은 시각을 남긴다(UserPromptSubmit). herdr-watch --poll이 이 시각으로 무입력 시간을 잰다.
# 사용자 입력인지는 h.is_user_prompt가 가린다(감시자가 대화 기록을 읽을 때 같은 규칙을 쓴다).
# 이름은 설치된 프로젝트의 hook 설정(.claude/settings.json, .codex/hooks.json)이 부르는 경로라 .sh를 그대로 둔다.
import os
import sys
import time

sys.dont_write_bytecode = True
sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "bin"))
import herdr_lib as h  # noqa: E402

h.shell_stdio()


def main():
    project = os.environ.get("HERDR_PROJECT", "")
    if os.environ.get("HERDR_ROLE") != "commander" or not project:
        return
    if not h.is_user_prompt(h.jq_text(h.hook_input().get("prompt"))):
        return
    d = h.handoff(project)
    try:
        os.makedirs(d, exist_ok=True)
        with open(os.path.join(d, ".commander.input"), "w") as f:
            f.write("%d\n" % int(time.time()))
    except OSError:
        pass


if __name__ == "__main__":
    main()
