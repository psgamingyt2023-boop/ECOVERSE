; School Library Records - Windows installer.
;
; A real NSIS installer: it installs into a fixed folder, puts a shortcut on the
; desktop and in the Start menu, registers itself in Settings > Apps with a
; working uninstaller, and upgrades an earlier copy in place without touching
; the records file (which lives in Documents\School Library, not here).
;
; Built on Linux with NSIS's own native compiler, so no Windows machine and no
; Wine is needed to produce it.

Unicode true

!include "MUI2.nsh"
!include "FileFunc.nsh"

!ifndef SOURCE
  !error "Pass -DSOURCE=<folder with the packaged app>"
!endif

!define APPNAME      "School Library Records"
!define SHORTNAME    "Library Records"
!define COMPANY      "School"
!define APPEXE       "School Library Records.exe"
!ifndef VERSION
  !define VERSION    "1.4.3"
!endif
!ifndef VERSION4
  !define VERSION4   "1.4.3.0"
!endif
!define UNKEY        "Software\Microsoft\Windows\CurrentVersion\Uninstall\SchoolLibraryRecords"
!define REGKEY       "Software\School\LibraryRecords"

; The name this app used before. An install under it is cleared away so there is
; one library in Settings > Apps, and its settings folder is where the app looks
; once for the staff password and the records path.
!define OLD_APPNAME  "Banasthali Library Records"
!define OLD_UNKEY    "Software\Microsoft\Windows\CurrentVersion\Uninstall\BanasthaliLibraryRecords"
!define OLD_REGKEY   "Software\BanasthaliSchool\LibraryRecords"

Name "${APPNAME}"
OutFile "../dist/SchoolLibraryRecords-Setup-${VERSION}.exe"
InstallDir "$LOCALAPPDATA\${APPNAME}"
InstallDirRegKey HKCU "${REGKEY}" "InstallDir"
RequestExecutionLevel user
SetCompressor /SOLID zlib
ManifestDPIAware true
BrandingText "${COMPANY}"

VIProductVersion "${VERSION4}"
VIAddVersionKey "ProductName"     "${APPNAME}"
VIAddVersionKey "CompanyName"     "${COMPANY}"
VIAddVersionKey "FileDescription" "${APPNAME} installer"
VIAddVersionKey "FileVersion"     "${VERSION}"
VIAddVersionKey "ProductVersion"  "${VERSION}"
VIAddVersionKey "LegalCopyright"  "${COMPANY}"

!define MUI_ICON   "app.ico"
!define MUI_UNICON "app.ico"
!define MUI_ABORTWARNING
!define MUI_FINISHPAGE_RUN "$INSTDIR\${APPEXE}"
!define MUI_FINISHPAGE_RUN_TEXT "Open Library Records"
!define MUI_FINISHPAGE_LINK "Install notes and the student catalogue: see README in the install folder"
!define MUI_FINISHPAGE_LINK_LOCATION "$INSTDIR\README.txt"

!insertmacro MUI_PAGE_WELCOME
!insertmacro MUI_PAGE_DIRECTORY
!insertmacro MUI_PAGE_INSTFILES
!insertmacro MUI_PAGE_FINISH

!insertmacro MUI_UNPAGE_CONFIRM
!insertmacro MUI_UNPAGE_INSTFILES

!insertmacro MUI_LANGUAGE "English"

Function .onInit
  ; A previous version installs to the same folder; offer to upgrade in place.
  ReadRegStr $0 HKCU "${REGKEY}" "InstallDir"
  StrCmp $0 "" done
    StrCpy $INSTDIR $0
  done:
FunctionEnd

Section "Library Records" SecMain
  SetShellVarContext current

  ; The app must not be running while its files are replaced. The records are
  ; saved on every change, so closing it loses nothing.
  StrCpy $0 0
  check_running:
    ClearErrors
    Delete "$INSTDIR\${APPEXE}"
    IfErrors 0 ready
    MessageBox MB_RETRYCANCEL|MB_ICONEXCLAMATION \
      "Library Records is open. Close it, then choose Retry to carry on." \
      /SD IDCANCEL IDRETRY check_running
    Abort
  ready:

  ; Old program files go, so an upgrade cannot leave a stale copy behind.
  RMDir /r "$INSTDIR\resources"
  RMDir /r "$INSTDIR\locales"

  SetOutPath "$INSTDIR"
  File /r "${SOURCE}\*.*"
  File "app.ico"
  File "README.txt"

  WriteUninstaller "$INSTDIR\Uninstall.exe"

  CreateShortCut "$DESKTOP\${SHORTNAME}.lnk" "$INSTDIR\${APPEXE}" "" "$INSTDIR\app.ico" 0
  CreateDirectory "$SMPROGRAMS\${APPNAME}"
  CreateShortCut "$SMPROGRAMS\${APPNAME}\${SHORTNAME}.lnk" "$INSTDIR\${APPEXE}" "" "$INSTDIR\app.ico" 0
  CreateShortCut "$SMPROGRAMS\${APPNAME}\Uninstall ${SHORTNAME}.lnk" "$INSTDIR\Uninstall.exe"

  ; Settings > Apps reads this key. Without it the app is a folder, not a program.
  WriteRegStr HKCU "${REGKEY}" "InstallDir" "$INSTDIR"
  WriteRegStr HKCU "${REGKEY}" "Version" "${VERSION}"
  WriteRegStr HKCU "${UNKEY}" "DisplayName" "${APPNAME}"
  WriteRegStr HKCU "${UNKEY}" "DisplayVersion" "${VERSION}"
  WriteRegStr HKCU "${UNKEY}" "Publisher" "${COMPANY}"
  WriteRegStr HKCU "${UNKEY}" "DisplayIcon" "$INSTDIR\app.ico"
  WriteRegStr HKCU "${UNKEY}" "InstallLocation" "$INSTDIR"
  WriteRegStr HKCU "${UNKEY}" "UninstallString" '"$INSTDIR\Uninstall.exe"'
  WriteRegStr HKCU "${UNKEY}" "QuietUninstallString" '"$INSTDIR\Uninstall.exe" /S'
  WriteRegDWORD HKCU "${UNKEY}" "NoModify" 1
  WriteRegDWORD HKCU "${UNKEY}" "NoRepair" 1
  WriteRegDWORD HKCU "${UNKEY}" "EstimatedSize" 280000

  ; An earlier version installed under the old name. Its program files, its
  ; shortcuts and its Settings > Apps entry go now, so there is one library in
  ; the list and not two. Its records are in Documents, not here, so nothing of
  ; the school's is touched.
  ReadRegStr $1 HKCU "${OLD_REGKEY}" "InstallDir"
  StrCmp $1 "" old_done
    Delete "$DESKTOP\${OLD_APPNAME}.lnk"
    Delete "$SMPROGRAMS\${OLD_APPNAME}\Library Records.lnk"
    Delete "$SMPROGRAMS\${OLD_APPNAME}\Uninstall Library Records.lnk"
    RMDir "$SMPROGRAMS\${OLD_APPNAME}"
    RMDir /r "$1"
    DeleteRegKey HKCU "${OLD_UNKEY}"
    DeleteRegKey HKCU "${OLD_REGKEY}"
    DeleteRegKey HKCU "Software\Microsoft\Windows\CurrentVersion\App Paths\${OLD_APPNAME}.exe"
  old_done:

  ; Let Windows' Programs list sort it under the right name.
  WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\App Paths\${APPEXE}" "" "$INSTDIR\${APPEXE}"
  WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\App Paths\${APPEXE}" "Path" "$INSTDIR"
SectionEnd

Section "Uninstall"
  SetShellVarContext current

  Delete "$DESKTOP\${SHORTNAME}.lnk"
  Delete "$SMPROGRAMS\${APPNAME}\${SHORTNAME}.lnk"
  Delete "$SMPROGRAMS\${APPNAME}\Uninstall ${SHORTNAME}.lnk"
  RMDir "$SMPROGRAMS\${APPNAME}"

  DeleteRegKey HKCU "${UNKEY}"
  DeleteRegKey HKCU "${REGKEY}"
  DeleteRegKey HKCU "Software\Microsoft\Windows\CurrentVersion\App Paths\${APPEXE}"

  ; The library itself is the school's, not the program's, so it is only
  ; removed when someone says so.
  MessageBox MB_YESNO|MB_ICONQUESTION \
    "Delete the library records as well?$\r$\n$\r$\nThey are in Documents\School Library. Choosing No keeps them for a later install." \
    /SD IDNO IDNO keep_records
    RMDir /r "$DOCUMENTS\School Library"
    RMDir /r "$DOCUMENTS\${OLD_APPNAME}"
  keep_records:

  RMDir /r "$INSTDIR\resources"
  RMDir /r "$INSTDIR\locales"
  Delete "$INSTDIR\${APPEXE}"
  Delete "$INSTDIR\app.ico"
  Delete "$INSTDIR\README.txt"
  Delete "$INSTDIR\LICENSE.electron.txt"
  Delete "$INSTDIR\LICENSES.chromium.html"
  Delete "$INSTDIR\Uninstall.exe"
  RMDir "$INSTDIR"
SectionEnd
