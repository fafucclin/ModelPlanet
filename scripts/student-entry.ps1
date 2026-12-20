param(
    [switch]$Wheat,
    [string]$Address = '',
    [ValidateRange(1024,65535)][int]$Port = 3010,
    [string]$Certificate = '',
    [string]$KeyFile = ''
)
$ErrorActionPreference = 'Stop'
Set-Location -LiteralPath (Split-Path -Parent $PSScriptRoot)
if ($Wheat) {
    try { $check = Invoke-RestMethod -Uri 'http://127.0.0.1:3020/api/health' -TimeoutSec 6 }
    catch { throw '请先运行「启动机器学习录课.cmd」，待教师页面打开后再开启学生入口。' }
    if ($check.app -ne 'fitlab' -or $check.status -ne 'ok') { throw '互动课堂尚未就绪。' }
} else {
    $check = Invoke-RestMethod -Uri 'http://127.0.0.1:3000/api/course/status' -TimeoutSec 6
    if ($check.setup -or !$check.local) { throw '请先在本机课程中心创建教师账号。' }
}
$addresses = @(Get-NetIPAddress -AddressFamily IPv4 -AddressState Preferred |
    Where-Object { $_.IPAddress -match '^(10\.|192\.168\.|172\.(1[6-9]|2[0-9]|3[01])\.)' })
if (!$addresses.Count) { throw '没有找到可用的局域网 IPv4 地址。' }
if (!$Address -and $addresses.Count -eq 1) { $Address = $addresses[0].IPAddress }
if (!$Address) {
    $addresses | Format-Table InterfaceAlias,IPAddress
    $Address = Read-Host '输入与学生同网段的本机 IPv4 地址'
}
if ($Address -notin $addresses.IPAddress) { throw '必须选择上列本机内网地址。' }
$protocol = 'http'
$arguments = @('-m','uvicorn','backend.student_gateway:app','--host',$Address,'--port',"$Port",'--no-proxy-headers','--no-access-log')
if ($Certificate -or $KeyFile) {
    if (!$Certificate -or !$KeyFile) { throw '请同时指定证书及私钥。' }
    $arguments += @('--ssl-certfile',$Certificate,'--ssl-keyfile',$KeyFile)
    $protocol = 'https'
} else {
    Write-Warning 'HTTP 不加密。仅限可信教学内网试用，请使用独立练习账号和非敏感数据。正式使用请配置 HTTPS。'
}
if ($Wheat) {
    Write-Output "小麦课堂学生入口 ${protocol}://${Address}:$Port/student"
    Write-Output "请在教师端开启课堂，学生用同一教学网络访问以上地址并输入六位课堂码。"
} else { Write-Output "学生入口 ${protocol}://${Address}:$Port/course" }
Write-Output '课堂结束按 Ctrl+C 关闭学生入口，教师本机服务不受影响。'
$oldOnly = $env:FITLAB_WHEAT_ONLY
$oldPort = $env:FITLAB_CLASS_WEB_PORT
try {
    if ($Wheat) {
        $env:FITLAB_WHEAT_ONLY = '1'
        $env:FITLAB_CLASS_WEB_PORT = '3020'
    }
    & .\.venv\Scripts\python.exe @arguments
} finally {
    $env:FITLAB_WHEAT_ONLY = $oldOnly
    $env:FITLAB_CLASS_WEB_PORT = $oldPort
}
