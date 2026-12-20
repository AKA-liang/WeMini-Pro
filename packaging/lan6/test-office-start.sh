#!/bin/bash
# Isolated boot simulation. Substitute only ipconfig and the final MeshCentral executable.
set -euo pipefail
[ "$EUID" != 0 ] || exit 1
source_dir=$(cd "$(dirname "$0")" && pwd)
stage=$(mktemp -d "$PWD/wait-for-wifi.XXXXXXXX")
cd "$stage"
cat >ipconfig <<'SCRIPT'
#!/bin/bash
set -eu
[ "$1" = getifaddr ] && [ "$2" = en1 ] || exit 1
echo query >> attempts
case "$(wc -l < attempts | tr -d ' ')" in
  1) exit 1 ;;
  2) echo 192.0.2.121 ;;
  *) echo 192.0.2.120 ;;
esac
SCRIPT
chmod 700 ipconfig
sed -e 's|/usr/sbin/ipconfig|./ipconfig|g' -e 's|^exec /Library/WeMini/runtime/bin/node /Library/WeMini/app/node_modules/meshcentral$|echo started >> starts|' "$source_dir/start-office.sh" > check.sh
! grep -q '/Library/WeMini/' check.sh || exit 2
/bin/bash check.sh 2> errors
[[ $(wc -l < attempts) -eq 3 && $(wc -l < starts) -eq 1 ]]
grep -q '等待办公 Wi-Fi' errors
grep -q '地址已变化' errors
echo 'PASS no Wi-Fi, unexpected DHCP lease, original address restored, single start'
