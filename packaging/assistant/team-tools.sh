#!/bin/bash
# Invoked by the authenticated MeshAgent for office inventory and confirmed package jobs.
set -euo pipefail
export PATH=/usr/bin:/bin:/usr/sbin:/sbin
umask 077
envfile=/etc/zshenv.wemini
case "$1" in
    registered)
        receipt=/usr/local/mesh_services/meshagent/meshagent/meshagent.registered
        tmp=$(mktemp "$receipt.XXXXXXXX")
        trap 'rm -f "$tmp"' EXIT
        uuidgen > "$tmp"
        chmod 644 "$tmp"
        mv -f "$tmp" "$receipt"
        ;;
    inventory)
        boot=$(sysctl -n kern.boottime | awk '{print $4}' | tr -d ,)
        disk=$(df -k /System/Volumes/Data | awk 'END {print int($4/1048576)}')
        cpu=$(ps -A -o %cpu= | awk -v cores="$(sysctl -n hw.logicalcpu)" '{n+=$1} END {print int(n/cores)}')
        memory=$(vm_stat | awk -v total="$(sysctl -n hw.memsize)" '
            /page size of/ {size=$8}
            /Pages free:|Pages inactive:|Pages speculative:/ {free+=$NF}
            END {print int(100-100*free*size/total)}')
        echo "$(( $(date +%s) - boot )) $disk $cpu $memory"
        find /Applications -maxdepth 2 -type d -name '*.app' -prune -exec basename {} .app \; | sed -n '1,300p'
        ;;
    inspect)
        [[ "$2" =~ ^[A-Za-z0-9][A-Za-z0-9.-]+$ ]] || exit 2
        [ -d /Applications ] || exit 3
        result=absent
        for item in /Applications/*.app /Applications/*/*.app; do
            [[ -d "$item" ]] || continue
            info="$item/Contents/Info.plist"
            if ! identifier=$(plutil -extract CFBundleIdentifier raw "$info" 2>/dev/null); then result=unknown; continue; fi
            [[ "$identifier" = "$2" ]] || continue
            v=$(plutil -extract CFBundleShortVersionString raw "$info" 2>/dev/null || echo unknown)
            processes=$(ps -axo comm=)
            if grep -F "$item/Contents/" <<<"$processes" >/dev/null; then echo running; else echo "installed $v"; fi
            exit 0
        done
        echo "$result"
        ;;
    install)
        [[ "$2" =~ ^[a-f0-9]{64}$ && "$3" =~ ^[a-f0-9]{64}$ ]] || exit 2
        directory=$(mktemp -d /private/var/tmp/wemini.XXXXXXXX)
        file="$directory/Software.pkg"
        trap 'rm -f "$file"; rmdir "$directory"' EXIT
        curl --noproxy '*' --proto '=https' --max-time 900 --fail --silent --show-error \
            --cacert /usr/local/mesh_services/meshagent/meshagent/office-ca.crt \
            "https://127.0.0.1:18447/wemini-package/$2" -o "$file" || { echo 下载失败; exit 3; }
        [[ $(shasum -a 256 "$file"|cut -d' ' -f1) = "$3" ]] || { echo 文件校验失败; exit 4; }
        spctl --assess --type install "$file" || { echo 系统未允许安装此软件; exit 5; }
        restart=$(installer -query RestartAction -pkg "$file" -target /) || exit 6
        [[ "$restart" = None || "$restart" = NoRestart ]] || { echo 需要单独安排重启或退出登录; exit 7; }
        installer -pkg "$file" -target /
        ;;
    read-env)
        if [[ -e "$envfile" ]]; then
            grep -Fx '[ ! -r /etc/zshenv.wemini ] || . /etc/zshenv.wemini' /etc/zshenv >/dev/null || exit 8
            [[ ! -L "$envfile" && $(head -1 "$envfile") = '# WeMini environment' ]] || exit 8
            sed -n '2s/^# //p' "$envfile"
        else echo e30=; fi
        ;;
    apply-env)
        # Only manage our own fragment, never replace an existing shell profile.
        [[ ! -L "$envfile" && ! -L /etc/zshenv ]] || exit 8
        if [[ -e "$envfile" ]]; then [[ $(head -1 "$envfile") = '# WeMini environment' ]] || exit 8; fi
        line='[ ! -r /etc/zshenv.wemini ] || . /etc/zshenv.wemini'
        if [[ -e /etc/zshenv ]] && ! grep -Fx "$line" /etc/zshenv >/dev/null; then
            echo '系统已有其他终端配置，请先由管理员核对。'; exit 8
        fi
        tmp=$(mktemp /etc/wemini.XXXXXXXX)
        trap 'rm -f "$tmp"' EXIT
        printf %s "$2" | base64 -D > "$tmp"
        [[ $(head -1 "$tmp") = '# WeMini environment' ]] || exit 9
        /bin/zsh -fn "$tmp"
        chmod 644 "$tmp"
        mv -f "$tmp" "$envfile"
        if [[ ! -e /etc/zshenv ]]; then
            printf '%s\n' "$line" > /etc/zshenv
            chmod 644 /etc/zshenv
        fi
        ;;
    *) exit 2 ;;
esac
