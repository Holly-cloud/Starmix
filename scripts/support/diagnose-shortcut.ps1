param(
  [string]$OutputPath = (Join-Path $PSScriptRoot 'starmix-shortcut-report.txt'),
  [string]$ShortcutPath = ''
)
$ErrorActionPreference = 'Continue'
$ProgressPreference = 'SilentlyContinue'
$report = New-Object 'System.Collections.Generic.List[string]'
function Add-Report([string]$Text) { $report.Add($Text) }
Add-Report 'Starmix 快捷方式诊断（只读）'
Add-Report ('时间：' + (Get-Date -Format 'yyyy-MM-dd HH:mm:ss zzz'))
Add-Report '仅检查快捷方式、安装信息和相关安全软件事件；不修复、不卸载、不读取项目库或密钥，不发送网络请求。'
Add-Report ''
$installDirs = New-Object 'System.Collections.Generic.List[string]'
$links = @()
if ($ShortcutPath) {
  $links = @(Get-Item -LiteralPath $ShortcutPath -ErrorAction SilentlyContinue)
} else {
  $folders = @(
    [Environment]::GetFolderPath('Desktop'),
    [Environment]::GetFolderPath('CommonDesktopDirectory'),
    [Environment]::GetFolderPath('Programs'),
    [Environment]::GetFolderPath('CommonPrograms')
  ) | Select-Object -Unique
  foreach ($folder in $folders) {
    if ($folder -and (Test-Path -LiteralPath $folder)) {
      $links += @(Get-ChildItem -LiteralPath $folder -Filter '*Starmix*.lnk' -File -Recurse -ErrorAction SilentlyContinue)
    }
  }
}
Add-Report '=== 快捷方式 ==='
$validLinks = 0
$missingLinks = 0
try {
  $shell = New-Object -ComObject WScript.Shell
  foreach ($file in ($links | Sort-Object FullName -Unique)) {
    try {
      $link = $shell.CreateShortcut($file.FullName)
      $exists = [bool]($link.TargetPath -and (Test-Path -LiteralPath $link.TargetPath -PathType Leaf))
      Add-Report ('Shortcut: ' + $file.FullName)
      Add-Report ('Target: ' + $link.TargetPath)
      Add-Report ('TargetExists: ' + $exists)
      Add-Report ('WorkingDirectory: ' + $link.WorkingDirectory)
      if ($exists) { $validLinks++ } else { $missingLinks++ }
      if ($link.TargetPath) { $installDirs.Add((Split-Path -Parent $link.TargetPath)) }
      Add-Report ''
    } catch { Add-Report ('读取快捷方式失败：' + $_.Exception.Message) }
  }
} catch { Add-Report ('无法读取快捷方式属性：' + $_.Exception.Message) }
if ($links.Count -eq 0) { Add-Report '未找到名称含 Starmix 的桌面或开始菜单快捷方式。' }
Add-Report ''
Add-Report '=== 安装记录 ==='
$registryRoots = @(
  'HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall',
  'HKLM:\Software\Microsoft\Windows\CurrentVersion\Uninstall',
  'HKLM:\Software\WOW6432Node\Microsoft\Windows\CurrentVersion\Uninstall'
)
$records = 0
foreach ($registryRoot in $registryRoots) {
  $items = @(Get-ItemProperty -Path ($registryRoot + '\*') -ErrorAction SilentlyContinue | Where-Object { $_.DisplayName -like '*Starmix*' })
  foreach ($item in $items) {
    $records++
    Add-Report ('DisplayName: ' + $item.DisplayName)
    Add-Report ('DisplayVersion: ' + $item.DisplayVersion)
    Add-Report ('InstallLocation: ' + $item.InstallLocation)
    Add-Report ('Registry: ' + $item.PSPath)
    if ($item.InstallLocation) { $installDirs.Add($item.InstallLocation) }
  }
}
if ($records -eq 0) { Add-Report '未查到 Starmix 安装记录。' }
Add-Report ''
Add-Report '=== 程序文件 ==='
$mainPrograms = 0
foreach ($folder in ($installDirs | Where-Object { $_ } | Select-Object -Unique)) {
  Add-Report ('Directory: ' + $folder)
  Add-Report ('DirectoryExists: ' + (Test-Path -LiteralPath $folder -PathType Container))
  $main = Join-Path $folder '织星Starmix.exe'
  $mainExists = Test-Path -LiteralPath $main -PathType Leaf
  Add-Report ('MainExeExists: ' + $mainExists)
  if ($mainExists) {
    $mainPrograms++
    $info = Get-Item -LiteralPath $main -ErrorAction SilentlyContinue
    Add-Report ('MainExe: ' + $main)
    Add-Report ('ProductVersion: ' + $info.VersionInfo.ProductVersion)
    Add-Report ('Bytes: ' + $info.Length)
  }
  if (Test-Path -LiteralPath $folder -PathType Container) {
    foreach ($exe in @(Get-ChildItem -LiteralPath $folder -Filter '*.exe' -File -ErrorAction SilentlyContinue)) {
      Add-Report ('ExeFile: ' + $exe.Name)
    }
  }
  Add-Report ''
}
Add-Report '=== Windows Defender 近期相关事件 ==='
try {
  $events = @(Get-WinEvent -FilterHashtable @{ LogName='Microsoft-Windows-Windows Defender/Operational'; Id=1116,1117; StartTime=(Get-Date).AddDays(-7) } -MaxEvents 100 -ErrorAction Stop | Where-Object { $_.Message -like '*Starmix*' })
  if ($events.Count -eq 0) { Add-Report '最近记录中未找到 Starmix 相关检测/处理事件；这不能排除其他安全软件的处理。' }
  foreach ($event in $events) {
    Add-Report ('EventTime: ' + $event.TimeCreated.ToString('yyyy-MM-dd HH:mm:ss'))
    Add-Report ('EventId: ' + $event.Id)
    Add-Report $event.Message
  }
} catch { Add-Report '未能读取相关事件或没有可读取的近期记录；报告的文件检查仍然有效。' }
Add-Report ''
Add-Report '=== 检查结论 ==='
if ($missingLinks -gt 0 -and $mainPrograms -eq 0) {
  Add-Report '快捷方式指向的主程序不存在。仅重建快捷方式不能补回程序，需要继续核对安装文件及安全软件处理记录。'
} elseif ($missingLinks -gt 0) {
  Add-Report '存在失效快捷方式，但至少一个记录中的主程序仍在，需核对快捷方式是否指向旧目录。'
} elseif ($validLinks -gt 0) {
  Add-Report '当前找到的快捷方式目标存在；若仍不能启动，需要启动错误信息。'
} else {
  Add-Report '未取得可判断的快捷方式目标；可通过 -ShortcutPath 指定具体 .lnk 再检查。'
}
[IO.File]::WriteAllLines([IO.Path]::GetFullPath($OutputPath), $report, (New-Object Text.UTF8Encoding($true)))
Write-Host ('诊断报告已保存：' + [IO.Path]::GetFullPath($OutputPath))
