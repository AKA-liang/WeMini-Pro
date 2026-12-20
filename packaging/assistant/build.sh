#!/bin/bash
# Run as the build user from a new, private staging directory. Never install on the builder.
set -euo pipefail
umask 022
version=${1:-8-check}
case "$version" in
  3) ;;
  4|6|7|8)
    identity=$(security find-identity -v -p codesigning | awk '/"Apple Development:/ {print $2}')
    [[ "$identity" =~ ^[0-9A-Fa-f]{40}$ ]] || { echo "需要一张可用的 Apple Development 证书。" >&2; exit 1; }
    ;;
  4-check|6-check|7-check|8-check) identity=- ;;
  *) exit 2 ;;
esac
signApp() {
  if [[ "$identity" = - ]]; then
    codesign --force --sign - "$1"
  else
    codesign --force --timestamp --options runtime --sign "$identity" "$1"
    codesign -dvv "$1" 2>&1 | grep '^Authority=Apple Development:' >/dev/null
    codesign -dvv "$1" 2>&1 | grep '^Timestamp=' >/dev/null
  fi
  codesign --verify --strict --deep "$1"
}
output=$(mktemp -d "$PWD/build.XXXXXXXX")
root="$output/root"
scripts="$output/scripts"
agent="$root/usr/local/mesh_services/meshagent/meshagent"
app="$root/Applications/WeMini.app"
mkdir -p "$agent" "$scripts" "$root/Library/LaunchAgents" "$root/Library/LaunchDaemons" "$app/Contents/MacOS"
src=/Library/WeMini/meshcentral-data
key=$(sudo -n /usr/bin/openssl x509 -pubkey -noout -in "$src/agentserver-cert-public.crt" | /usr/bin/openssl rsa -pubin -RSAPublicKey_out -outform DER 2>/dev/null | /usr/bin/openssl dgst -sha384 | /usr/bin/awk '{print toupper($NF)}')
test "${#key}" = 96
tr -d '\r' < meshagent.msh | grep -Fx "ServerID=$key" >/dev/null
grep -Fq 'MeshServer=wss://192.0.2.120:8444/agent.ashx' meshagent.msh
sudo -n cat "$src/agentbuilds/legacy-1.2.6/meshagent_osx-arm-64" > "$agent/meshagent"
echo "5bad4449e361b0a1f35e660f5d2b6cfdb11abf4adbb859719fccc6987800aca9  $agent/meshagent" | shasum -a 256 -c -
chmod 755 "$agent/meshagent"
install -m 644 meshagent.msh "$agent/"
install -m 644 meshagent.plist "$root/Library/LaunchDaemons/"
install -m 644 meshagent-launchagent.plist com.wemini.onboarding.plist "$root/Library/LaunchAgents/"
install -m 644 Info.plist "$app/Contents/"
for script in preinstall postinstall; do /bin/bash -n "$script"; install -m 755 "$script" "$scripts/"; done
for f in ./*.plist; do plutil -lint "$f"; done
setup=(main.swift)
if [[ "$version" == 6* || "$version" == 7* ]]; then setup=(-parse-as-library Team.swift); fi
if [[ "$version" == 8* ]]; then
    for script in preinstall postinstall; do
        /bin/bash -n "${script}8"
        install -m 755 "${script}8" "$scripts/$script"
    done
    sed -i '' 's@wss://192.0.2.120:8444/agent.ashx@wss://127.0.0.1:18447/agent.ashx@' "$agent/meshagent.msh"
    grep -Fq 'MeshServer=wss://127.0.0.1:18447/agent.ashx' "$agent/meshagent.msh"
    swiftc -target arm64-apple-macos13.0 -module-cache-path "$PWD/modules" -O -parse-as-library Agent.swift Network8.swift Identity.swift Retry.swift -o "$agent/WeMiniLAN6"
    signApp "$agent/WeMiniLAN6"
    install -m 644 com.wemini.lan6.plist "$root/Library/LaunchDaemons/"
    /bin/bash -n team-tools.sh
    install -m 755 team-tools.sh "$agent/"
    sudo -n cat "$src/root-cert-public.crt" > "$agent/office-ca.crt"
    openssl x509 -in "$agent/office-ca.crt" -noout -checkend 0
    setup=(-D LAN6 -D TEAM8 -parse-as-library Team.swift Retry.swift)
elif [[ "$version" == 7* ]]; then
    sed -i '' 's@wss://192.0.2.120:8444/agent.ashx@wss://127.0.0.1:18447/agent.ashx@' "$agent/meshagent.msh"
    grep -Fq 'MeshServer=wss://127.0.0.1:18447/agent.ashx' "$agent/meshagent.msh"
    sed -i '' 's@^dir=@/bin/launchctl bootstrap system /Library/LaunchDaemons/com.wemini.lan6.plist || exit 1\
dir=@' "$scripts/postinstall"
    sed -i '' 's@for path in /Library/LaunchDaemons/meshagent.plist@for path in /Library/LaunchDaemons/com.wemini.lan6.plist /Library/LaunchDaemons/meshagent.plist@' "$scripts/preinstall"
    for script in preinstall postinstall; do /bin/bash -n "$scripts/$script"; done
    swiftc -target arm64-apple-macos13.0 -module-cache-path "$PWD/modules" -O LAN6.swift -o "$agent/WeMiniLAN6"
    signApp "$agent/WeMiniLAN6"
    install -m 644 com.wemini.lan6.plist "$root/Library/LaunchDaemons/"
    setup=(-D LAN6 -parse-as-library Team.swift)
fi
swiftc -target arm64-apple-macos13.0 -module-cache-path "$PWD/modules" -O Agent.swift "${setup[@]}" -o "$app/Contents/MacOS/WeMiniSetup"
if [[ "$version" = 3 ]]; then
    codesign --force --sign - --identifier com.wemini.onboarding "$app"
else
    plutil -replace CFBundleVersion -string "${version%-check}" "$app/Contents/Info.plist"
    plutil -replace CFBundleShortVersionString -string "${version%-check}.0" "$app/Contents/Info.plist"
    signApp "$app"
fi
codesign --verify --strict "$app"
pkgbuild --analyze --root "$root" "$output/components.plist"
plutil -replace 0.BundleIsRelocatable -bool NO "$output/components.plist"
pkgbuild --root "$root" --scripts "$scripts" --component-plist "$output/components.plist" --ownership recommended --install-location / --identifier com.wemini.onboarding.pilot --version "${version%-check}.0" "$output/WeMini.pkg"
pkgutil --expand-full "$output/WeMini.pkg" "$output/verify"
test -x "$output/verify/Scripts/preinstall"
test -x "$output/verify/Scripts/postinstall"
test -x "$output/verify/Payload/usr/local/mesh_services/meshagent/meshagent/meshagent"
cmp "$output/verify/Payload/usr/local/mesh_services/meshagent/meshagent/meshagent.msh" "$agent/meshagent.msh"
if [[ "$version" == 7* || "$version" == 8* ]]; then
    codesign --verify --strict "$output/verify/Payload/usr/local/mesh_services/meshagent/meshagent/WeMiniLAN6"
    grep -Fq 'bootstrap system /Library/LaunchDaemons/com.wemini.lan6.plist' "$output/verify/Scripts/postinstall"
fi
codesign --verify --strict "$output/verify/Payload/Applications/WeMini.app"
lsbom -s "$output/verify/Bom" | grep -E 'meshagent.msh|WeMiniSetup|onboarding.plist'
if [[ "$version" = 3 ]]; then
    cp "$output/WeMini.pkg" WeMini-Pilot-v3.pkg
    shasum -a 256 WeMini-Pilot-v3.pkg
    exit 0
fi
launcher="$output/image/安装 WeMini.app"
mkdir -p "$launcher/Contents/MacOS" "$launcher/Contents/Resources"
info="$launcher/Contents/Info.plist"
cp "$app/Contents/Info.plist" "$info"
plutil -remove LSUIElement "$info"
plutil -replace CFBundleIdentifier -string com.wemini.pilot.installer "$info"
plutil -replace CFBundleExecutable -string WeMiniInstaller "$info"
plutil -replace CFBundleName -string '安装 WeMini' "$info"
plutil -lint "$info"
cp "$output/WeMini.pkg" "$launcher/Contents/Resources/WeMini.pkg"
pkgHash=$(shasum -a 256 "$output/WeMini.pkg" | cut -d' ' -f1)
printf 'let expectedPackageHash = "%s"\n' "$pkgHash" > "$output/Expected.swift"
flags=(-parse-as-library)
if [[ "$version" == 8* ]]; then flags+=(-D TEAM8); fi
if [[ "$version" == 7* ]]; then flags+=(-D LAN6); fi
swiftc -target arm64-apple-macos13.0 -module-cache-path "$PWD/modules" -O "${flags[@]}" Install.swift "$output/Expected.swift" -o "$launcher/Contents/MacOS/WeMiniInstaller"
signApp "$launcher"
dmg="$output/WeMini-Pilot-v$version.dmg"
if [[ "$version" == 6* || "$version" == 7* ]]; then
    dmg="$output/WeMini-LAN-v$version.dmg"
    if [[ "$version" == 7* ]]; then dmg="$output/WeMini-IPv6-v$version.dmg"; fi
    if grep -aErq 'WeMiniRelay|WeMiniContinuity|112[.]124[.]68[.]209|wm-pilot|18445/agent' "$output/verify/Payload" "$output/verify/Scripts"; then
        echo "意外包含已停用的中转配置" >&2
        exit 1
    fi
fi
if [[ "$version" == 8* ]]; then
    dmg="$output/WeMini-LAN-v$version.dmg"
    install -m 644 first-install.txt "$output/image/首次安装说明.txt"
    for item in preinstall postinstall; do cmp "${item}8" "$output/verify/Scripts/$item"; done
    if grep -aErq '112[.]124[.]68[.]209|wm-pilot|18445/agent|BEGIN .*PRIVATE KEY' "$output/verify/Payload" "$output/verify/Scripts"; then exit 1; fi
fi
hdiutil create -volname "WeMini ${version%-check}" -srcfolder "$output/image" -fs HFS+ -format UDZO "$dmg"
if [[ "$identity" != - ]]; then
    codesign --timestamp --sign "$identity" --identifier com.wemini.pilot.image "$dmg"
    codesign --verify --strict "$dmg"
fi
hdiutil verify "$dmg" >/dev/null
mount="$output/mounted"
mkdir "$mount"
hdiutil attach -readonly -nobrowse -noautoopen -mountpoint "$mount" "$dmg" >/dev/null
trap 'hdiutil detach "$mount" >/dev/null' EXIT
mounted=$(find "$mount" -maxdepth 1 -type d -name '*.app' -print)
test -d "$mounted/Contents/MacOS"
codesign --verify --strict --deep "$mounted"
cmp "$mounted/Contents/Resources/WeMini.pkg" "$output/WeMini.pkg"
if [[ "$version" == 8* ]]; then
    cmp first-install.txt "$mount/首次安装说明.txt"
    # Report system trust separately from file integrity. Never change Gatekeeper settings.
    {
        for file in "$mounted" "$output/verify/Payload/Applications/WeMini.app" "$agent/meshagent" "$agent/WeMiniLAN6"; do
            echo "检查 ${file##*/}"
            codesign --verify --strict "$file" || exit 1
            spctl -a -t execute -vv "$file" || echo "系统未放行此项"
        done
        pkgutil --check-signature "$output/WeMini.pkg" || echo "安装包无受信任的安装器签名"
        spctl -a -t install -vv "$output/WeMini.pkg" || echo "系统未放行 PKG"
        spctl -a -t open --context context:primary-signature -vv "$dmg" || echo "系统未放行 DMG"
    } > "$output/trust.log" 2>&1
fi
cmp "$agent/meshagent" "$output/verify/Payload/usr/local/mesh_services/meshagent/meshagent/meshagent"
hdiutil detach "$mount" >/dev/null
trap - EXIT
cp "$dmg" "${dmg##*/}"
if [[ "$version" == 8* ]]; then
    shasum -a 256 "${dmg##*/}" | tee "${dmg##*/}.sha256"
    cp first-install.txt "首次安装说明.txt"
    cat "$output/trust.log"
else
    shasum -a 256 "${dmg##*/}"
fi
