Unicode true
RequestExecutionLevel user
!include LogicLib.nsh
!include x64.nsh
!include StrFunc.nsh
!include version.nsh
${StrStr}
${StrTrimNewLines}
Name "音芽"
BrandingText "NoteSprout  ${VERSION}"
OutFile "NoteSprout.exe"
Icon "sprout.ico"
UninstallIcon "sprout.ico"
SetCompressor /SOLID lzma
SetCompressorDictSize 16
AllowSkipFiles off
Var Preparing
InstallDir "$LOCALAPPDATA\Programs\NoteSprout"
!define REG "Software\Microsoft\Windows\CurrentVersion\Uninstall\NoteSprout"
VIProductVersion "2.0.0.${BUILD}"
VIAddVersionKey /LANG=2052 "ProductName" "音芽"
VIAddVersionKey /LANG=2052 "FileDescription" "音芽桌面客户端安装程序"
VIAddVersionKey /LANG=2052 "FileVersion" "${VERSION}"
VIAddVersionKey /LANG=2052 "ProductVersion" "${VERSION}"
VIAddVersionKey /LANG=2052 "LegalCopyright" "NoteSprout"
Page components
Page instfiles
UninstPage uninstConfirm
UninstPage instfiles
LoadLanguageFile "${NSISDIR}\Contrib\Language files\SimpChinese.nlf"

Function .onInit
  SetShellVarContext current
  StrCpy $INSTDIR "$LOCALAPPDATA\Programs\NoteSprout"
  ${IfNot} ${${CPU}}
    MessageBox MB_OK|MB_ICONSTOP "请选择与 Windows 处理器架构匹配的音芽安装包。" /SD IDOK
    Abort
  ${EndIf}
  ReadRegDWORD $1 HKCU "${REG}" "Build"
  ${If} $1 > ${BUILD}
    MessageBox MB_OK|MB_ICONSTOP "本机已有更新版本，已保留当前应用。" /SD IDOK
    Abort
  ${EndIf}
FunctionEnd

; 旧版脚本名包含构建哈希。只接受单一文件名，根目录由安装程序固定。
Function RemoveOldAssets
  ClearErrors
  FileOpen $1 "$INSTDIR\Previous\assets.txt" r
  IfErrors done
  read:
    ClearErrors
    FileRead $1 $2
    IfErrors end
    ${StrTrimNewLines} $2 "$2"
    StrCmp $2 "" read
    ${StrStr} $3 "$2" "\"
    StrCmp $3 "" +2
    Goto read
    ${StrStr} $3 "$2" "/"
    StrCmp $3 "" +2
    Goto read
    ${StrStr} $3 "$2" ":"
    StrCmp $3 "" +2
    Goto read
    ${StrStr} $3 "$2" "*"
    StrCmp $3 "" +2
    Goto read
    ${StrStr} $3 "$2" "?"
    StrCmp $3 "" +2
    Goto read
    ${StrStr} $3 "$2" ".."
    StrCmp $3 "" +2
    Goto read
    Delete "$INSTDIR\Previous\resources\app\renderer\assets\$2"
    Goto read
  end:
    FileClose $1
  done:
FunctionEnd

Function .onInstFailed
  StrCmp $Preparing "yes" 0 done
  SetOutPath "$LOCALAPPDATA"
  StrCpy $0 "$INSTDIR\Incoming"
  !include cleanup.nsh
  done:
FunctionEnd

Section "音芽桌面客户端"
  SectionIn RO
  IfFileExists "$INSTDIR\Incoming\*.*" occupied
  IfFileExists "$INSTDIR\Previous\*.*" occupied
  IfFileExists "$INSTDIR\Current\*.*" 0 prepare
  IfFileExists "$INSTDIR\Current\assets.txt" 0 occupied
  IfFileExists "$INSTDIR\Current\音芽.exe" 0 occupied
  prepare:
    StrCpy $Preparing "yes"
    SetOutPath "$INSTDIR\Incoming"
    SetOverwrite off
    ClearErrors
    File /r "payload\*"
    File "assets.txt"
    WriteUninstaller "$INSTDIR\Incoming\Uninstall.exe"
    IfErrors failed
    SetOutPath "$INSTDIR"
    IfFileExists "$INSTDIR\Current\*.*" 0 activate
    ClearErrors
    Rename "$INSTDIR\Current" "$INSTDIR\Previous"
    IfErrors failed
  activate:
    ClearErrors
    Rename "$INSTDIR\Incoming" "$INSTDIR\Current"
    IfErrors rollback
    StrCpy $Preparing ""
    WriteRegStr HKCU "${REG}" "DisplayName" "音芽"
    WriteRegStr HKCU "${REG}" "DisplayVersion" "${VERSION}"
    WriteRegStr HKCU "${REG}" "DisplayIcon" "$INSTDIR\Current\音芽.exe"
    WriteRegStr HKCU "${REG}" "UninstallString" '"$INSTDIR\Current\Uninstall.exe"'
    WriteRegDWORD HKCU "${REG}" "Build" ${BUILD}
    WriteRegDWORD HKCU "${REG}" "NoModify" 1
    WriteRegDWORD HKCU "${REG}" "NoRepair" 1
    SetOutPath "$INSTDIR\Current"
    CreateShortcut "$SMPROGRAMS\音芽.lnk" "$INSTDIR\Current\音芽.exe"
    IfFileExists "$INSTDIR\Previous\assets.txt" 0 done
    Call RemoveOldAssets
    StrCpy $0 "$INSTDIR\Previous"
    !include cleanup.nsh
    Goto done
  rollback:
    Rename "$INSTDIR\Previous" "$INSTDIR\Current"
  failed:
    StrCpy $Preparing ""
    SetOutPath "$INSTDIR"
    StrCpy $0 "$INSTDIR\Incoming"
    !include cleanup.nsh
  occupied:
    MessageBox MB_OK|MB_ICONSTOP "安装未完成。请退出音芽并检查安装目录与磁盘空间。" /SD IDOK
    Abort
  done:
SectionEnd

Section "创建桌面快捷方式"
  CreateShortcut "$DESKTOP\音芽.lnk" "$INSTDIR\Current\音芽.exe"
SectionEnd

Section "Uninstall"
  SetShellVarContext current
  StrCmp $INSTDIR "$LOCALAPPDATA\Programs\NoteSprout\Current" +2
  Abort
  IfFileExists "$INSTDIR\assets.txt" +2
  Abort
  Delete "$INSTDIR\音芽.exe"
  IfFileExists "$INSTDIR\音芽.exe" 0 +3
  MessageBox MB_OK|MB_ICONSTOP "请退出音芽后再卸载。" /SD IDOK
  Abort
  Delete "$SMPROGRAMS\音芽.lnk"
  Delete "$DESKTOP\音芽.lnk"
  DeleteRegKey HKCU "${REG}"
  SetOutPath "$LOCALAPPDATA"
  StrCpy $0 "$INSTDIR"
  !include cleanup.nsh
  RMDir "$LOCALAPPDATA\Programs\NoteSprout"
SectionEnd
