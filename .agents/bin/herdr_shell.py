"""hook이 셸 명령과 도구 호출을 읽을 때 함께 쓰는 것(import 해서 쓴다). 실행 파일이 아니다.

herdr_lib를 가져오지 않는다. hook은 도구 호출마다 뜨므로 가져오는 값이 작아야 하고, herdr_lib는 UTF-8이 아닌 로캘에서
가져올 때 프로세스를 다시 띄워 hook이 표준 입력을 읽은 뒤에는 가져올 수 없다. 이 모듈은 언제 가져와도 된다.
"""
import os
import re
import shlex
import subprocess

SEPARATORS = {";", "&&", "||", "|", "&", "(", ")", "|&", ";;", "{", "}", "!"}
REDIRECTS = {">", ">>", "&>", ">|", "&>>", ">&"}
WRAPPERS = {"timeout", "env", "nohup", "nice", "time", "command", "exec", "sudo", "stdbuf", "ionice"}
EDIT_TOOLS = {"Edit", "Write", "MultiEdit", "NotebookEdit"}


def strip_heredocs(cmd):
    """히어독 본문을 떼어 낸다. (본문 없는 명령, 본문 목록)"""
    bodies = []
    out, lines, i = [], cmd.split("\n"), 0
    while i < len(lines):
        line = lines[i]
        out.append(line)
        tags = re.findall(r"<<-?\s*['\"]?([A-Za-z_]\w*)['\"]?", line)
        i += 1
        for tag in tags:
            body = []
            while i < len(lines) and lines[i].strip() != tag:
                body.append(lines[i])
                i += 1
            i += 1
            bodies.append("\n".join(body))
    return "\n".join(out), bodies


def tokens_of(cmd):
    cmd = cmd.replace("\\\n", " ")
    cmd = re.sub(r"\n", " ; ", cmd)
    lex = shlex.shlex(cmd, posix=True, punctuation_chars=";&|()<>{}!")
    lex.whitespace_split = True
    lex.commenters = ""
    return list(lex)


def segments(tokens):
    seg = []
    for t in tokens:
        if t in SEPARATORS or (set(t) <= set(";&|(){}!") and t):
            if seg:
                yield seg
            seg = []
        else:
            seg.append(t)
    if seg:
        yield seg


def report_broken(source, exc, raw):
    """hook이 고장 났다는 것을 하네스 보고함에 남긴다(herdr-harness-report). 남기지 못해도 hook 판단을 바꾸지 않는다.
    고장을 잡은 except 안에서 부른다(오류 추적을 함께 남긴다)."""
    import traceback
    tool = os.path.join(os.path.dirname(os.path.abspath(__file__)), "herdr-harness-report")
    detail = traceback.format_exc() + "\n입력 앞부분: " + raw[:1000]
    try:
        subprocess.run([tool, source, f"{type(exc).__name__}: {exc}"[:200]], input=detail.encode(), capture_output=True, timeout=10)
    except Exception:
        pass
