; 织星 Starmix 卸载页
;
; 用户要求：卸载不要一堆选项，就两件事——
;   1. 删软件本体（安装目录）；
;   2. 删数据目录，但必须由用户勾选，默认不勾。
; 另外经用户批准保留一项：清掉下载过的新版安装包（不属于本体，也不属于数据）。
; 任务栏图标、防火墙规则、旧路径别名等，用户明确不要，别再偷偷加回来。

; 本文件会被安装器与卸载器两份脚本各 include 一次；
; 卸载页与安装阶段的兼容处理分别隔离，避免在另一份脚本里留下未使用变量。
; electron-builder 会将 makensis 的此类警告视作构建失败。
!ifdef BUILD_UNINSTALLER

; 本文件在主模板之前被 include，页面里要用 MUI 的标题宏，所以这里先把 MUI2 引进来。
; MUI2 自带 include 保护，模板稍后再 include 一次也不会重复定义。
!include "MUI2.nsh"
!include "nsDialogs.nsh"

Var /GLOBAL starmixPurge
Var /GLOBAL starmixUpdating
Var /GLOBAL starmixDataCheckbox

!macro customUnInit
  StrCpy $starmixPurge "0"
  StrCpy $starmixUpdating "0"

  ; 自动更新时安装包会先调起旧卸载器（带 --updated）：
  ; 这种调用绝不能删数据，否则一次升级就把作品清空了。
  ${GetParameters} $R0
  ${GetOptions} $R0 "--updated" $R1
  ${IfNot} ${Errors}
    StrCpy $starmixUpdating "1"
  ${EndIf}

  ; 静默卸载（/S）默认保留数据；加 /PURGE 才删（给脚本与自检用）
  ${GetOptions} $R0 "/PURGE" $R1
  ${IfNot} ${Errors}
    StrCpy $starmixPurge "1"
  ${EndIf}

  ${If} $starmixUpdating == "1"
    StrCpy $starmixPurge "0"
  ${EndIf}
!macroend

; 用「带勾选框的页面」换掉默认的欢迎页：只有一屏，没有额外问答。
!macro customUnWelcomePage
  UninstPage custom un.StarmixPageCreate un.StarmixPageLeave
!macroend

Function un.StarmixPageCreate
  !insertmacro MUI_HEADER_TEXT "卸载织星 Starmix" "确认要删除的内容"

  nsDialogs::Create 1018
  Pop $0
  ${If} $0 == error
    Abort
  ${EndIf}

  ${NSD_CreateLabel} 0 0 100% 12u "程序目录（会被删除）："
  Pop $0
  ${NSD_CreateLabel} 0 13u 100% 12u "$INSTDIR"
  Pop $0

  ${NSD_CreateCheckbox} 0 38u 100% 12u "同时删除所有数据（项目、素材、生成的视频、密钥与设置）"
  Pop $starmixDataCheckbox
  ${If} $starmixPurge == "1"
    ${NSD_SetState} $starmixDataCheckbox 1
  ${EndIf}

  ${NSD_CreateLabel} 8u 52u 100% 12u "数据位置：$APPDATA\starmix\data"
  Pop $0

  nsDialogs::Show
FunctionEnd

Function un.StarmixPageLeave
  ${NSD_GetState} $starmixDataCheckbox $0
  ${If} $0 == 1
    StrCpy $starmixPurge "1"
  ${Else}
    StrCpy $starmixPurge "0"
  ${EndIf}
FunctionEnd

!macro customUnInstall
  ; 覆盖安装由 electron-builder 的原子替换处理文件；这里不删缓存、不安排额外清理。
  ; 旧版的延迟 rd /s 会在新文件落地后误删新版本，快捷方式随即失效。
  ${If} $starmixUpdating != "1"
    ; 仅用户主动卸载时清理下载缓存；更新中的安装包可能正从这里运行。
    RMDir /r "$LOCALAPPDATA\starmix-updater"

    ${If} $starmixPurge == "1"
      ; 个人数据在 $APPDATA\starmix\data；连同运行时缓存一起删掉
      RMDir /r "$APPDATA\starmix"
    ${EndIf}

    ; 先离开安装目录，再同步删除。文件被占用时不留下会误删后续安装的后台脚本。
    SetOutPath $TEMP
    RMDir /r "$INSTDIR"
    RMDir "$INSTDIR"
  ${EndIf}
!macroend

!endif ; BUILD_UNINSTALLER


!ifndef BUILD_UNINSTALLER
!include "LogicLib.nsh"
; 安装页要画勾选框，必须引 nsDialogs；MUI2 只为页头标题准备，重复 include 有保护。
!include "MUI2.nsh"
!include "nsDialogs.nsh"

; 单独编译（或回归夹具）时模板可能还没定义它；正式打包时 electron-builder 会先定义。
; 注意：这里不能自己 !define —— common.nsh 里是无条件 !define，重复定义会直接编译失败。
; 所以在宏展开处判断（!ifdef 在插入时求值，那时模板已经定义好了）。
Var /GLOBAL starmixFresh
Var /GLOBAL starmixFreshCheckbox

; 「全新安装」：勾选后安装前删数据目录。
; 默认不勾——覆盖更新必须保留作品，用户明确勾了才清。
!macro customInit
  StrCpy $starmixFresh "0"

  ; 自动更新由 electron-updater 发起，命令行带 --updated：
  ; 这条路径不能删数据，哪怕外面还传了 /PURGE（一次升级清空作品是不可接受的）。
  ${GetParameters} $R0
  ${GetOptions} $R0 "--updated" $R1
  ${IfNot} ${Errors}
    StrCpy $starmixFresh "0"
  ${Else}
    ; 静默安装没有页面，用 /PURGE 显式表达「要清空」（自检与自动化用）
    ${GetOptions} $R0 "/PURGE" $R1
    ${IfNot} ${Errors}
      StrCpy $starmixFresh "1"
    ${EndIf}
  ${EndIf}
!macroend

; 放在选完安装目录之后、真正写文件之前：用户这时已经知道装到哪儿了。
!macro customPageAfterChangeDir
  Page custom starmixFreshPageCreate starmixFreshPageLeave
!macroend

Function starmixFreshPageCreate
  !insertmacro MUI_HEADER_TEXT "安装织星 Starmix" "选择是否清空旧数据"

  nsDialogs::Create 1018
  Pop $0
  ${If} $0 == error
    Abort
  ${EndIf}

  ${NSD_CreateLabel} 0 0 100% 24u "默认保留项目、素材、生成的视频、密钥与设置。勾选下面这一项，安装前会删除数据目录，按全新状态开始。"
  Pop $0

  ${NSD_CreateCheckbox} 0 30u 100% 24u "清空所有数据（项目、素材、生成的视频、密钥与设置）"
  Pop $starmixFreshCheckbox
  ${If} $starmixFresh == "1"
    ${NSD_SetState} $starmixFreshCheckbox 1
  ${EndIf}

  ${NSD_CreateLabel} 8u 54u 100% 12u "数据位置：$APPDATA\starmix\data"
  Pop $0

  nsDialogs::Show
FunctionEnd

Function starmixFreshPageLeave
  ${NSD_GetState} $starmixFreshCheckbox $0
  ${If} $0 == 1
    StrCpy $starmixFresh "1"
  ${Else}
    StrCpy $starmixFresh "0"
  ${EndIf}
FunctionEnd

; 数据目录被运行中的程序占着时删不干净，先结束它。
; 单独成宏是为了让隔离回归能把它替换掉，测试机上不会去杀真实进程。
!macro starmixStopRunningApp
  !ifdef APP_EXECUTABLE_FILENAME
    nsExec::ExecToLog '"$SYSDIR\taskkill.exe" /F /IM "${APP_EXECUTABLE_FILENAME}"'
    Pop $0
  !endif
!macroend

Function starmixPurgeData
  DetailPrint "正在清空数据目录…"
  !insertmacro starmixStopRunningApp
  RMDir /r "$APPDATA\starmix"
  IfFileExists "$APPDATA\starmix\*.*" 0 starmixPurgeDone
    ; 删不干净时如实说出来，不要假装成功了
    DetailPrint "数据目录没有完全删除，可能有文件仍被占用：$APPDATA\starmix"
  starmixPurgeDone:
FunctionEnd

; 装在文件写完之后的钩子点；此时旧版已卸载、新版尚未启动，删数据不会互相干扰。
!macro customInstall
  ${If} $starmixFresh == "1"
    Call starmixPurgeData
  ${EndIf}
!macroend

; 兼容旧版卸载器：旧批处理在卸载器退出后才清目录。
; 必须等它自行退出，再让标准安装流程解压新文件；不执行临时目录里的脚本。
Function starmixWaitLegacyCleanup
  Push $R1
  StrCpy $R1 "0"
  IfFileExists "$TEMP\starmix-uninstall-cleanup.cmd" 0 starmixLegacyCleanupDone
  DetailPrint "正在等待旧版本完成目录清理…"
  starmixLegacyCleanupWait:
    IfFileExists "$TEMP\starmix-uninstall-cleanup.cmd" 0 starmixLegacyCleanupDone
    IntCmp $R1 150 starmixLegacyCleanupTimeout starmixLegacyCleanupSleep starmixLegacyCleanupTimeout
  starmixLegacyCleanupSleep:
    Sleep 100
    IntOp $R1 $R1 + 1
    Goto starmixLegacyCleanupWait
  starmixLegacyCleanupTimeout:
    MessageBox MB_OK|MB_ICONEXCLAMATION "旧版本的目录清理尚未结束，安装已停止。请稍后重试。" /SD IDOK
    SetErrorLevel 2
    Quit
  starmixLegacyCleanupDone:
    Pop $R1
FunctionEnd

; 这两个钩子位于旧卸载器返回之后、写入新程序之前。
; 保留标准模板的卸载失败检查，不能因等待清理而吞掉失败结果。
!macro starmixCheckOldUninstall
  IfErrors 0 +3
    DetailPrint "无法启动旧版本卸载器，保留标准安装处理。"
    Return
  ${If} $R0 != 0
    MessageBox MB_OK|MB_ICONEXCLAMATION "旧版本卸载失败（错误码 $R0），安装已停止。" /SD IDOK
    SetErrorLevel 2
    Quit
  ${EndIf}
  Call starmixWaitLegacyCleanup
!macroend

!macro customUnInstallCheck
  !insertmacro starmixCheckOldUninstall
!macroend

!macro customUnInstallCheckCurrentUser
  !insertmacro starmixCheckOldUninstall
!macroend
!endif ; !BUILD_UNINSTALLER
