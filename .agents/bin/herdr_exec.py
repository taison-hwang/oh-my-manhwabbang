"""herdr-timeout·herdr-detach가 명령으로 프로세스를 바꾸는 공통 부분. 검사마다 불리므로 herdr_lib를 가져오지 않는다."""
import errno
import os
import signal

EXIT_NOT_RUN = 127


def complain(text):
    os.write(2, text.encode("utf-8", "surrogateescape"))


def restore_default_signals():
    """Python이 시작하며 무시하게 바꾼 신호를 명령에 물려주지 않는다(무시된 신호는 exec 뒤에도 무시된다)"""
    for sig in (signal.SIGPIPE, signal.SIGXFSZ):
        signal.signal(sig, signal.SIG_DFL)


def exec_or_exit(command):
    """이 프로세스를 command로 바꾼다. 바꾸지 못하면 이유를 표준 오류에 쓰고 127로 끝낸다"""
    try:
        try:
            os.execvp(command[0], command)
        except OSError as e:
            if e.errno != errno.ENOEXEC:
                raise
            # '#!' 없는 실행 파일은 execvp(3)과 셸이 그러듯 sh로 돌린다. os.execvp는 이 대체를 하지 않는다
            import shutil
            os.execv("/bin/sh", ["sh", shutil.which(command[0]) or command[0]] + command[1:])
    except OSError as e:
        reason = e.strerror
    except ValueError:  # 빈 명령 이름
        reason = os.strerror(errno.ENOENT)
    complain("실행하지 못했다: %s: %s\n" % (command[0], reason))
    os._exit(EXIT_NOT_RUN)
