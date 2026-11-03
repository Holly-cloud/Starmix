; 织星 Starmix 卸载选项
;
; 用户要求：卸载必须能抹干净，本机不留痕迹。
; electron-builder 的默认卸载有两处残留：
;   1. %APPDATA%\starmix 整个保留（deleteAppDataOnUninstall: false）；
;   2. 卸载器的工作目录仍在 $INSTDIR，RMDir 删不掉目录本身，留下一个空文件夹。
; 这里用 customUnInit 先问清楚，customUnInstall 收尾时按选择抹除。

; 这里的内容只属于卸载器：安装器那份脚本也会 include 本文件，
; 若不隔离，两个变量在安装器里从未被使用，makensis 会报 6001 警告，
; 而 electron-builder 把警告当错误（构建直接失败）。
!ifdef BUILD_UNINSTALLER

Var /GLOBAL starmixPurge
Var /GLOBAL starmixUpdating

!macro customUnInit
  StrCpy $starmixPurge "0"
  StrCpy $starmixUpdating "0"

  ; 自动更新时安装包会先调起旧卸载器（带 --updated）：
  ; 这种调用绝不能弹窗，更不能删数据，否则一次升级就把作品清空了。
  ${GetParameters} $R0
  ${GetOptions} $R0 "--updated" $R1
  ${IfNot} ${Errors}
    StrCpy $starmixUpdating "1"
  ${EndIf}

  ; 静默卸载（/S）：默认保留作品数据；加 /PURGE 才整机抹除（脚本与自检用）
  ${GetOptions} $R0 "/PURGE" $R1
  ${IfNot} ${Errors}
    StrCpy $starmixPurge "1"
  ${EndIf}

  ${If} $starmixUpdating == "1"
    StrCpy $starmixPurge "0"
  ${ElseIfNot} ${Silent}
    ; 标题栏的「解除安装」来自 NSIS 自带的简体中文语言表，改不了（Caption 不能用在函数里）
    MessageBox MB_YESNOCANCEL|MB_ICONEXCLAMATION|MB_DEFBUTTON2 "卸载织星 Starmix 前请确认：是否同时删除你的全部数据？$\r$\n$\r$\n彻底抹除会永久删除：$\r$\n    所有项目、剧本与分镜$\r$\n    素材库里的图片与生成的视频$\r$\n    接口地址、密钥与全部设置$\r$\n    已下载的更新包$\r$\n$\r$\n此操作无法撤销。$\r$\n$\r$\n【是】彻底抹除，本机不留痕迹$\r$\n【否】只卸载程序，保留作品数据（默认）$\r$\n【取消】不卸载" IDYES starmixWipe IDNO starmixKeep

    ; 没点「是」也没点「否」，就是取消
    Abort "已取消卸载"

    starmixWipe:
      StrCpy $starmixPurge "1"
      Goto starmixDecided

    starmixKeep:
      StrCpy $starmixPurge "0"

    starmixDecided:
  ${EndIf}

!macroend

!macro customUnInstall
  ; 更新缓存：electron-updater 下载的安装包留在这里，实测能有上百 MB。
  ; 它不是作品，不论选哪种都要删。
  RMDir /r "$LOCALAPPDATA\starmix-updater"

  ; 任务栏固定的图标：Windows 不会随卸载自动清掉，会留下一个点不开的图标。
  ; 只删同名快捷方式，不动别人的。
  Delete "$APPDATA\Microsoft\Internet Explorer\Quick Launch\User Pinned\TaskBar\${SHORTCUT_NAME}.lnk"

  ${If} $starmixPurge == "1"
    ; userData：项目库、素材、密钥、设置、Chromium 缓存全在里面。
    ; 两个名字都删：打包版取 package.json 的 name，开发态与旧版可能用产品名。
    RMDir /r "$APPDATA\starmix"
    RMDir /r "$APPDATA\织星Starmix"
    RMDir /r "$LOCALAPPDATA\starmix"
    RMDir /r "$LOCALAPPDATA\织星Starmix"

    ; 有人习惯把工程放在安装目录下的 data（便携用法），一并清掉
    RMDir /r "$INSTDIR\data"

    ; 局域网更新服务监听时系统建的入站规则。没有管理员权限会失败，
    ; 失败也继续——不能因为一条删不掉的规则让卸载卡住。
    nsExec::Exec 'netsh advfirewall firewall delete rule name=all program="$INSTDIR\${APP_EXECUTABLE_FILENAME}"'
    Pop $0
  ${EndIf}

  ; 安装目录自删。模板里的 RMDir /r $INSTDIR 会失败，因为 un.onInit 把工作目录
  ; 设成了 $INSTDIR，进程还站在里面。先挪出去，再删一次。
  SetOutPath $TEMP
  RMDir /r "$INSTDIR"
  RMDir "$INSTDIR"

  ; 极少见：卸载器本身没被复制到临时目录，自己还占着安装目录。
  ; 交给一个退出后才跑的批处理，隐藏窗口，删完连脚本一起删。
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
