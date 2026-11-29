Target amd64-unicode
Unicode True
ManifestDPIAware true
RequestExecutionLevel user
Name "Multi8Browser"
OutFile "${SETUP_OUT}"
InstallDir "$LOCALAPPDATA\Programs\Multi8Browser"
Icon "Multi8Browser.ico"
UninstallIcon "Multi8Browser.ico"
SetCompressor /SOLID zlib
BrandingText "Multi8Browser"
!include "LogicLib.nsh"
!include "MUI2.nsh"
!include "x64.nsh"
!include "WinVer.nsh"
!include "versions.nsh"

!define MUI_ICON "Multi8Browser.ico"
!define MUI_UNICON "Multi8Browser.ico"
!define MUI_WELCOMEPAGE_TITLE "Install Multi8Browser"
!define MUI_WELCOMEPAGE_TEXT "Open your secure team workspace in a desktop window, or explore a private local demo. This installation is available to your Windows user account."
!insertmacro MUI_PAGE_WELCOME
!insertmacro MUI_PAGE_INSTFILES
!define MUI_FINISHPAGE_RUN "$INSTDIR\Multi8Browser.exe"
!define MUI_FINISHPAGE_RUN_TEXT "Open Multi8Browser"
!insertmacro MUI_PAGE_FINISH
!insertmacro MUI_UNPAGE_CONFIRM
!insertmacro MUI_UNPAGE_INSTFILES
!insertmacro MUI_LANGUAGE "English"

Function .onInit
  ${IfNot} ${RunningX64}
    MessageBox MB_ICONSTOP "Multi8Browser requires 64-bit Windows 10 or later."
    Abort
  ${EndIf}
  ${IfNot} ${AtLeastWin10}
    MessageBox MB_ICONSTOP "Multi8Browser requires Windows 10 or later."
    Abort
  ${EndIf}
FunctionEnd

Section "Multi8Browser"
  SetShellVarContext current
  SetOutPath "$INSTDIR"
  File "/oname=Multi8Browser.exe" "${CLIENT_EXE}"
  SetOutPath "$INSTDIR\runtime"
  File /r "${RUNTIME_DIR}/*"
  File "demo.mjs"
  File "workspace.mjs"
  SetOutPath "$INSTDIR"
  File "/oname=Desktop guide.txt" "README.md"
  WriteUninstaller "$INSTDIR\Uninstall.exe"
  CreateDirectory "$SMPROGRAMS\Multi8Browser"
  CreateShortcut "$SMPROGRAMS\Multi8Browser\Multi8Browser.lnk" "$INSTDIR\Multi8Browser.exe"
  CreateShortcut "$SMPROGRAMS\Multi8Browser\Configure workspace.lnk" "$INSTDIR\Multi8Browser.exe" "/SETTINGS"
  CreateShortcut "$SMPROGRAMS\Multi8Browser\Local demo.lnk" "$INSTDIR\Multi8Browser.exe" "/DEMO"
  CreateShortcut "$SMPROGRAMS\Multi8Browser\Stop local demo.lnk" "$INSTDIR\Multi8Browser.exe" "/STOPDEMO"
  WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\Multi8Browser" "DisplayName" "Multi8Browser"
  WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\Multi8Browser" "DisplayVersion" "0.1.0"
  WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\Multi8Browser" "InstallLocation" "$INSTDIR"
  WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\Multi8Browser" "DisplayIcon" "$INSTDIR\Multi8Browser.exe"
  WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\Multi8Browser" "UninstallString" '"$INSTDIR\Uninstall.exe"'
  WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\Multi8Browser" "QuietUninstallString" '"$INSTDIR\Uninstall.exe" /S'
  WriteRegDWORD HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\Multi8Browser" "NoModify" 1
  WriteRegDWORD HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\Multi8Browser" "NoRepair" 1
SectionEnd

Section "Uninstall"
  SetShellVarContext current
  nsExec::Exec /TIMEOUT=30000 '"$INSTDIR\runtime\node.exe" "$INSTDIR\runtime\demo.mjs" --stop'
  Pop $0
  Delete "$SMPROGRAMS\Multi8Browser\Multi8Browser.lnk"
  Delete "$SMPROGRAMS\Multi8Browser\Configure workspace.lnk"
  Delete "$SMPROGRAMS\Multi8Browser\Local demo.lnk"
  Delete "$SMPROGRAMS\Multi8Browser\Stop local demo.lnk"
  RMDir "$SMPROGRAMS\Multi8Browser"
  !include "${RUNTIME_DELETE}"
  Delete "$INSTDIR\runtime\demo.mjs"
  Delete "$INSTDIR\runtime\workspace.mjs"
  RMDir "$INSTDIR\runtime"
  Delete "$INSTDIR\Desktop guide.txt"
  Delete "$INSTDIR\Multi8Browser.exe"
  Delete "$INSTDIR\Uninstall.exe"
  RMDir "$INSTDIR"
  DeleteRegKey HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\Multi8Browser"
SectionEnd
