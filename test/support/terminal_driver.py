"""Pipe keyboard and resize events to one disposable POSIX terminal."""
import fcntl
import json
import os
import pty
import selectors
import signal
import struct
import sys
import termios
import time


def resize(fd, cols, rows):
    size = struct.pack("HHHH", rows, cols, 0, 0)
    fcntl.ioctl(fd, termios.TIOCSWINSZ, size)


pid, master = pty.fork()
if pid == 0:
    resize(0, int(sys.argv[1]), int(sys.argv[2]))
    os.execvp("opencode", ["opencode", "--standalone"])

# Only this child's process group is owned by the harness.
def shutdown(*_):
    raise SystemExit


signal.signal(signal.SIGTERM, shutdown)
pending = b""
try:
    with selectors.DefaultSelector() as events:
        events.register(master, selectors.EVENT_READ)
        events.register(0, selectors.EVENT_READ)
        while True:
            for key, _ in events.select():
                try:
                    data = os.read(key.fd, 65536)
                except OSError:
                    sys.exit(1)
                if not data:
                    sys.exit()
                if key.fd == master:
                    sys.stdout.buffer.write(data)
                    sys.stdout.buffer.flush()
                    continue
                pending += data
                while b"\n" in pending:
                    line, pending = pending.split(b"\n", 1)
                    event = json.loads(line)
                    if "keys" in event:
                        os.write(master, event["keys"].encode("utf8"))
                    else:
                        resize(master, event["cols"], event["rows"])
finally:
    os.close(master)
    try:
        os.killpg(pid, signal.SIGTERM)
        time.sleep(0.2)
        os.killpg(pid, signal.SIGKILL)
    except ProcessLookupError:
        pass
    os.waitpid(pid, 0)
