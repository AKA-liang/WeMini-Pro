"""Prepare launchd jobs in staging only. Never change the running jobs or the Mac's power settings."""
from pathlib import Path
import sys, json, plistlib

def prepare(source, bridge, config, dest):
    def read(path):
        return plistlib.loads(path.read_bytes())
    app = read(source)
    lan = read(bridge)
    settings = json.loads(config.read_text())["settings"]
    assert settings["portBind"] == settings["agentPortBind"] == "192.0.2.120"
    assert settings["userAllowedIP"] == "192.0.2.15/32,192.0.2.120/32,127.0.0.1/32"
    assert settings["agentAllowedIP"] == "192.0.2.0/24,198.51.100.0/24"
    runtime = "/Library/WeMini/runtime/bin/node"
    assert app["Label"] == "com.wemini.meshcentral"
    assert app["ProgramArguments"] == [runtime,"/Library/WeMini/app/node_modules/meshcentral"]
    args = lan["ProgramArguments"]
    assert args[:4] == [runtime,"/Library/WeMini/lan6/listen.cjs","en1","192.0.2.120"]
    assert args[4].startswith("fe80:") and len(args) == 6
    app["ProgramArguments"] = ["/bin/bash","/Library/WeMini/lan6/start-office.sh"]
    lan["ProgramArguments"] = [runtime,"/Library/WeMini/lan6/team.cjs",*args[2:5]]
    lan["Label"] = "com.wemini.lan"
    for stream in ["StandardOutPath","StandardErrorPath"]:
        lan[stream] = lan[stream].replace("lan6-test","office").replace("lan6-error","office-error")
    dest.mkdir(mode=0o700)
    for job in [app,lan]:
        assert job["UserName"] == "_wemini"
        job.update(KeepAlive=False,RunAtLoad=True)
        (dest / (job["Label"] + ".plist")).write_bytes(plistlib.dumps(job))
    # The MeshCentral parent also has its own crash restart policy.
    (dest / "settings.patch.json").write_text(json.dumps({"settings":{"restartOnServerError":False}},indent=2)+"\n")

if __name__=="__main__":
    prepare(*map(Path,sys.argv[1:]))
