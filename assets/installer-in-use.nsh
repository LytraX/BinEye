; The installer's look at whether the BinEye it replaces runs, before anything of it is touched. An
; agent's server is BinEye.exe without a window, and it holds the program and its DLLs: half of a new
; version beside half of an old one doesn't start. CMakeLists.txt puts the calls into CPack's script.

; The folder BinEye is installed in, on the stack. Returns once its program is free to be replaced;
; ends the installer, with exit code 2 and nothing changed, when the user cancels or a silent install
; finds it in use
Function BinEyeUntilFree
  Exch $R9
  Push $R8
  again:
    IfFileExists "$R9\bin\BinEye.exe" 0 free
    ClearErrors
    ; To write in it, which a program that runs refuses. Nothing is written
    FileOpen $R8 "$R9\bin\BinEye.exe" a
    IfErrors busy
    FileClose $R8
    Goto free
  busy:
    MessageBox MB_RETRYCANCEL|MB_ICONEXCLAMATION "BinEye is in use.$\n$\nClose its windows, and the AI agents that use it, such as Claude Code: an agent keeps BinEye running without a window. Then press Retry." /SD IDCANCEL IDRETRY again
    SetErrorLevel 2
    Quit
  free:
  ClearErrors
  Pop $R8
  Pop $R9
FunctionEnd

; The version installed now, wherever it is, before its uninstaller may run
Function BinEyeCheckInstalled
  Push $R0
  ReadRegStr $R0 HKCU "Software\Lytrax\BinEye" ""
  StrCmp $R0 "" +3
    Push $R0
    Call BinEyeUntilFree
  ReadRegStr $R0 HKLM "Software\Lytrax\BinEye" ""
  StrCmp $R0 "" +3
    Push $R0
    Call BinEyeUntilFree
  ClearErrors
  Pop $R0
FunctionEnd
