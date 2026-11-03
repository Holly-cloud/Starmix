; 织星 Starmix 卸载页
;
; 用户要求：卸载不要一堆选项，就两件事——
;   1. 删软件本体（安装目录）；
;   2. 删数据目录，但必须由用户勾选，默认不勾。
; 另外经用户批准保留一项：清掉下载过的新版安装包（不属于本体，也不属于数据）。
; 任务栏图标、防火墙规则、旧路径别名等，用户明确不要，别再偷偷加回来。

; 本文件会被安装器与卸载器两份脚本各 include 一次；
; 里面全是卸载器的东西，不隔离会在安装器那份里留下未使用的变量，
; makensis 报 6001 警告，而 electron-builder 把警告当错误（构建直接失败）。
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

  ${NSD_CreateLabel} 8u 52u 100% 12u "数据位置：$APPDATA\starmix"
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
  ; 下载过的新版安装包：既不在安装目录也不在数据目录，
  ; 留着就是一百多 MB 的死文件。用户批准了这一项。
  RMDir /r "$LOCALAPPDATA\starmix-updater"

  ${If} $starmixPurge == "1"
    ; 项目库、素材、密钥、设置、Chromium 缓存都在 userData 里
    RMDir /r "$APPDATA\starmix"
  ${EndIf}

  ; 安装目录自删。模板里的 RMDir /r $INSTDIR 会失败，因为 un.onInit 把工作目录
  ; 设成了 $INSTDIR，进程还站在里面。先挪出去，再删一次。
  SetOutPath $TEMP
  RMDir /r "$INSTDIR"
  RMDir "$INSTDIR"

  ; 极少见：卸载器自己还占着安装目录。交给退出后才跑的批处理，隐藏窗口，
  ; 删完连脚本一起删。
  ClearErrors
  IfFileExists "$INSTDIR\*.*" 0 starmixNoLeftover
    StrCpy $R9 "$TEMP\starmix-uninstall-cleanup.cmd"
    FileOpen $R8 "$R9" w
    FileWrite $R8 "@echo off$\r$\n"
    FileWrite $R8 "ping 127.0.0.1 -n 3 >nul$\r$\n"
    FileWrite $R8 'rd /s /q "$INSTDIR"$\r$\n'
    FileWrite $R8 'del /f /q "%~f0"$\r$\n'
    FileClose $R8
    ExecShell "open" "$R9" "" SW_HIDE
  starmixNoLeftover:
!macroend

!endif ; BUILD_UNINSTALLER
