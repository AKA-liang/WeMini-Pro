"""Reuse the approved v2 Apple Silicon client, never its Windows server ID."""
from pathlib import Path
from hashlib import sha256
from xml.etree import ElementTree as ET
import gzip, plistlib, re, struct, sys, zlib

import os

V2 = os.environ.get("WEMINI_V2_SHA256", "").lower()
ARM = "5bad4449e361b0a1f35e660f5d2b6cfdb11abf4adbb859719fccc6987800aca9"

def payload(pkg):
    if sha256(pkg).hexdigest() != V2:
        raise ValueError("Wrong v2 package")
    _, header, _, compressed, _, _ = struct.unpack_from(">4sHHQQI",pkg)
    pos = header + compressed
    toc = ET.fromstring(zlib.decompress(pkg[header:pos]))
    item = next(i for i in toc.iter("file") if i.findtext("name")=="Payload")
    start = pos + int(item.findtext("data/offset"))
    buf = gzip.decompress(pkg[start:start+int(item.findtext("data/length"))])
    files = {}
    while buf:
        if buf[:6] != b"070707":
            raise ValueError("Unexpected cpio format")
        end = 76+int(buf[59:65],8)
        name = buf[76:end-1].decode()
        size = int(buf[65:76],8)
        if size:
            files[Path(name).name] = buf[end:end+size]
        buf = buf[end+size:]
    return files

def prepare(old, output, serverid):
    files = payload(old.read_bytes())
    if sha256(files["meshagent"]).hexdigest() != ARM:
        raise ValueError("Agent integrity")
    if not re.fullmatch("[0-9A-Fa-f]{96}",serverid):
        raise ValueError("Expected the agent server public key SHA-384")
    output.mkdir(parents=True,exist_ok=True)
    for plist in ["meshagent.plist","meshagent-launchagent.plist"]:
        assert plistlib.loads(files[plist])["ProgramArguments"][0] == "/usr/local/mesh_services/meshagent/meshagent/meshagent"
        (output/plist).write_bytes(files[plist])
    old_msh = files["meshagent.msh"]
    msh,n = re.subn(rb"(?m)^ServerID=[0-9A-Fa-f]{96}(?=\r?$)",b"ServerID="+serverid.upper().encode(),old_msh)
    if n!=1 or b"MeshName=Mac mini\r\n" not in msh or b"MeshServer=wss://192.0.2.15:8444/agent.ashx\r\n" not in msh:
        raise ValueError("Unexpected enrollment configuration")
    (output/"meshagent.msh").write_bytes(msh.replace(b"MeshServer=wss://192.0.2.15:",b"MeshServer=wss://192.0.2.120:"))
    plist = dict(CFBundleIdentifier="com.wemini.onboarding",CFBundleExecutable="WeMiniSetup",
        CFBundleVersion="3",CFBundleShortVersionString="3.0",CFBundlePackageType="APPL",
        CFBundleName="WeMini",LSMinimumSystemVersion="13.0",LSUIElement=True,
        NSHighResolutionCapable=True,NSPrincipalClass="NSApplication")
    (output/"Info.plist").write_bytes(plistlib.dumps(plist))
    job = dict(Label=plist["CFBundleIdentifier"],RunAtLoad=True,LimitLoadToSessionType="Aqua",
               ProgramArguments=["/Applications/WeMini.app/Contents/MacOS/WeMiniSetup","--login"])
    (output/"com.wemini.onboarding.plist").write_bytes(plistlib.dumps(job))

if __name__ == "__main__":
    prepare(Path(sys.argv[1]),Path(sys.argv[2]),sys.argv[3])
