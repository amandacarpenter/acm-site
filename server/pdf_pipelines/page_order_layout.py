"""Paginate DOCX in a separate, resource-bounded LibreOffice process."""
import ctypes
import errno
import os
import re
import resource
import signal
import subprocess
import sys
import tempfile
import zipfile
from pathlib import Path
from xml.etree import ElementTree as ET


def restrict():
    # LibreOffice needs Unix sockets for its local process coordination, not IP.
    lib = ctypes.CDLL("libseccomp.so.2", use_errno=True)
    class Compare(ctypes.Structure):
        _fields_ = [("arg", ctypes.c_uint), ("op", ctypes.c_uint),
                    ("value", ctypes.c_uint64), ("unused", ctypes.c_uint64)]
    lib.seccomp_init.restype = ctypes.c_void_p
    ctx = ctypes.c_void_p(lib.seccomp_init(0x7fff0000))
    for syscall in (b"socket", b"socketpair"):
        nr = lib.seccomp_syscall_resolve_name(syscall)
        if lib.seccomp_rule_add_array(ctx, 0x50000 | errno.EPERM, nr, 1, ctypes.byref(Compare(0, 1, 1, 0))) != 0:
            raise RuntimeError("Cannot restrict renderer")
    if lib.seccomp_load(ctx) != 0:
        raise RuntimeError("Cannot restrict renderer")
    resource.setrlimit(resource.RLIMIT_CPU, (35, 40))
    resource.setrlimit(resource.RLIMIT_FSIZE, (64 << 20, 64 << 20))
    resource.setrlimit(resource.RLIMIT_AS, (2 << 30, 2 << 30))
    if os.getuid() == 0:
        os.setgroups([])
        os.setgid(65534)
        os.setuid(65534)


def convert():
    with tempfile.TemporaryDirectory(prefix="page-layout-") as directory:
        root = Path(directory)
        source = root / "input.docx"
        source.write_bytes(sys.stdin.buffer.read(25 * 1024**2 + 1))
        with zipfile.ZipFile(source) as z:
            files = z.infolist()
            if (source.stat().st_size > 25 << 20 or len(files) > 4000
                    or sum(f.file_size for f in files) > 100 << 20
                    or "word/document.xml" not in z.namelist()):
                raise ValueError("Invalid Word document")
            if len(set(z.namelist())) != len(files):
                raise ValueError("Ambiguous Word package")
            for f in files:
                n = f.filename.lower()
                if any(s in n for s in ("vbaproject", "activex/", "embeddings/", "../")):
                    raise ValueError("Active content is not supported")
                if n.endswith((".rels", ".xml")):
                    xml = z.read(f)
                    if b"<!DOCTYPE" in xml.upper() or b"<!ENTITY" in xml.upper() or b"\x00" in xml:
                        raise ValueError("Unsupported XML")
                    tree = ET.fromstring(xml)
                    if n.startswith("word/"):
                        instructions = " ".join((node.text or "") if node.tag.endswith("}instrText") else value
                                                for node in tree.iter()
                                                for value in ([""] if node.tag.endswith("}instrText") else
                                                              [v for k, v in node.attrib.items() if k.endswith("}instr")]))
                        if re.search(r"\b(INCLUDE(?:TEXT|PICTURE)|DDE(?:AUTO)?|DATABASE|LINK)\b", instructions, re.I):
                            raise ValueError("External field content is not supported")
                    if n.endswith(".rels"):
                        for rel in tree:
                            if rel.get("TargetMode") == "External" and not rel.get("Type", "").endswith("/hyperlink"):
                                raise ValueError("External resources are not supported")
        if os.getuid() == 0:
            os.chown(root, 65534, 65534)
            os.chown(source, 65534, 65534)
        proc = subprocess.Popen(["/usr/bin/libreoffice", "-env:UserInstallation=" + (root / "profile").as_uri(),
                                "--headless", "--norestore", "--convert-to", "pdf:writer_pdf_Export", "--outdir",
                                directory, str(source)], cwd=directory, env={"PATH": "/usr/bin:/bin", "HOME": directory,
                                "TMPDIR": directory, "LANG": "C.UTF-8"}, stdin=subprocess.DEVNULL,
                                stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, preexec_fn=restrict, start_new_session=True)
        try:
            if proc.wait(timeout=45):
                raise ValueError("Layout failed")
        finally:
            try: os.killpg(proc.pid, signal.SIGKILL)
            except ProcessLookupError: pass
        out = root / "input.pdf"
        if out.is_symlink() or not (0 < out.stat().st_size <= 25 << 20):
            raise ValueError("Layout exceeds limit")
        sys.stdout.buffer.write(out.read_bytes())


if __name__ == "__main__":
    convert()
