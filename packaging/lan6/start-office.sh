#!/bin/bash
# launchd runs this once per boot as the existing unprivileged service account.
set -eu
previous=starting
while :; do
    current=$(/usr/sbin/ipconfig getifaddr en1 2>/dev/null || true)
    if [ "$current" = '192.0.2.120' ]; then break; fi
    if [ "$previous" != "$current" ]; then
        if [ -n "$current" ]; then
            echo "WeMini 等待原办公地址。Wi-Fi 地址已变化，请核对 DHCP 保留地址，服务尚未启动。" >&2
        else
            echo "WeMini 等待办公 Wi-Fi 就绪。" >&2
        fi
        previous=$current
    fi
    /bin/sleep 5
done
exec /Library/WeMini/runtime/bin/node /Library/WeMini/app/node_modules/meshcentral
