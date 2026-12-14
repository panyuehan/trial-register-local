Unicode true
!include "MUI2.nsh"
!include "LogicLib.nsh"
Var ExistingInstall
Var InstallerMutex
Name "临床试验登记工具 V1.6.0"
!ifndef APP_DIR
 !define APP_DIR "../dist/win-unpacked"
!endif
!ifndef OUTPUT_FILE
 !define OUTPUT_FILE "../dist/TrialRegister-1.6.0-win-x64-setup.exe"
!endif
OutFile "${OUTPUT_FILE}"
InstallDir "$LOCALAPPDATA\Programs\ClinicalTrialRegister"
InstallDirRegKey HKCU "Software\ClinicalTrialRegister" "InstallDir"
RequestExecutionLevel user
SetCompressor zlib
SetDatablockOptimize off

Icon "../assets/icon.ico"
UninstallIcon "../assets/icon.ico"
!define MUI_ABORTWARNING
!define MUI_WELCOMEPAGE_TITLE "安装 / 升级临床试验登记工具 V1.6.0"
!define MUI_WELCOMEPAGE_TEXT "本软件完全离线运行，无需另装运行环境。$\r$\n$\r$\n不需要卸载旧版。安装程序自动使用旧版位置覆盖升级。$\r$\n请先保存工作并关闭登记工具；原有记录、设置和归档Excel均保留。$\r$\n$\r$\n首次打开新版会自动备份旧数据。$\r$\n支持重复导入更新、删除未写入行和手动归档更正。"
!define MUI_FINISHPAGE_RUN "$INSTDIR\临床试验登记工具.exe"
!define MUI_FINISHPAGE_RUN_TEXT "启动临床试验登记工具"
!insertmacro MUI_PAGE_WELCOME
!define MUI_PAGE_CUSTOMFUNCTION_PRE DirectoryPre
!insertmacro MUI_PAGE_DIRECTORY
!insertmacro MUI_PAGE_INSTFILES
!insertmacro MUI_PAGE_FINISH
!insertmacro MUI_UNPAGE_CONFIRM
!insertmacro MUI_UNPAGE_INSTFILES
!insertmacro MUI_LANGUAGE "SimpChinese"
VIProductVersion "1.6.0.0"
VIAddVersionKey /LANG=2052 "ProductName" "临床试验登记工具"
VIAddVersionKey /LANG=2052 "ProductVersion" "1.6.0"
VIAddVersionKey /LANG=2052 "FileVersion" "1.6.0"
VIAddVersionKey /LANG=2052 "FileDescription" "离线安装与覆盖升级"
VIAddVersionKey /LANG=2052 "LegalCopyright" "Clinical Register"

; This 32-bit Unicode NSIS installer enumerates PROCESSENTRY32W (556 bytes).
; Never force-kill the application: it may be writing a workbook or database.
!macro CheckRunning PREFIX
Function ${PREFIX}EnsureClosed
 check_again:
 System::Call 'kernel32::CreateToolhelp32Snapshot(i 2, i 0) p.r0'
 ${If} $0 == -1
  MessageBox MB_ICONSTOP "无法检查登记工具是否正在运行，请关闭软件后重试安装。"
  Abort
 ${EndIf}
 System::Alloc 556
 Pop $1
 System::Call '*$1(i 556)'
 System::Call 'kernel32::Process32FirstW(p r0, p r1) i.r2'
 StrCpy $5 0
 loop_process:
 ${If} $2 != 0
  System::Call '*$1(i, i, i, p, i, i, i, i, i, &w260 .r4)'
  ${If} $4 == "临床试验登记工具.exe"
   StrCpy $5 1
   Goto end_process
  ${EndIf}
  System::Call 'kernel32::Process32NextW(p r0, p r1) i.r2'
  Goto loop_process
 ${EndIf}
 end_process:
 System::Free $1
 System::Call 'kernel32::CloseHandle(p r0)'
 ${If} $5 == 1
  MessageBox MB_RETRYCANCEL|MB_ICONEXCLAMATION "登记工具仍在运行。$\r$\n$\r$\n请先完成当前操作并关闭软件窗口，再点击“重试”。安装程序不会强制关闭软件。" IDRETRY check_again
  Abort
 ${EndIf}
FunctionEnd
!macroend
!insertmacro CheckRunning ""
!insertmacro CheckRunning "un."

Function .onInit
 System::Call 'kernel32::CreateMutexW(p 0, i 0, w "Local\ClinicalTrialRegisterInstaller") p.s ?e'
 Pop $0
 Pop $InstallerMutex
 ${If} $0 == 183
  MessageBox MB_ICONSTOP "已有一个安装程序正在运行，请先完成它。"
  Abort
 ${EndIf}
 ReadRegStr $ExistingInstall HKCU "Software\ClinicalTrialRegister" "InstallDir"
 ${If} $ExistingInstall != ""
  StrCpy $INSTDIR $ExistingInstall
 ${EndIf}
 Call EnsureClosed
FunctionEnd
Function DirectoryPre
 ${If} $ExistingInstall != ""
  StrCpy $INSTDIR $ExistingInstall
  Abort
 ${EndIf}
FunctionEnd
Function un.onInit
 Call un.EnsureClosed
FunctionEnd

Section "安装"
 Call EnsureClosed
 SetOverwrite on
 !include "x64.nsh"
 ${IfNot} ${RunningX64}
  MessageBox MB_ICONSTOP "本安装包适用于64位Windows。"
  Abort
 ${EndIf}
 SetShellVarContext current
 SetOutPath "$INSTDIR"
 File /r "${APP_DIR}/*"
 File /oname=app.ico "../assets/icon.ico"
 WriteUninstaller "$INSTDIR\Uninstall.exe"
 CreateDirectory "$SMPROGRAMS\临床试验登记工具"
 CreateShortcut "$SMPROGRAMS\临床试验登记工具\临床试验登记工具.lnk" "$INSTDIR\临床试验登记工具.exe" "" "$INSTDIR\app.ico"
 CreateShortcut "$DESKTOP\临床试验登记工具.lnk" "$INSTDIR\临床试验登记工具.exe" "" "$INSTDIR\app.ico"
 WriteRegStr HKCU "Software\ClinicalTrialRegister" "InstallDir" "$INSTDIR"
 WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\ClinicalTrialRegister" "DisplayName" "临床试验登记工具"
 WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\ClinicalTrialRegister" "DisplayVersion" "1.6.0"
 WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\ClinicalTrialRegister" "UninstallString" '"$INSTDIR\Uninstall.exe"'
 WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\ClinicalTrialRegister" "DisplayIcon" "$INSTDIR\app.ico"
 WriteRegDWORD HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\ClinicalTrialRegister" "NoModify" 1
 WriteRegDWORD HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\ClinicalTrialRegister" "NoRepair" 1
SectionEnd
Section "Uninstall"
 SetShellVarContext current
 Delete "$DESKTOP\临床试验登记工具.lnk"
 Delete "$SMPROGRAMS\临床试验登记工具\临床试验登记工具.lnk"
 RMDir "$SMPROGRAMS\临床试验登记工具"
 !include "uninstall-files.nsh"
 Delete "$INSTDIR\app.ico"
 Delete "$INSTDIR\Uninstall.exe"
 RMDir "$INSTDIR"
 DeleteRegKey HKCU "Software\ClinicalTrialRegister"
 DeleteRegKey HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\ClinicalTrialRegister"
SectionEnd
