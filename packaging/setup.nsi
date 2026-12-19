Unicode true
Name "AlgoHub"
OutFile "AlgoHub-Setup.exe"
InstallDir "$LOCALAPPDATA\Programs\AlgoHub"
RequestExecutionLevel user
SetCompressor /SOLID zlib
!include "MUI2.nsh"
!insertmacro MUI_PAGE_WELCOME
!insertmacro MUI_PAGE_INSTFILES
!define MUI_FINISHPAGE_RUN
!define MUI_FINISHPAGE_RUN_FUNCTION Launch
!insertmacro MUI_PAGE_FINISH
!insertmacro MUI_UNPAGE_CONFIRM
!insertmacro MUI_UNPAGE_INSTFILES
!insertmacro MUI_LANGUAGE "SimpChinese"
Section
  SetOutPath "$INSTDIR"
  File "AlgoHub.jar"
  SetOutPath "$INSTDIR\lib"
  File "lib\*.jar"
  SetOutPath "$INSTDIR\runtime"
  File /r "runtime\*.*"
  SetOutPath "$INSTDIR"
  WriteUninstaller "$INSTDIR\Uninstall.exe"
  CreateShortcut "$DESKTOP\AlgoHub.lnk" "$INSTDIR\runtime\bin\javaw.exe" '-Dfile.encoding=UTF-8 -cp "$INSTDIR\AlgoHub.jar;$INSTDIR\lib\*" cn.algohub.DesktopApp'
  CreateShortcut "$SMPROGRAMS\AlgoHub.lnk" "$INSTDIR\runtime\bin\javaw.exe" '-Dfile.encoding=UTF-8 -cp "$INSTDIR\AlgoHub.jar;$INSTDIR\lib\*" cn.algohub.DesktopApp'
  WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\AlgoHub" "DisplayName" "AlgoHub程序设计竞赛综合管理平台"
  WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\AlgoHub" "UninstallString" '"$INSTDIR\Uninstall.exe"'
SectionEnd
Function Launch
  ExecShell "open" "$DESKTOP\AlgoHub.lnk"
FunctionEnd
Section "Uninstall"
  Delete "$DESKTOP\AlgoHub.lnk"
  Delete "$SMPROGRAMS\AlgoHub.lnk"
  Delete "$INSTDIR\AlgoHub.jar"
  Delete "$INSTDIR\Uninstall.exe"
  RMDir /r "$INSTDIR\lib"
  RMDir /r "$INSTDIR\runtime"
  RMDir "$INSTDIR"
  DeleteRegKey HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\AlgoHub"
SectionEnd
