"""하네스 명령·hook이 함께 쓰는 도구(import 해서 쓴다). 실행 파일이 아니다.

- 설정: harness.env는 셸 문법이라 bash로 읽어 값만 받는다(따옴표·변수·export를 셸과 같게 푼다)
- 잠금: <경로>.lockd 폴더(mkdir — 한 번에 하나만 성공, flock 없는 맥에서도 걸림), 안의 pid에 쥔 프로세스 번호.
  그 프로세스가 없으면 버려진 잠금으로 보고 걷는다. 걷기는 <경로>.lockd.reap 폴더를 쥔 한 프로세스만 하고, 쥔 뒤 다시 확인한다:
  여럿이 같은 버려진 잠금을 보고 차례로 걷으면 앞 프로세스가 걷고 새로 쥔 잠금을 뒤 프로세스가 치워 둘이 함께 쥔다.
- hook 입력: 셸 판이 jq -r 로 읽어 $()로 받은 값과 같게 푼다
"""
import atexit
import io
import json
import locale
import operator
import os
import re
import shutil
import signal
import subprocess
import sys
import time

# 셸 판은 로캘과 무관하게 바이트를 그대로 다뤄 한글을 UTF-8로 읽고 썼다. ISO8859-1 같은 로캘에서는 UTF-8 모드로 다시 띄운다
if (not sys.flags.utf8_mode and sys.executable and sys.argv and sys.argv[0] not in ("", "-c")
        and locale.getpreferredencoding(False).replace("-", "").lower() != "utf8"):
    os.execv(sys.executable, [sys.executable, "-X", "utf8"] + sys.argv)

BIN = os.path.dirname(os.path.abspath(__file__))
ENV_FILE = os.path.join(BIN, "..", "harness.env")
HOME = os.path.expanduser("~")


# --- 경로·시각


def handoff(project):
    return os.path.join(os.path.expanduser("~"), ".claude", "herdr", "handoff", project)


def cache_home():
    return os.environ.get("XDG_CACHE_HOME") or os.path.join(HOME, ".cache")


def now_iso():
    return time.strftime("%Y-%m-%dT%H:%M:%S%z")


def pwd():
    """셸의 $PWD: 물려받은 PWD가 지금 폴더를 가리키면 그 경로(심볼릭 링크를 풀지 않는다)"""
    p = os.environ.get("PWD", "")
    try:
        if p.startswith("/") and os.path.samefile(p, "."):
            return p
    except OSError:
        pass
    return os.getcwd()


def logical_dir(path):
    """셸의 "$(cd "$(dirname "$path")" && pwd)": 심볼릭 링크를 풀지 않은 절대 경로"""
    d = os.path.dirname(path) or "."
    return os.path.normpath(d if d.startswith("/") else os.path.join(pwd(), d))


# --- 명령 실행


def run(args, **kw):
    """명령을 돌려 (끝 코드, 표준 출력)을 낸다. 실행하지 못하면 (127, "")"""
    kw.setdefault("stdout", subprocess.PIPE)
    kw.setdefault("stderr", subprocess.DEVNULL)
    try:
        p = subprocess.run(args, encoding="utf-8", errors="surrogateescape", **kw)
    except OSError:
        return 127, ""
    return p.returncode, p.stdout or ""


def out(args, **kw):
    """명령의 표준 출력(끝 줄바꿈 뺌). 실패하면 None — 셸의 x="$(명령)" || …"""
    rc, o = run(args, **kw)
    return o.rstrip("\n") if rc == 0 else None


def rc_of(code):
    """Popen 끝 코드 → 셸의 $?(신호로 죽으면 128+신호)"""
    return 128 - code if code < 0 else code


def git(*args, cwd=None):
    return out(["git"] + list(args), cwd=cwd)


def capture(args, quiet_err=False, **kw):
    """$(명령): (끝 코드, 끝 줄바꿈을 뗀 표준 출력). run과 달리 명령의 stderr를 가리지 않고(quiet_err면 2>/dev/null),
    실행하지 못하면 셸처럼 "<명령>: <이유>"를 알리고 127. 이 프로세스가 버퍼에 둔 글을 먼저 낸다"""
    flush()
    kw.setdefault("stdout", subprocess.PIPE)
    try:
        p = subprocess.run(args, stderr=subprocess.DEVNULL if quiet_err else None, **kw)
    except OSError as e:
        if not quiet_err:
            say("%s: %s" % (args[0], e.strerror), err=True)
        return 127, ""
    o = p.stdout.decode("utf-8", "surrogateescape") if p.stdout is not None else ""
    return rc_of(p.returncode), chomp(o)


def call(args, quiet_err=False, quiet_out=False, **kw):
    """명령을 앞에서 돌린 끝 코드. 출력은 그대로(quiet_out면 >/dev/null, quiet_err면 2>/dev/null). 실행하지 못하면 capture와 같다"""
    flush()
    kw.setdefault("stdout", subprocess.DEVNULL if quiet_out else None)
    try:
        p = subprocess.run(args, stderr=subprocess.DEVNULL if quiet_err else None, **kw)
    except OSError as e:
        if not quiet_err:
            say("%s: %s" % (args[0], e.strerror), err=True)
        return 127
    return rc_of(p.returncode)


def capture_git(*args, quiet_err=False):
    """$(git …) || …: 실패하면 None. git과 달리 git의 오류를 가리지 않는다(quiet_err면 가린다)"""
    rc, o = capture(["git"] + list(args), quiet_err=quiet_err)
    return o if rc == 0 else None


def main_root(where=BIN):
    """where가 든 저장소의 메인 체크아웃(worktree에서 불러도 같다). git 저장소가 아니면 None"""
    common = git("rev-parse", "--path-format=absolute", "--git-common-dir", cwd=where)
    return os.path.dirname(common) if common is not None else None


def project_of_bin(bin_dir=BIN):
    """HERDR_PROJECT, 없으면 이 파일이 든 저장소 이름. 정하지 못하면 빈 값"""
    return os.environ.get("HERDR_PROJECT", "") or os.path.basename(main_root(bin_dir) or "")


# --- 파일


def read(path, default=""):
    try:
        with open(path, encoding="utf-8", errors="replace") as f:
            return f.read().strip()
    except OSError:
        return default


def append(path, text):
    """printf … >> path. 명령 출력에서 온 UTF-8이 아닌 바이트(surrogateescape로 읽은 것)도 그대로 쓴다"""
    with open(path, "a", encoding="utf-8", errors="surrogateescape") as f:
        f.write(text)


def write(path, text):
    """printf … > path. append와 같은 바이트 규칙"""
    with open(path, "w", encoding="utf-8", errors="surrogateescape") as f:
        f.write(text)


def rm(*paths):
    """rm -f"""
    for p in paths:
        try:
            os.remove(p)
        except OSError:
            pass


def nonempty(path):
    """[ -s path ]"""
    try:
        return os.path.getsize(path) > 0
    except OSError:
        return False


def chomp(s):
    """$(…)가 끝 줄바꿈만 떼는 것"""
    return s.rstrip("\n")


def cat(path):
    """$(cat path 2>/dev/null): 끝 줄바꿈만 뗀다. 없으면 빈 값"""
    try:
        with open(path, "rb") as f:
            return chomp(f.read().decode("utf-8", "surrogateescape"))
    except OSError:
        return ""


def tail_bytes(data, n):
    """tail -n n: 마지막 n줄(끝 줄바꿈이 없으면 그 조각도 한 줄)"""
    if not data:
        return b""
    *whole, rest = data.split(b"\n")
    lines = [x + b"\n" for x in whole] + ([rest] if rest else [])
    return b"".join(lines[-n:]) if n > 0 else b""


def tail_file(path, n, out=None):
    """tail -n n path >&2 (out이 주어지면 거기로). 읽는 쪽이 닫힌 파이프라 tail이 죽었으면 참"""
    try:
        with open(path, "rb") as f:
            data = f.read()
    except OSError as e:
        sys.stderr.write("tail: %s: %s\n" % (path, e.strerror))
        return
    flush()
    with external() as tail:
        (out or sys.stderr.buffer).write(tail_bytes(data, n))
        (out or sys.stderr.buffer).flush()
    return tail.died


# --- 문자열·바이트


def safe(s):
    """tr -c 'A-Za-z0-9._-' '_'. 셸 판이 이 이름으로 남긴 파일(배정 원문, 검증 폴더·잠금)을 다시 찾아야 하므로 tr을 그대로 부른다:
    macOS tr은 UTF-8 로캘에서 글자마다, GNU tr은 바이트마다 바꾼다"""
    if not s:
        return s
    b = s.encode("utf-8", "surrogateescape")
    try:
        p = subprocess.run(["tr", "-c", "A-Za-z0-9._-", "_"], input=b, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL)
        if p.returncode == 0:
            return p.stdout.decode("utf-8", "surrogateescape")
    except OSError:
        pass
    return re.sub(r"[^A-Za-z0-9._-]", "_", b.decode("latin-1"))


def utf8_clean(b):
    """잘못된 UTF-8 바이트를 버린다(hc·herdr·도구는 잘못된 UTF-8을 거부한다)"""
    if isinstance(b, str):
        b = b.encode("utf-8", "surrogateescape")
    return b.decode("utf-8", "ignore")


def cut_bytes(s, n):
    """head -c n | iconv -c: n바이트로 자르고 끝의 깨진 글자를 버린다"""
    return utf8_clean(s.encode("utf-8", "surrogateescape")[:n])


def _crc_table():
    t = []
    for i in range(256):
        c = i << 24
        for _ in range(8):
            c = ((c << 1) ^ 0x04C11DB7) if c & 0x80000000 else (c << 1)
        t.append(c & 0xFFFFFFFF)
    return t


_CRC = _crc_table()


def cksum(data):
    """POSIX cksum: (CRC, 바이트 수)"""
    c = 0
    for b in data:
        c = ((c << 8) & 0xFFFFFFFF) ^ _CRC[(c >> 24) ^ b]
    n = len(data)
    while n:
        c = ((c << 8) & 0xFFFFFFFF) ^ _CRC[(c >> 24) ^ (n & 0xFF)]
        n >>= 8
    return (~c) & 0xFFFFFFFF, len(data)


# --- hook 입력(셸 판이 jq -r로 읽어 $()로 받던 값)


def hook_input():
    """hook의 표준 입력 JSON 객체. 읽지 못하면 빈 객체(셸 판의 jq가 실패해 빈 값을 받은 것과 같다).
    잘못된 UTF-8은 jq처럼 U+FFFD로 바꾼다"""
    try:
        d = json.loads(sys.stdin.buffer.read().decode("utf-8", "replace"))
    except (ValueError, OSError, AttributeError):
        return {}
    return _no_surrogates(d) if isinstance(d, dict) else {}


def fail_open(main):
    """hook의 끝: main()이 돌려준 끝 코드로 끝내고(없으면 0), hook 자체가 실패하면 도구 호출을 막지 않도록 0으로 끝낸다"""
    try:
        code = main()
    except Exception:
        code = 0
    sys.exit(code or 0)


_SPACE = " \t\n\r\v\f"
_RELAYED_TAILS = (  # herdr-report 보고의 꼬리 "(<역할> <터미널> · … MM-DD HH:MM)", herdr-tell 전달의 꼬리 "(<보낸 쪽> YYYY-MM-DD HH:MM 보냄)"
    r"\([a-z][a-z0-9-]* [^ ]* ·.*[0-9]{2}-[0-9]{2} [0-9]{2}:[0-9]{2}\)[" + _SPACE + "]*$",
    r"[0-9]{4}-[0-9]{2}-[0-9]{2} [0-9]{2}:[0-9]{2} 보냄\)[" + _SPACE + "]*$",
)


def is_user_prompt(prompt):
    """Commander에 들어온 글이 사용자가 친 것인가. 아닌 것: 에이전트 세션이 hc send로 보낸 글(<hc from="…">로 감싸 들어온다),
    herdr-report 보고와 herdr-tell 전달(꼬리가 붙는다. 셸에서 보내면 감싸지 않는다), 감시자의 [상태 조회],
    도구가 넣는 글(<environment_context>, <command-name> 등 <로 시작하는 것)"""
    prompt = prompt.lstrip(_SPACE)
    head = prompt[:200]
    if not head or head.startswith(("<", "[상태 조회]", "# AGENTS.md")):
        return False
    tail = prompt[-200:].replace("\n", " ")
    return not any(re.search(p, tail) for p in _RELAYED_TAILS)


def _no_surrogates(v):
    """jq는 짝 없는 \\ud800 이스케이프를 U+FFFD로 읽는다"""
    if isinstance(v, str):
        return re.sub("[\ud800-\udfff]", "\ufffd", v)
    if isinstance(v, list):
        return [_no_surrogates(x) for x in v]
    if isinstance(v, dict):
        return {_no_surrogates(k): _no_surrogates(x) for k, x in v.items()}
    return v


def jq_alt(*vals):
    """jq의 a // b: null·false가 아닌 첫 값"""
    return next((v for v in vals if v is not None and v is not False), None)


def jq_text(v):
    """jq -r 의 출력을 셸 $()로 받은 값: null·false는 빈 값, 문자열이 아니면 JSON, 끝 줄바꿈은 빠진다"""
    if v is None or v is False:
        return ""
    return (v if isinstance(v, str) else json.dumps(v, ensure_ascii=False, indent=2)).rstrip("\n")


def jq_join(v, sep):
    """jq -r '… | if type == "array" then join(sep) else . end': null은 빈 글자, 문자열이 아닌 값은 JSON"""
    if not isinstance(v, list):
        return jq_text(v)
    return sep.join("" if x is None else x if isinstance(x, str) else json.dumps(x, ensure_ascii=False, separators=(",", ":"))
                    for x in v).rstrip("\n")


def jq_json(obj, compact=False):
    """jq(-c)가 내는 JSON: 한글은 그대로 두고 DEL(0x7f)은 jq처럼 \\u007f로 적는다"""
    s = json.dumps(obj, ensure_ascii=False, separators=(",", ":")) if compact else json.dumps(obj, ensure_ascii=False, indent=2)
    return s.replace("\x7f", "\\u007f")


# --- 설정(harness.env)


def load_env(defaults, names=(), keep_env=(), flags=""):
    """harness.env를 셸처럼 읽는다. defaults를 먼저 두고 파일을 읽은 뒤 defaults·names의 값을 낸다.
    keep_env의 이름은 환경 변수에 값이 있으면 파일보다 앞선다(시험·일시 끄기).
    셸은 이미 환경에 있는(export된) 이름에 값을 넣으면 자식에게도 그 값이 간다. 그래서 os.environ도 같이 바꾼다."""
    keys = list(dict.fromkeys(list(defaults) + list(names)))
    env = dict(os.environ)
    env.update({k: str(v) for k, v in defaults.items()})
    script = ("set %s; " % flags if flags else "") + \
        '[[ -f "$1" ]] && . "$1" >/dev/null 2>&1; shift; for v in "$@"; do printf "%s\\0" "${!v-}"; done'
    try:
        p = subprocess.run(["bash", "-c", script, "_", ENV_FILE] + keys, env=env, stdout=subprocess.PIPE,
                           stderr=subprocess.DEVNULL)
        vals = p.stdout.decode("utf-8", "surrogateescape").split("\0")[:len(keys)]
    except OSError:
        vals = []
    got = dict(zip(keys, vals)) if len(vals) == len(keys) else {k: env.get(k, "") for k in keys}
    for k in keep_env:
        if os.environ.get(k):
            got[k] = os.environ[k]
    for k, v in got.items():
        if k in os.environ:
            os.environ[k] = v
    return got


def env_file_zero(name):
    """harness.env에 NAME=0 줄(따옴표 허용)이 있는가. 파일을 열지 못하면 None.
    도구 호출마다 뜨는 hook이 스위치 하나를 볼 때 쓴다: load_env는 bash를 띄운다"""
    try:
        with open(ENV_FILE, encoding="utf-8", errors="replace") as f:
            return any(re.match(r"%s=['\"]?0['\"]?\s*$" % name, line) for line in f)
    except OSError:
        return None


_SHELL_OWN = ("SHLVL", "_", "PWD", "OLDPWD")


def source_env(path, defaults, names=(), flags="", quiet=False):
    """셸 판의 `<flags>; [[ -f path ]] && . path` 를 그대로 한다. defaults를 먼저 두고 읽은 뒤 defaults·names의 값을 낸다.
    파일이 export한(또는 이미 환경에 있던 이름에 넣은) 값은 셸처럼 os.environ에 들어가 자식에게 간다.
    파일의 출력은 셸처럼 이 프로세스의 출력으로 나간다(quiet면 버린다). 파일을 읽다 셸이 끝나면(set -u·-e·exit) 그 끝 코드로 끝낸다"""
    keys = list(dict.fromkeys(list(defaults) + list(names)))
    orig = dict(os.environ)
    env = dict(orig)
    env.update({k: str(v) for k, v in defaults.items()})
    r, w = os.pipe()
    # defaults는 셸 판의 export 안 한 셸 변수다. 파일이 export하지 않으면 자식에게 가지 않는다
    hide = [k for k in defaults if k not in orig and re.match(r"^[A-Za-z_][A-Za-z0-9_]*$", k)]
    script = ("export -n %s; " % " ".join(hide) if hide else "") + ("%s[[ -f \"$1\" ]] && . \"$1\"%s; shift; for v in \"$@\"; do printf '%%s\\0' \"${!v-}\" >&%d; done; "
              "printf '\\1' >&%d; env -0 >&%d") % (("set %s; " % flags) if flags else "", " >/dev/null 2>&1" if quiet else "", w, w, w)
    try:
        flush()
        # 셸 판은 스크립트 안에서 읽는다. bash -c는 set -u 오류를 127로 끝내지만 스크립트(-s)는 1로 끝내 같은 끝 코드를 낸다
        p = subprocess.Popen(["bash", "-s", path] + keys, env=env, pass_fds=(w,), stdin=subprocess.PIPE)
    except OSError:
        os.close(r)
        os.close(w)
        return {k: env.get(k, "") for k in keys}
    os.close(w)
    try:
        p.stdin.write(script.encode() + b"\n")
        p.stdin.close()
    except OSError:
        pass
    with os.fdopen(r, "rb") as f:
        data = f.read()
    rc = p.wait()
    if b"\1" not in data:
        sys.exit(rc)
    head, tail = data.split(b"\1", 1)
    vals = head.decode("utf-8", "surrogateescape").split("\0")[:len(keys)]
    got = dict(zip(keys, vals))
    after = {}
    for item in tail.split(b"\0"):
        if b"=" in item:
            k, v = item.decode("utf-8", "surrogateescape").split("=", 1)
            after[k] = v
    new = {k: v for k, v in after.items() if k not in _SHELL_OWN}
    for k in _SHELL_OWN:
        if k in orig:
            new[k] = orig[k]
    new["PWD"] = pwd()  # bash는 시작할 때 PWD를 지금 폴더로 맞춰 export한다
    os.environ.clear()
    os.environ.update(new)
    return got


def merge_mode(env_path, quiet=False, timeout=None):
    """harness.env의 HERDR_MERGE_MODE: auto|approve|user. 빈 값·칸 없음은 auto. 모르는 값이면 알리고(quiet가 아니면) None.
    모르는 값을 auto로 읽지 않는다: user를 잘못 적은 프로젝트에서 워커가 main에 병합하면 되돌리기 어렵다.
    파일은 셸 문법이라 bash가 읽는다(set -u 없이: 앞 줄에서 멈추면 user를 빈 값, 곧 auto로 읽는다)"""
    env = dict(os.environ)
    env.pop("HERDR_MERGE_MODE", None)
    script = '[[ -f "$1" ]] && . "$1" >/dev/null 2>&1; printf "%s" "${HERDR_MERGE_MODE:-}"'
    try:
        flush()
        p = subprocess.run(["bash", "-c", script, "_", env_path], env=env, stdout=subprocess.PIPE,
                           stderr=subprocess.DEVNULL, timeout=timeout)
    except (OSError, subprocess.SubprocessError):
        return None
    m = chomp(p.stdout.decode("utf-8", "surrogateescape"))
    if (m or "auto") in ("auto", "approve", "user"):
        return m or "auto"
    if not quiet:
        sys.stderr.write("harness.env의 HERDR_MERGE_MODE=%s 는 모르는 값이다(auto|approve|user). 고친 뒤 다시 한다.\n" % m)
    return None


# --- 컨텍스트 사용률


def codex_used_pct():
    """codex 최근 rollout의 rate_limits에서 아직 재설정되지 않은 창의 쓴 비율 중 큰 값.
    (정수, "월-일 시:분" 또는 "?"). 모르면 None"""
    import glob
    root = os.environ.get("CODEX_HOME") or os.path.join(os.environ.get("HOME", HOME), ".codex")
    files = []
    for f in glob.glob(os.path.join(glob.escape(root), "sessions", "*", "*", "*", "rollout-*.jsonl")):
        try:
            files.append((-os.stat(f).st_mtime, f))
        except OSError:
            pass
    if not files:
        return None
    key = '"rate_limits":{'
    line = None
    try:
        with open(min(files)[1], "rb") as fh:
            for raw in fh:
                t = raw.decode("utf-8", "surrogateescape").rstrip("\n")
                if key in t:
                    line = t[t.index(key):]
    except OSError:
        return None
    if line is None:
        return None
    try:
        obj, _ = json.JSONDecoder().raw_decode(line[len('"rate_limits":'):])
        now, used = time.time(), []
        for k in ("primary", "secondary"):
            w = obj.get(k) or {}
            if w.get("used_percent") is not None and (w.get("resets_at") or now + 1) > now:
                used.append((w["used_percent"], w.get("resets_at")))
        if not used:
            return None
        pct, at = max(used)
        return int(pct), (time.strftime("%m-%d %H:%M", time.localtime(at)) if at else "?")
    except Exception:  # 셸 판은 python3의 오류를 버리고 빈 값으로 본다
        return None


def claude_used_pct():
    """상태줄이 남긴 Claude 구독 한도(~/.claude/herdr/claude-usage.json)에서
    아직 재설정되지 않은 창의 쓴 비율 중 큰 값. (정수, "월-일 시:분"). 모르면 None"""
    f = os.path.join(os.environ.get("HOME", HOME), ".claude", "herdr", "claude-usage.json")
    if not os.path.isfile(f):
        return None
    try:
        with open(f) as fh:
            d = json.load(fh)
        now, used = time.time(), []
        for k in ("five_hour", "seven_day"):
            w = (d.get("rate_limits") or {}).get(k) or {}
            at = w.get("resets_at")
            if w.get("used_percentage") is None or (at or 0) <= now:
                continue
            used.append((w["used_percentage"], at))
        if not used:
            return None
        pct, at = max(used)
        return int(pct), time.strftime("%m-%d %H:%M", time.localtime(at))
    except Exception:  # 셸 판은 python3의 오류를 버리고 빈 값으로 본다
        return None


# --- Claude 모델 하나의 사용 한도. 상태줄의 rate_limits에는 계정 전체 창만 있어(Claude Code 2.1.353) 모델별 한도는 오류가 나야 안다.
# model-limit.py(StopFailure hook)와 검증 명령이 <모델 계열> 파일에 재설정 시각(epoch)을 적고, 세션·검증을 띄우는 쪽이 읽는다

MODEL_BELOW = {"fable": "opus", "opus": "sonnet"}
_MODEL_LIMIT = re.compile(r"hit your (fable|opus|sonnet|haiku)\b[^\n]{0,20}\blimit", re.I)


def _limits_dir():
    return os.path.join(os.environ.get("HOME", HOME), ".claude", "herdr", "model-limits")


def blocked_input(hd, role):
    """worker-turn.sh가 막아 워커의 입력창에 남아 있는 글. herdr-requeue가 입력창을 비우면 지운다"""
    return os.path.join(hd, ".%s.blocked" % role)


def mtime_ns(path):
    try:
        return os.stat(path).st_mtime_ns
    except OSError:
        return 0


def limited_model(text):
    """한도 오류 문구가 가리키는 모델 계열. 계정 전체 한도이거나 한도 오류가 아니면 None"""
    m = _MODEL_LIMIT.search(text or "")
    return m.group(1).lower() if m else None


def note_model_limit(family, until=None):
    """재설정 시각을 모르면 한 시간 뒤로 적는다: 그 뒤 다시 걸리면 다시 적힌다. 이미 아는 더 늦은 시각은 줄이지 않는다"""
    os.makedirs(_limits_dir(), exist_ok=True)
    path = os.path.join(_limits_dir(), family)
    write(path, "%d\n" % (until or max(time.time() + 3600, test_int(read(path) or "0"))))


def model_family(model):
    return next((f for f in ("fable", "opus", "sonnet", "haiku") if f in model.lower()), None)


def usable_model(model, lowest="sonnet"):
    """한도가 찬 모델이면 쓸 수 있는 바로 아래 모델(별칭), 차지 않았으면 그대로. lowest까지 모두 찼으면 None"""
    family, name = model_family(model), model
    while family and test_int(read(os.path.join(_limits_dir(), family)) or "0") > time.time():
        family = name = None if family == lowest else MODEL_BELOW.get(family)
    return name


# --- 표준 입출력(셸 판의 쓰기 실패·닫힌 파이프와 같게 끝낸다)


_write_failures = 0
_reporting = False


def _write_failed(reason):
    """셸의 echo가 쓰지 못했을 때처럼 write error 한 줄을 지금의 sys.stderr에 내고 이어 간다.
    횟수는 say가 echo의 끝 코드로 쓴다. 외부 명령 자리(external)는 그 명령이 한 번 실패한 것으로 친다"""
    global _write_failures, _reporting
    _write_failures += 1
    x = external.current
    if x is not None:
        if x.failed:
            return
        x.failed = True
    e = sys.stderr
    # 표준 오류 자체에 쓰지 못한 경우(닫힌 번호, 쓰는 중 다시 실패)는 알릴 곳이 없다
    if _reporting or e is None or isinstance(getattr(getattr(e, "buffer", None), "raw", None), _Discard):
        return
    _reporting = True
    try:
        e.write("%s: write error: %s\n" % (sys.argv[0], reason))
        e.flush()
    except (OSError, ValueError):
        pass
    finally:
        _reporting = False


class _Discard(io.RawIOBase):
    """닫힌 채 받은 표준 출력·오류(>&-). 쓸 때마다 셸의 echo처럼 실패한다"""

    def writable(self):
        return True

    def fileno(self):
        # 셸에서 닫힌 번호로 돌린 자식(cmd >&2)은 리디렉션이 실패해 돌지 않는다. subprocess도 같은 오류로 띄우지 않는다
        raise OSError(9, "Bad file descriptor")

    def write(self, b):
        _write_failed("Bad file descriptor")
        return len(b)


class _Fd(io.RawIOBase):
    """셸의 echo처럼 쓸 때마다 바로 fd에 쓴다(버퍼에 두었다가 끝날 때 쓰면 닫힌 파이프를 셸보다 늦게 만난다)"""

    def __init__(self, fd):
        super().__init__()
        self.fd = fd

    def writable(self):
        return True

    def fileno(self):
        return self.fd

    def isatty(self):
        return os.isatty(self.fd)

    def write(self, b):
        b = memoryview(b).cast("B")
        i = 0
        while i < len(b):
            try:
                i += os.write(self.fd, b[i:])
            except BrokenPipeError:
                if external.current is None:
                    broken_pipe()
                else:
                    external.current.died = True
                break
            except OSError as e:  # 읽기 전용으로 받은 번호(2</dev/null)·닫힌 터미널(EIO) 등
                _write_failed(e.strerror)
                break
        return len(b)


class external:
    """셸 판에서 외부 명령(sed·jq·cat)이 내던 출력. 읽는 쪽이 닫힌 파이프면 그 명령만 죽고(died), 닫힌 출력이면
    그 명령만 실패하고(failed) 셸은 이어 간다"""
    current = None

    def __enter__(self):
        self.died, self.failed, self.prev, external.current = False, False, external.current, self
        return self

    def __exit__(self, *_):
        external.current = self.prev


_MAIN_PID = os.getpid()
_pipe_broken = False


def _die_by(sig):
    """셸이 신호로 죽듯 그 신호의 기본 처리로 죽는다(부른 쪽이 끝 코드가 아니라 신호를 본다)"""
    signal.signal(sig, signal.SIG_DFL)
    os.kill(os.getpid(), sig)


def broken_pipe():
    """읽는 쪽이 닫힌 파이프에 쓴 셸(bash 3.2 실측)은 그 자리에서 멈추고, EXIT trap이 있으면 돈 뒤 SIGPIPE로 죽는다(끝 코드 141).
    ( … ) & 자식은 EXIT trap을 물려받지 않는다. Python은 SIGPIPE를 무시한 채 시작하므로(자식 파이프의 EPIPE는 그대로 둔다)
    표준 출력·오류에서만 이렇게 끝낸다"""
    global _pipe_broken
    if _pipe_broken:
        return
    _pipe_broken = True
    if os.getpid() == _MAIN_PID:
        atexit._run_exitfuncs()
    _die_by(signal.SIGPIPE)
    os._exit(141)


def shell_stdio():
    """표준 출력·오류를 셸처럼 바로 쓰고, 읽는 쪽이 닫히면 셸처럼 끝낸다.
    닫힌 채 불리면(>&-) 그쪽으로 쓰는 글은 셸의 echo처럼 write error 한 줄을 내고 버린 뒤 이어 간다. 비어 있는 그 번호는
    읽기 전용 /dev/null로 채운다: 비워 두면 이 프로세스가 여는 기록 파일이 그 번호를 받아, 그 번호로 가는 글이 기록에 섞인다.
    자식에게는 넘기지 않아(상속 안 함) 셸에서처럼 자식도 닫힌 채 받는다"""
    for fd, name in ((1, "stdout"), (2, "stderr")):
        f = getattr(sys, name)
        b = getattr(f, "buffer", None)
        if isinstance(b, _Fd) or isinstance(getattr(b, "raw", None), _Discard):
            continue
        if f is None:
            try:
                os.fstat(fd)
            except OSError:
                n = os.open(os.devnull, os.O_RDONLY)
                if n != fd:
                    os.dup2(n, fd, inheritable=False)
                    os.close(n)
            setattr(sys, name, io.TextIOWrapper(io.BufferedWriter(_Discard()), encoding="utf-8", line_buffering=True))
        else:
            try:
                f.flush()
            except OSError:
                pass
            setattr(sys, name, io.TextIOWrapper(_Fd(fd), encoding=f.encoding, errors=f.errors, write_through=True))


def raw_stdio():
    """셸 판처럼 읽은 바이트를 그대로 낸다. surrogateescape로 읽은 글이 다른 글자나 인코딩 오류로 바뀌지 않게 한다"""
    shell_stdio()
    for name in ("stdout", "stderr"):
        getattr(sys, name).reconfigure(errors="surrogateescape")


def flush():
    """자식이 같은 출력에 쓰기 전에 이 프로세스가 버퍼에 둔 글을 먼저 낸다(셸은 버퍼를 두지 않는다)"""
    for f in (sys.stdout, sys.stderr):
        try:
            if f is not None:
                f.flush()
        except (OSError, ValueError):
            pass


def show_usage(text, code=2, errexit=False):
    """사용법 글을 >&2로 내고 code로 끝낸다(셸 판은 sed로 냈다). errexit는 set -e 셸: sed가 닫힌 파이프로 죽으면 141,
    닫힌 출력에 쓰지 못하면 1로 끝난다"""
    with external() as sed:
        sys.stderr.write(text)
    sys.exit(141 if errexit and sed.died else 1 if errexit and sed.failed else code)


def say(msg, err=False):
    """echo msg(err면 >&2). 출력이 닫혀 있거나 쓰지 못해도 셸처럼 이어 가고, echo처럼 쓰지 못했으면 거짓을 낸다"""
    f = sys.stderr if err else sys.stdout
    failed = _write_failures
    try:
        if f is None:
            return False
        f.write(msg + "\n")
        f.flush()
    except (OSError, ValueError):
        return False
    return _write_failures == failed


# --- 자식 프로세스·신호·EXIT trap


class Children:
    """셸이 앞에서 돌리는 자식 하나를 둔다. bash처럼 신호를 다룬다:
    TERM·HUP은 돌던 자식(묶음을 거느린 herdr-timeout·herdr-queue)에 넘기고 EXIT trap(atexit)을 돈 뒤 같은 신호로 죽는다.
    INT는 자식에 넘기고 자식이 끝나기를 기다려 그 끝 코드로 이어 간다(bash는 자식이 INT로 죽었을 때만 따라 죽는다).
    돌던 자식이 없으면 INT도 TERM처럼 끝낸다"""
    current = None
    dying = 0

    @classmethod
    def run(cls, args, **kw):
        flush()
        try:
            p = subprocess.Popen(args, **kw)
        except OSError as e:
            sys.stderr.write("%s: %s\n" % (args[0], e.strerror))
            return 127
        cls.current = p
        try:
            code = p.wait()
        finally:
            cls.current = None
        if code == -signal.SIGINT:
            cls.die(signal.SIGINT)
        return code

    @classmethod
    def die(cls, sig):
        cls.dying = sig
        sys.exit(128 + sig)

    @classmethod
    def install(cls):
        def again():
            if cls.dying:
                flush()
                _die_by(cls.dying)

        def on_signal(sig, _frame):
            p = cls.current
            if p is not None and p.poll() is None:
                try:
                    p.send_signal(sig)
                except OSError:
                    pass
                if sig == signal.SIGINT:
                    return
            cls.die(sig)
        atexit.register(again)
        for s in (signal.SIGTERM, signal.SIGINT, signal.SIGHUP):
            signal.signal(s, on_signal)


def bg_signals():
    """셸의 & 처럼 띄운 자식은 INT·QUIT를 무시한다(작업 제어 없는 셸의 비동기 명령)"""
    signal.signal(signal.SIGINT, signal.SIG_IGN)
    signal.signal(signal.SIGQUIT, signal.SIG_IGN)


class ExitTrap:
    """셸의 trap … EXIT. bash는 TERM·HUP·INT로 죽을 때도 EXIT trap을 돈 뒤 그 신호로 죽는다(무시된 채 시작한 신호는 그대로 둔다)"""
    func = None
    dying = 0

    @classmethod
    def set(cls, func):
        cls.func = func

    @classmethod
    def install(cls):
        def run():
            f, cls.func = cls.func, None
            if f:
                f()
            flush()
            if cls.dying:
                _die_by(cls.dying)
        atexit.register(run)
        for s in (signal.SIGTERM, signal.SIGINT, signal.SIGHUP):
            if signal.getsignal(s) is not signal.SIG_IGN:
                signal.signal(s, cls.fatal)

    @classmethod
    def fatal(cls, sig, _frame=None):
        cls.dying = sig
        sys.exit(128 + sig)


# --- 잠금


def alive(pid):
    """kill -0. 남의 사용자 프로세스(EPERM)도 셸처럼 없는 것으로 본다: 잠금을 쥔 쪽은 늘 같은 사용자이므로
    그 번호를 남이 쓰고 있으면 쥔 프로세스는 이미 끝났다"""
    try:
        pid = int(str(pid).strip())
    except ValueError:
        return False
    if pid <= 0:
        return False
    try:
        os.kill(pid, 0)
    except OSError:
        return False
    return True


def older_than(path, secs):
    try:
        return time.time() - os.stat(path).st_mtime > secs
    except OSError:
        return False


def _abandoned(lk, holder):
    """번호가 없으면 막 만든 중이거나 적기 전에 죽은 것이다. 1분이 지나도 없으면 버려진 것으로 본다"""
    return (holder and not alive(holder)) or (not holder and older_than(lk, 60))


def lock(path, try_=False, pid=None):
    """쥘 때까지 기다린다. try_면 못 쥐면 바로 False. pid는 잠금에 적을 번호(기본 이 프로세스).
    셸 판의 ( … ) & 안에서 쥔 잠금은 $$(부모 번호)로 적혀 부모가 풀었다. 그렇게 쥐는 자식은 부모 번호를 넘긴다"""
    lk, said = path + ".lockd", False
    while True:
        try:
            os.mkdir(lk)
            break
        except OSError:
            pass
        holder = read(lk + "/pid")
        if _abandoned(lk, holder):
            try:
                os.mkdir(lk + ".reap")
            except OSError:
                # 걷던 프로세스가 죽어 남은 걷기 잠금(1분 넘음)은 치운다
                if older_than(lk + ".reap", 60):
                    try:
                        os.rmdir(lk + ".reap")
                    except OSError:
                        pass
                time.sleep(0.1)
                continue
            if read(lk + "/pid") == holder and _abandoned(lk, holder):
                sys.stderr.write("버려진 잠금을 걷는다(쥔 프로세스 %s이 없다): %s\n" % (holder or "번호 없음", lk))
                stale = "%s.stale.%d" % (lk, os.getpid())
                try:
                    os.rename(lk, stale)
                    shutil.rmtree(stale, ignore_errors=True)
                except OSError:
                    pass
            try:
                os.rmdir(lk + ".reap")
            except OSError:
                pass
            continue
        if try_:
            return False
        if not said:
            said = True
            sys.stderr.write("잠금을 쥔 프로세스 %s가 끝나기를 기다린다: %s\n" % (holder or "?", lk))
            flush()
        time.sleep(2)
    try:
        write(lk + "/pid", "%d\n" % (pid or os.getpid()))
    except OSError as e:
        sys.stderr.write("%s: %s\n" % (lk + "/pid", e.strerror))
    return True


def unlock(path, pid=None):
    """자기 것(pid, 기본 이 프로세스)일 때만 푼다"""
    if read(path + ".lockd/pid") == str(pid or os.getpid()):
        shutil.rmtree(path + ".lockd", ignore_errors=True)


def lock_busy(path):
    """살아 있는 프로세스가 쥐고 있으면 참"""
    holder = read(path + ".lockd/pid")
    return bool(holder) and alive(holder)


# --- hc


def hc_json(*args):
    """hc … --json 의 JSON. 셸 판처럼(hc … | jq) hc의 끝 코드는 보지 않는다. 읽지 못하면 None"""
    o = run(["hc"] + list(args))[1]
    try:
        return json.loads(o) if o.strip() else None
    except ValueError:
        return None


def _field(d, key):
    return d.get(key) if isinstance(d, dict) else None


def hc_addresses(project, role=None):
    """jq -r '.terminals[]?.address'"""
    labels = ["--label", "project=" + project] + (["--label", "role=" + role] if role else [])
    ts = _field(hc_json("ls", "--json", *labels), "terminals")
    out = []
    for t in ts if isinstance(ts, list) else []:
        a = _field(t, "address")
        if a is not None and a is not False and a != "":
            out.append(a if isinstance(a, str) else json.dumps(a))
    return out


def created_ms(address):
    """hc get의 created_ms(jq -r '.created_ms // 0'). 정수가 아니면 0"""
    m = _field(hc_json("get", address, "--json"), "created_ms")
    try:
        return int(m) if m is not None and m is not False and not isinstance(m, float) else 0
    except (TypeError, ValueError):
        return 0


def latest_role(project, role):
    """역할 → 그 역할의 살아 있는 세션 중 가장 최근에 띄운 것. hc ls는 시각을 주지 않아 hc get으로 본다"""
    best, bm = "", -1
    for a in hc_addresses(project, role):
        m = created_ms(a)
        if m > bm:
            best, bm = a, m
    return best


def hc_send(target, message, stderr=subprocess.DEVNULL):
    return run(["hc", "send", target, message], stdout=subprocess.DEVNULL, stderr=stderr)[0] == 0


# --- jq 1.7의 입력 읽기와 값 다루기(셸 판이 jq로 읽던 JSON을 같은 규칙으로 읽는다)


class JqError(Exception):
    pass


class Num:
    """jq 1.7의 수. 읽은 글은 decNumber 표기로 내고, Infinity는 double 최댓값, NaN은 null로 낸다"""

    LITERAL = re.compile(r"([-+]?)(?:([0-9]*)(?:\.([0-9]*))?(?:[eE]([-+]?[0-9]+))?|(inf(?:inity)?)|(s?nan[0-9]*))\Z", re.I)

    def __init__(self, text):
        m = self.LITERAL.match(text)
        if not m or (m.group(5) is None and m.group(6) is None and not (m.group(2) or m.group(3))):
            raise ValueError(text)
        sign = "-" if m.group(1) == "-" else ""
        if m.group(6) is not None:
            self.text, self.value = "null", float("nan")
        elif m.group(5) is not None:
            self.text, self.value = sign + "1.7976931348623157e+308", float(sign + "1.7976931348623157e+308")
        else:
            self.text, self.value = self._canonical(sign, m.group(2), m.group(3) or "", int(m.group(4) or 0)), float(text)

    def __repr__(self):
        return self.text

    @staticmethod
    def _canonical(sign, whole, frac, exp):
        digits = (whole + frac).lstrip("0") or "0"
        e = exp - len(frac)
        adjusted = e + len(digits) - 1
        if e <= 0 and adjusted >= -6:
            if e == 0:
                s = digits
            elif len(digits) > -e:
                s = digits[:len(digits) + e] + "." + digits[len(digits) + e:]
            else:
                s = "0." + "0" * (-e - len(digits)) + digits
        else:
            s = digits[0] + ("." + digits[1:] if len(digits) > 1 else "") + "E" + ("+" if adjusted >= 0 else "-") + str(abs(adjusted))
        return sign + s


_UTF8_LEN = [1] * 0x80 + [-1] * 0x40 + [0] * 2 + [2] * 30 + [3] * 16 + [4] * 5 + [0] * 11


def jq_utf8(data):
    """jq의 UTF-8 읽기: 틀린 바이트열은 jq가 자르는 단위마다 U+FFFD 하나가 된다"""
    out, i, n = [], 0, len(data)
    while i < n:
        b = data[i]
        k = _UTF8_LEN[b]
        if k == 1:
            out.append(chr(b))
            i += 1
            continue
        if k <= 0:
            out.append("�")
            i += 1
            continue
        if i + k > n:
            out.append("�")
            break
        cp, j = b & (0xff >> (k + 1)), 1
        while j < k:
            if _UTF8_LEN[data[i + j]] != -1:
                cp = -1
                break
            cp = (cp << 6) | (data[i + j] & 0x3f)
            j += 1
        if cp < (0, 0, 0x80, 0x800, 0x10000)[j] or 0xD800 <= cp <= 0xDFFF or cp > 0x10FFFF:
            cp = -1
        out.append("�" if cp < 0 else chr(cp))
        i += j
    return "".join(out)


_JQ_WS = " \t\r\n"
_JQ_DELIM = frozenset(_JQ_WS + '[]{},:"')
_JQ_ESC = {'"': '"', "\\": "\\", "/": "/", "b": "\b", "f": "\f", "n": "\n", "r": "\r", "t": "\t"}


def jq_load(data, pos=False):
    """jq가 읽는 JSON 값의 흐름(앞 BOM은 건너뛴다). 읽다가 틀리면 그 자리에서 ValueError.
    pos면 (값, jq가 오류 문구에 적는 줄 번호)를 낸다.
    jq는 바이트로 낱말을 자르고, 문자열 하나의 이스케이프를 푼 바이트를 그 문자열 끝까지 UTF-8로 읽는다"""
    text = data.decode("latin-1")
    n = len(text)
    i = 3 if text.startswith("\xef\xbb\xbf") else 0

    def skip(i):
        while i < n and text[i] in _JQ_WS:
            i += 1
        return i

    def string(i):
        buf, i = [], i + 1
        while True:
            if i >= n:
                raise ValueError("문자열이 끝나지 않았다")
            c = text[i]
            if c == '"':
                return jq_utf8("".join(buf).encode("latin-1", "surrogatepass")), i + 1
            if c < " ":
                raise ValueError("제어 문자")
            if c != "\\":
                buf.append(c)
                i += 1
                continue
            e = text[i + 1:i + 2]
            if e in _JQ_ESC:
                buf.append(_JQ_ESC[e])
                i += 2
                continue
            if e != "u" or not re.fullmatch(r"[0-9a-fA-F]{4}", text[i + 2:i + 6]):
                raise ValueError("이스케이프")
            cp, i = int(text[i + 2:i + 6], 16), i + 6
            if 0xD800 <= cp <= 0xDBFF:
                low = text[i + 2:i + 6] if text[i:i + 2] == "\\u" else ""
                if not re.fullmatch(r"[dD][c-fC-F][0-9a-fA-F]{2}", low):
                    raise ValueError("서로게이트")
                cp, i = 0x10000 + ((cp - 0xD800) << 10) + (int(low, 16) - 0xDC00), i + 6
            buf.append(("�" if 0xDC00 <= cp <= 0xDFFF else chr(cp)).encode("utf-8").decode("latin-1"))

    def value(i):
        i = skip(i)
        c = text[i] if i < n else ""
        if c == "{":
            obj, i = {}, skip(i + 1)
            if text[i:i + 1] == "}":
                return obj, i + 1
            while True:
                i = skip(i)
                if text[i:i + 1] != '"':
                    raise ValueError("키")
                k, i = string(i)
                i = skip(i)
                if text[i:i + 1] != ":":
                    raise ValueError(":")
                obj[k], i = value(i + 1)
                i = skip(i)
                if text[i:i + 1] == "}":
                    return obj, i + 1
                if text[i:i + 1] != ",":
                    raise ValueError(",")
                i += 1
        if c == "[":
            arr, i = [], skip(i + 1)
            if text[i:i + 1] == "]":
                return arr, i + 1
            while True:
                v, i = value(i)
                arr.append(v)
                i = skip(i)
                if text[i:i + 1] == "]":
                    return arr, i + 1
                if text[i:i + 1] != ",":
                    raise ValueError(",")
                i += 1
        if c == '"':
            return string(i)
        j = i
        while j < n and text[j] not in _JQ_DELIM:
            j += 1
        tok = text[i:j]
        if not tok:
            raise ValueError("값이 없다")
        if tok in ("true", "false", "null"):
            return {"true": True, "false": False, "null": None}[tok], j
        if tok[0] in "tf" or tok.startswith("nu"):
            raise ValueError("Invalid literal")
        return Num(tok), j

    try:
        while True:
            i = skip(i)
            if i >= n:
                return
            v, i = value(i)
            yield (v, text.count("\n", 0, i) + ("\n" in text[i:])) if pos else v
    except RecursionError:
        raise ValueError("너무 깊다")


def jq_dump(v, ind="", sort=False):
    if v is None:
        return "null"
    if v is True:
        return "true"
    if v is False:
        return "false"
    if isinstance(v, Num):
        return v.text
    if isinstance(v, str):
        return json.dumps(v, ensure_ascii=False).replace("\x7f", "\\u007f")
    inner = ind + "  "
    if isinstance(v, list):
        if not v:
            return "[]"
        return "[\n" + ",\n".join(inner + jq_dump(x, inner, sort) for x in v) + "\n" + ind + "]"
    if not v:
        return "{}"
    items = sorted(v.items()) if sort else v.items()
    return "{\n" + ",\n".join(inner + jq_dump(k) + ": " + jq_dump(x, inner, sort) for k, x in items) + "\n" + ind + "}"


def jq_eq(a, b):
    if isinstance(a, Num) and isinstance(b, Num):
        return a.value == b.value
    if type(a) is not type(b):
        return False
    if isinstance(a, list):
        return len(a) == len(b) and all(jq_eq(x, y) for x, y in zip(a, b))
    if isinstance(a, dict):
        return a.keys() == b.keys() and all(jq_eq(a[k], b[k]) for k in a)
    return a == b


def jq_kind(v):
    if v is None:
        return "null"
    if isinstance(v, bool):
        return "boolean"
    return {str: "string", list: "array", dict: "object"}.get(type(v), "number")


def jq_index(obj, key):
    """.key (객체·null만, 아니면 오류)"""
    if obj is None:
        return None
    if not isinstance(obj, dict):
        raise JqError('Cannot index %s with string "%s"' % (jq_kind(obj), key))
    return obj.get(key)


def jq_iter_try(v):
    """.[]? (객체·배열만, 아니면 아무것도 내지 않는다)"""
    if isinstance(v, list):
        return list(v)
    if isinstance(v, dict):
        return list(v.values())
    return []


def jq_iter(v):
    if isinstance(v, list):
        return list(v)
    if isinstance(v, dict):
        return list(v.values())
    raise JqError("Cannot iterate over %s" % jq_kind(v) + ("" if v is None else " (%s)" % jq_dump(v)))


def jq_contains(a, b):
    if isinstance(a, str) and isinstance(b, str):
        return b in a
    raise JqError  # 이 합치기에서 b는 늘 하네스 hook의 명령 글이다


def jq_lines(data, fn, err=None):
    """$(… | jq -r '<식>')의 줄들. 값마다 fn(값)이 내는 줄을 모으고, 식이 틀린 값은 jq처럼 오류 문구를 내고 다음 값으로 간다.
    입력이 JSON이 아니면 거기서 멈춘다"""
    err = sys.stderr if err is None else err
    outs = []
    if isinstance(data, str):
        data = data.encode("utf-8", "surrogateescape")
    try:
        for v, line in jq_load(data, pos=True):
            try:
                for x in fn(v):
                    outs.append(x)
            except JqError as e:
                err.write("jq: error (at <stdin>:%d): %s\n" % (line, e))
    except ValueError:
        err.write("jq: parse error: 입력이 JSON이 아니다\n")
    try:
        err.flush()
    except (OSError, ValueError, AttributeError):
        pass
    return outs


def jq_raw(v):
    """jq -r 이 내는 값 한 줄"""
    if isinstance(v, str):
        return v
    return "null" if v is None else "true" if v is True else "false" if v is False else jq_dump(v)


# --- awk가 읽던 기록 파일(탭으로 칸을 나눈 줄)


_AWK_NUM = re.compile(r"[ \t\n]*[-+]?(\d+\.?\d*|\.\d+)([eE][-+]?\d+)?[ \t\n]*\Z")


def awk_num(s):
    """awk의 문자열 → 수(앞의 수만 읽고 아니면 0)"""
    m = re.match(r"\s*[-+]?(\d+\.?\d*|\.\d+)([eE][-+]?\d+)?", s or "")
    return float(m.group(0)) if m else 0.0


def awk_strnum(s):
    """awk가 수로 보는 글(입력 칸·-v 값)이면 그 수, 아니면 None"""
    return float(s) if s is not None and _AWK_NUM.match(s) else None


def awk_eq(a, b):
    """awk의 $n == v: 둘 다 수로 보이면 수로, 아니면 바이트로 비교한다(LC_ALL=C)"""
    x, y = awk_strnum(a), awk_strnum(b)
    return x == y if x is not None and y is not None else a == b


_AWK_ESC = {"\\": "\\", '"': '"', "/": "/", "a": "\a", "b": "\b", "f": "\f", "n": "\n", "r": "\r", "t": "\t", "v": "\v"}


def awk_v(s):
    """awk -v name=값 이 값의 역슬래시 이스케이프를 푼 글"""
    if "\\" not in s:
        return s
    out, i = [], 0
    while i < len(s):
        c = s[i]
        if c != "\\" or i + 1 >= len(s):
            out.append(c)
            i += 1
            continue
        e = s[i + 1]
        m = re.match(r"[0-7]{1,3}", s[i + 1:])
        if m:
            out.append(chr(int(m.group(0), 8)))
            i += 1 + len(m.group(0))
        elif e in _AWK_ESC:
            out.append(_AWK_ESC[e])
            i += 2
        else:
            out.append("\\" + e)
            i += 2
    return "".join(out)


def col(fields, i):
    """awk의 $i: 없는 칸은 빈 값"""
    return fields[i - 1] if len(fields) >= i else ""


LEDGERS = {  # handoff 폴더의 장부(<이름>.tsv)와 그 머리 줄. 읽는 쪽이 칸 순서로 읽으므로 새 칸은 끝에 더한다
    "sessions": ("epoch", "time", "role", "tool", "model", "session_id", "source", "transcript", "terminal"),
    "received": ("epoch", "time", "role", "session_id", "tag", "task", "grade", "verify"),
    "reports": ("epoch", "time", "role", "session_id", "tag", "task", "sha", "result", "message"),
    "checks": ("epoch", "time", "role", "session_id", "sha", "result", "seconds", "queue_s"),
    "verdicts": ("epoch", "time", "role", "task", "base", "sha", "patch", "result", "record", "tool", "model", "effort", "seconds"),
}


def ledger_append(folder, name, cells):
    """장부에 한 줄을 더한다. 빈 장부면 머리 줄을 먼저 쓴다"""
    with open(os.path.join(folder, name + ".tsv"), "a", encoding="utf-8", errors="surrogateescape") as f:
        if os.fstat(f.fileno()).st_size == 0:
            f.write("\t".join(LEDGERS[name]) + "\n")
        f.write("\t".join(cells) + "\n")


def awk_rows(path):
    """awk가 읽는 줄(레코드)들. 열지 못하면 None(awk는 오류로 끝나 END도 돌지 않는다)"""
    try:
        with open(path, "rb") as f:
            data = f.read().decode("utf-8", "surrogateescape")
    except OSError:
        return None
    rows = data.split("\n")
    if data.endswith("\n") or not data:
        rows.pop()
    return rows


def awk_fmt(x):
    """awk의 print 수: 정수면 정수로, 아니면 %.6g"""
    return "%d" % x if x == int(x) and abs(x) < 1e16 else "%.6g" % x


def ifs_read(line, n, ws="\t"):
    """IFS=<공백 글자> read -r v1 … vn: 앞뒤의 구분 글자를 떼고, 이어진 구분 글자는 하나로 보며, 마지막 변수가 나머지를 받는다"""
    vals, rest = [], line.strip(ws)
    for _ in range(n - 1):
        m = re.search("[%s]+" % re.escape(ws), rest)
        if not m:
            vals.append(rest)
            rest = ""
            continue
        vals.append(rest[:m.start()])
        rest = rest[m.end():]
    vals.append(rest.rstrip(ws))
    return vals


# --- 셸의 산술·비교·인용


def test_int(s):
    """[ "${s:-0}" -ge … ]의 정수. 빈 값은 0, [ 가 받지 않는 값(1_00, 0x10)은 ValueError"""
    if "_" in (s or ""):
        raise ValueError(s)
    return int(s or 0)


def bash_int(expr):
    """bash $(( expr ))의 값. 10진 정수가 아니면 bash가 계산한다. 틀린 식이면 bash 문구를 내고 셸처럼 끝 코드 1로 끝낸다"""
    e = str(expr).strip(" \t\n")
    if re.fullmatch(r"[-+]?(0|[1-9][0-9]{0,17})", e):
        return int(e)
    flush()
    p = subprocess.run(["bash", "-uc", 'printf "%s" "$(( $1 ))"', sys.argv[0], str(expr)], stdout=subprocess.PIPE)
    if p.returncode != 0:
        sys.exit(1)
    return int(p.stdout)


_CMP = {"lt": operator.lt, "le": operator.le, "gt": operator.gt, "ge": operator.ge, "eq": operator.eq, "ne": operator.ne}
_DECIMAL = re.compile(r"[ \t\n]*[-+]?(0|[1-9][0-9]{0,17})[ \t\n]*")


def bash_cmp(a, op, b):
    """[[ a -op b ]] (op: lt le gt ge eq ne). 10진 정수가 아니면 bash가 판단한다(틀린 식은 bash 문구를 내고 거짓)"""
    if _DECIMAL.fullmatch(str(a)) and _DECIMAL.fullmatch(str(b)):
        return _CMP[op](int(a), int(b))
    flush()
    return subprocess.run(["bash", "-c", '[[ "$1" -%s "$2" ]]' % op, sys.argv[0], str(a), str(b)]).returncode == 0


def shell_quote_q(args):
    """bash의 printf '%q ' 와 같은 글(판마다 다르므로 bash에 맡긴다)"""
    if not args:
        return ""
    return subprocess.run(["bash", "-c", 'printf "%q " "$@"', "_"] + list(args), stdout=subprocess.PIPE,
                          check=True).stdout.decode("utf-8", "surrogateescape")
