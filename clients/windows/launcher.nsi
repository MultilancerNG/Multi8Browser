Target amd64-unicode
Unicode True
ManifestDPIAware true
RequestExecutionLevel user
Name "Multi8Browser"
Caption "Multi8Browser"
OutFile "${CLIENT_OUT}"
Icon "Multi8Browser.ico"
BrandingText "Multi8Browser"
ShowInstDetails nevershow
!include "nsDialogs.nsh"
!include "LogicLib.nsh"
!include "FileFunc.nsh"
!include "WinMessages.nsh"
!include "versions.nsh"
Var Address
Var Edit
Var Arguments
Var Result

Page custom Connection LeaveConnection
Page instfiles

Function Connect
  System::Call 'kernel32::SetEnvironmentVariableW(w "MULTI8_WORKSPACE_INPUT", w "$Address") i.r0'
  nsExec::Exec /TIMEOUT=20000 '"$EXEDIR\runtime\node.exe" "$EXEDIR\runtime\workspace.mjs"'
  Pop $Result
  System::Call 'kernel32::SetEnvironmentVariableW(w "MULTI8_WORKSPACE_INPUT", p 0) i.r0'
  ${If} $Result == "2"
    MessageBox MB_ICONEXCLAMATION "Enter the HTTPS origin provided by your administrator, such as https://workspace.example.com. Leave out paths, credentials, query strings, and fragments."
  ${ElseIf} $Result == "3"
    MessageBox MB_ICONEXCLAMATION "Install Microsoft Edge or Google Chrome to open your workspace."
  ${ElseIf} $Result != "0"
    MessageBox MB_ICONSTOP "The desktop client could not open the workspace. Repair the installation and check that your browser is available."
  ${EndIf}
FunctionEnd

Function LocalDemo
  ClearErrors
  ExecShell "open" "$EXEDIR\runtime\node.exe" '"$EXEDIR\runtime\demo.mjs"' SW_HIDE
  ${If} ${Errors}
    MessageBox MB_ICONSTOP "Multi8Browser could not start its local runtime. Repair the installation and try again."
    SetErrorLevel 1
  ${Else}
    SetErrorLevel 0
  ${EndIf}
  Quit
FunctionEnd

Function .onInit
  SetShellVarContext current
  ${GetParameters} $Arguments
  ${If} $Arguments == "/DEMO"
    Call LocalDemo
  ${ElseIf} $Arguments == "/STOPDEMO"
    nsExec::Exec /TIMEOUT=30000 '"$EXEDIR\runtime\node.exe" "$EXEDIR\runtime\demo.mjs" --stop'
    Pop $0
    ${If} $0 == "0"
      SetErrorLevel 0
    ${Else}
      SetErrorLevel 1
    ${EndIf}
    Quit
  ${ElseIf} $Arguments == "/DEMOERROR"
    MessageBox MB_ICONEXCLAMATION "The local demo could not be opened. Check that Edge or Chrome is installed. Diagnostic information is available at $LOCALAPPDATA\Multi8Browser\demo-status.txt."
    Quit
  ${EndIf}
  ReadRegStr $Address HKCU "Software\Multi8Browser" "WorkspaceOrigin"
  ${If} $Address != ""
  ${AndIf} $Arguments != "/SETTINGS"
    Call Connect
    ${If} $Result == "0"
      SetErrorLevel 0
      Quit
    ${EndIf}
  ${EndIf}
FunctionEnd

Function Connection
  nsDialogs::Create 1018
  Pop $0
  ${If} $0 == error
    Abort
  ${EndIf}
  GetDlgItem $1 $HWNDPARENT 1
  SendMessage $1 ${WM_SETTEXT} 0 "STR:Connect"
  ${NSD_CreateLabel} 0 4u 100% 18u "Connect to your workspace"
  Pop $1
  CreateFont $2 "Segoe UI" 12 700
  SendMessage $1 ${WM_SETFONT} $2 1
  ${NSD_CreateLabel} 0 24u 100% 23u "Enter the HTTPS workspace address provided by your administrator. Your team signs in inside the app window."
  Pop $1
  ${NSD_CreateLabel} 0 52u 100% 11u "Workspace &address"
  Pop $1
  ${NSD_CreateText} 0 65u 100% 16u "$Address"
  Pop $Edit
  ${NSD_SetFocus} $Edit
  ${NSD_CreateLabel} 0 88u 100% 12u "Explore a private sample workspace on this computer."
  Pop $1
  ${NSD_CreateButton} 0 102u 92u 18u "Try &local demo"
  Pop $1
  ${NSD_OnClick} $1 LocalDemo
  nsDialogs::Show
FunctionEnd

Function LeaveConnection
  ${NSD_GetText} $Edit $Address
  Call Connect
  ${If} $Result != "0"
    Abort
  ${EndIf}
  WriteRegStr HKCU "Software\Multi8Browser" "WorkspaceOrigin" "$Address"
  SetErrorLevel 0
  Quit
FunctionEnd
Section
SectionEnd
