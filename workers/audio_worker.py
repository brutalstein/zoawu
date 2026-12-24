"""Run an audio worker and end its process tree when the daemon pipe closes."""

import ctypes
import os
import runpy
import signal
import struct
import sys
import threading
import time

if os.name == "nt":
    import msvcrt


def guard():
    if os.name == "nt":
        kernel = ctypes.WinDLL("kernel32", use_last_error=True)
        kernel.CreateJobObjectW.restype = ctypes.c_void_p
        kernel.GetCurrentProcess.restype = ctypes.c_void_p
        job = ctypes.c_void_p(kernel.CreateJobObjectW(None, None))
        # JOBOBJECT_EXTENDED_LIMIT_INFORMATION on Win64 and Win32, with KILL_ON_JOB_CLOSE.
        limits = ctypes.create_string_buffer(144 if ctypes.sizeof(ctypes.c_void_p) == 8 else 112)
        struct.pack_into("<I", limits, 16, 0x2000)
        if not job.value or not kernel.SetInformationJobObject(job, 9, limits, len(limits)) or not kernel.AssignProcessToJobObject(job, ctypes.c_void_p(kernel.GetCurrentProcess())):
            raise ctypes.WinError(ctypes.get_last_error())
    else:
        os.setsid()

    def watch():
        try:
            if os.name == "nt":
                # Looked at and never read: Windows makes everybody else who asks about a pipe wait while it is being read.
                pipe = ctypes.c_void_p(msvcrt.get_osfhandle(0))
                while kernel.PeekNamedPipe(pipe, None, 0, None, None, None):
                    time.sleep(0.25)
            else:
                while os.read(0, 1):
                    pass
        finally:
            if os.name != "nt":
                os.killpg(os.getpgrp(), signal.SIGKILL)
            os._exit(1)

    threading.Thread(target=watch, daemon=True).start()


if __name__ == "__main__":
    guard()
    sys.argv = sys.argv[1:]
    sys.path.insert(0, os.path.dirname(sys.argv[0]))
    runpy.run_path(sys.argv[0], run_name="__main__")
