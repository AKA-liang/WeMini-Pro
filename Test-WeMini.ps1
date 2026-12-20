#requires -Version 7.0
<#
.SYNOPSIS
检查指定 Mac 的远程登录和系统版本。默认仅使用已有信任记录和密钥。
.EXAMPLE
./Test-WeMini.ps1 -ComputerName mini01.local -UserName admin -Interactive
.EXAMPLE
./Test-WeMini.ps1 -ComputerName (Get-Content ./macs.txt) -UserName admin
#>
[CmdletBinding()]
param(
    [Parameter(Mandatory, Position=0)]
    [ValidatePattern('^[a-zA-Z0-9][a-zA-Z0-9._-]*$')]
    [string[]]$ComputerName,
    [ValidatePattern('^[a-zA-Z0-9_][a-zA-Z0-9._-]*$')]
    [string]$UserName,
    [switch]$Interactive
)

$targets = @($ComputerName | Select-Object -Unique)
if ($Interactive -and $targets.Count -ne 1) {
    throw '首次交互验证请只指定一台 Mac。'
}

$options = @('-T', '-o', 'ConnectTimeout=6', '-o', 'ClearAllForwardings=yes',
             '-o', 'UpdateHostKeys=no', '-o', 'ForwardAgent=no')
if ($UserName) { $options += @('-l', $UserName) }
if ($Interactive) {
    Write-Host '首次连接请先核对 Mac 的主机指纹，再按 SSH 提示在本机输入密码。'
    $options += @('-o', 'StrictHostKeyChecking=ask', '-o', 'NumberOfPasswordPrompts=1')
} else {
    $options += @('-o', 'BatchMode=yes', '-o', 'StrictHostKeyChecking=yes')
}

$query = 'v=$(/usr/bin/sw_vers -productVersion) && m=$(/usr/sbin/sysctl -n hw.model) && u=$(/usr/bin/id -un) && printf "WEMINI|%s|%s|%s\n" "$v" "$m" "$u"'
foreach ($target in $targets) {
    $result = [ordered]@{ 地址=$target; 状态=''; 系统版本=$null; 机型=$null; 账户=$null }
    $reply = & ssh.exe @options $target $query 2>&1
    $code = $LASTEXITCODE
    $message = $reply -join "`n"
    if ($code -eq 0 -and $message -match '(?m)^WEMINI\|([0-9.]+)\|([a-zA-Z0-9,]+)\|([^|\r\n]+)\r?$') {
        $result.状态 = '已验证'
        $result.系统版本 = $Matches[1]
        $result.机型 = $Matches[2]
        $result.账户 = $Matches[3]
    } else {
        $result.状态 = switch -Regex ($message) {
            'IDENTIFICATION HAS CHANGED|key for .* has changed' { '主机指纹变更，先核实设备'; break }
            'Host key verification failed|No .*host key is known' { '需核对主机指纹'; break }
            'Permission denied|authentication failed' { '登录未通过，检查账户和授权'; break }
            'Connection refused' { '连接被拒，请检查远程登录'; break }
            'timed out|No route to host|unreachable' { '未连通，检查地址、网络和电源'; break }
            'Could not resolve hostname' { '无法解析主机名'; break }
            default { "未能读取 Mac 信息，SSH 返回码 $code" }
        }
    }
    [pscustomobject]$result
}
