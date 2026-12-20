#!/bin/bash
# Exercise the shipped script with rooted test paths and simulated launchd only.
set -euo pipefail
[ "$EUID" != 0 ] || exit 2
base=$(mktemp -d "$PWD/upgrade.XXXXXXXX")
for scenario in clean v2 v5 v7 partial unrelated symlink blocked; do
    home="$base/$scenario"
    mkdir -p "$home"/{var/log,private/var/db,Library/LaunchAgents,Library/LaunchDaemons,Applications}
    agent="$home/usr/local/mesh_services/meshagent/meshagent"
    d="$home/Library/LaunchDaemons"
    a="$home/Library/LaunchAgents"
    if [[ $scenario != clean ]]; then
        mkdir -p "$agent"
        cp meshagent.msh "$agent/"
        cp meshagent.plist "$d/"
        cp meshagent-launchagent.plist "$a/"
        touch "$agent/old.db" "$home/system-meshagent" "$home/gui-501-meshagent-launchagent"
    fi
    case "$scenario" in
      v5|v7)
        mkdir -p "$home/Applications/WeMini.app/Contents"
        cp Info.plist "$home/Applications/WeMini.app/Contents/"
        cp com.wemini.onboarding.plist "$a/"
        if [[ $scenario = v7 ]]; then
            cp com.wemini.lan6.plist "$d/"
            touch "$home/system-com.wemini.lan6"
        else
            mkdir "$home/Library/WeMiniRelay"
            touch "$home/Library/WeMiniRelay/relay_ed25519"
            cat >"$d/com.wemini.relay.pilot.plist" <<'PLIST'
<plist version="1.0"><dict><key>Label</key><string>com.wemini.relay.pilot</string>
<key>ProgramArguments</key><array><string>/usr/bin/ssh</string><string>-NT</string>
<string>-F</string><string>/dev/null</string><string>-i</string>
<string>/Library/WeMiniRelay/relay_ed25519</string></array></dict></plist>
PLIST
            touch "$home/system-com.wemini.relay.pilot"
        fi ;;
      partial) rm "$agent/meshagent.msh" ;;
      unrelated) echo 'MeshID=other' >> "$agent/meshagent.msh" ;;
      symlink) ln -s "$home/Library" "$home/Applications/WeMini.app" ;;
    esac
    # Redirect only filesystem operations. Plist contents still contain real program paths.
    {
        echo 'set -euo pipefail'
        echo 'pkgutil() { return 0; }'
        echo 'stat() { if [[ $3 = /dev/console ]];then echo 501;elif [[ $2 = %Lp ]];then echo 755;else echo 0;fi; }'
        echo 'ps() { :; }'
        cat <<'STUB'
launchctl() {
    local marker="$home/$(echo "$2"|tr / -)" domain="$d"
    if [[ $1 = print ]]; then
        [[ -f "$marker" ]] || return 1
        [[ $2 = gui/* ]] && domain="$a"
        echo "path = $domain/${2##*/}.plist"
    else
        [[ "$1" = bootout && $scenario != blocked ]] || return 1
        rm "$marker"
    fi
}
rm() {
    for path in "$@"; do
        case "$path" in -f|-rf|"$home"/*) ;; *) exit 91 ;; esac
    done
    /bin/rm "$@"
}
STUB
        sed -E '1,4d; s@(^|[=" ])/(usr/local|Applications|Library|private/var|var/log)@\1$home/\2@g; s@^(checkJob .*)"\$dir/@\1"/usr/local/mesh_services/meshagent/meshagent/@; s@^(checkJob .*)"\$app/@\1"/Applications/WeMini.app/@; s@^(checkJob .*)\$home/Library/@\1/Library/@;s@= \$home/Library/WeMiniRelay/relay_ed25519@= /Library/WeMiniRelay/relay_ed25519@' preinstall8
    } > "$home/test.sh"
    if (export home scenario d a; /bin/bash "$home/test.sh") > "$home/output" 2>&1; then
        case "$scenario" in unrelated|symlink|blocked) exit 11 ;; esac
        [[ ! -e "$agent" && ! -e "$home/system-meshagent" && ! -e "$home/gui-501-meshagent-launchagent" && ! -e "$home/system-com.wemini.relay.pilot" && ! -e "$home/system-com.wemini.lan6" ]]
    else
        case "$scenario" in unrelated|symlink|blocked) ;; *) cat "$home/output"; exit 12 ;; esac
        [[ -f "$agent/old.db" ]] && grep -q '失败' "$home/var/log/wemini-install.log"
    fi
    echo "OK $scenario"
done
# An error after payload extraction must leave no old or partially installed service.
home="$base/failed-install"
mkdir -p "$home"/{var/log,private/var/db,Library/LaunchAgents,Library/LaunchDaemons,Applications}
d="$home/Library/LaunchDaemons"
a="$home/Library/LaunchAgents"
agent="$home/usr/local/mesh_services/meshagent/meshagent"
mkdir -p "$agent"
cp meshagent.msh "$agent/"
cp meshagent.plist "$d/"
touch "$agent/meshagent" "$agent/WeMiniLAN6" "$agent/meshagent.msh"
cp "$base/clean/test.sh" "$home/preinstall"
chmod 755 "$home/preinstall"
sed -E 's@^log=/@log=$home/@; s@^dir=/@dir=$home/@; s@^install -d .*@:@; s@^/bin/launchctl .*@false@' postinstall8 > "$home/postinstall"
export home d a
if bash "$home/postinstall" test / / >"$home/output" 2>&1; then exit 13; fi
if [[ -e "$agent" ]] || ! grep -q '本次安装未完成，已清理' "$home/var/log/wemini-install.log"; then
    cat "$home/output"; exit 14
fi
echo 'OK failed new service cleanup'
