!macro NSIS_HOOK_POSTINSTALL
  ExecWait '"$INSTDIR\tracker-chrome-host.exe" --register' $0
  IntCmp $0 0 +2
    DetailPrint "Chrome capture registration failed. See the setup instructions."
!macroend

!macro NSIS_HOOK_PREUNINSTALL
  ExecWait '"$INSTDIR\tracker-chrome-host.exe" --unregister'
!macroend
