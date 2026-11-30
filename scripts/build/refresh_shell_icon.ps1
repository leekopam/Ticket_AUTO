# 빌드한 exe 아이콘을 탐색기가 바로 다시 읽게 알린다.
# 같은 경로에 exe를 덮어쓰면 탐색기가 예전 아이콘을 메모리에 들고 있어 기본 Electron 아이콘이 계속 보인다.
param([Parameter(Mandatory = $true)][string]$Path)
$ErrorActionPreference = 'Stop'
$full = (Resolve-Path -LiteralPath $Path).Path
Add-Type -Namespace TicketAuto -Name Shell -MemberDefinition @'
[DllImport("shell32.dll", CharSet = CharSet.Unicode)]
public static extern void SHChangeNotify(int wEventId, uint uFlags, string dwItem1, IntPtr dwItem2);
'@
$SHCNE_UPDATEITEM = 0x00002000
$SHCNE_UPDATEDIR = 0x00001000
$SHCNE_ASSOCCHANGED = 0x08000000
$SHCNF_PATHW = 0x0005
$SHCNF_FLUSH = 0x1000
[TicketAuto.Shell]::SHChangeNotify($SHCNE_UPDATEITEM, $SHCNF_PATHW -bor $SHCNF_FLUSH, $full, [IntPtr]::Zero)
[TicketAuto.Shell]::SHChangeNotify($SHCNE_UPDATEDIR, $SHCNF_PATHW -bor $SHCNF_FLUSH, (Split-Path -Parent $full), [IntPtr]::Zero)
[TicketAuto.Shell]::SHChangeNotify($SHCNE_ASSOCCHANGED, $SHCNF_FLUSH, $null, [IntPtr]::Zero)
Write-Output "[OK] shell icon refresh: $full"
